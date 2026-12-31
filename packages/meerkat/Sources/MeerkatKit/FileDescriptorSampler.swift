import Darwin
import Foundation

/// Machine-wide open file descriptors and kernel limits, from `sysctl`.
public struct FileDescriptorSample: Codable, Sendable, Equatable {
    /// Total open file descriptors across every process (`kern.num_files`).
    public let openFiles: Int
    /// System-wide open file descriptor ceiling (`kern.maxfiles`).
    public let maxFiles: Int
    /// Default per-process open file descriptor ceiling (`kern.maxfilesperproc`).
    public let maxFilesPerProcess: Int
    /// Percent of `maxFiles` currently open.
    public let utilizationPercent: Double

    public init(openFiles: Int, maxFiles: Int, maxFilesPerProcess: Int, utilizationPercent: Double? = nil) {
        self.openFiles = openFiles
        self.maxFiles = maxFiles
        self.maxFilesPerProcess = maxFilesPerProcess
        if let utilizationPercent {
            self.utilizationPercent = utilizationPercent
        } else {
            self.utilizationPercent = maxFiles > 0 ? (Double(openFiles) / Double(maxFiles)) * 100.0 : 0
        }
    }
}

/// Classification of one kernel file descriptor (`proc_fdinfo.proc_fdtype`).
public enum FileDescriptorKind: String, Codable, Sendable, CaseIterable {
    case vnode
    case socket
    case pipe
    case kqueue
    case sharedMemory
    case semaphore
    case channel
    case other

    static func from(_ rawType: UInt32) -> Self {
        switch Int32(bitPattern: rawType) {
        case PROX_FDTYPE_VNODE: .vnode
        case PROX_FDTYPE_SOCKET: .socket
        case PROX_FDTYPE_PIPE: .pipe
        case PROX_FDTYPE_KQUEUE: .kqueue
        case PROX_FDTYPE_PSHM: .sharedMemory
        case PROX_FDTYPE_PSEM: .semaphore
        case PROX_FDTYPE_CHANNEL: .channel
        default: .other
        }
    }
}

/// Open file descriptor counts for one process, grouped by kernel type.
public struct FileDescriptorBreakdown: Codable, Sendable, Equatable {
    public let total: Int
    public let vnode: Int
    public let socket: Int
    public let pipe: Int
    public let kqueue: Int
    public let other: Int

    public init(total: Int, vnode: Int, socket: Int, pipe: Int, kqueue: Int, other: Int) {
        self.total = total
        self.vnode = vnode
        self.socket = socket
        self.pipe = pipe
        self.kqueue = kqueue
        self.other = other
    }

    public init(descriptors: [OpenFileDescriptor]) {
        var vnode = 0
        var socket = 0
        var pipe = 0
        var kqueue = 0
        var other = 0
        for item in descriptors {
            switch item.kind {
            case .vnode: vnode += 1
            case .socket: socket += 1
            case .pipe: pipe += 1
            case .kqueue: kqueue += 1
            case .sharedMemory, .semaphore, .channel, .other: other += 1
            }
        }
        self.init(
            total: descriptors.count, vnode: vnode, socket: socket, pipe: pipe, kqueue: kqueue, other: other)
    }
}

/// One open file descriptor of a process, with optional resolved target detail.
public struct OpenFileDescriptor: Codable, Sendable, Equatable {
    public let fd: Int32
    public let kind: FileDescriptorKind
    /// Resolved path or socket summary when requested and readable; nil otherwise.
    public let detail: String?

    public init(fd: Int32, kind: FileDescriptorKind, detail: String? = nil) {
        self.fd = fd
        self.kind = kind
        self.detail = detail
    }
}

/// System-wide and per-process open file descriptor readings via `sysctl` and
/// `libproc`.
///
/// Unprivileged: `systemSample()` reads every user's combined total via
/// `sysctl`, while per-process `proc_pidinfo` calls work for the current
/// user's processes and return nil for other users' processes.
public enum FileDescriptorSampler {
    /// Machine-wide open FD count and kernel limits.
    public static func systemSample() throws -> FileDescriptorSample {
        let openFiles = try readSysctlInt("kern.num_files")
        let maxFiles = try readSysctlInt("kern.maxfiles")
        let maxPerProc = try readSysctlInt("kern.maxfilesperproc")
        return FileDescriptorSample(openFiles: openFiles, maxFiles: maxFiles, maxFilesPerProcess: maxPerProc)
    }

