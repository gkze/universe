import Darwin
import Foundation

@main
internal enum Markers {
  internal enum Failure: Error {
    case identity
    case operation(Int32)
    case unexpectedType
  }

  internal static func volumeID(_ descriptor: Int32) throws -> UUID {
    var attributes = attrlist()
    attributes.bitmapcount = UInt16(ATTR_BIT_MAP_COUNT)
    attributes.volattr = ATTR_VOL_INFO | attrgroup_t(ATTR_VOL_UUID)
    // Darwin packs the returned byte count followed by the 16 UUID bytes.
    let offset = MemoryLayout<UInt32>.size
    var buffer = Data(count: offset + MemoryLayout<uuid_t>.size)
    return try buffer.withUnsafeMutableBytes { bytes in
      guard fgetattrlist(descriptor, &attributes, bytes.baseAddress, bytes.count, 0) == 0,
        bytes.loadUnaligned(as: UInt32.self) == bytes.count
      else { throw Failure.identity }
      return UUID(uuid: bytes.loadUnaligned(fromByteOffset: offset, as: uuid_t.self))
    }
  }

  private static func marker(_ name: String, in parent: Int32, create: Bool) throws -> Bool {
    var info = stat()
    if fstatat(parent, name, &info, AT_SYMLINK_NOFOLLOW) == 0 {
      guard info.st_mode & S_IFMT == S_IFREG else { throw Failure.unexpectedType }
      return true
    }
    guard errno == ENOENT else { throw Failure.operation(errno) }
    guard create else {
      return false
    }
    let file = openat(parent, name, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o644)
    guard file >= 0 else { throw Failure.operation(errno) }
    guard close(file) == 0 else { throw Failure.operation(errno) }
    return true
  }

  private static func openChild(_ root: Int32, name: String, expected: ino_t) throws -> Int32 {
    let directory = openat(root, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
    guard directory >= 0 else { throw Failure.operation(errno) }
    var parent = stat()
    var child = stat()
    guard fstat(root, &parent) == 0, fstat(directory, &child) == 0,
      parent.st_dev == child.st_dev, child.st_ino == expected
    else {
      close(directory)
      throw Failure.identity
    }
    return directory
  }

  // Populate a private sibling as the volume owner and publish it exclusively.
  // The public name never receives a root write based on an absence observation.
  private static func prepare(_ root: Int32) throws -> Bool {
    let name = ".events-" + UUID().uuidString
    guard mkdirat(root, name, 0o700) == 0 else { throw Failure.operation(errno) }
    var created = stat()
    guard fstatat(root, name, &created, AT_SYMLINK_NOFOLLOW) == 0,
      created.st_uid == geteuid(), created.st_mode & S_IFMT == S_IFDIR
    else { throw Failure.identity }
    return try publish(root, name: name, inode: created.st_ino)
  }

  internal static func publish(_ root: Int32, name: String, inode: ino_t) throws -> Bool {
    let directory = try openChild(root, name: name, expected: inode)
    defer { close(directory) }
    var published = false
    defer {
      if !published {
        unlinkat(directory, "no_log", 0)
        unlinkat(root, name, AT_REMOVEDIR)
      }
    }
    guard try marker("no_log", in: directory, create: true),
      fchmod(directory, 0o755) == 0,
      renameatx_np(root, name, root, ".fseventsd", UInt32(RENAME_EXCL)) == 0
    else { throw Failure.operation(errno) }
    published = true
    let installed = try openChild(root, name: ".fseventsd", expected: inode)
    close(installed)
    return true
  }

  private static func events(_ root: Int32, expected: String, create: Bool) throws -> Bool {
    if expected == "absent", create, geteuid() != 0 {
      return try prepare(root)
    }
    guard let inode = ino_t(expected) else { throw Failure.identity }
    let directory = try openChild(root, name: ".fseventsd", expected: inode)
    defer { close(directory) }
    return try marker("no_log", in: directory, create: create)
  }

  internal static func perform(_ operation: String, root: Int32, argument: String) throws -> Bool {
    switch operation {
    case "inspect", "events":
      return try events(root, expected: argument, create: operation == "events")

    case "metadata":
      return try marker(".metadata_never_index", in: root, create: true)

    case "owner":
      guard let owner = getpwnam(argument)?.pointee.pw_uid,
        let group = getgrnam("staff")?.pointee.gr_gid,
        fchown(root, owner, group) == 0
      else { throw Failure.operation(errno) }
      return true

    case "hide":
      var info = stat()
      guard fstat(root, &info) == 0, fchflags(root, info.st_flags | UInt32(UF_HIDDEN)) == 0
      else { throw Failure.operation(errno) }
      return true

    default:
      throw Failure.unexpectedType
    }
  }

  // Keep the verified root open while macOS utilities resolve the mount path.
  private static func service(_ executable: String, arguments: [String]) throws -> Bool {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: executable)
    process.arguments = arguments
    process.standardOutput = FileHandle.standardError
    try process.run()
    process.waitUntilExit()
    guard process.terminationStatus == 0 else { throw Failure.operation(process.terminationStatus) }
    return true
  }

  internal static func run(
    _ arguments: [String],
    verify: (Int32, String, UUID) throws -> Void,
  ) throws -> Bool {
    var input = arguments.dropFirst().makeIterator()
    guard let operation = input.next(), let path = input.next(),
      let identifier = input.next(), let expected = UUID(uuidString: identifier),
      let argument = input.next(), input.next() == nil
    else { throw Failure.identity }
    let root = open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW_ANY)
    guard root >= 0 else { throw Failure.operation(errno) }
    defer { close(root) }
    try verify(root, path, expected)
    switch operation {
    case "disable":
      return try service("/usr/bin/mdutil", arguments: ["-i", "off", path])

    case "erase":
      return try service("/usr/bin/mdutil", arguments: ["-E", path])

    case "exclude":
      return try service("/usr/bin/tmutil", arguments: ["addexclusion", "-v", path])

    default:
      return try perform(operation, root: root, argument: argument)
    }
  }

  internal static func validateMount(_ root: Int32, path: String, expected: UUID) throws {
    var info = statfs()
    guard fstatfs(root, &info) == 0, try volumeID(root) == expected else { throw Failure.identity }
    let mount = withUnsafeBytes(of: info.f_mntonname) { bytes in
      String(bytes: bytes.prefix { $0 != 0 }, encoding: .utf8)
    }
    let mountDepth = 2
    guard mount == path, path.hasPrefix("/Volumes/"), path.split(separator: "/").count == mountDepth
    else { throw Failure.identity }
  }

  internal static func main() {
    do {
      let result = try run(CommandLine.arguments, verify: validateMount)
      FileHandle.standardOutput.write(Data((result ? "true" : "false").utf8))
    } catch {
      FileHandle.standardError.write(Data("Marker operation failed: \(error)\n".utf8))
      exit(EX_DATAERR)
    }
  }
}