    private static func readSysctlInt(_ name: String) throws -> Int {
        var value: Int32 = 0
        var size = MemoryLayout<Int32>.size
        guard sysctlbyname(name, &value, &size, nil, 0) == 0 else {
            throw MeerkatError.fileDescriptorsUnavailable(name, errno)
        }
        return Int(value)
    }

    /// Exact count of open file descriptors for `pid`, or nil when the process
    /// exited or belongs to another user.
    ///
    /// Note: calling `PROC_PIDLISTFDS` with a nil buffer returns the FD table
    /// high-water mark (`fd_nfiles`), which includes closed slots. Passing a
    /// buffer returns only live descriptors, so we reuse `scratch` across a
    /// snapshot to avoid per-process allocations.
    public static func openFileCount(of pid: pid_t, scratch: inout [proc_fdinfo]) -> Int? {
        let count = readRaw(pid: pid, into: &scratch)
        return count
    }

    /// Exact count of open file descriptors for `pid`, allocating a temporary
    /// buffer.
    public static func openFileCount(of pid: pid_t) -> Int? {
        var scratch: [proc_fdinfo] = []
        return openFileCount(of: pid, scratch: &scratch)
    }

    /// Open file descriptor counts by kernel type for `pid`, or nil when the
    /// process exited or cannot be inspected.
    public static func breakdown(of pid: pid_t) -> FileDescriptorBreakdown? {
        var entries: [proc_fdinfo] = []
        guard let count = readRaw(pid: pid, into: &entries) else { return nil }
        var vnode = 0
        var socket = 0
        var pipe = 0
        var kqueue = 0
        var other = 0
        for index in 0..<count {
            switch FileDescriptorKind.from(entries[index].proc_fdtype) {
            case .vnode: vnode += 1
            case .socket: socket += 1
            case .pipe: pipe += 1
            case .kqueue: kqueue += 1
            case .sharedMemory, .semaphore, .channel, .other: other += 1
            }
        }
        return FileDescriptorBreakdown(
            total: count, vnode: vnode, socket: socket, pipe: pipe, kqueue: kqueue, other: other)
    }

    /// Every open file descriptor of `pid`, optionally resolving vnode paths
    /// and socket endpoints via `proc_pidfdinfo`. Returns nil when the process
    /// exited or cannot be inspected.
    public static func list(of pid: pid_t, includeDetails: Bool = false) -> [OpenFileDescriptor]? {
        var entries: [proc_fdinfo] = []
        guard let count = readRaw(pid: pid, into: &entries) else { return nil }
        var result: [OpenFileDescriptor] = []
        result.reserveCapacity(count)
        for index in 0..<count {
            let entry = entries[index]
            let kind = FileDescriptorKind.from(entry.proc_fdtype)
            let detail: String? =
                if includeDetails {
                    switch kind {
                    case .vnode: vnodePath(pid: pid, fd: entry.proc_fd)
                    case .socket: socketSummary(pid: pid, fd: entry.proc_fd)
                    default: nil
                    }
                } else {
                    nil
                }
            result.append(OpenFileDescriptor(fd: entry.proc_fd, kind: kind, detail: detail))
        }
        return result
    }

    /// Reads `PROC_PIDLISTFDS` into `buffer`, growing it as needed, and
    /// returns the exact number of live `proc_fdinfo` records written, or nil
    /// when the kernel refused or the process is gone.
    private static func readRaw(pid: pid_t, into buffer: inout [proc_fdinfo]) -> Int? {
        let stride = MemoryLayout<proc_fdinfo>.stride
        errno = 0
        let estimatedBytes = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, nil, 0)
        guard estimatedBytes >= 0, !(estimatedBytes == 0 && errno != 0) else { return nil }
        if estimatedBytes == 0 { return 0 }
        // Add headroom in case the process opened more FDs between sizing and reading.
        let neededCount = Int(estimatedBytes) / stride + 32
        if buffer.count < neededCount {
            buffer = [proc_fdinfo](repeating: proc_fdinfo(), count: neededCount)
        }
        let byteCapacity = Int32(min(buffer.count * stride, Int(Int32.max)))
        errno = 0
        let actualBytes = buffer.withUnsafeMutableBytes { raw in
            proc_pidinfo(pid, PROC_PIDLISTFDS, 0, raw.baseAddress, byteCapacity)
        }
        guard actualBytes >= 0, !(actualBytes == 0 && errno != 0) else { return nil }
        return Int(actualBytes) / stride
    }

    private static func vnodePath(pid: pid_t, fd: Int32) -> String? {
        var info = vnode_fdinfowithpath()
        let size = Int32(MemoryLayout<vnode_fdinfowithpath>.size)
        let rc = proc_pidfdinfo(pid, fd, PROC_PIDFDVNODEPATHINFO, &info, size)
        guard rc == size else { return nil }
        let path = withUnsafeBytes(of: info.pvip.vip_path) { raw -> String in
            let bytes = raw.prefix { $0 != 0 }
            return String(decoding: bytes, as: UTF8.self)
        }
        return path.isEmpty ? nil : path
    }

    private static func socketSummary(pid: pid_t, fd: Int32) -> String? {
        var info = socket_fdinfo()
        let size = Int32(MemoryLayout<socket_fdinfo>.size)
        let rc = proc_pidfdinfo(pid, fd, PROC_PIDFDSOCKETINFO, &info, size)
        guard rc == size else { return nil }
        let family = info.psi.soi_family
        let kind = Int(info.psi.soi_kind)
        if family == AF_UNIX {
            let path = withUnsafeBytes(of: info.psi.soi_proto.pri_un.unsi_addr.ua_sun.sun_path) { raw -> String in
                String(decoding: raw.prefix { $0 != 0 }, as: UTF8.self)
            }
            return path.isEmpty ? "unix" : "unix \(path)"
        }
        if family == AF_INET || family == AF_INET6 {
            let proto =
                switch kind {
                case SOCKINFO_TCP: "tcp"
                case SOCKINFO_IN: info.psi.soi_protocol == IPPROTO_UDP ? "udp" : "ip"
                default: "inet"
                }
            let inInfo = kind == SOCKINFO_TCP ? info.psi.soi_proto.pri_tcp.tcpsi_ini : info.psi.soi_proto.pri_in
            let localPort = UInt16(bigEndian: UInt16(truncatingIfNeeded: inInfo.insi_lport))
            let remotePort = UInt16(bigEndian: UInt16(truncatingIfNeeded: inInfo.insi_fport))
            let localAddr = formatInetAddress(v4: inInfo.insi_laddr.ina_46.i46a_addr4, v6: inInfo.insi_laddr.ina_6, family: family)
            let remoteAddr = formatInetAddress(v4: inInfo.insi_faddr.ina_46.i46a_addr4, v6: inInfo.insi_faddr.ina_6, family: family)
            if remotePort > 0 {
                return "\(proto) \(localAddr):\(localPort) -> \(remoteAddr):\(remotePort)"
            }
            if localPort > 0 {
                return "\(proto) \(localAddr):\(localPort)"
            }
            return proto
        }
        return "family(\(family))"
    }

    private static func formatInetAddress(v4: in_addr, v6: in6_addr, family: Int32) -> String {
        var buffer = [CChar](repeating: 0, count: Int(INET6_ADDRSTRLEN))
        if family == AF_INET6 {
            var addr = v6
            guard inet_ntop(AF_INET6, &addr, &buffer, socklen_t(buffer.count)) != nil else { return "::" }
            return "[\(String(nulTerminated: buffer))]"
        }
        var addr = v4
        guard inet_ntop(AF_INET, &addr, &buffer, socklen_t(buffer.count)) != nil else { return "0.0.0.0" }
        return String(nulTerminated: buffer)
    }
}
