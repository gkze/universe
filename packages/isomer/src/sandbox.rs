//! Platform-native sandbox policy compilation, probing, staging, and execution.
//!
//! Each backend compiles one typed, platform-neutral `SandboxPolicy` into the
//! strongest native kernel primitive on its host OS and refuses at `probe` time
//! whenever the policy requests a control the host backend cannot enforce.

use std::collections::BTreeSet;
#[cfg(target_os = "macos")]
use std::ffi::CStr;
use std::ffi::{CString, c_char, c_int};
use std::fmt::Write as _;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[cfg(target_os = "linux")]
use std::os::fd::AsRawFd;
#[cfg(all(unix, any(target_os = "linux", test)))]
use std::os::unix::fs::DirBuilderExt;
#[cfg(unix)]
use std::os::unix::process::{CommandExt, ExitStatusExt};

/// Controls that an execution backend can enforce.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Control {
    /// Declared inputs are read-only; writes outside the staging root fail.
    ImmutableInputs,
    /// Writes are restricted to the private per-attempt staging root.
    PrivateWrites,
    /// Host environment variables are cleared before applying an explicit allowlist.
    CleanEnvironment,
    /// Non-standard file descriptors are closed across exec.
    ClosedDescriptors,
    /// Network sockets are denied (or isolated to an empty network namespace).
    NoNetwork,
    /// Ambient host IPC (Mach session ports, host SysV/Unix IPC) is denied.
    NoAmbientIpc,
    /// Wall clock is controlled/virtualized.
    ControlledClock,
    /// Entropy sources are controlled/virtualized.
    ControlledEntropy,
    /// All descendant processes are reaped on exit, timeout, or cancellation.
    Descendants,
    /// Fine-grained dependency reads are observed and recorded.
    DependencyTrace,
    /// Work root is bind-mounted at a fixed virtual path (e.g. `/work`).
    PathVirtualization,
    /// Physical memory is capped per sandbox (cgroups v2 / Job Object).
    MemoryLimit,
    /// Process count is capped per sandbox (cgroups v2 / Job Object).
    ProcessLimit,
}

impl Control {
    /// Stable wire/fingerprint name matching `sandbox.blood`.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::ImmutableInputs => "ImmutableInputs",
            Self::PrivateWrites => "PrivateWrites",
            Self::CleanEnvironment => "CleanEnvironment",
            Self::ClosedDescriptors => "ClosedDescriptors",
            Self::NoNetwork => "NoNetwork",
            Self::NoAmbientIpc => "NoAmbientIPC",
            Self::ControlledClock => "ControlledClock",
            Self::ControlledEntropy => "ControlledEntropy",
            Self::Descendants => "Descendants",
            Self::DependencyTrace => "DependencyTrace",
            Self::PathVirtualization => "PathVirtualization",
            Self::MemoryLimit => "MemoryLimit",
            Self::ProcessLimit => "ProcessLimit",
        }
    }
}

/// Execution profile backend selector.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ProfileKind {
    /// Import-free Wasmi interpreter (`worker.rs`).
    WasmPure,
    /// macOS Seatbelt via `libSystem`'s `sandbox_init` C ABI.
    MacOSSeatbelt,
    /// macOS staged execution + scrubbed env (explicitly non-hermetic escape hatch).
    MacOSHost,
    /// Linux rootless user/mount/PID/net/IPC/UTS namespaces.
    LinuxNamespaces,
    /// Linux Landlock LSM fallback when unprivileged user namespaces are unavailable.
    LinuxLandlock,
    /// Windows Job Objects + staged root (process tree kill + limits, no kernel FS deny).
    WindowsStaged,
    /// Windows Low Privilege `AppContainer` (LPAC) + Job Objects.
    WindowsAppContainer,
}

impl ProfileKind {
    /// Stable identifier included in every profile fingerprint.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::WasmPure => "wasm-pure/v1",
            Self::MacOSSeatbelt => "macos-seatbelt/v1",
            Self::MacOSHost => "macos-host/v1",
            Self::LinuxNamespaces => "linux-namespaces/v1",
            Self::LinuxLandlock => "linux-landlock/v1",
            Self::WindowsStaged => "windows-staged/v1",
            Self::WindowsAppContainer => "windows-appcontainer/v1",
        }
    }

    /// Honest set of kernel controls actually enforced by this backend.
    #[must_use]
    pub fn offered_controls(self) -> BTreeSet<Control> {
        let slice: &[Control] = match self {
            Self::WasmPure => &[
                Control::ImmutableInputs,
                Control::PrivateWrites,
                Control::CleanEnvironment,
                Control::ClosedDescriptors,
                Control::NoNetwork,
                Control::NoAmbientIpc,
                Control::ControlledClock,
                Control::ControlledEntropy,
                Control::Descendants,
                Control::DependencyTrace,
            ],
            Self::MacOSSeatbelt => &[
                Control::ImmutableInputs,
                Control::PrivateWrites,
                Control::CleanEnvironment,
                Control::ClosedDescriptors,
                Control::NoNetwork,
                Control::Descendants,
            ],
            Self::MacOSHost => &[Control::CleanEnvironment, Control::Descendants],
            Self::LinuxNamespaces => &[
                Control::ImmutableInputs,
                Control::PrivateWrites,
                Control::CleanEnvironment,
                Control::ClosedDescriptors,
                Control::NoNetwork,
                Control::NoAmbientIpc,
                Control::Descendants,
                Control::PathVirtualization,
            ],
            Self::LinuxLandlock | Self::WindowsStaged | Self::WindowsAppContainer => &[],
        };
        slice.iter().copied().collect()
    }

    /// Whether this profile has an implemented backend on the current compiled host OS.
    #[must_use]
    pub const fn supported_on_host(self) -> bool {
        match self {
            Self::WasmPure => true,
            Self::MacOSSeatbelt | Self::MacOSHost => cfg!(target_os = "macos"),
            Self::LinuxNamespaces => cfg!(target_os = "linux"),
            Self::LinuxLandlock | Self::WindowsStaged | Self::WindowsAppContainer => false,
        }
    }
}

/// Network isolation level.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum NetworkPolicy {
    /// Block all network sockets.
    Deny,
    /// Loopback inside an isolated network namespace only (cannot reach host loopback).
    IsolatedLoopback,
    /// Host loopback (`127.0.0.1` / `::1`) allowed; external network denied.
    HostLoopback,
    /// Unrestricted network access.
    Allow,
}

impl NetworkPolicy {
    #[must_use]
    const fn as_str(self) -> &'static str {
        match self {
            Self::Deny => "deny",
            Self::IsolatedLoopback => "isolated-loopback",
            Self::HostLoopback => "host-loopback",
            Self::Allow => "allow",
        }
    }
}

/// Inter-process communication isolation level.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum IpcPolicy {
    /// Strict IPC isolation (e.g. Linux `CLONE_NEWIPC` with no host Unix sockets).
    Deny,
    /// OS-minimum bootstrap IPC required for native binaries (e.g. macOS dyld/libSystem).
    OsMinimum,
    /// OS-minimum plus explicitly named Mach services or Unix socket paths.
    AllowNamed(Vec<String>),
}

/// Filesystem capability grants for one attempt.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct FilesystemPolicy {
    /// Canonicalized read-only paths (declared inputs, system libs, SDKs).
    pub read_only: Vec<PathBuf>,
    /// Canonicalized executable paths (pinned toolchains).
    pub executable: Vec<PathBuf>,
    /// Canonicalized read-write paths (private per-attempt staging root).
    pub read_write: Vec<PathBuf>,
    /// Optional fixed virtual work root (requires `Control::PathVirtualization`).
    pub virtual_work_root: Option<PathBuf>,
}

/// Process environment policy.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EnvironmentPolicy {
    /// Clear inherited host environment before applying `vars`.
    pub clear: bool,
    /// Explicit `(KEY, VALUE)` environment allowlist.
    pub vars: Vec<(String, String)>,
    /// Close file descriptors above stderr across exec.
    pub close_extra_fds: bool,
}

impl Default for EnvironmentPolicy {
    fn default() -> Self {
        Self {
            clear: true,
            vars: Vec::new(),
            close_extra_fds: true,
        }
    }
}

/// Resource limits for one attempt.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ResourceLimits {
    /// Universal wall-clock timeout in milliseconds.
    pub timeout_ms: u64,
    /// Optional per-sandbox physical memory cap (requires `Control::MemoryLimit`).
    pub memory_bytes: Option<u64>,
    /// Optional per-sandbox process count cap (requires `Control::ProcessLimit`).
    pub max_procs: Option<u32>,
}

impl Default for ResourceLimits {
    fn default() -> Self {
        Self {
            timeout_ms: 60_000,
            memory_bytes: None,
            max_procs: None,
        }
    }
}

/// Typed, platform-neutral sandbox policy.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SandboxPolicy {
    /// Filesystem read/execute/write grants.
    pub filesystem: FilesystemPolicy,
    /// Environment and descriptor policy.
    pub environment: EnvironmentPolicy,
    /// Network isolation policy.
    pub network: NetworkPolicy,
    /// IPC isolation policy.
    pub ipc: IpcPolicy,
    /// Wall-clock and optional kernel resource limits.
    pub limits: ResourceLimits,
    /// Additional explicit controls required by the caller.
    pub required_controls: Vec<Control>,
}

/// Typed failure modes for sandbox probing, compilation, staging, and execution.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SandboxError {
    /// Requested profile is not supported on this host OS.
    UnsupportedPlatform(ProfileKind),
    /// Policy requires a control that the selected profile does not enforce.
    MissingControl(Control),
    /// Policy contains an invalid, non-absolute, or uncanonicalizable path.
    InvalidPolicy(String),
    /// Seatbelt `sandbox_init` rejected the compiled SBPL profile.
    SeatbeltInitFailed(String),
    /// Staging or OS I/O error.
    Io(String),
    /// Child process exceeded `timeout_ms` and its process group was killed.
    TimedOut,
}

impl std::fmt::Display for SandboxError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::UnsupportedPlatform(kind) => {
                write!(
                    f,
                    "sandbox profile {} is unsupported on this host",
                    kind.as_str()
                )
            }
            Self::MissingControl(control) => {
                write!(
                    f,
                    "sandbox profile does not enforce required control {}",
                    control.as_str()
                )
            }
            Self::InvalidPolicy(detail) => write!(f, "invalid sandbox policy: {detail}"),
            Self::SeatbeltInitFailed(detail) => write!(f, "sandbox_init failed: {detail}"),
            Self::Io(detail) => write!(f, "sandbox I/O error: {detail}"),
            Self::TimedOut => write!(f, "sandboxed process timed out"),
        }
    }
}

impl std::error::Error for SandboxError {}

/// Result of a completed sandboxed command invocation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunOutcome {
    /// Process exit status code (or signal-derived code).
    pub exit_code: i32,
    /// Captured stdout bytes.
    pub stdout: Vec<u8>,
    /// Captured stderr bytes.
    pub stderr: Vec<u8>,
    /// Profile fingerprint active during this run.
    pub fingerprint: String,
    /// Controls enforced during this run.
    pub enforced: BTreeSet<Control>,
}

/// Derive the complete set of controls implied by every field of `policy`.
#[must_use]
pub fn required_controls(policy: &SandboxPolicy) -> BTreeSet<Control> {
    let mut controls: BTreeSet<Control> = policy.required_controls.iter().copied().collect();
    if !policy.filesystem.read_only.is_empty() || !policy.filesystem.executable.is_empty() {
        let _ = controls.insert(Control::ImmutableInputs);
    }
    if !policy.filesystem.read_write.is_empty() {
        let _ = controls.insert(Control::PrivateWrites);
    }
    if policy.filesystem.virtual_work_root.is_some() {
        let _ = controls.insert(Control::PathVirtualization);
    }
    if policy.environment.clear {
        let _ = controls.insert(Control::CleanEnvironment);
    }
    if policy.environment.close_extra_fds {
        let _ = controls.insert(Control::ClosedDescriptors);
    }
    match policy.network {
        NetworkPolicy::Deny => {
            let _ = controls.insert(Control::NoNetwork);
        }
        NetworkPolicy::IsolatedLoopback => {
            let _ = controls.insert(Control::NoNetwork);
            let _ = controls.insert(Control::NoAmbientIpc);
        }
        NetworkPolicy::HostLoopback | NetworkPolicy::Allow => {}
    }
    if matches!(policy.ipc, IpcPolicy::Deny) {
        let _ = controls.insert(Control::NoAmbientIpc);
    }
    if policy.limits.memory_bytes.is_some() {
        let _ = controls.insert(Control::MemoryLimit);
    }
    if policy.limits.max_procs.is_some() {
        let _ = controls.insert(Control::ProcessLimit);
    }
    let _ = controls.insert(Control::Descendants);
    controls
}

/// Verify that `profile` runs on this host and enforces every control required by `policy`.
///
/// Returns the controls actually enforced for this policy (`required ∩ offered`)
/// rather than every control the profile can offer in general.
///
/// # Errors
/// Returns `SandboxError::UnsupportedPlatform` if the host OS does not match,
/// `SandboxError::MissingControl` if any required control is unsupported, or
/// `SandboxError::InvalidPolicy` if `timeout_ms` is zero or paths are malformed.
pub fn probe(
    profile: ProfileKind,
    policy: &SandboxPolicy,
) -> Result<BTreeSet<Control>, SandboxError> {
    if !profile.supported_on_host() {
        return Err(SandboxError::UnsupportedPlatform(profile));
    }
    if policy.limits.timeout_ms == 0 {
        return Err(SandboxError::InvalidPolicy(
            "timeout_ms must be non-zero".to_owned(),
        ));
    }
    let offered = profile.offered_controls();
    if matches!(profile, ProfileKind::LinuxNamespaces)
        && matches!(policy.network, NetworkPolicy::HostLoopback)
    {
        // Linux namespaces either share the host network namespace or isolate
        // into an empty network namespace; there is no selective host loopback
        // policy, so fail closed rather than claim an unenforced network mode.
        return Err(SandboxError::MissingControl(Control::NoNetwork));
    }
    let required = required_controls(policy);
    for control in &required {
        if !offered.contains(control) {
            return Err(SandboxError::MissingControl(*control));
        }
    }
    Ok(required.intersection(&offered).copied().collect())
}

/// Canonicalize a path for sandbox policy compilation, rejecting NUL bytes and
/// non-existent or relative paths.
///
/// # Errors
/// Returns `SandboxError::InvalidPolicy` when the path is empty, relative,
/// contains NUL bytes, or cannot be canonicalized.
pub fn canonicalize_grant(path: &Path) -> Result<PathBuf, SandboxError> {
    let raw = path.to_string_lossy();
    if raw.is_empty() || raw.contains('\0') {
        return Err(SandboxError::InvalidPolicy(
            "path must be non-empty and contain no NUL bytes".to_owned(),
        ));
    }
    if !path.is_absolute() {
        return Err(SandboxError::InvalidPolicy(format!(
            "path must be absolute: {raw}"
        )));
    }
    fs::canonicalize(path)
        .map_err(|err| SandboxError::InvalidPolicy(format!("cannot canonicalize {raw}: {err}")))
}

/// Canonicalize all filesystem grants in `policy`.
///
/// # Errors
/// Returns `SandboxError::InvalidPolicy` if any path cannot be canonicalized.
pub fn canonicalize_policy(policy: &SandboxPolicy) -> Result<SandboxPolicy, SandboxError> {
    let mut out = policy.clone();
    out.filesystem.read_only = policy
        .filesystem
        .read_only
        .iter()
        .map(|p| canonicalize_grant(p))
        .collect::<Result<Vec<_>, _>>()?;
    out.filesystem.executable = policy
        .filesystem
        .executable
        .iter()
        .map(|p| canonicalize_grant(p))
        .collect::<Result<Vec<_>, _>>()?;
    out.filesystem.read_write = policy
        .filesystem
        .read_write
        .iter()
        .map(|p| canonicalize_grant(p))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(out)
}

/// Deterministic, non-cryptographic FNV-1a 64-bit fingerprint combined with the
/// profile identifier so different policies or backends never alias.
#[must_use]
pub fn profile_fingerprint(profile: ProfileKind, policy: &SandboxPolicy) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let mut feed = |bytes: &[u8]| {
        for &byte in bytes {
            hash ^= u64::from(byte);
            hash = hash.wrapping_mul(0x0100_0000_01b3);
        }
        hash ^= 0xff;
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    };
    feed(profile.as_str().as_bytes());
    feed(policy.network.as_str().as_bytes());
    match &policy.ipc {
        IpcPolicy::Deny => feed(b"ipc:deny"),
        IpcPolicy::OsMinimum => feed(b"ipc:os-minimum"),
        IpcPolicy::AllowNamed(names) => {
            feed(b"ipc:named");
            let mut sorted = names.clone();
            sorted.sort();
            for name in sorted {
                feed(name.as_bytes());
            }
        }
    }
    for path in &policy.filesystem.read_only {
        feed(b"ro:");
        feed(path.to_string_lossy().as_bytes());
    }
    for path in &policy.filesystem.executable {
        feed(b"rx:");
        feed(path.to_string_lossy().as_bytes());
    }
    for path in &policy.filesystem.read_write {
        feed(b"rw:");
        feed(path.to_string_lossy().as_bytes());
    }
    if let Some(vroot) = &policy.filesystem.virtual_work_root {
        feed(b"vroot:");
        feed(vroot.to_string_lossy().as_bytes());
    }
    feed(if policy.environment.clear {
        b"env:clear"
    } else {
        b"env:inherit"
    });
    format!("{}:{hash:016x}", profile.as_str())
}

/// Escape a string literal for Scheme / SBPL double-quoted strings.
fn sbpl_escape(input: &str) -> Result<String, SandboxError> {
    if input.contains('\0') {
        return Err(SandboxError::InvalidPolicy(
            "SBPL string contains NUL byte".to_owned(),
        ));
    }
    let mut out = String::with_capacity(input.len() + 2);
    out.push('"');
    for ch in input.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            other => out.push(other),
        }
    }
    out.push('"');
    Ok(out)
}

const SAFE_SYSCTLS_SBPL: &str = "(allow process-fork)\n\
(allow sysctl-read\n\
  (sysctl-name-prefix \"hw.\")\n\
  (sysctl-name-prefix \"kern.os\")\n\
  (sysctl-name \"kern.hostname\")\n\
  (sysctl-name \"kern.maxfiles\")\n\
  (sysctl-name \"kern.maxfilesperproc\")\n\
  (sysctl-name \"kern.ngroups\")\n\
  (sysctl-name \"kern.version\")\n\
  (sysctl-name \"kern.boottime\")\n\
  (sysctl-name \"vm.page_size\")\n\
  (sysctl-name \"machdep.cpu.brand_string\"))\n";

/// Render a strict, deny-by-default macOS SBPL profile from a canonicalized `SandboxPolicy`.
///
/// # Errors
/// Returns `SandboxError::MissingControl` if the policy requires controls
/// unsupported by `MacOSSeatbelt`, or `SandboxError::InvalidPolicy` on invalid paths.
pub fn render_sbpl(policy: &SandboxPolicy) -> Result<String, SandboxError> {
    if policy.filesystem.virtual_work_root.is_some() {
        return Err(SandboxError::MissingControl(Control::PathVirtualization));
    }
    if matches!(policy.network, NetworkPolicy::IsolatedLoopback) {
        return Err(SandboxError::MissingControl(Control::NoAmbientIpc));
    }
    if matches!(policy.ipc, IpcPolicy::Deny) {
        return Err(SandboxError::MissingControl(Control::NoAmbientIpc));
    }
    if policy.limits.memory_bytes.is_some() {
        return Err(SandboxError::MissingControl(Control::MemoryLimit));
    }
    if policy.limits.max_procs.is_some() {
        return Err(SandboxError::MissingControl(Control::ProcessLimit));
    }

    let mut sbpl = String::with_capacity(1024);
    sbpl.push_str("(version 1)\n(deny default)\n(import \"dyld-support.sb\")\n");
    // Restrict sysctl-read to safe hardware/OS metadata (denies kern.procargs2).
    sbpl.push_str(SAFE_SYSCTLS_SBPL);
    sbpl.push_str(
        "(allow file-read* file-write* (literal \"/dev/null\") (literal \"/dev/zero\"))\n",
    );
    sbpl.push_str("(allow file-read* (literal \"/dev/random\") (literal \"/dev/urandom\"))\n");

    // Ancestor metadata traversal so path resolution works for nested canonical grants.
    let mut ancestors: BTreeSet<String> = BTreeSet::new();
    let _ = ancestors.insert("/".to_owned());
    for path in policy
        .filesystem
        .read_only
        .iter()
        .chain(&policy.filesystem.executable)
        .chain(&policy.filesystem.read_write)
    {
        for ancestor in path.ancestors().skip(1) {
            let _ = ancestors.insert(ancestor.to_string_lossy().into_owned());
        }
    }
    if !ancestors.is_empty() {
        sbpl.push_str("(allow file-read-metadata");
        for dir in &ancestors {
            let escaped = sbpl_escape(dir)?;
            let _ = write!(sbpl, " (literal {escaped})");
        }
        sbpl.push_str(")\n");
    }

    // Read-only paths.
    if !policy.filesystem.read_only.is_empty() {
        sbpl.push_str("(allow file-read*");
        for path in &policy.filesystem.read_only {
            let escaped = sbpl_escape(&path.to_string_lossy())?;
            let _ = write!(sbpl, " (subpath {escaped})");
        }
        sbpl.push_str(")\n");
    }

    // Executable paths (read + mmap executable + scoped process-exec).
    if !policy.filesystem.executable.is_empty() {
        sbpl.push_str("(allow file-read* file-map-executable process-exec");
        for path in &policy.filesystem.executable {
            let escaped = sbpl_escape(&path.to_string_lossy())?;
            let _ = write!(sbpl, " (subpath {escaped})");
        }
        sbpl.push_str(")\n");
    }

    // Private read-write staging paths (including executing staged build tools).
    if !policy.filesystem.read_write.is_empty() {
        sbpl.push_str("(allow file-read* file-write* file-map-executable process-exec");
        for path in &policy.filesystem.read_write {
            let escaped = sbpl_escape(&path.to_string_lossy())?;
            let _ = write!(sbpl, " (subpath {escaped})");
        }
        sbpl.push_str(")\n");
    }

    // Network policy.
    match policy.network {
        NetworkPolicy::Deny => {}
        NetworkPolicy::IsolatedLoopback => {
            return Err(SandboxError::MissingControl(Control::NoAmbientIpc));
        }
        NetworkPolicy::HostLoopback => {
            sbpl.push_str(
                "(allow network* (local ip \"localhost:*\") (remote ip \"localhost:*\"))\n",
            );
        }
        NetworkPolicy::Allow => {
            sbpl.push_str("(allow network*)\n");
        }
    }

    // IPC policy.
    match &policy.ipc {
        IpcPolicy::Deny => {
            return Err(SandboxError::MissingControl(Control::NoAmbientIpc));
        }
        IpcPolicy::OsMinimum => {
            sbpl.push_str("(allow mach-lookup (global-name \"com.apple.system.logger\"))\n");
        }
        IpcPolicy::AllowNamed(names) => {
            sbpl.push_str("(allow mach-lookup (global-name \"com.apple.system.logger\")");
            for name in names {
                let escaped = sbpl_escape(name)?;
                let _ = write!(sbpl, " (global-name {escaped})");
            }
            sbpl.push_str(")\n");
        }
    }

    Ok(sbpl)
}

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn sandbox_init(profile: *const c_char, flags: u64, errorbuf: *mut *mut c_char) -> c_int;
    fn sandbox_free_error(errorbuf: *mut c_char);
    fn clonefile(src: *const c_char, dst: *const c_char, flags: u32) -> c_int;
}

#[cfg(unix)]
unsafe extern "C" {
    fn setpgid(pid: c_int, pgid: c_int) -> c_int;
    fn kill(pid: c_int, sig: c_int) -> c_int;
}

#[cfg(target_os = "linux")]
unsafe extern "C" {
    fn unshare(flags: c_int) -> c_int;
    fn mount(
        source: *const c_char,
        target: *const c_char,
        filesystemtype: *const c_char,
        mountflags: std::ffi::c_ulong,
        data: *const std::ffi::c_void,
    ) -> c_int;
    fn umount2(target: *const c_char, flags: c_int) -> c_int;
    fn chdir(path: *const c_char) -> c_int;
    fn syscall(num: std::ffi::c_long, ...) -> std::ffi::c_long;
    fn sethostname(name: *const c_char, len: usize) -> c_int;
    fn prctl(
        option: c_int,
        arg2: std::ffi::c_ulong,
        arg3: std::ffi::c_ulong,
        arg4: std::ffi::c_ulong,
        arg5: std::ffi::c_ulong,
    ) -> c_int;
    fn getuid() -> u32;
    fn getgid() -> u32;
    fn getpid() -> c_int;
    fn getppid() -> c_int;
    fn unlinkat(dirfd: c_int, pathname: *const c_char, flags: c_int) -> c_int;
    fn pipe2(fds: *mut c_int, flags: c_int) -> c_int;
    fn read(fd: c_int, buf: *mut std::ffi::c_void, count: usize) -> isize;
}

#[cfg(target_os = "linux")]
const CLONE_NEWPID: c_int = 0x2000_0000;
#[cfg(target_os = "linux")]
const CLONE_NEWNS: c_int = 0x0002_0000;
#[cfg(target_os = "linux")]
const CLONE_NEWUTS: c_int = 0x0400_0000;
#[cfg(target_os = "linux")]
const CLONE_NEWIPC: c_int = 0x0800_0000;
#[cfg(target_os = "linux")]
const CLONE_NEWUSER: c_int = 0x1000_0000;
#[cfg(target_os = "linux")]
const CLONE_NEWNET: c_int = 0x4000_0000;
#[cfg(target_os = "linux")]
const MS_RDONLY: std::ffi::c_ulong = 0x0001;
#[cfg(target_os = "linux")]
const MS_NOSUID: std::ffi::c_ulong = 0x0002;
#[cfg(target_os = "linux")]
const MS_NODEV: std::ffi::c_ulong = 0x0004;
#[cfg(target_os = "linux")]
const MS_NOEXEC: std::ffi::c_ulong = 0x0008;
#[cfg(target_os = "linux")]
const MS_REMOUNT: std::ffi::c_ulong = 0x0020;
#[cfg(target_os = "linux")]
const MS_NOATIME: std::ffi::c_ulong = 0x0400;
#[cfg(target_os = "linux")]
const MS_NODIRATIME: std::ffi::c_ulong = 0x0800;
#[cfg(target_os = "linux")]
const MS_BIND: std::ffi::c_ulong = 0x1000;
#[cfg(target_os = "linux")]
const MS_REC: std::ffi::c_ulong = 0x4000;
#[cfg(target_os = "linux")]
const MS_PRIVATE: std::ffi::c_ulong = 0x0004_0000;
#[cfg(target_os = "linux")]
const MS_RELATIME: std::ffi::c_ulong = 0x0020_0000;
#[cfg(target_os = "linux")]
const ST_RELATIME: std::ffi::c_ulong = 0x1000;
#[cfg(target_os = "linux")]
const MNT_DETACH: c_int = 2;
#[cfg(target_os = "linux")]
const LINUX_PROCFS_MOUNT_FLAGS: std::ffi::c_ulong = MS_NOSUID | MS_NODEV | MS_NOEXEC;

#[cfg(target_os = "linux")]
#[repr(C)]
struct LinuxStatvfs {
    f_bsize: std::ffi::c_ulong,
    f_frsize: std::ffi::c_ulong,
    f_blocks: u64,
    f_bfree: u64,
    f_bavail: u64,
    f_files: u64,
    f_ffree: u64,
    f_favail: u64,
    f_fsid: std::ffi::c_ulong,
    f_flag: std::ffi::c_ulong,
    f_namemax: std::ffi::c_ulong,
    _spare: [c_int; 6],
}

#[cfg(target_os = "linux")]
unsafe extern "C" {
    fn statvfs(path: *const c_char, buf: *mut LinuxStatvfs) -> c_int;
}
#[cfg(all(target_os = "linux", target_arch = "aarch64"))]
const SYS_PIVOT_ROOT: std::ffi::c_long = 41;
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
const SYS_PIVOT_ROOT: std::ffi::c_long = 155;
#[cfg(target_os = "linux")]
const SYS_CLOSE_RANGE: std::ffi::c_long = 436;
#[cfg(target_os = "linux")]
const SYS_MOUNT_SETATTR: std::ffi::c_long = 442;
#[cfg(target_os = "linux")]
const AT_FDCWD: c_int = -100;
#[cfg(target_os = "linux")]
const AT_SYMLINK_NOFOLLOW: c_int = 0x100;
#[cfg(target_os = "linux")]
const AT_REMOVEDIR: c_int = 0x200;
#[cfg(target_os = "linux")]
const AT_RECURSIVE: c_int = 0x8000;
#[cfg(target_os = "linux")]
const MOUNT_ATTR_RDONLY: u64 = 0x0000_0001;
#[cfg(target_os = "linux")]
const MOUNT_ATTR_NOSUID: u64 = 0x0000_0002;
#[cfg(target_os = "linux")]
const MOUNT_ATTR_NODEV: u64 = 0x0000_0004;
#[cfg(target_os = "linux")]
const ENOSYS: c_int = 38;
#[cfg(all(target_os = "linux", target_arch = "aarch64"))]
const SYS_CAPSET: std::ffi::c_long = 91;
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
const SYS_CAPSET: std::ffi::c_long = 126;
#[cfg(target_os = "linux")]
const PR_SET_PDEATHSIG: c_int = 1;
#[cfg(target_os = "linux")]
const PR_SET_NO_NEW_PRIVS: c_int = 38;
#[cfg(target_os = "linux")]
const SIGKILL: std::ffi::c_ulong = 9;
#[cfg(target_os = "linux")]
const O_CLOEXEC: c_int = 0x80000;
#[cfg(target_os = "linux")]
const O_NONBLOCK: c_int = 0x800;
#[cfg(target_os = "linux")]
const EAGAIN: c_int = 11;
#[cfg(target_os = "linux")]
const LINUX_CAPABILITY_VERSION_3: u32 = 0x2008_0522;

#[cfg(target_os = "linux")]
fn arm_pdeathsig_sigkill() -> Result<(), SandboxError> {
    // Ensure the process dies with SIGKILL if its parent disappears.
    // SAFETY: prctl(PR_SET_PDEATHSIG, SIGKILL) is a standard Linux syscall.
    if unsafe { prctl(PR_SET_PDEATHSIG, SIGKILL, 0, 0, 0) } < 0 {
        return Err(SandboxError::Io(format!(
            "prctl PR_SET_PDEATHSIG failed: {}",
            io::Error::last_os_error()
        )));
    }
    Ok(())
}

#[cfg(target_os = "linux")]
#[repr(C)]
struct CapUserHeader {
    version: u32,
    pid: c_int,
}

#[cfg(target_os = "linux")]
#[repr(C)]
struct CapUserData {
    effective: u32,
    permitted: u32,
    inheritable: u32,
}

#[cfg(target_os = "linux")]
fn drop_all_linux_capabilities() -> Result<(), SandboxError> {
    // Set PR_SET_NO_NEW_PRIVS and clear effective/permitted/inheritable caps so
    // the sandboxed child cannot remount read-only inputs RW with CAP_SYS_ADMIN.
    // SAFETY: prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) is a standard Linux syscall.
    if unsafe { prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) } != 0 {
        return Err(SandboxError::Io(format!(
            "prctl PR_SET_NO_NEW_PRIVS failed: {}",
            io::Error::last_os_error()
        )));
    }
    let header = CapUserHeader {
        version: LINUX_CAPABILITY_VERSION_3,
        pid: 0,
    };
    let data = [
        CapUserData {
            effective: 0,
            permitted: 0,
            inheritable: 0,
        },
        CapUserData {
            effective: 0,
            permitted: 0,
            inheritable: 0,
        },
    ];
    // SAFETY: capset with valid v3 header and 2-element zeroed CapUserData array.
    if unsafe { syscall(SYS_CAPSET, &raw const header, data.as_ptr()) } != 0 {
        return Err(SandboxError::Io(format!(
            "capset drop failed: {}",
            io::Error::last_os_error()
        )));
    }
    Ok(())
}

#[cfg(target_os = "linux")]
#[repr(C)]
struct MountAttr {
    attr_set: u64,
    attr_clr: u64,
    propagation: u64,
    userns_fd: u64,
}

#[cfg(any(target_os = "linux", test))]
fn unescape_mountinfo_field(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        let decoded = if bytes[index] == b'\\'
            && index + 3 < bytes.len()
            && bytes[index + 1..=index + 3]
                .iter()
                .all(|byte| (b'0'..=b'7').contains(byte))
        {
            let value = u32::from(bytes[index + 1] - b'0') * 64
                + u32::from(bytes[index + 2] - b'0') * 8
                + u32::from(bytes[index + 3] - b'0');
            u8::try_from(value).ok()
        } else {
            None
        };
        if let Some(byte) = decoded {
            out.push(byte);
            index += 4;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(any(target_os = "linux", test))]
fn mountinfo_paths_under(dst: &Path, mountinfo: &str) -> Vec<PathBuf> {
    let mut paths: Vec<PathBuf> = mountinfo
        .lines()
        .filter_map(|line| {
            let field = line.split_whitespace().nth(4)?;
            let mountpoint = PathBuf::from(unescape_mountinfo_field(field));
            if mountpoint == dst || mountpoint.starts_with(dst) {
                Some(mountpoint)
            } else {
                None
            }
        })
        .collect();
    paths.sort_by(|left, right| {
        right
            .components()
            .count()
            .cmp(&left.components().count())
            .then_with(|| right.cmp(left))
    });
    paths.dedup();
    paths
}

#[cfg(target_os = "linux")]
fn remount_bind_readonly(dst: &Path) -> Result<(), SandboxError> {
    let c_dst = CString::new(dst.as_os_str().as_encoded_bytes())
        .map_err(|err| SandboxError::InvalidPolicy(format!("NUL byte in mount path: {err}")))?;
    // Preserve locked parent-namespace mount flags so unprivileged MS_REMOUNT succeeds.
    // SAFETY: LinuxStatvfs is a plain C struct; zeroed before statvfs populates it.
    let mut svfs: LinuxStatvfs = unsafe { std::mem::zeroed() };
    // SAFETY: c_dst is NUL-terminated and svfs is a valid out pointer.
    let preserved = if unsafe { statvfs(c_dst.as_ptr(), &raw mut svfs) } == 0 {
        let mut flags =
            svfs.f_flag & (MS_NOSUID | MS_NODEV | MS_NOEXEC | MS_NOATIME | MS_NODIRATIME);
        if svfs.f_flag & ST_RELATIME != 0 {
            flags |= MS_RELATIME;
        }
        flags
    } else {
        0
    };
    // SAFETY: remount an existing bind mount read-only while preserving locked flags.
    if unsafe {
        mount(
            std::ptr::null(),
            c_dst.as_ptr(),
            std::ptr::null(),
            MS_BIND | MS_REMOUNT | MS_RDONLY | MS_NOSUID | MS_NODEV | preserved,
            std::ptr::null(),
        )
    } != 0
    {
        return Err(SandboxError::Io(format!(
            "readonly remount {} failed: {}",
            dst.display(),
            io::Error::last_os_error()
        )));
    }
    Ok(())
}

/// Remount every mount at or below `dst` read-only using `/proc/self/mountinfo`
/// when `mount_setattr` is unavailable.
#[cfg(target_os = "linux")]
fn remount_submounts_readonly(dst: &Path) -> Result<(), SandboxError> {
    let data = fs::read("/proc/self/mountinfo")
        .map_err(|err| SandboxError::Io(format!("read /proc/self/mountinfo failed: {err}")))?;
    let text = String::from_utf8_lossy(&data);
    for mountpoint in mountinfo_paths_under(dst, &text) {
        remount_bind_readonly(&mountpoint)?;
    }
    Ok(())
}

/// Apply read-only + nosuid + nodev recursively to a bind mount and every
/// submount beneath it, falling back to per-mount remounts on kernels without
/// `mount_setattr`.
#[cfg(target_os = "linux")]
fn apply_readonly_recursive(dst: &Path) -> Result<(), SandboxError> {
    let c_dst = CString::new(dst.as_os_str().as_encoded_bytes())
        .map_err(|err| SandboxError::InvalidPolicy(format!("NUL byte in mount path: {err}")))?;
    let attr = MountAttr {
        attr_set: MOUNT_ATTR_RDONLY | MOUNT_ATTR_NOSUID | MOUNT_ATTR_NODEV,
        attr_clr: 0,
        propagation: 0,
        userns_fd: 0,
    };
    // SAFETY: mount_setattr with a valid NUL-terminated path and MountAttr struct.
    let rc = unsafe {
        syscall(
            SYS_MOUNT_SETATTR,
            AT_FDCWD,
            c_dst.as_ptr(),
            AT_RECURSIVE | AT_SYMLINK_NOFOLLOW,
            &raw const attr,
            std::mem::size_of::<MountAttr>(),
        )
    };
    if rc == 0 {
        return Ok(());
    }
    let err = io::Error::last_os_error();
    if err.raw_os_error() == Some(ENOSYS) {
        return remount_submounts_readonly(dst);
    }
    Err(SandboxError::Io(format!(
        "mount_setattr read-only {} failed: {err}",
        dst.display()
    )))
}

#[cfg(target_os = "linux")]
fn mirror_bind_to(src: &Path, dst: &Path, readonly: bool) -> Result<(), SandboxError> {
    if !src.exists() {
        return Err(SandboxError::Io(format!(
            "mirror bind source {} does not exist",
            src.display()
        )));
    }
    if src.is_dir() {
        fs::create_dir_all(dst)
            .map_err(|err| SandboxError::Io(format!("mkdir {} failed: {err}", dst.display())))?;
    } else {
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent).map_err(|err| {
                SandboxError::Io(format!("mkdir {} failed: {err}", parent.display()))
            })?;
        }
        let _ = fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(dst)
            .map_err(|err| SandboxError::Io(format!("touch {} failed: {err}", dst.display())))?;
    }
    bind_mount_rw(src, dst)?;
    if readonly {
        apply_readonly_recursive(dst)?;
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn mirror_bind(src: &Path, newroot: &Path, readonly: bool) -> Result<(), SandboxError> {
    let rel = src.strip_prefix("/").unwrap_or(src);
    mirror_bind_to(src, &newroot.join(rel), readonly)
}

#[cfg(target_os = "linux")]
fn bind_mount_regular_file(src: &Path, dst: &Path) -> Result<(), SandboxError> {
    let c_src = CString::new(src.as_os_str().as_encoded_bytes())
        .map_err(|err| SandboxError::InvalidPolicy(format!("NUL byte in src path: {err}")))?;
    let c_dst = CString::new(dst.as_os_str().as_encoded_bytes())
        .map_err(|err| SandboxError::InvalidPolicy(format!("NUL byte in dst path: {err}")))?;
    // SAFETY: bind-mount the canonical regular-file inode onto the staged
    // regular-file placeholder; Linux resolves symlinks in the source path.
    if unsafe {
        mount(
            c_src.as_ptr(),
            c_dst.as_ptr(),
            std::ptr::null(),
            MS_BIND,
            std::ptr::null(),
        )
    } != 0
    {
        return Err(SandboxError::Io(format!(
            "bind mount file {} -> {} failed: {}",
            src.display(),
            dst.display(),
            io::Error::last_os_error()
        )));
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn bind_requested_file_readonly(
    newroot: &Path,
    requested: &Path,
    canonical: &Path,
) -> Result<(), SandboxError> {
    let rel = requested.strip_prefix("/").map_err(|_| {
        SandboxError::InvalidPolicy(format!(
            "requested grant {} is not absolute",
            requested.display()
        ))
    })?;
    if rel
        .components()
        .any(|component| !matches!(component, std::path::Component::Normal(_)))
    {
        return Err(SandboxError::InvalidPolicy(format!(
            "requested grant {} is not a normalized path",
            requested.display()
        )));
    }
    let dst = newroot.join(rel);
    let parent = dst.parent().ok_or_else(|| {
        SandboxError::InvalidPolicy(format!(
            "requested grant {} has no parent directory",
            requested.display()
        ))
    })?;
    match fs::symlink_metadata(&dst) {
        Ok(metadata) if metadata.file_type().is_symlink() => {
            if fs::canonicalize(&dst).is_ok_and(|resolved| resolved.starts_with(newroot)) {
                // An earlier directory grant already exposes a resolving
                // symlink at the requested path inside the staged root.
                return Ok(());
            }
            fs::remove_file(&dst).map_err(|err| {
                SandboxError::Io(format!("remove {} failed: {err}", dst.display()))
            })?;
            create_regular_placeholder(newroot, &dst)?;
        }
        Ok(_) => {}
        Err(err) if err.kind() == io::ErrorKind::NotFound => {
            create_regular_placeholder(newroot, &dst)?;
        }
        Err(err) => {
            return Err(SandboxError::Io(format!(
                "stat {} failed: {err}",
                dst.display()
            )));
        }
    }
    let resolved_parent = fs::canonicalize(parent).map_err(|err| {
        SandboxError::Io(format!("canonicalize {} failed: {err}", parent.display()))
    })?;
    if !resolved_parent.starts_with(newroot) {
        return Err(SandboxError::InvalidPolicy(format!(
            "requested grant {} escapes staged root through a symlink",
            requested.display()
        )));
    }
    bind_mount_regular_file(canonical, &dst)?;
    apply_readonly_recursive(&dst)
}

#[cfg(target_os = "linux")]
fn create_regular_placeholder(newroot: &Path, dst: &Path) -> Result<(), SandboxError> {
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| SandboxError::Io(format!("mkdir {} failed: {err}", parent.display())))?;
        let resolved_parent = fs::canonicalize(parent).map_err(|err| {
            SandboxError::Io(format!("canonicalize {} failed: {err}", parent.display()))
        })?;
        if !resolved_parent.starts_with(newroot) {
            return Err(SandboxError::InvalidPolicy(format!(
                "requested grant {} escapes staged root through a symlink",
                dst.display()
            )));
        }
    }
    let _ = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(dst)
        .map_err(|err| SandboxError::Io(format!("touch {} failed: {err}", dst.display())))?;
    Ok(())
}

/// Derive the parent work directory for the private pivot-root staging dir.
///
/// The staging directory is a sibling of the first read-write grant (`out_dir`)
/// inside its parent work root so staging never pollutes the captured output
/// tree.
#[cfg(any(target_os = "linux", test))]
fn pivot_staging_parent(policy: &SandboxPolicy) -> Result<PathBuf, SandboxError> {
    let Some(out_dir) = policy.filesystem.read_write.first() else {
        return Err(SandboxError::InvalidPolicy(
            "LinuxNamespaces requires at least one read_write root for pivot_root".to_owned(),
        ));
    };
    let Some(parent) = out_dir.parent() else {
        return Err(SandboxError::InvalidPolicy(format!(
            "read_write root {} must have a parent work directory for pivot_root",
            out_dir.display()
        )));
    };
    Ok(parent.to_path_buf())
}

#[cfg(any(target_os = "linux", test))]
fn staging_nonce() -> u64 {
    use std::io::Read as _;
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let mut bytes = [0u8; 8];
    if let Ok(mut file) = fs::File::open("/dev/urandom")
        && file.read_exact(&mut bytes).is_ok()
    {
        return u64::from_ne_bytes(bytes);
    }
    let sequence = COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |duration| {
            u64::try_from(duration.as_nanos()).unwrap_or(u64::MAX)
        });
    nanos ^ sequence.wrapping_mul(0x9e37_79b9_7f4a_7c15) ^ u64::from(std::process::id())
}

#[cfg(any(target_os = "macos", target_os = "linux", test))]
fn parse_virtual_work_root(raw: &str) -> Result<Option<PathBuf>, SandboxError> {
    if raw.is_empty() {
        return Ok(None);
    }
    if raw.contains('\0') {
        return Err(SandboxError::InvalidPolicy(
            "virtual_work_root contains NUL byte".to_owned(),
        ));
    }
    let path = Path::new(raw);
    if !path.is_absolute() {
        return Err(SandboxError::InvalidPolicy(format!(
            "virtual_work_root must be absolute: {raw}"
        )));
    }
    let mut has_normal = false;
    for component in path.components() {
        match component {
            std::path::Component::RootDir => {}
            std::path::Component::Normal(_) => has_normal = true,
            _ => {
                return Err(SandboxError::InvalidPolicy(format!(
                    "virtual_work_root must be normalized: {raw}"
                )));
            }
        }
    }
    if !has_normal {
        return Err(SandboxError::InvalidPolicy(
            "virtual_work_root must not be root".to_owned(),
        ));
    }
    Ok(Some(path.to_path_buf()))
}

#[cfg(any(target_os = "linux", test))]
fn virtual_work_root_host(policy: &SandboxPolicy) -> Result<PathBuf, SandboxError> {
    let Some(first) = policy.filesystem.read_write.first() else {
        return Err(SandboxError::InvalidPolicy(
            "virtual_work_root requires at least one read_write root".to_owned(),
        ));
    };
    let mut common: Vec<std::ffi::OsString> = first
        .components()
        .map(|component| component.as_os_str().to_os_string())
        .collect();
    for path in &policy.filesystem.read_write[1..] {
        let components: Vec<std::ffi::OsString> = path
            .components()
            .map(|component| component.as_os_str().to_os_string())
            .collect();
        let mut len = common.len().min(components.len());
        for i in 0..len {
            if common[i] != components[i] {
                len = i;
                break;
            }
        }
        common.truncate(len);
    }
    if common.len() <= 1 {
        return Err(SandboxError::InvalidPolicy(
            "virtual_work_root requires a dedicated work root below /".to_owned(),
        ));
    }
    let mut root = PathBuf::new();
    for part in common {
        root.push(part);
    }
    Ok(root)
}

#[cfg(any(target_os = "linux", test))]
fn virtual_runtime_path(host_root: &Path, virtual_root: &Path, path: &Path) -> PathBuf {
    path.strip_prefix(host_root)
        .map_or_else(|_| path.to_path_buf(), |rel| virtual_root.join(rel))
}

#[cfg(any(target_os = "linux", test))]
fn virtual_staged_path(
    newroot: &Path,
    host_root: &Path,
    virtual_root: &Path,
    path: &Path,
) -> PathBuf {
    let rel_virtual = virtual_root.strip_prefix("/").unwrap_or(virtual_root);
    match path.strip_prefix(host_root) {
        Ok(rel) if rel.as_os_str().is_empty() => newroot.join(rel_virtual),
        Ok(rel) => newroot.join(rel_virtual).join(rel),
        Err(_) => newroot.join(path.strip_prefix("/").unwrap_or(path)),
    }
}

#[cfg(any(target_os = "linux", test))]
fn virtualize_env_value(host_root: &Path, virtual_root: &Path, value: &str) -> String {
    let host = host_root.to_string_lossy();
    let virtual_text = virtual_root.to_string_lossy();
    if value == host.as_ref() {
        return virtual_text.into_owned();
    }
    let host_prefix = if host.ends_with('/') {
        host.into_owned()
    } else {
        format!("{host}/")
    };
    value
        .strip_prefix(&host_prefix)
        .map_or_else(|| value.to_owned(), |rest| format!("{virtual_text}/{rest}"))
}

#[cfg(any(target_os = "linux", test))]
fn staged_grant_destination(
    newroot: &Path,
    host_work_root: Option<&Path>,
    virtual_root: Option<&Path>,
    path: &Path,
) -> Result<PathBuf, SandboxError> {
    if let (Some(host_root), Some(virtual_root)) = (host_work_root, virtual_root) {
        if path.starts_with(host_root) {
            return Ok(virtual_staged_path(newroot, host_root, virtual_root, path));
        }
        if path.starts_with(virtual_root) {
            return Err(SandboxError::InvalidPolicy(format!(
                "grant {} collides with virtual_work_root {}",
                path.display(),
                virtual_root.display()
            )));
        }
    }
    Ok(newroot.join(path.strip_prefix("/").unwrap_or(path)))
}

#[cfg(all(unix, any(target_os = "linux", test)))]
fn create_private_dir(path: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    let _ = builder.mode(0o700);
    builder.create(path)
}

#[cfg(all(not(unix), any(target_os = "linux", test)))]
fn create_private_dir(path: &Path) -> io::Result<()> {
    fs::DirBuilder::new().create(path)
}

/// Create a unique, private `.isomer-newroot-<pid>-<nonce>` staging directory
/// with exclusive `mkdir(2)` semantics (never following an existing symlink).
#[cfg(any(target_os = "linux", test))]
fn create_pivot_staging_root(policy: &SandboxPolicy) -> Result<PathBuf, SandboxError> {
    let parent = pivot_staging_parent(policy)?;
    let pid = std::process::id();
    for _ in 0..32 {
        let nonce = staging_nonce();
        let candidate = parent.join(format!(".isomer-newroot-{pid}-{nonce:016x}"));
        match create_private_dir(&candidate) {
            Ok(()) => return Ok(candidate),
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {}
            Err(err) => {
                return Err(SandboxError::Io(format!(
                    "mkdir {} failed: {err}",
                    candidate.display()
                )));
            }
        }
    }
    Err(SandboxError::Io(format!(
        "could not create a unique staging directory in {}",
        parent.display()
    )))
}

#[cfg(target_os = "linux")]
fn procfs_mount_point(newroot: &Path) -> PathBuf {
    newroot.join("proc")
}

#[cfg(target_os = "linux")]
fn mount_isolated_proc(newroot: &Path) -> Result<(), SandboxError> {
    let target = procfs_mount_point(newroot);
    fs::create_dir_all(&target)
        .map_err(|err| SandboxError::Io(format!("mkdir {} failed: {err}", target.display())))?;
    let c_target = CString::new(target.as_os_str().as_encoded_bytes())
        .map_err(|err| SandboxError::InvalidPolicy(format!("NUL byte in procfs path: {err}")))?;
    let source = c"proc";
    let fs_type = c"proc";
    // SAFETY: mount a fresh procfs in the PID namespace's isolated mount
    // namespace; flags deny setuid, device, and executable entries.
    if unsafe {
        mount(
            source.as_ptr(),
            c_target.as_ptr(),
            fs_type.as_ptr(),
            LINUX_PROCFS_MOUNT_FLAGS,
            std::ptr::null(),
        )
    } != 0
    {
        return Err(SandboxError::Io(format!(
            "mount procfs at {} failed: {}",
            target.display(),
            io::Error::last_os_error()
        )));
    }
    Ok(())
}

#[cfg(any(target_os = "linux", test))]
fn grant_covers_path(filesystem: &FilesystemPolicy, path: &Path) -> bool {
    filesystem
        .read_only
        .iter()
        .chain(&filesystem.executable)
        .chain(&filesystem.read_write)
        .any(|grant| path.starts_with(grant) || grant.starts_with(path))
}

/// Collect requested grant paths that resolve through symlinks to a regular
/// file inside the canonical grants, so the staged root can mirror the
/// requested path in addition to its canonical target.
#[cfg(any(target_os = "linux", test))]
fn collect_requested_file_grants(
    canonical_policy: &SandboxPolicy,
    requested_paths: &[PathBuf],
    program: Option<&Path>,
) -> Vec<(PathBuf, PathBuf)> {
    let mut overlays: Vec<(PathBuf, PathBuf)> = Vec::new();
    let mut consider = |requested: &Path| {
        if !requested.is_absolute()
            || requested.components().any(|component| {
                !matches!(
                    component,
                    std::path::Component::RootDir | std::path::Component::Normal(_)
                )
            })
        {
            return;
        }
        let Ok(canonical) = fs::canonicalize(requested) else {
            return;
        };
        if canonical == requested
            || !grant_covers_path(&canonical_policy.filesystem, &canonical)
            || !fs::metadata(&canonical).is_ok_and(|metadata| metadata.is_file())
        {
            return;
        }
        if overlays.iter().any(|(existing, _)| existing == requested) {
            return;
        }
        overlays.push((requested.to_path_buf(), canonical));
    };
    for path in requested_paths {
        consider(path);
    }
    if let Some(program) = program {
        consider(program);
    }
    overlays
}

#[cfg(target_os = "linux")]
fn requested_grant_paths(policy: &SandboxPolicy) -> Vec<PathBuf> {
    policy
        .filesystem
        .read_only
        .iter()
        .chain(&policy.filesystem.executable)
        .cloned()
        .collect()
}

/// Recreate host root-level usrmerge symlinks (`/bin`, `/lib`, `/lib64`) inside
/// the staged root when their canonical targets are covered by grants, so
/// dynamically linked ELF interpreters and `/bin/sh` resolve after `pivot_root`.
#[cfg(target_os = "linux")]
fn recreate_usrmerge_symlinks(newroot: &Path, policy: &SandboxPolicy) -> Result<(), SandboxError> {
    for name in ["bin", "lib", "lib64"] {
        let host = Path::new("/").join(name);
        let Ok(metadata) = fs::symlink_metadata(&host) else {
            continue;
        };
        if !metadata.file_type().is_symlink() {
            continue;
        }
        let Ok(link_target) = fs::read_link(&host) else {
            continue;
        };
        let Ok(resolved) = fs::canonicalize(&host) else {
            continue;
        };
        if !grant_covers_path(&policy.filesystem, &resolved) {
            continue;
        }
        let dst = newroot.join(name);
        if fs::symlink_metadata(&dst).is_ok() {
            continue;
        }
        std::os::unix::fs::symlink(&link_target, &dst).map_err(|err| {
            SandboxError::Io(format!(
                "recreate symlink {} -> {} failed: {err}",
                dst.display(),
                link_target.display()
            ))
        })?;
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn pivot_into_staged_root(policy: &SandboxPolicy, with_proc: bool) -> Result<(), SandboxError> {
    pivot_into_staged_root_with_overlays(policy, with_proc, &[])
}

#[cfg(target_os = "linux")]
fn pivot_into_staged_root_with_overlays(
    policy: &SandboxPolicy,
    with_proc: bool,
    requested_file_grants: &[(PathBuf, PathBuf)],
) -> Result<(), SandboxError> {
    let newroot = create_pivot_staging_root(policy)?;
    pivot_into_staged_root_at(policy, with_proc, &newroot, requested_file_grants)
}

#[cfg(target_os = "linux")]
fn pivot_into_staged_root_at(
    policy: &SandboxPolicy,
    with_proc: bool,
    newroot: &Path,
    requested_file_grants: &[(PathBuf, PathBuf)],
) -> Result<(), SandboxError> {
    let Some(parent) = newroot.parent() else {
        return Err(SandboxError::InvalidPolicy(format!(
            "staging root {} has no parent for cleanup",
            newroot.display()
        )));
    };
    let Some(staging_name) = newroot.file_name().and_then(|name| name.to_str()) else {
        return Err(SandboxError::InvalidPolicy(format!(
            "staging root {} has no UTF-8 basename",
            newroot.display()
        )));
    };
    let c_staging_name = CString::new(staging_name)
        .map_err(|err| SandboxError::InvalidPolicy(format!("NUL byte in staging name: {err}")))?;
    let parent_fd = fs::File::open(parent).map_err(|err| {
        SandboxError::Io(format!("open parent {} failed: {err}", parent.display()))
    })?;
    let cleanup_host_dir = || {
        // SAFETY: parent_fd is an open directory descriptor and c_staging_name is
        // a NUL-terminated single path component.
        let _ = unsafe { unlinkat(parent_fd.as_raw_fd(), c_staging_name.as_ptr(), AT_REMOVEDIR) };
    };
    let host_work_root: Option<PathBuf> = if policy.filesystem.virtual_work_root.is_some() {
        Some(virtual_work_root_host(policy)?)
    } else {
        None
    };
    let virtual_root: Option<&Path> = policy.filesystem.virtual_work_root.as_deref();

    let result = (|| -> Result<(), SandboxError> {
        let c_newroot = CString::new(newroot.as_os_str().as_encoded_bytes())
            .map_err(|err| SandboxError::InvalidPolicy(format!("NUL byte in newroot: {err}")))?;
        let fs_type = c"tmpfs";
        let src_name = c"isomer-root";
        // SAFETY: mount private tmpfs on newroot inside the isolated mount namespace.
        if unsafe {
            mount(
                src_name.as_ptr(),
                c_newroot.as_ptr(),
                fs_type.as_ptr(),
                0,
                std::ptr::null(),
            )
        } != 0
        {
            return Err(SandboxError::Io(format!(
                "mount tmpfs newroot failed: {}",
                io::Error::last_os_error()
            )));
        }
        for dev in ["/dev/null", "/dev/zero", "/dev/urandom", "/dev/random"] {
            mirror_bind(Path::new(dev), newroot, false)?;
        }
        for path in policy
            .filesystem
            .read_only
            .iter()
            .chain(&policy.filesystem.executable)
        {
            let dst =
                staged_grant_destination(newroot, host_work_root.as_deref(), virtual_root, path)?;
            mirror_bind_to(path, &dst, true)?;
        }
        for path in &policy.filesystem.read_write {
            let dst =
                staged_grant_destination(newroot, host_work_root.as_deref(), virtual_root, path)?;
            mirror_bind_to(path, &dst, false)?;
        }
        recreate_usrmerge_symlinks(newroot, policy)?;
        for (requested, canonical) in requested_file_grants {
            if requested == canonical
                || !fs::metadata(canonical).is_ok_and(|metadata| metadata.is_file())
            {
                continue;
            }
            if let (Some(host_root), Some(vroot)) = (host_work_root.as_deref(), virtual_root) {
                if requested.starts_with(host_root) {
                    // The virtual work root mirror already exposes this path.
                    continue;
                }
                if requested.starts_with(vroot) {
                    return Err(SandboxError::InvalidPolicy(format!(
                        "requested grant {} collides with virtual_work_root {}",
                        requested.display(),
                        vroot.display()
                    )));
                }
            }
            bind_requested_file_readonly(newroot, requested, canonical)?;
        }
        if with_proc {
            mount_isolated_proc(newroot)?;
        }
        let oldroot = newroot.join(".old-root");
        fs::create_dir_all(&oldroot)
            .map_err(|err| SandboxError::Io(format!("create oldroot failed: {err}")))?;
        let c_oldroot = CString::new(oldroot.as_os_str().as_encoded_bytes())
            .map_err(|err| SandboxError::InvalidPolicy(format!("NUL byte in oldroot: {err}")))?;
        // SAFETY: pivot_root(newroot, oldroot) swaps rootfs inside isolated mount ns.
        if unsafe { syscall(SYS_PIVOT_ROOT, c_newroot.as_ptr(), c_oldroot.as_ptr()) } != 0 {
            return Err(SandboxError::Io(format!(
                "pivot_root failed: {}",
                io::Error::last_os_error()
            )));
        }
        let slash = c"/";
        // SAFETY: chdir("/") enters the new rootfs before detaching oldroot.
        if unsafe { chdir(slash.as_ptr()) } != 0 {
            return Err(SandboxError::Io(format!(
                "chdir / after pivot_root failed: {}",
                io::Error::last_os_error()
            )));
        }
        let mounted_old = c"/.old-root";
        // SAFETY: detach old rootfs so undeclared host paths are completely unreachable.
        if unsafe { umount2(mounted_old.as_ptr(), MNT_DETACH) } != 0 {
            return Err(SandboxError::Io(format!(
                "umount2 /.old-root failed: {}",
                io::Error::last_os_error()
            )));
        }
        let _ = fs::remove_dir("/.old-root");
        Ok(())
    })();

    cleanup_host_dir();
    if result.is_err() {
        let c_newroot = CString::new(newroot.as_os_str().as_encoded_bytes());
        if let Ok(c_newroot) = c_newroot {
            // SAFETY: best-effort unmount of a tmpfs mounted on newroot.
            let _ = unsafe { umount2(c_newroot.as_ptr(), MNT_DETACH) };
        }
        let _ = fs::remove_dir(newroot);
    }
    result
}

/// Create the rootless Linux namespaces, identity mapping, hostname, and
/// private mount propagation in the current single-threaded process.
#[cfg(target_os = "linux")]
fn unshare_linux_namespaces(policy: &SandboxPolicy) -> Result<(), SandboxError> {
    let _ = probe(ProfileKind::LinuxNamespaces, policy)?;
    // SAFETY: getuid/getgid are always safe to call.
    let orig_uid = unsafe { getuid() };
    // SAFETY: getgid is always safe to call.
    let orig_gid = unsafe { getgid() };

    let mut flags = CLONE_NEWUSER | CLONE_NEWNS | CLONE_NEWUTS;
    if matches!(
        policy.network,
        NetworkPolicy::Deny | NetworkPolicy::IsolatedLoopback
    ) {
        flags |= CLONE_NEWNET;
    }
    if matches!(policy.ipc, IpcPolicy::Deny | IpcPolicy::OsMinimum) {
        flags |= CLONE_NEWIPC;
    }

    // Require CLONE_NEWUSER unconditionally (never drop user-namespace isolation).
    // SAFETY: unshare with valid CLONE_NEW* flags.
    if unsafe { unshare(flags) } != 0 {
        return Err(SandboxError::Io(format!(
            "unshare failed: {}",
            io::Error::last_os_error()
        )));
    }

    // Map current user to uid/gid 0 inside the new user namespace.
    let _ = fs::write("/proc/self/setgroups", "deny\n");
    fs::write("/proc/self/uid_map", format!("0 {orig_uid} 1\n"))
        .map_err(|err| SandboxError::Io(format!("uid_map failed: {err}")))?;
    fs::write("/proc/self/gid_map", format!("0 {orig_gid} 1\n"))
        .map_err(|err| SandboxError::Io(format!("gid_map failed: {err}")))?;

    let host = c"localhost";
    // SAFETY: host is a static NUL-terminated string of length 9.
    let _ = unsafe { sethostname(host.as_ptr(), 9) };

    // Make mount propagation private so mounts never leak to the host namespace.
    let root = c"/";
    // SAFETY: private remount of "/" with valid static C string.
    if unsafe {
        mount(
            std::ptr::null(),
            root.as_ptr(),
            std::ptr::null(),
            MS_REC | MS_PRIVATE,
            std::ptr::null(),
        )
    } != 0
    {
        return Err(SandboxError::Io(format!(
            "mount MS_PRIVATE / failed: {}",
            io::Error::last_os_error()
        )));
    }

    // Ensure child dies with SIGKILL if parent disappears (re-armed after fork).
    arm_pdeathsig_sigkill()?;
    Ok(())
}

/// Apply rootless Linux namespaces (User + Mount + UTS + optional Net/IPC),
/// read-only bind mounts, and optional `virtual_work_root` to the current
/// single-threaded helper process before `exec`.
///
/// This entry point has no PID namespace, so it cannot mount a procfs owned by
/// its user namespace; the CLONE_NEWPID launcher mounts a fresh `/proc` in the
/// PID-1 child instead.
///
/// # Errors
/// Returns `SandboxError` if `probe`, `unshare`, UID/GID mapping, or `mount` fails.
#[cfg(target_os = "linux")]
pub fn apply_linux_namespaces_current_process(policy: &SandboxPolicy) -> Result<(), SandboxError> {
    let requested = requested_grant_paths(policy);
    let canonical = canonicalize_policy(policy)?;
    let overlays = collect_requested_file_grants(&canonical, &requested, None);
    apply_linux_namespaces_current_process_with_overlays(&canonical, &overlays)
}

#[cfg(target_os = "linux")]
fn apply_linux_namespaces_current_process_with_overlays(
    canonical: &SandboxPolicy,
    overlays: &[(PathBuf, PathBuf)],
) -> Result<(), SandboxError> {
    unshare_linux_namespaces(canonical)?;
    // Pivot into a private tmpfs rootfs containing only declared grants so
    // undeclared host paths are completely unreachable.
    pivot_into_staged_root_with_overlays(canonical, false, overlays)?;
    Ok(())
}

#[cfg(target_os = "linux")]
fn bind_mount_rw(src: &Path, dst: &Path) -> Result<(), SandboxError> {
    let c_src = CString::new(src.as_os_str().as_encoded_bytes())
        .map_err(|err| SandboxError::InvalidPolicy(format!("NUL byte in src path: {err}")))?;
    let c_dst = CString::new(dst.as_os_str().as_encoded_bytes())
        .map_err(|err| SandboxError::InvalidPolicy(format!("NUL byte in dst path: {err}")))?;
    // SAFETY: bind mount src onto existing dst directory.
    if unsafe {
        mount(
            c_src.as_ptr(),
            c_dst.as_ptr(),
            std::ptr::null(),
            MS_BIND | MS_REC,
            std::ptr::null(),
        )
    } != 0
    {
        return Err(SandboxError::Io(format!(
            "bind mount {} -> {} failed: {}",
            src.display(),
            dst.display(),
            io::Error::last_os_error()
        )));
    }
    Ok(())
}

/// Apply Linux namespaces in the current single-threaded helper process and
/// `exec` `program` in-place.
///
/// # Errors
/// Returns `SandboxError` if policy compilation, namespace setup, or `exec` fails.
#[cfg(target_os = "linux")]
pub fn exec_in_linux_namespaces(
    policy: &SandboxPolicy,
    program: &Path,
    args: &[String],
    cwd: &Path,
) -> Result<(), SandboxError> {
    let requested = requested_grant_paths(policy);
    let canonical = canonicalize_policy(policy)?;
    let overlays = collect_requested_file_grants(&canonical, &requested, Some(program));
    let target_cwd = match &canonical.filesystem.virtual_work_root {
        Some(vroot) => vroot.clone(),
        None => canonicalize_grant(cwd)?,
    };
    if canonical.environment.close_extra_fds {
        close_extra_fds_linux()?;
    }
    apply_linux_namespaces_current_process_with_overlays(&canonical, &overlays)?;
    drop_all_linux_capabilities()?;
    let mut cmd = Command::new(program);
    let _ = cmd.args(args).current_dir(&target_cwd);
    if canonical.environment.clear {
        let _ = cmd.env_clear();
    }
    for (key, value) in &canonical.environment.vars {
        let _ = cmd.env(key, value);
    }
    let err = cmd.exec();
    Err(SandboxError::Io(format!(
        "exec {} failed: {err}",
        program.display()
    )))
}

/// Apply an SBPL profile to the current macOS process via `sandbox_init`.
///
/// Irreversible for the lifetime of the process; call only inside a dedicated
/// single-threaded helper process before `exec`.
///
/// # Errors
/// Returns `SandboxError::UnsupportedPlatform` on non-macOS hosts or
/// `SandboxError::SeatbeltInitFailed` if `sandbox_init` rejects the profile.
#[cfg(target_os = "macos")]
pub fn apply_seatbelt_current_process(sbpl: &str) -> Result<(), SandboxError> {
    let c_profile = CString::new(sbpl)
        .map_err(|err| SandboxError::InvalidPolicy(format!("NUL byte in SBPL: {err}")))?;
    let mut err_ptr: *mut c_char = std::ptr::null_mut();
    // SAFETY: c_profile is NUL-terminated; flags = 0 selects raw SBPL profile text;
    // Out-pointer freed via sandbox_free_error when non-null.
    let rc = unsafe { sandbox_init(c_profile.as_ptr(), 0, &raw mut err_ptr) };
    if rc == 0 {
        if !err_ptr.is_null() {
            // SAFETY: The error pointer was allocated by sandbox_init.
            unsafe { sandbox_free_error(err_ptr) };
        }
        return Ok(());
    }
    let message = if err_ptr.is_null() {
        format!("sandbox_init returned {rc}")
    } else {
        // SAFETY: The error pointer is a NUL-terminated error string owned by libSystem.
        let text = unsafe { CStr::from_ptr(err_ptr) }
            .to_string_lossy()
            .into_owned();
        // SAFETY: The error pointer was allocated by sandbox_init.
        unsafe { sandbox_free_error(err_ptr) };
        text
    };
    Err(SandboxError::SeatbeltInitFailed(message))
}

/// Stub on non-macOS hosts.
///
/// # Errors
/// Always returns `SandboxError::UnsupportedPlatform(ProfileKind::MacOSSeatbelt)`.
#[cfg(not(target_os = "macos"))]
pub fn apply_seatbelt_current_process(_sbpl: &str) -> Result<(), SandboxError> {
    Err(SandboxError::UnsupportedPlatform(
        ProfileKind::MacOSSeatbelt,
    ))
}

/// Stage a file or directory into `dst` using APFS `clonefile(2)` copy-on-write
/// on macOS, falling back to a recursive copy on cross-volume or non-APFS paths.
///
/// Refuses to overwrite an existing destination or copy symlinks in fallback mode.
///
/// # Errors
/// Returns `SandboxError::Io` if `dst` already exists, contains symlinks, or copying fails.
pub fn stage_copy_on_write(src: &Path, dst: &Path) -> Result<(), SandboxError> {
    if fs::symlink_metadata(dst).is_ok() {
        return Err(SandboxError::Io(format!(
            "staging destination already exists: {}",
            dst.display()
        )));
    }
    #[cfg(target_os = "macos")]
    {
        if let (Ok(c_src), Ok(c_dst)) = (
            CString::new(src.as_os_str().as_encoded_bytes()),
            CString::new(dst.as_os_str().as_encoded_bytes()),
        ) {
            // SAFETY: both pointers are valid NUL-terminated paths; flags = 0 uses default CoW semantics.
            let rc = unsafe { clonefile(c_src.as_ptr(), c_dst.as_ptr(), 0) };
            if rc == 0 {
                return Ok(());
            }
        }
    }
    copy_recursive(src, dst).map_err(|err| SandboxError::Io(err.to_string()))
}

fn copy_recursive(src: &Path, dst: &Path) -> io::Result<()> {
    let meta = fs::symlink_metadata(src)?;
    if meta.is_symlink() {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            format!("refusing to copy symlink during staging: {}", src.display()),
        ));
    }
    if meta.is_dir() {
        fs::create_dir_all(dst)?;
        for entry in fs::read_dir(src)? {
            let entry = entry?;
            copy_recursive(&entry.path(), &dst.join(entry.file_name()))?;
        }
    } else {
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent)?;
        }
        let _ = fs::copy(src, dst)?;
    }
    Ok(())
}

/// Apply macOS Seatbelt via `sandbox_init` in the current single-threaded helper
/// process and `exec` `program` in-place (never returns on success).
///
/// # Errors
/// Returns `SandboxError` if policy compilation, `sandbox_init`, `chdir`, or `exec` fails.
#[cfg(target_os = "macos")]
pub fn exec_in_seatbelt(
    policy: &SandboxPolicy,
    program: &Path,
    args: &[String],
    cwd: &Path,
) -> Result<(), SandboxError> {
    let canonical = canonicalize_policy(policy)?;
    let _ = probe(ProfileKind::MacOSSeatbelt, &canonical)?;
    let sbpl = render_sbpl(&canonical)?;
    if canonical.environment.close_extra_fds {
        close_extra_fds()?;
    }
    apply_seatbelt_current_process(&sbpl)?;
    let mut cmd = Command::new(program);
    let _ = cmd.args(args).current_dir(cwd);
    if canonical.environment.clear {
        let _ = cmd.env_clear();
    }
    for (key, value) in &canonical.environment.vars {
        let _ = cmd.env(key, value);
    }
    let err = cmd.exec();
    Err(SandboxError::Io(format!(
        "exec {} failed: {err}",
        program.display()
    )))
}

/// Spawn a child in its own process group with a wall-clock timeout and
/// guaranteed process-group teardown (`SIGKILL` to `-pgid`) on timeout.
///
/// # Errors
/// Returns `SandboxError::TimedOut` if `timeout_ms` expires, or `SandboxError::Io`
/// if spawning or reading output fails.
#[cfg(unix)]
pub fn run_with_pgroup_timeout(
    cmd: &mut Command,
    timeout_ms: u64,
    fingerprint: String,
    enforced: BTreeSet<Control>,
) -> Result<RunOutcome, SandboxError> {
    run_with_pgroup_timeout_stdin(cmd, None, timeout_ms, fingerprint, enforced)
}

#[cfg(unix)]
const MAX_CAPTURE_BYTES: usize = 1_048_576;

#[cfg(unix)]
fn read_bounded(mut reader: impl io::Read) -> Vec<u8> {
    let mut buf = Vec::new();
    let mut scratch = [0u8; 8192];
    loop {
        match reader.read(&mut scratch) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                if buf.len() < MAX_CAPTURE_BYTES {
                    let take = n.min(MAX_CAPTURE_BYTES - buf.len());
                    buf.extend_from_slice(&scratch[..take]);
                }
            }
        }
    }
    buf
}

/// Spawn `cmd` in its own process group, optionally feed `stdin_bytes`, enforce
/// `timeout_ms` wall-clock timeout with process-group teardown, and capture
/// bounded stdout/stderr.
///
/// # Errors
/// Returns `SandboxError::TimedOut` if the child exceeds `timeout_ms`, or
/// `SandboxError::Io` if spawning, waiting, or process-group setup fails.
#[cfg(unix)]
pub fn run_with_pgroup_timeout_stdin(
    cmd: &mut Command,
    stdin_bytes: Option<Vec<u8>>,
    timeout_ms: u64,
    fingerprint: String,
    enforced: BTreeSet<Control>,
) -> Result<RunOutcome, SandboxError> {
    fn set_own_pgroup() -> io::Result<()> {
        // SAFETY: setpgid(0, 0) is async-signal-safe per POSIX.
        if unsafe { setpgid(0, 0) } != 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    if stdin_bytes.is_some() {
        let _ = cmd.stdin(Stdio::piped());
    }
    let _ = cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    // SAFETY: set_own_pgroup invokes only POSIX async-signal-safe setpgid(0, 0).
    let _ = unsafe { cmd.pre_exec(set_own_pgroup) };
    let mut child = cmd
        .spawn()
        .map_err(|err| SandboxError::Io(format!("spawn failed: {err}")))?;
    let pid = i32::try_from(child.id())
        .map_err(|err| SandboxError::Io(format!("pid out of range: {err}")))?;
    let deadline = Instant::now() + Duration::from_millis(timeout_ms);

    let stdin_writer = stdin_bytes.and_then(|bytes| {
        child.stdin.take().map(|mut pipe| {
            std::thread::spawn(move || {
                let _ = io::Write::write_all(&mut pipe, &bytes);
            })
        })
    });

    // Drain stdout and stderr concurrently with bounded memory retention (1 mebibyte)
    // and send results over channels so an escaped process-group descendant
    // holding pipe FDs open after leader exit can never block past `deadline`.
    let (stdout_tx, stdout_rx) = std::sync::mpsc::channel();
    let has_stdout = child.stdout.take().is_some_and(|out| {
        let _ = std::thread::spawn(move || {
            let _ = stdout_tx.send(read_bounded(out));
        });
        true
    });
    let (stderr_tx, stderr_rx) = std::sync::mpsc::channel();
    let has_stderr = child.stderr.take().is_some_and(|err| {
        let _ = std::thread::spawn(move || {
            let _ = stderr_tx.send(read_bounded(err));
        });
        true
    });

    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if Instant::now() >= deadline {
                    // Kill the entire process group (-pid), then reap the leader.
                    // SAFETY: pid > 0 so -pid targets only the child's process group.
                    let _ = unsafe { kill(-pid, 9) };
                    let _ = child.wait();
                    return Err(SandboxError::TimedOut);
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            Err(err) => {
                // SAFETY: pid > 0 so -pid targets only the child's process group.
                let _ = unsafe { kill(-pid, 9) };
                let _ = child.wait();
                return Err(SandboxError::Io(format!("wait failed: {err}")));
            }
        }
    };

    // Ensure no orphaned descendants remain in the process group.
    // SAFETY: pid > 0 so -pid targets only the child's process group.
    let _ = unsafe { kill(-pid, 9) };

    if let Some(handle) = stdin_writer {
        let _ = handle.join();
    }
    let stdout = if has_stdout {
        let rem = deadline.saturating_duration_since(Instant::now());
        stdout_rx
            .recv_timeout(rem)
            .map_err(|_| SandboxError::TimedOut)?
    } else {
        Vec::new()
    };
    let stderr = if has_stderr {
        let rem = deadline.saturating_duration_since(Instant::now());
        stderr_rx
            .recv_timeout(rem)
            .map_err(|_| SandboxError::TimedOut)?
    } else {
        Vec::new()
    };
    let exit_code = status
        .code()
        .unwrap_or_else(|| status.signal().map_or(128, |sig| 128 + sig));
    Ok(RunOutcome {
        exit_code,
        stdout,
        stderr,
        fingerprint,
        enforced,
    })
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn json_escape_into(out: &mut String, text: &str) {
    out.push('"');
    for ch in text.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            other => out.push(other),
        }
    }
    out.push('"');
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn format_run_outcome_json(outcome: &RunOutcome) -> String {
    let stderr_excerpt = String::from_utf8_lossy(&outcome.stderr[..outcome.stderr.len().min(4096)]);
    let mut json = String::with_capacity(512 + stderr_excerpt.len());
    let _ = write!(
        json,
        "{{\"exit_code\":{},\"fingerprint\":",
        outcome.exit_code
    );
    json_escape_into(&mut json, &outcome.fingerprint);
    json.push_str(",\"enforced\":[");
    for (i, control) in outcome.enforced.iter().enumerate() {
        if i > 0 {
            json.push(',');
        }
        json_escape_into(&mut json, control.as_str());
    }
    json.push_str("],\"stderr\":");
    json_escape_into(&mut json, &stderr_excerpt);
    json.push('}');
    json
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
struct ParsedSandboxRunFrame<'a> {
    helper_path: &'a str,
    program: &'a str,
    cwd: &'a str,
    argv: Vec<String>,
    virtual_work_root: Option<PathBuf>,
    policy: SandboxPolicy,
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
const MAX_FRAME_ITEMS: usize = 4096;

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn next_frame_field<'a>(
    parts: &mut std::slice::Split<'a, u8, fn(&u8) -> bool>,
) -> Result<&'a str, SandboxError> {
    let slice = parts
        .next()
        .ok_or_else(|| SandboxError::InvalidPolicy("truncated sandbox-run frame".to_owned()))?;
    std::str::from_utf8(slice)
        .map_err(|err| SandboxError::InvalidPolicy(format!("non-UTF-8 frame field: {err}")))
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn read_frame_paths(
    parts: &mut std::slice::Split<'_, u8, fn(&u8) -> bool>,
) -> Result<Vec<PathBuf>, SandboxError> {
    let count: usize = next_frame_field(parts)?
        .parse()
        .map_err(|_| SandboxError::InvalidPolicy("invalid path count".to_owned()))?;
    if count > MAX_FRAME_ITEMS {
        return Err(SandboxError::InvalidPolicy(
            "path count exceeds limit".to_owned(),
        ));
    }
    let mut out = Vec::with_capacity(count);
    for _ in 0..count {
        out.push(PathBuf::from(next_frame_field(parts)?));
    }
    Ok(out)
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn parse_sandbox_run_frame(bytes: &[u8]) -> Result<ParsedSandboxRunFrame<'_>, SandboxError> {
    let is_nul: fn(&u8) -> bool = |byte| *byte == 0;
    let mut parts = bytes.split(is_nul);
    let helper_path = next_frame_field(&mut parts)?;
    let program = next_frame_field(&mut parts)?;
    let cwd = next_frame_field(&mut parts)?;
    let timeout_ms: u64 = next_frame_field(&mut parts)?
        .parse()
        .map_err(|_| SandboxError::InvalidPolicy("invalid timeout_ms".to_owned()))?;
    let net_mode = next_frame_field(&mut parts)?;
    let read_only = read_frame_paths(&mut parts)?;
    let executable = read_frame_paths(&mut parts)?;
    let read_write = read_frame_paths(&mut parts)?;
    let arg_count: usize = next_frame_field(&mut parts)?
        .parse()
        .map_err(|_| SandboxError::InvalidPolicy("invalid argc".to_owned()))?;
    if arg_count > MAX_FRAME_ITEMS {
        return Err(SandboxError::InvalidPolicy("argc exceeds limit".to_owned()));
    }
    let mut argv = Vec::with_capacity(arg_count);
    for _ in 0..arg_count {
        argv.push(next_frame_field(&mut parts)?.to_owned());
    }
    let env_count: usize = next_frame_field(&mut parts)?
        .parse()
        .map_err(|_| SandboxError::InvalidPolicy("invalid envc".to_owned()))?;
    if env_count > MAX_FRAME_ITEMS {
        return Err(SandboxError::InvalidPolicy("envc exceeds limit".to_owned()));
    }
    let mut env_pairs = Vec::with_capacity(env_count);
    for _ in 0..env_count {
        let entry = next_frame_field(&mut parts)?;
        let Some((key, value)) = entry.split_once('=') else {
            return Err(SandboxError::InvalidPolicy(
                "malformed env entry".to_owned(),
            ));
        };
        env_pairs.push((key.to_owned(), value.to_owned()));
    }
    let virtual_work_root = parse_virtual_work_root(next_frame_field(&mut parts)?)?;
    if parts.next().is_some() {
        return Err(SandboxError::InvalidPolicy(
            "unexpected trailing fields in sandbox-run frame".to_owned(),
        ));
    }
    if helper_path.is_empty() || !Path::new(helper_path).is_absolute() {
        return Err(SandboxError::InvalidPolicy(
            "helper_path must be absolute".to_owned(),
        ));
    }
    let network = match net_mode {
        "deny" => NetworkPolicy::Deny,
        "isolated-loopback" => NetworkPolicy::IsolatedLoopback,
        "host-loopback" => NetworkPolicy::HostLoopback,
        "allow" => NetworkPolicy::Allow,
        _ => {
            return Err(SandboxError::InvalidPolicy(
                "invalid network mode".to_owned(),
            ));
        }
    };
    let policy = SandboxPolicy {
        filesystem: FilesystemPolicy {
            read_only,
            executable,
            read_write,
            virtual_work_root: None,
        },
        environment: EnvironmentPolicy {
            clear: true,
            vars: env_pairs,
            close_extra_fds: true,
        },
        network,
        ipc: IpcPolicy::OsMinimum,
        limits: ResourceLimits {
            timeout_ms,
            memory_bytes: None,
            max_procs: None,
        },
        required_controls: Vec::new(),
    };
    Ok(ParsedSandboxRunFrame {
        helper_path,
        program,
        cwd,
        argv,
        virtual_work_root,
        policy,
    })
}

#[cfg(target_os = "macos")]
fn run_sealed_seatbelt_framed(bytes: &[u8]) -> Result<String, SandboxError> {
    let ParsedSandboxRunFrame {
        helper_path,
        program,
        cwd,
        argv,
        virtual_work_root,
        policy,
    } = parse_sandbox_run_frame(bytes)?;
    if virtual_work_root.is_some() {
        return Err(SandboxError::MissingControl(Control::PathVirtualization));
    }
    let timeout_ms = policy.limits.timeout_ms;
    let canonical = canonicalize_policy(&policy)?;
    let enforced = probe(ProfileKind::MacOSSeatbelt, &canonical)?;
    let sbpl = render_sbpl(&canonical)?;
    let fingerprint = profile_fingerprint(ProfileKind::MacOSSeatbelt, &canonical);

    let mut child_frame = Vec::with_capacity(sbpl.len() + 512);
    child_frame.extend_from_slice(sbpl.as_bytes());
    child_frame.push(0);
    child_frame.extend_from_slice(program.as_bytes());
    child_frame.push(0);
    child_frame.extend_from_slice(cwd.as_bytes());
    child_frame.push(0);
    child_frame.extend_from_slice(b"1");
    child_frame.push(0);
    child_frame.extend_from_slice(argv.len().to_string().as_bytes());
    for arg in &argv {
        child_frame.push(0);
        child_frame.extend_from_slice(arg.as_bytes());
    }
    child_frame.push(0);
    child_frame.extend_from_slice(canonical.environment.vars.len().to_string().as_bytes());
    for (k, v) in &canonical.environment.vars {
        child_frame.push(0);
        child_frame.extend_from_slice(k.as_bytes());
        child_frame.push(b'=');
        child_frame.extend_from_slice(v.as_bytes());
    }

    let mut cmd = Command::new(helper_path);
    let _ = cmd.arg("seatbelt-exec").env_clear();
    let outcome = run_with_pgroup_timeout_stdin(
        &mut cmd,
        Some(child_frame),
        timeout_ms,
        fingerprint,
        enforced,
    )?;
    Ok(format_run_outcome_json(&outcome))
}

#[cfg(not(target_os = "macos"))]
const fn run_sealed_seatbelt_framed(_bytes: &[u8]) -> Result<String, SandboxError> {
    Err(SandboxError::UnsupportedPlatform(
        ProfileKind::MacOSSeatbelt,
    ))
}

#[cfg(target_os = "linux")]
fn push_child_frame_field(frame: &mut Vec<u8>, field: &str) {
    if !frame.is_empty() {
        frame.push(0);
    }
    frame.extend_from_slice(field.as_bytes());
}

#[cfg(target_os = "linux")]
fn run_sealed_linux_ns_framed(bytes: &[u8]) -> Result<String, SandboxError> {
    let ParsedSandboxRunFrame {
        helper_path,
        program,
        cwd,
        argv,
        virtual_work_root,
        policy,
    } = parse_sandbox_run_frame(bytes)?;
    let timeout_ms = policy.limits.timeout_ms;
    let requested_grants = requested_grant_paths(&policy);
    let mut canonical = canonicalize_policy(&policy)?;
    canonical.filesystem.virtual_work_root = virtual_work_root.clone();
    let canonical_cwd = canonicalize_grant(Path::new(cwd))?;
    if canonical.filesystem.read_write.is_empty() {
        return Err(SandboxError::InvalidPolicy(
            "linux-namespaces frame requires at least one read_write root".to_owned(),
        ));
    }
    let enforced = probe(ProfileKind::LinuxNamespaces, &canonical)?;
    let fingerprint = profile_fingerprint(ProfileKind::LinuxNamespaces, &canonical);

    let mut child_frame = Vec::with_capacity(512);
    push_child_frame_field(&mut child_frame, program);
    push_child_frame_field(&mut child_frame, &canonical_cwd.to_string_lossy());
    push_child_frame_field(
        &mut child_frame,
        if canonical.environment.clear {
            "1"
        } else {
            "0"
        },
    );
    push_child_frame_field(&mut child_frame, canonical.network.as_str());
    for paths in [
        &canonical.filesystem.read_only,
        &canonical.filesystem.executable,
        &canonical.filesystem.read_write,
    ] {
        push_child_frame_field(&mut child_frame, &paths.len().to_string());
        for path in paths {
            push_child_frame_field(&mut child_frame, &path.to_string_lossy());
        }
    }
    push_child_frame_field(&mut child_frame, &argv.len().to_string());
    for arg in &argv {
        push_child_frame_field(&mut child_frame, arg);
    }
    push_child_frame_field(
        &mut child_frame,
        &canonical.environment.vars.len().to_string(),
    );
    for (key, value) in &canonical.environment.vars {
        push_child_frame_field(&mut child_frame, &format!("{key}={value}"));
    }
    push_child_frame_field(&mut child_frame, &requested_grants.len().to_string());
    for path in &requested_grants {
        push_child_frame_field(&mut child_frame, &path.to_string_lossy());
    }
    let virtual_root_field = match &virtual_work_root {
        Some(path) => path.to_string_lossy().into_owned(),
        None => String::new(),
    };
    push_child_frame_field(&mut child_frame, &virtual_root_field);

    let mut cmd = Command::new(helper_path);
    let _ = cmd.arg("linux-ns-exec").env_clear();
    let outcome = run_with_pgroup_timeout_stdin(
        &mut cmd,
        Some(child_frame),
        timeout_ms,
        fingerprint,
        enforced,
    )?;
    Ok(format_run_outcome_json(&outcome))
}

#[cfg(not(target_os = "linux"))]
const fn run_sealed_linux_ns_framed(_bytes: &[u8]) -> Result<String, SandboxError> {
    Err(SandboxError::UnsupportedPlatform(
        ProfileKind::LinuxNamespaces,
    ))
}

/// Write a framed runner result into the caller's output buffer and map
/// sandbox errors to the stable C ABI return codes.
///
/// # Safety
/// `out_ptr` must be writable for `out_cap` bytes; `out_len` must be a valid
/// aligned pointer to `usize`.
unsafe fn write_framed_run_result(
    result: Result<String, SandboxError>,
    out_ptr: *mut u8,
    out_cap: usize,
    out_len: *mut usize,
) -> c_int {
    match result {
        Ok(json) => {
            let src = json.as_bytes();
            if src.len() > out_cap {
                return 5;
            }
            // SAFETY: caller guarantees `out_ptr` is valid for `out_cap` bytes.
            unsafe { std::ptr::copy_nonoverlapping(src.as_ptr(), out_ptr, src.len()) };
            // SAFETY: caller guarantees `out_len` is a valid aligned pointer to `usize`.
            unsafe { *out_len = src.len() };
            0
        }
        Err(SandboxError::InvalidPolicy(_)) => 1,
        Err(SandboxError::MissingControl(_)) => 2,
        Err(SandboxError::UnsupportedPlatform(_)) => 3,
        Err(SandboxError::TimedOut) => 4,
        Err(SandboxError::SeatbeltInitFailed(_) | SandboxError::Io(_)) => 5,
    }
}

/// Compile a `SandboxPolicy`, spawn `helper_path seatbelt-exec` in its own
/// process group with a wall-clock timeout, and write a JSON outcome into `out_ptr`.
///
/// Return codes: `0` = ran, `1` = invalid policy, `2` = missing control,
/// `3` = unsupported platform, `4` = timed out, `5` = I/O or buffer error.
///
/// # Safety
/// `payload` must be readable for `len` bytes; `out_ptr` must be writable for
/// `out_cap` bytes; `out_len` must be a valid aligned pointer to `usize`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn isomer_seatbelt_run(
    payload: *const u8,
    len: usize,
    out_ptr: *mut u8,
    out_cap: usize,
    out_len: *mut usize,
) -> c_int {
    if payload.is_null() || out_ptr.is_null() || out_len.is_null() || len == 0 || len > 2_097_152 {
        return 1;
    }
    // SAFETY: caller guarantees `payload` is valid for `len` bytes.
    let bytes = unsafe { std::slice::from_raw_parts(payload, len) };
    // SAFETY: caller guarantees `out_ptr` is valid for `out_cap` bytes and
    // `out_len` is a valid aligned pointer to `usize`.
    unsafe { write_framed_run_result(run_sealed_seatbelt_framed(bytes), out_ptr, out_cap, out_len) }
}

/// Compile a Linux policy, spawn `helper_path linux-ns-exec` in its own process
/// group with a wall-clock timeout, and write a JSON outcome into `out_ptr`.
///
/// Shares the `isomer_seatbelt_run` FFI signature and outcome protocol.
///
/// Return codes: `0` = ran, `1` = invalid policy, `2` = missing control,
/// `3` = unsupported platform, `4` = timed out, `5` = I/O or buffer error.
///
/// # Safety
/// `payload` must be readable for `len` bytes; `out_ptr` must be writable for
/// `out_cap` bytes; `out_len` must be a valid aligned pointer to `usize`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn isomer_linux_ns_run(
    payload: *const u8,
    len: usize,
    out_ptr: *mut u8,
    out_cap: usize,
    out_len: *mut usize,
) -> c_int {
    if payload.is_null() || out_ptr.is_null() || out_len.is_null() || len == 0 || len > 2_097_152 {
        return 1;
    }
    // SAFETY: caller guarantees `payload` is valid for `len` bytes.
    let bytes = unsafe { std::slice::from_raw_parts(payload, len) };
    // SAFETY: caller guarantees `out_ptr` is valid for `out_cap` bytes and
    // `out_len` is a valid aligned pointer to `usize`.
    unsafe { write_framed_run_result(run_sealed_linux_ns_framed(bytes), out_ptr, out_cap, out_len) }
}

/// Apply an SBPL profile from Blood via C ABI (`0` = success, `-1` = failure).
///
/// # Safety
/// `sbpl` must be a valid, readable UTF-8 slice of `len` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn isomer_seatbelt_apply(sbpl: *const u8, len: usize) -> c_int {
    if sbpl.is_null() || len == 0 || len > 1_048_576 {
        return -1;
    }
    // SAFETY: caller guarantees `sbpl` is valid for `len` bytes.
    let bytes = unsafe { std::slice::from_raw_parts(sbpl, len) };
    let Ok(text) = std::str::from_utf8(bytes) else {
        return -1;
    };
    if apply_seatbelt_current_process(text).is_ok() {
        0
    } else {
        -1
    }
}

/// Apply an SBPL profile and `execve` the target program in-place from a
/// single-threaded helper process (`isomer seatbelt-exec`).
///
/// Frame format (NUL-delimited UTF-8 fields):
/// `sbpl\0program\0cwd\0clear("1"|"0")\0argc\0arg_0\0...\0envc\0KEY=VAL\0...`
///
/// Never returns on success; returns `125` on malformed input or `sandbox_init`
/// refusal, `127` if the executable is missing, or `126` on other `exec` errors.
///
/// # Safety
/// `payload` must be a valid, readable byte slice of `len` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn isomer_seatbelt_exec(payload: *const u8, len: usize) -> c_int {
    if payload.is_null() || len == 0 || len > 2_097_152 {
        let _ = io::Write::write_all(
            &mut io::stderr(),
            b"seatbelt-exec: invalid payload bounds\n",
        );
        return 125;
    }
    // SAFETY: caller guarantees `payload` is valid for `len` bytes.
    let bytes = unsafe { std::slice::from_raw_parts(payload, len) };
    match exec_framed_payload(bytes) {
        Ok(()) => 0,
        Err(err) => {
            let _ = io::Write::write_all(
                &mut io::stderr(),
                format!("seatbelt-exec: {err}\n").as_bytes(),
            );
            match err {
                SandboxError::InvalidPolicy(_)
                | SandboxError::SeatbeltInitFailed(_)
                | SandboxError::MissingControl(_)
                | SandboxError::UnsupportedPlatform(_) => 125,
                SandboxError::Io(msg) if msg.contains("No such file") => 127,
                SandboxError::Io(_) | SandboxError::TimedOut => 126,
            }
        }
    }
}

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn close(fd: c_int) -> c_int;
}

#[cfg(target_os = "macos")]
fn close_extra_fds() -> Result<(), SandboxError> {
    let entries = fs::read_dir("/dev/fd")
        .map_err(|err| SandboxError::Io(format!("read /dev/fd failed: {err}")))?;
    let mut fds = Vec::new();
    for entry in entries.flatten() {
        if let Ok(fd) = entry.file_name().to_string_lossy().parse::<c_int>()
            && fd > 2
        {
            fds.push(fd);
        }
    }
    for fd in fds {
        // SAFETY: closing inherited descriptor above stderr before exec.
        let _ = unsafe { close(fd) };
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn exec_framed_payload(bytes: &[u8]) -> Result<(), SandboxError> {
    const MAX_FRAME_ITEMS: usize = 4096;

    fn next_field<'a>(
        parts: &mut std::slice::Split<'a, u8, fn(&u8) -> bool>,
    ) -> Result<&'a str, SandboxError> {
        let slice = parts.next().ok_or_else(|| {
            SandboxError::InvalidPolicy("truncated seatbelt-exec frame".to_owned())
        })?;
        std::str::from_utf8(slice)
            .map_err(|err| SandboxError::InvalidPolicy(format!("non-UTF-8 frame field: {err}")))
    }

    let is_nul: fn(&u8) -> bool = |byte| *byte == 0;
    let mut parts = bytes.split(is_nul);
    let sbpl = next_field(&mut parts)?;
    let program = next_field(&mut parts)?;
    let cwd = next_field(&mut parts)?;
    let clear_flag = next_field(&mut parts)?;
    if clear_flag != "0" && clear_flag != "1" {
        return Err(SandboxError::InvalidPolicy(
            "clear_flag must be '0' or '1'".to_owned(),
        ));
    }
    let arg_count: usize = next_field(&mut parts)?
        .parse()
        .map_err(|_| SandboxError::InvalidPolicy("invalid argc".to_owned()))?;
    if arg_count > MAX_FRAME_ITEMS {
        return Err(SandboxError::InvalidPolicy("argc exceeds limit".to_owned()));
    }
    let mut argv = Vec::with_capacity(arg_count);
    for _ in 0..arg_count {
        argv.push(next_field(&mut parts)?);
    }
    let env_count: usize = next_field(&mut parts)?
        .parse()
        .map_err(|_| SandboxError::InvalidPolicy("invalid envc".to_owned()))?;
    if env_count > MAX_FRAME_ITEMS {
        return Err(SandboxError::InvalidPolicy("envc exceeds limit".to_owned()));
    }
    let mut env_pairs = Vec::with_capacity(env_count);
    for _ in 0..env_count {
        let entry = next_field(&mut parts)?;
        let Some((key, value)) = entry.split_once('=') else {
            return Err(SandboxError::InvalidPolicy(
                "malformed env entry".to_owned(),
            ));
        };
        env_pairs.push((key, value));
    }
    if parts.next().is_some() {
        return Err(SandboxError::InvalidPolicy(
            "unexpected trailing fields in seatbelt-exec frame".to_owned(),
        ));
    }

    // Place the sandboxed process in its own process group and close extra FDs.
    // SAFETY: setpgid(0, 0) puts this helper into its own process group before exec.
    if unsafe { setpgid(0, 0) } != 0 {
        let err = io::Error::last_os_error();
        // EPERM (1) is expected if the helper is already a session leader.
        if err.raw_os_error() != Some(1) {
            return Err(SandboxError::Io(format!("setpgid failed: {err}")));
        }
    }
    close_extra_fds()?;
    apply_seatbelt_current_process(sbpl)?;
    let mut cmd = Command::new(program);
    let _ = cmd.args(&argv).current_dir(cwd);
    if clear_flag == "1" {
        let _ = cmd.env_clear();
    }
    for (key, value) in env_pairs {
        let _ = cmd.env(key, value);
    }
    let err = cmd.exec();
    Err(SandboxError::Io(format!("exec {program} failed: {err}")))
}

#[cfg(target_os = "linux")]
unsafe extern "C" {
    fn fork() -> c_int;
    fn waitpid(pid: c_int, status: *mut c_int, options: c_int) -> c_int;
    fn close(fd: c_int) -> c_int;
}

#[cfg(target_os = "linux")]
fn close_extra_fds_linux() -> Result<(), SandboxError> {
    // Prefer close_range(3, ~0U, 0) which closes all FDs above stderr without
    // requiring /proc to be mounted (safe both before and after pivot_root).
    // SAFETY: close_range(3, u32::MAX, 0) is a standard Linux >= 5.9 syscall.
    if unsafe { syscall(SYS_CLOSE_RANGE, 3u32, u32::MAX, 0u32) } == 0 {
        return Ok(());
    }
    let entries = fs::read_dir("/proc/self/fd")
        .map_err(|err| SandboxError::Io(format!("read /proc/self/fd failed: {err}")))?;
    let mut fds = Vec::new();
    for entry in entries.flatten() {
        if let Ok(fd) = entry.file_name().to_string_lossy().parse::<c_int>()
            && fd > 2
        {
            fds.push(fd);
        }
    }
    for fd in fds {
        // SAFETY: closing inherited descriptor above stderr before exec.
        let _ = unsafe { close(fd) };
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn exec_linux_ns_payload(bytes: &[u8]) -> Result<c_int, SandboxError> {
    const MAX_FRAME_ITEMS: usize = 4096;

    fn next_field<'a>(
        parts: &mut std::slice::Split<'a, u8, fn(&u8) -> bool>,
    ) -> Result<&'a str, SandboxError> {
        let slice = parts.next().ok_or_else(|| {
            SandboxError::InvalidPolicy("truncated linux-ns-exec frame".to_owned())
        })?;
        std::str::from_utf8(slice)
            .map_err(|err| SandboxError::InvalidPolicy(format!("non-UTF-8 frame field: {err}")))
    }

    fn read_paths(
        parts: &mut std::slice::Split<'_, u8, fn(&u8) -> bool>,
    ) -> Result<Vec<PathBuf>, SandboxError> {
        let count: usize = next_field(parts)?
            .parse()
            .map_err(|_| SandboxError::InvalidPolicy("invalid path count".to_owned()))?;
        if count > MAX_FRAME_ITEMS {
            return Err(SandboxError::InvalidPolicy(
                "path count exceeds limit".to_owned(),
            ));
        }
        let mut out = Vec::with_capacity(count);
        for _ in 0..count {
            out.push(PathBuf::from(next_field(parts)?));
        }
        Ok(out)
    }

    let is_nul: fn(&u8) -> bool = |byte| *byte == 0;
    let mut parts = bytes.split(is_nul);
    let program = next_field(&mut parts)?;
    let cwd = next_field(&mut parts)?;
    let clear_flag = next_field(&mut parts)?;
    if clear_flag != "0" && clear_flag != "1" {
        return Err(SandboxError::InvalidPolicy(
            "clear_flag must be '0' or '1'".to_owned(),
        ));
    }
    let net_mode = next_field(&mut parts)?;
    let read_only = read_paths(&mut parts)?;
    let executable = read_paths(&mut parts)?;
    let read_write = read_paths(&mut parts)?;
    let arg_count: usize = next_field(&mut parts)?
        .parse()
        .map_err(|_| SandboxError::InvalidPolicy("invalid argc".to_owned()))?;
    if arg_count > MAX_FRAME_ITEMS {
        return Err(SandboxError::InvalidPolicy("argc exceeds limit".to_owned()));
    }
    let mut argv = Vec::with_capacity(arg_count);
    for _ in 0..arg_count {
        argv.push(next_field(&mut parts)?.to_owned());
    }
    let env_count: usize = next_field(&mut parts)?
        .parse()
        .map_err(|_| SandboxError::InvalidPolicy("invalid envc".to_owned()))?;
    if env_count > MAX_FRAME_ITEMS {
        return Err(SandboxError::InvalidPolicy("envc exceeds limit".to_owned()));
    }
    let mut env_pairs = Vec::with_capacity(env_count);
    for _ in 0..env_count {
        let entry = next_field(&mut parts)?;
        let Some((key, value)) = entry.split_once('=') else {
            return Err(SandboxError::InvalidPolicy(
                "malformed env entry".to_owned(),
            ));
        };
        env_pairs.push((key.to_owned(), value.to_owned()));
    }
    let requested_count: usize = next_field(&mut parts)?
        .parse()
        .map_err(|_| SandboxError::InvalidPolicy("invalid requested path count".to_owned()))?;
    if requested_count > MAX_FRAME_ITEMS {
        return Err(SandboxError::InvalidPolicy(
            "requested path count exceeds limit".to_owned(),
        ));
    }
    let mut requested_grants = Vec::with_capacity(requested_count);
    for _ in 0..requested_count {
        requested_grants.push(PathBuf::from(next_field(&mut parts)?));
    }
    let virtual_work_root = parse_virtual_work_root(next_field(&mut parts)?)?;
    if parts.next().is_some() {
        return Err(SandboxError::InvalidPolicy(
            "unexpected trailing fields in linux-ns-exec frame".to_owned(),
        ));
    }

    let network = match net_mode {
        "deny" => NetworkPolicy::Deny,
        "isolated-loopback" => NetworkPolicy::IsolatedLoopback,
        "host-loopback" => NetworkPolicy::HostLoopback,
        "allow" => NetworkPolicy::Allow,
        _ => {
            return Err(SandboxError::InvalidPolicy(
                "invalid network mode".to_owned(),
            ));
        }
    };
    let policy = SandboxPolicy {
        filesystem: FilesystemPolicy {
            read_only,
            executable,
            read_write,
            virtual_work_root: virtual_work_root.clone(),
        },
        environment: EnvironmentPolicy {
            clear: clear_flag == "1",
            vars: env_pairs,
            close_extra_fds: true,
        },
        network,
        ipc: IpcPolicy::OsMinimum,
        limits: ResourceLimits::default(),
        required_controls: Vec::new(),
    };
    let canonical = canonicalize_policy(&policy)?;
    let overlays =
        collect_requested_file_grants(&canonical, &requested_grants, Some(Path::new(program)));
    let mut canonical_cwd = canonicalize_grant(Path::new(cwd))?;
    let host_work_root = if canonical.filesystem.virtual_work_root.is_some() {
        Some(virtual_work_root_host(&canonical)?)
    } else {
        None
    };
    let mut sandbox_program = PathBuf::from(program);
    let mut sandbox_env = canonical.environment.clone();
    if let (Some(vroot), Some(host_root)) =
        (&canonical.filesystem.virtual_work_root, &host_work_root)
    {
        canonical_cwd = virtual_runtime_path(host_root, vroot, &canonical_cwd);
        let program_path = Path::new(program);
        let resolved_program = if program_path.starts_with(host_root) {
            program_path.to_path_buf()
        } else if let Ok(canonical_program) = fs::canonicalize(program_path) {
            canonical_program
        } else {
            program_path.to_path_buf()
        };
        sandbox_program = virtual_runtime_path(host_root, vroot, &resolved_program);
        sandbox_env.vars = sandbox_env
            .vars
            .iter()
            .map(|(key, value)| (key.clone(), virtualize_env_value(host_root, vroot, value)))
            .collect();
    }
    if canonical.environment.close_extra_fds {
        close_extra_fds_linux()?;
    }
    let staging_root = create_pivot_staging_root(&canonical)?;
    let outcome = (|| -> Result<c_int, SandboxError> {
        unshare_linux_namespaces(&canonical)?;
        // Unshare PID namespace after CLONE_NEWUSER so rootless unshare succeeds,
        // then fork so the child enters the new PID namespace as PID 1.
        // SAFETY: unshare(CLONE_NEWPID) inside the already-created user namespace.
        if unsafe { unshare(CLONE_NEWPID) } != 0 {
            return Err(SandboxError::Io(format!(
                "unshare CLONE_NEWPID failed: {}",
                io::Error::last_os_error()
            )));
        }
        let mut liveness_fds: [c_int; 2] = [-1; 2];
        // SAFETY: pipe2 fills a valid two-element descriptor array with a
        // non-blocking, close-on-exec parent-liveness pipe.
        if unsafe { pipe2(liveness_fds.as_mut_ptr(), O_CLOEXEC | O_NONBLOCK) } != 0 {
            return Err(SandboxError::Io(format!(
                "pipe2 failed: {}",
                io::Error::last_os_error()
            )));
        }
        // SAFETY: single-threaded helper forks PID 1 child into the new PID namespace.
        let pid = unsafe { fork() };
        if pid < 0 {
            let _ = unsafe { close(liveness_fds[0]) };
            let _ = unsafe { close(liveness_fds[1]) };
            return Err(SandboxError::Io(format!(
                "fork failed: {}",
                io::Error::last_os_error()
            )));
        }
        if pid == 0 {
            let _ = unsafe { close(liveness_fds[1]) };
            // Trusted PID 1 init: never exec the untrusted payload directly as
            // PID 1, because PID 1 can clear PR_SET_PDEATHSIG and call setsid()
            // to escape timeout group teardown. Re-arm PDEATHSIG, keep PID 1 as a
            // tiny reaping init, and fork the payload as PID 2 so PID-namespace
            // teardown always kills the payload and all descendants.
            if let Err(err) = arm_pdeathsig_sigkill() {
                let _ = io::Write::write_all(
                    &mut io::stderr(),
                    format!("linux-ns-exec: {err}\n").as_bytes(),
                );
                std::process::exit(125);
            }
            // Close the race where the parent died before PDEATHSIG was armed:
            // a live parent holds the write end open, so the non-blocking read
            // reports EAGAIN; EOF means the parent is gone.
            let mut probe_byte: u8 = 0;
            // SAFETY: read from the liveness pipe into a valid one-byte buffer.
            let probe = unsafe { read(liveness_fds[0], (&raw mut probe_byte).cast(), 1) };
            let probe_errno = if probe < 0 {
                io::Error::last_os_error().raw_os_error()
            } else {
                None
            };
            let _ = unsafe { close(liveness_fds[0]) };
            if probe != -1 || probe_errno != Some(EAGAIN) {
                let _ = io::Write::write_all(
                    &mut io::stderr(),
                    b"linux-ns-exec: PID 1 parent liveness verification failed\n",
                );
                std::process::exit(125);
            }
            // Give PID 1 a private mount namespace copy so pivot_root does not
            // alter the helper's mount table while the helper cleans up.
            // SAFETY: unshare(CLONE_NEWNS) inside the user namespace.
            if unsafe { unshare(CLONE_NEWNS) } != 0 {
                let _ = io::Write::write_all(
                    &mut io::stderr(),
                    format!(
                        "linux-ns-exec: unshare CLONE_NEWNS failed: {}\n",
                        io::Error::last_os_error()
                    )
                    .as_bytes(),
                );
                std::process::exit(125);
            }
            if let Err(err) = pivot_into_staged_root_at(&canonical, true, &staging_root, &overlays)
            {
                let _ = io::Write::write_all(
                    &mut io::stderr(),
                    format!("linux-ns-exec: {err}\n").as_bytes(),
                );
                std::process::exit(125);
            }
            // SAFETY: single-threaded PID 1 forks the payload as PID 2.
            let payload_pid = unsafe { fork() };
            if payload_pid < 0 {
                let _ = io::Write::write_all(
                    &mut io::stderr(),
                    format!(
                        "linux-ns-exec: payload fork failed: {}\n",
                        io::Error::last_os_error()
                    )
                    .as_bytes(),
                );
                std::process::exit(125);
            }
            if payload_pid == 0 {
                // PID 2: drop capabilities and lock no_new_privs BEFORE exec so
                // the sandboxed payload cannot undo read-only bind mounts via
                // mount(MS_BIND | MS_REMOUNT), then exec the untrusted program.
                if let Err(err) = arm_pdeathsig_sigkill() {
                    let _ = io::Write::write_all(
                        &mut io::stderr(),
                        format!("linux-ns-exec: {err}\n").as_bytes(),
                    );
                    std::process::exit(125);
                }
                // SAFETY: getppid is always safe to call.
                if unsafe { getppid() } != 1 {
                    std::process::exit(125);
                }
                if let Err(err) = drop_all_linux_capabilities() {
                    let _ = io::Write::write_all(
                        &mut io::stderr(),
                        format!("linux-ns-exec: {err}\n").as_bytes(),
                    );
                    std::process::exit(125);
                }
                let mut cmd = Command::new(&sandbox_program);
                let _ = cmd.args(&argv).current_dir(&canonical_cwd);
                if sandbox_env.clear {
                    let _ = cmd.env_clear();
                }
                for (key, value) in &sandbox_env.vars {
                    let _ = cmd.env(key, value);
                }
                let err = cmd.exec();
                let _ = io::Write::write_all(
                    &mut io::stderr(),
                    format!(
                        "linux-ns-exec: exec {} failed: {err}\n",
                        sandbox_program.display()
                    )
                    .as_bytes(),
                );
                std::process::exit(if err.kind() == io::ErrorKind::NotFound {
                    127
                } else {
                    126
                });
            }
            // Trusted init reaps the payload and any orphaned grandchildren
            // reparented to PID 1 until payload_pid exits, then propagates its
            // status; when PID 1 exits, the kernel kills remaining processes in
            // this PID namespace.
            let mut status: c_int = 0;
            loop {
                // SAFETY: waitpid(-1) reaps any child with valid out pointer.
                let waited = unsafe { waitpid(-1, &raw mut status, 0) };
                if waited == payload_pid {
                    break;
                }
                if waited < 0 {
                    let err = io::Error::last_os_error();
                    if err.kind() == io::ErrorKind::Interrupted {
                        continue;
                    }
                    let _ = io::Write::write_all(
                        &mut io::stderr(),
                        format!("linux-ns-exec: waitpid payload failed: {err}\n").as_bytes(),
                    );
                    std::process::exit(126);
                }
            }
            let exit_status = std::process::ExitStatus::from_raw(status);
            std::process::exit(
                exit_status
                    .code()
                    .or_else(|| exit_status.signal().map(|sig| 128 + sig))
                    .unwrap_or(126),
            );
        }
        let _ = unsafe { close(liveness_fds[0]) };
        let mut status: c_int = 0;
        loop {
            // SAFETY: waitpid on direct child pid with valid out pointer.
            let waited = unsafe { waitpid(pid, &raw mut status, 0) };
            if waited >= 0 {
                break;
            }
            let err = io::Error::last_os_error();
            if err.kind() == io::ErrorKind::Interrupted {
                continue;
            }
            let _ = unsafe { close(liveness_fds[1]) };
            return Err(SandboxError::Io(format!("waitpid failed: {err}")));
        }
        let _ = unsafe { close(liveness_fds[1]) };
        let exit_status = std::process::ExitStatus::from_raw(status);
        Ok(exit_status
            .code()
            .or_else(|| exit_status.signal().map(|sig| 128 + sig))
            .unwrap_or(126))
    })();
    let _ = fs::remove_dir(&staging_root);
    outcome
}

#[cfg(not(target_os = "linux"))]
const fn exec_linux_ns_payload(_bytes: &[u8]) -> Result<c_int, SandboxError> {
    Err(SandboxError::UnsupportedPlatform(
        ProfileKind::LinuxNamespaces,
    ))
}

/// Apply Linux namespaces (User + Mount + PID + UTS + Net/IPC) and execute a
/// framed command inside a dedicated PID-1 child (`isomer linux-ns-exec`).
///
/// # Safety
/// `payload` must be a valid, readable byte slice of `len` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn isomer_linux_ns_exec(payload: *const u8, len: usize) -> c_int {
    if payload.is_null() || len == 0 || len > 2_097_152 {
        let _ = io::Write::write_all(
            &mut io::stderr(),
            b"linux-ns-exec: invalid payload bounds\n",
        );
        return 125;
    }
    // SAFETY: caller guarantees `payload` is valid for `len` bytes.
    let bytes = unsafe { std::slice::from_raw_parts(payload, len) };
    match exec_linux_ns_payload(bytes) {
        Ok(code) => code,
        Err(err) => {
            let _ = io::Write::write_all(
                &mut io::stderr(),
                format!("linux-ns-exec: {err}\n").as_bytes(),
            );
            match err {
                SandboxError::InvalidPolicy(_)
                | SandboxError::SeatbeltInitFailed(_)
                | SandboxError::MissingControl(_)
                | SandboxError::UnsupportedPlatform(_) => 125,
                SandboxError::Io(msg) if msg.contains("No such file") => 127,
                SandboxError::Io(_) | SandboxError::TimedOut => 126,
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn exec_framed_payload(_bytes: &[u8]) -> Result<(), SandboxError> {
    Err(SandboxError::UnsupportedPlatform(
        ProfileKind::MacOSSeatbelt,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_policy(ro: PathBuf, rx: PathBuf, rw: PathBuf) -> SandboxPolicy {
        SandboxPolicy {
            filesystem: FilesystemPolicy {
                read_only: vec![ro],
                executable: vec![rx],
                read_write: vec![rw],
                virtual_work_root: None,
            },
            environment: EnvironmentPolicy {
                clear: true,
                vars: vec![("SOURCE_DATE_EPOCH".to_owned(), "0".to_owned())],
                close_extra_fds: true,
            },
            network: NetworkPolicy::Deny,
            ipc: IpcPolicy::OsMinimum,
            limits: ResourceLimits {
                timeout_ms: 5_000,
                memory_bytes: None,
                max_procs: None,
            },
            required_controls: Vec::new(),
        }
    }

    #[test]
    fn required_controls_derive_honestly_from_policy_fields() {
        let base = sample_policy(
            PathBuf::from("/System"),
            PathBuf::from("/usr/bin"),
            PathBuf::from("/tmp/work"),
        );
        let req = required_controls(&base);
        assert!(req.contains(&Control::ImmutableInputs));
        assert!(req.contains(&Control::PrivateWrites));
        assert!(req.contains(&Control::CleanEnvironment));
        assert!(req.contains(&Control::ClosedDescriptors));
        assert!(req.contains(&Control::NoNetwork));
        assert!(req.contains(&Control::Descendants));
        assert!(!req.contains(&Control::PathVirtualization));
        assert!(!req.contains(&Control::MemoryLimit));
        assert!(!req.contains(&Control::ProcessLimit));
        assert!(!req.contains(&Control::NoAmbientIpc));

        let mut with_vroot = base.clone();
        with_vroot.filesystem.virtual_work_root = Some(PathBuf::from("/work"));
        assert!(required_controls(&with_vroot).contains(&Control::PathVirtualization));

        let mut with_isolated_lo = base.clone();
        with_isolated_lo.network = NetworkPolicy::IsolatedLoopback;
        assert!(required_controls(&with_isolated_lo).contains(&Control::NoAmbientIpc));

        let mut with_limits = base;
        with_limits.limits.memory_bytes = Some(64 * 1024 * 1024);
        with_limits.limits.max_procs = Some(8);
        let limit_req = required_controls(&with_limits);
        assert!(limit_req.contains(&Control::MemoryLimit));
        assert!(limit_req.contains(&Control::ProcessLimit));
    }

    #[test]
    fn sbpl_rendering_escapes_paths_and_rejects_unsupported_controls()
    -> Result<(), Box<dyn std::error::Error>> {
        let mut policy = sample_policy(
            PathBuf::from("/System"),
            PathBuf::from("/usr/bin"),
            PathBuf::from("/tmp/work \"quoted\""),
        );
        let sbpl = render_sbpl(&policy)?;
        assert!(sbpl.contains("(deny default)"));
        assert!(sbpl.contains(r#"(subpath "/tmp/work \"quoted\"")"#));
        assert!(!sbpl.contains("network*"));

        policy.filesystem.virtual_work_root = Some(PathBuf::from("/work"));
        assert_eq!(
            render_sbpl(&policy),
            Err(SandboxError::MissingControl(Control::PathVirtualization))
        );

        policy.filesystem.virtual_work_root = None;
        policy.network = NetworkPolicy::IsolatedLoopback;
        assert_eq!(
            render_sbpl(&policy),
            Err(SandboxError::MissingControl(Control::NoAmbientIpc))
        );

        policy.network = NetworkPolicy::Deny;
        policy.ipc = IpcPolicy::Deny;
        assert_eq!(
            render_sbpl(&policy),
            Err(SandboxError::MissingControl(Control::NoAmbientIpc))
        );

        policy.ipc = IpcPolicy::OsMinimum;
        policy.limits.memory_bytes = Some(1024);
        assert_eq!(
            render_sbpl(&policy),
            Err(SandboxError::MissingControl(Control::MemoryLimit))
        );
        Ok(())
    }

    #[test]
    fn fingerprints_differ_across_profiles_and_policies() {
        let mut p1 = sample_policy(
            PathBuf::from("/System"),
            PathBuf::from("/usr/bin"),
            PathBuf::from("/tmp/work"),
        );
        let f_seatbelt = profile_fingerprint(ProfileKind::MacOSSeatbelt, &p1);
        let f_host = profile_fingerprint(ProfileKind::MacOSHost, &p1);
        assert_ne!(f_seatbelt, f_host);

        p1.network = NetworkPolicy::HostLoopback;
        let f_lo = profile_fingerprint(ProfileKind::MacOSSeatbelt, &p1);
        assert_ne!(f_seatbelt, f_lo);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn probe_fails_closed_on_macos_for_unsupported_controls() {
        let mut policy = sample_policy(
            PathBuf::from("/System"),
            PathBuf::from("/usr/bin"),
            PathBuf::from("/tmp"),
        );
        assert!(probe(ProfileKind::MacOSSeatbelt, &policy).is_ok());
        assert_eq!(
            probe(ProfileKind::LinuxNamespaces, &policy),
            Err(SandboxError::UnsupportedPlatform(
                ProfileKind::LinuxNamespaces
            ))
        );

        policy.filesystem.virtual_work_root = Some(PathBuf::from("/work"));
        assert_eq!(
            probe(ProfileKind::MacOSSeatbelt, &policy),
            Err(SandboxError::MissingControl(Control::PathVirtualization))
        );
    }

    #[test]
    fn stage_copy_on_write_clones_nested_tree_without_mutating_source()
    -> Result<(), Box<dyn std::error::Error>> {
        let dir = tempfile::tempdir()?;
        let src = dir.path().join("src");
        let dst = dir.path().join("dst");
        fs::create_dir_all(src.join("nested"))?;
        fs::write(src.join("nested/file.txt"), b"hello")?;
        stage_copy_on_write(&src, &dst)?;
        assert_eq!(fs::read(dst.join("nested/file.txt"))?, b"hello");
        fs::write(dst.join("nested/file.txt"), b"mutated")?;
        assert_eq!(fs::read(src.join("nested/file.txt"))?, b"hello");
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn requested_symlink_file_grants_preserve_requested_path()
    -> Result<(), Box<dyn std::error::Error>> {
        let dir = tempfile::tempdir()?;
        let root = fs::canonicalize(dir.path())?;
        let target = root.join("libdash.so");
        fs::write(&target, b"elf")?;
        let link = root.join("link.so");
        std::os::unix::fs::symlink(&target, &link)?;
        let dir_link = root.join("dir-link");
        std::os::unix::fs::symlink(&root, &dir_link)?;
        let policy = sample_policy(target.clone(), target.clone(), root.join("work"));
        let overlays =
            collect_requested_file_grants(&policy, &[link.clone(), dir_link], Some(link.as_path()));
        assert_eq!(overlays, vec![(link, target)]);
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn pgroup_timeout_kills_sleeping_descendants() {
        let mut cmd = Command::new("/bin/sh");
        let _ = cmd.args(["-c", "sleep 30 & sleep 30"]);
        let start = Instant::now();
        let result = run_with_pgroup_timeout(
            &mut cmd,
            150,
            "test-timeout".to_owned(),
            BTreeSet::from([Control::Descendants]),
        );
        assert_eq!(result, Err(SandboxError::TimedOut));
        assert!(start.elapsed() < Duration::from_secs(3));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn seatbelt_hostile_child() -> Result<(), Box<dyn std::error::Error>> {
        let Ok(root_str) = std::env::var("ISOMER_SEATBELT_CHILD_ROOT") else {
            return Ok(());
        };
        let root = PathBuf::from(root_str);
        let allowed_in = root.join("in");
        let work = root.join("work");
        let hidden = root.join("hidden.txt");
        let alias = work.join("alias.txt");
        let escape = root.join("escape.txt");

        let policy = sample_policy(allowed_in.clone(), PathBuf::from("/usr/bin"), work.clone());
        let canonical = canonicalize_policy(&policy)?;
        let sbpl = render_sbpl(&canonical)?;
        apply_seatbelt_current_process(&sbpl)?;

        // 1. Allowed read-only input succeeds.
        let content = fs::read_to_string(allowed_in.join("data.txt"))?;
        assert_eq!(content, "allowed");

        // 2. Allowed write inside private work dir succeeds.
        fs::write(work.join("out.txt"), b"written")?;

        // 3. Writing to read-only input fails with EPERM.
        let ro_write = fs::write(allowed_in.join("data.txt"), b"tamper");
        assert_eq!(
            ro_write.err().and_then(|e| e.raw_os_error()),
            Some(1),
            "expected EPERM writing to read-only input"
        );

        // 4. Reading an undeclared sibling file fails with EPERM.
        let hidden_read = fs::read(&hidden);
        assert_eq!(
            hidden_read.err().and_then(|e| e.raw_os_error()),
            Some(1),
            "expected EPERM reading undeclared file"
        );

        // 5. Reading through a symlink inside work pointing to undeclared file fails with EPERM.
        let alias_read = fs::read(&alias);
        assert_eq!(
            alias_read.err().and_then(|e| e.raw_os_error()),
            Some(1),
            "expected EPERM reading symlink escape"
        );

        // 6. Writing outside private work dir fails with EPERM.
        let escape_write = fs::write(&escape, b"nope");
        assert_eq!(
            escape_write.err().and_then(|e| e.raw_os_error()),
            Some(1),
            "expected EPERM writing outside work dir"
        );

        // 7. Network egress fails with EPERM.
        let net = std::net::TcpStream::connect("127.0.0.1:1");
        assert_eq!(
            net.err().and_then(|e| e.raw_os_error()),
            Some(1),
            "expected EPERM on network connect under NetworkPolicy::Deny"
        );
        Ok(())
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn seatbelt_abi_enforces_hostile_fixtures() -> Result<(), Box<dyn std::error::Error>> {
        let dir = tempfile::tempdir()?;
        let root = fs::canonicalize(dir.path())?;
        let allowed_in = root.join("in");
        let work = root.join("work");
        fs::create_dir_all(&allowed_in)?;
        fs::create_dir_all(&work)?;
        fs::write(allowed_in.join("data.txt"), b"allowed")?;
        fs::write(root.join("hidden.txt"), b"secret")?;
        std::os::unix::fs::symlink(root.join("hidden.txt"), work.join("alias.txt"))?;

        let exe = std::env::current_exe()?;
        let mut cmd = Command::new(exe);
        let _ = cmd
            .args([
                "--exact",
                "sandbox::tests::seatbelt_hostile_child",
                "--test-threads=1",
                "--nocapture",
            ])
            .env_clear()
            .env("ISOMER_SEATBELT_CHILD_ROOT", &root);
        let outcome = run_with_pgroup_timeout(
            &mut cmd,
            10_000,
            "seatbelt-abi-test".to_owned(),
            ProfileKind::MacOSSeatbelt.offered_controls(),
        )?;
        assert_eq!(
            outcome.exit_code,
            0,
            "seatbelt child failed:\nstdout: {}\nstderr: {}",
            String::from_utf8_lossy(&outcome.stdout),
            String::from_utf8_lossy(&outcome.stderr)
        );
        assert_eq!(fs::read_to_string(work.join("out.txt"))?, "written");
        assert!(!root.join("escape.txt").exists());
        Ok(())
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_namespaces_hostile_child() -> Result<(), Box<dyn std::error::Error>> {
        let Ok(root_str) = std::env::var("ISOMER_LINUX_NS_CHILD_ROOT") else {
            return Ok(());
        };
        let root = PathBuf::from(root_str);
        let allowed_in = root.join("in");
        let work = root.join("work");
        let hidden = root.join("hidden.txt");

        let mut policy = sample_policy(allowed_in.clone(), PathBuf::from("/usr/bin"), work.clone());
        policy.ipc = IpcPolicy::Deny;
        policy.filesystem.executable.push(std::env::current_exe()?);
        let canonical = canonicalize_policy(&policy)?;

        let live_port: u16 = std::env::var("ISOMER_LINUX_NS_HOST_PORT")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(1);

        // Rust's libtest runs each test on a worker thread even with --test-threads=1,
        // and Linux unshare(CLONE_NEWUSER) returns EINVAL in a multi-threaded process.
        // Fork once so the sandboxed child is strictly single-threaded, matching `isomer linux-ns-exec`.
        // SAFETY: test-only fork to obtain a single-threaded process before unshare(CLONE_NEWUSER).
        let child = unsafe { fork() };
        assert!(child >= 0, "fork before unshare failed");
        if child == 0 {
            let run = || -> Result<(), Box<dyn std::error::Error>> {
                use std::os::fd::AsRawFd;
                let extra = fs::File::open(allowed_in.join("data.txt"))?;
                let extra_fd = extra.as_raw_fd();
                std::mem::forget(extra);
                close_extra_fds_linux()?;
                // 0. Extra FD above stderr must be closed (EBADF on close).
                // SAFETY: probing closed descriptor returns -1 with EBADF.
                assert_eq!(
                    unsafe { close(extra_fd) },
                    -1,
                    "expected extra FD to be closed"
                );

                unshare_linux_namespaces(&canonical)?;
                // Enter a dedicated PID namespace as PID 1, mount fresh /proc,
                // pivot into the staged root, and drop capabilities before assertions.
                // SAFETY: unshare(CLONE_NEWPID) inside the user namespace.
                assert_eq!(
                    unsafe { unshare(CLONE_NEWPID) },
                    0,
                    "unshare CLONE_NEWPID failed"
                );
                // SAFETY: single-threaded child forks PID-1 grandchild.
                let pid = unsafe { fork() };
                assert!(pid >= 0, "fork after CLONE_NEWPID failed");
                if pid == 0 {
                    let sandboxed = || -> Result<(), Box<dyn std::error::Error>> {
                        if arm_pdeathsig_sigkill().is_err() {
                            std::process::exit(125);
                        }
                        if std::process::id() != 1 {
                            std::process::exit(42);
                        }
                        pivot_into_staged_root(&canonical, true)?;
                        // Fresh procfs must serve /proc/self/exe and /proc/self/maps.
                        let _ = fs::symlink_metadata("/proc/self/exe")?;
                        assert!(
                            !fs::read_to_string("/proc/self/maps")?.is_empty(),
                            "expected fresh /proc/self/maps to be readable"
                        );

                        // 1. Undeclared host paths are unreachable after pivot_root + detach.
                        assert!(
                            fs::read(&hidden).is_err(),
                            "expected undeclared sibling file to be unreachable after pivot_root"
                        );
                        assert!(
                            !Path::new("/etc/passwd").exists(),
                            "expected /etc/passwd to be absent inside pivoted tmpfs root"
                        );

                        // 2. Allowed read-only input succeeds.
                        assert_eq!(fs::read_to_string(allowed_in.join("data.txt"))?, "allowed");

                        // 3. Writing to read-only bind mount fails with EROFS (30) or EACCES (13).
                        let ro_write = fs::write(allowed_in.join("data.txt"), b"tamper");
                        assert!(ro_write.is_err(), "expected read-only mount write to fail");

                        // 4. Writing inside private work dir succeeds.
                        fs::write(work.join("out.txt"), b"written-in-pivot-root")?;

                        // 5. Network connect to a LIVE host loopback listener fails inside CLONE_NEWNET.
                        let net = std::net::TcpStream::connect(("127.0.0.1", live_port));
                        assert!(
                            net.is_err(),
                            "expected connect to live host listener on port {live_port} to fail in CLONE_NEWNET"
                        );

                        // 6. Drop all capabilities so hostile RW remount of read-only input fails EPERM.
                        drop_all_linux_capabilities()?;
                        let c_in = CString::new(allowed_in.as_os_str().as_encoded_bytes())?;
                        // Hostile remount of read-only input back to RW must fail EPERM.
                        // SAFETY: testing kernel refusal of mount(MS_BIND | MS_REMOUNT) without CAP_SYS_ADMIN.
                        let rc = unsafe {
                            mount(
                                std::ptr::null(),
                                c_in.as_ptr(),
                                std::ptr::null(),
                                MS_BIND | MS_REMOUNT,
                                std::ptr::null(),
                            )
                        };
                        if rc == 0 {
                            std::process::exit(44);
                        }
                        Ok(())
                    };
                    match sandboxed() {
                        Ok(()) => std::process::exit(0),
                        Err(err) => {
                            let _ = io::Write::write_all(
                                &mut io::stderr(),
                                format!("{err}\n").as_bytes(),
                            );
                            std::process::exit(101);
                        }
                    }
                }
                let mut status: c_int = 0;
                // SAFETY: waitpid on direct child pid.
                let waited = unsafe { waitpid(pid, &raw mut status, 0) };
                assert_eq!(waited, pid);
                assert_eq!(
                    std::process::ExitStatus::from_raw(status).code(),
                    Some(0),
                    "expected child inside CLONE_NEWPID to pass hostile assertions"
                );
                Ok(())
            };
            match run() {
                Ok(()) => std::process::exit(0),
                Err(err) => {
                    let _ = io::Write::write_all(&mut io::stderr(), format!("{err}\n").as_bytes());
                    std::process::exit(101);
                }
            }
        }
        let mut status: c_int = 0;
        // SAFETY: waitpid on forked single-threaded sandbox child.
        let waited = unsafe { waitpid(child, &raw mut status, 0) };
        assert_eq!(waited, child);
        assert_eq!(
            std::process::ExitStatus::from_raw(status).code(),
            Some(0),
            "single-threaded Linux namespace child failed"
        );
        Ok(())
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_namespaces_enforce_hostile_fixtures() -> Result<(), Box<dyn std::error::Error>> {
        let dir = tempfile::tempdir()?;
        let root = fs::canonicalize(dir.path())?;
        let allowed_in = root.join("in");
        let work = root.join("work");
        fs::create_dir_all(&allowed_in)?;
        fs::create_dir_all(&work)?;
        fs::write(allowed_in.join("data.txt"), b"allowed")?;
        fs::write(root.join("hidden.txt"), b"secret")?;

        // Bind a live host loopback listener so the child proves CLONE_NEWNET
        // blocks a genuinely listening port, not merely an unbound one.
        let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
        let live_port = listener.local_addr()?.port();

        let exe = std::env::current_exe()?;
        let mut cmd = Command::new(exe);
        let _ = cmd
            .args([
                "--exact",
                "sandbox::tests::linux_namespaces_hostile_child",
                "--test-threads=1",
                "--nocapture",
            ])
            .env_clear()
            .env("ISOMER_LINUX_NS_CHILD_ROOT", &root)
            .env("ISOMER_LINUX_NS_HOST_PORT", live_port.to_string());
        let outcome = run_with_pgroup_timeout(
            &mut cmd,
            10_000,
            "linux-ns-test".to_owned(),
            ProfileKind::LinuxNamespaces.offered_controls(),
        )?;
        drop(listener);
        assert_eq!(
            outcome.exit_code,
            0,
            "linux namespace child failed:\nstdout: {}\nstderr: {}",
            String::from_utf8_lossy(&outcome.stdout),
            String::from_utf8_lossy(&outcome.stderr)
        );
        assert_eq!(
            fs::read_to_string(work.join("out.txt"))?,
            "written-in-pivot-root"
        );
        assert!(
            !work.join(".isomer-newroot").exists(),
            "pivot staging root must live outside out_dir"
        );
        let leftover_staging = fs::read_dir(&root)?.flatten().any(|entry| {
            entry
                .file_name()
                .to_string_lossy()
                .starts_with(".isomer-newroot-")
        });
        assert!(
            !leftover_staging,
            "unique pivot staging directory must be removed on cleanup"
        );
        Ok(())
    }

    #[test]
    fn virtual_work_root_remaps_work_tree_paths() -> Result<(), Box<dyn std::error::Error>> {
        let root = PathBuf::from("/tmp/root/sealed-abc");
        let out = root.join("out");
        let tmp = root.join("tmp");
        let mut policy = sample_policy(root.join("in"), PathBuf::from("/usr/bin"), out.clone());
        policy.filesystem.read_write = vec![out.clone(), tmp];
        policy.filesystem.virtual_work_root = Some(PathBuf::from("/work"));
        assert_eq!(virtual_work_root_host(&policy)?, root);
        let newroot = Path::new("/staging/newroot");
        let virtual_root = policy.filesystem.virtual_work_root.as_deref();
        assert_eq!(
            staged_grant_destination(newroot, Some(&root), virtual_root, &out)?,
            newroot.join("work/out")
        );
        assert_eq!(
            staged_grant_destination(
                newroot,
                Some(&root),
                virtual_root,
                Path::new("/usr/bin/tool")
            )?,
            newroot.join("usr/bin/tool")
        );
        assert!(matches!(
            staged_grant_destination(newroot, Some(&root), virtual_root, Path::new("/work/tool")),
            Err(SandboxError::InvalidPolicy(_))
        ));
        assert_eq!(
            virtual_runtime_path(&root, Path::new("/work"), &root.join("in/tool")),
            PathBuf::from("/work/in/tool")
        );
        assert_eq!(
            virtualize_env_value(&root, Path::new("/work"), "/tmp/root/sealed-abc/in"),
            "/work/in"
        );
        assert_eq!(
            virtualize_env_value(&root, Path::new("/work"), "keep-me"),
            "keep-me"
        );
        Ok(())
    }

    #[test]
    fn pivot_staging_root_is_unique_sibling_outside_out_dir()
    -> Result<(), Box<dyn std::error::Error>> {
        let dir = tempfile::tempdir()?;
        let work = dir.path().join("work");
        fs::create_dir_all(&work)?;
        let out = work.join("out");
        fs::create_dir_all(&out)?;
        let policy = sample_policy(PathBuf::from("/ro"), PathBuf::from("/rx"), out.clone());
        let first = create_pivot_staging_root(&policy)?;
        let second = create_pivot_staging_root(&policy)?;
        assert_ne!(first, second);
        assert_eq!(first.parent(), Some(work.as_path()));
        let name = first
            .file_name()
            .ok_or("missing staging basename")?
            .to_string_lossy();
        assert!(
            name.starts_with(&format!(".isomer-newroot-{}-", std::process::id())),
            "unexpected staging name {name}"
        );
        assert!(first.is_dir());
        assert!(!first.starts_with(&out));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::symlink_metadata(&first)?.permissions().mode() & 0o777;
            assert_eq!(mode, 0o700, "staging dir must be private (0700)");
            let link = work.join(".isomer-newroot-link");
            std::os::unix::fs::symlink(&out, &link)?;
            assert!(create_private_dir(&link).is_err());
            assert!(out.is_dir(), "symlink target must not be followed");
            fs::remove_file(&link)?;
        }
        fs::remove_dir(&first)?;
        fs::remove_dir(&second)?;

        let mut missing_rw = policy.clone();
        missing_rw.filesystem.read_write.clear();
        assert!(matches!(
            create_pivot_staging_root(&missing_rw),
            Err(SandboxError::InvalidPolicy(_))
        ));

        let mut rootless = policy;
        rootless.filesystem.read_write = vec![PathBuf::from("/")];
        assert!(matches!(
            create_pivot_staging_root(&rootless),
            Err(SandboxError::InvalidPolicy(_))
        ));
        Ok(())
    }

    #[test]
    fn mountinfo_paths_under_selects_dst_and_submounts() {
        let mountinfo = concat!(
            "100 1 8:1 / / rw,relatime - ext4 /dev/sda1 rw\n",
            "101 100 0:5 / /work rw - tmpfs tmpfs rw\n",
            "102 101 0:6 / /work/.isomer-newroot-1-abc rw - tmpfs tmpfs rw\n",
            "103 102 0:7 / /work/.isomer-newroot-1-abc/usr rw - tmpfs tmpfs rw\n",
            "104 103 0:8 / /work/.isomer-newroot-1-abc/usr/lib rw - tmpfs tmpfs rw\n",
            "105 103 0:9 / /work/.isomer-newroot-1-abc/usr/bin rw - tmpfs tmpfs rw\n",
            "106 100 0:10 / /work/.isomer-newroot-1-abc-other rw - tmpfs tmpfs rw\n",
        );
        let dst = Path::new("/work/.isomer-newroot-1-abc");
        let paths = mountinfo_paths_under(dst, mountinfo);
        assert_eq!(
            paths,
            vec![
                PathBuf::from("/work/.isomer-newroot-1-abc/usr/lib"),
                PathBuf::from("/work/.isomer-newroot-1-abc/usr/bin"),
                PathBuf::from("/work/.isomer-newroot-1-abc/usr"),
                PathBuf::from("/work/.isomer-newroot-1-abc"),
            ]
        );
        assert_eq!(unescape_mountinfo_field(r"/work/a\040b"), "/work/a b");
    }

    #[test]
    fn probe_reports_only_controls_required_by_policy() -> Result<(), Box<dyn std::error::Error>> {
        let policy = sample_policy(
            PathBuf::from("/ro"),
            PathBuf::from("/rx"),
            PathBuf::from("/tmp/work"),
        );
        let enforced = probe(ProfileKind::WasmPure, &policy)?;
        assert!(enforced.contains(&Control::ImmutableInputs));
        assert!(enforced.contains(&Control::PrivateWrites));
        assert!(enforced.contains(&Control::CleanEnvironment));
        assert!(enforced.contains(&Control::ClosedDescriptors));
        assert!(enforced.contains(&Control::NoNetwork));
        assert!(enforced.contains(&Control::Descendants));
        assert!(!enforced.contains(&Control::ControlledClock));
        assert!(!enforced.contains(&Control::ControlledEntropy));
        assert!(!enforced.contains(&Control::DependencyTrace));
        assert!(!enforced.contains(&Control::NoAmbientIpc));
        Ok(())
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn procfs_mount_targets_newroot_proc_with_hardened_flags() {
        let newroot = Path::new("/work/.isomer-newroot");
        assert_eq!(
            procfs_mount_point(newroot),
            PathBuf::from("/work/.isomer-newroot/proc")
        );
        let flags = LINUX_PROCFS_MOUNT_FLAGS;
        assert_eq!(flags & MS_NOSUID, MS_NOSUID);
        assert_eq!(flags & MS_NODEV, MS_NODEV);
        assert_eq!(flags & MS_NOEXEC, MS_NOEXEC);
        assert_eq!(flags & MS_RDONLY, 0);
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    fn encode_test_run_frame(fields: &[&str]) -> Vec<u8> {
        let mut frame = Vec::new();
        for field in fields {
            if !frame.is_empty() {
                frame.push(0);
            }
            frame.extend_from_slice(field.as_bytes());
        }
        frame
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn framed_runner_parses_sealed_protocol() -> Result<(), Box<dyn std::error::Error>> {
        let frame = encode_test_run_frame(&[
            "/usr/bin/isomer",
            "/bin/tool",
            "/tmp/work",
            "5000",
            "deny",
            "1",
            "/tmp/in",
            "1",
            "/bin/tool",
            "1",
            "/tmp/out",
            "2",
            "--flag",
            "arg",
            "2",
            "A=1",
            "B=two",
            "/work",
        ]);
        let parsed = parse_sandbox_run_frame(&frame)?;
        assert_eq!(parsed.helper_path, "/usr/bin/isomer");
        assert_eq!(parsed.program, "/bin/tool");
        assert_eq!(parsed.cwd, "/tmp/work");
        assert_eq!(parsed.virtual_work_root, Some(PathBuf::from("/work")));
        assert_eq!(parsed.argv, vec!["--flag", "arg"]);
        assert_eq!(parsed.policy.limits.timeout_ms, 5_000);
        assert_eq!(parsed.policy.network, NetworkPolicy::Deny);
        assert!(parsed.policy.environment.clear);
        assert!(parsed.policy.environment.close_extra_fds);
        assert_eq!(
            parsed.policy.filesystem.read_only,
            vec![PathBuf::from("/tmp/in")]
        );
        assert_eq!(
            parsed.policy.filesystem.executable,
            vec![PathBuf::from("/bin/tool")]
        );
        assert_eq!(
            parsed.policy.filesystem.read_write,
            vec![PathBuf::from("/tmp/out")]
        );
        assert_eq!(
            parsed.policy.environment.vars,
            vec![
                ("A".to_owned(), "1".to_owned()),
                ("B".to_owned(), "two".to_owned()),
            ]
        );
        Ok(())
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn framed_runner_rejects_malformed_frames() {
        let base: Vec<&str> = vec![
            "/usr/bin/isomer",
            "/bin/tool",
            "/tmp/work",
            "5000",
            "deny",
            "1",
            "/tmp/in",
            "1",
            "/bin/tool",
            "1",
            "/tmp/out",
            "0",
            "1",
            "A=1",
            "",
        ];
        let valid = encode_test_run_frame(&base);
        assert!(parse_sandbox_run_frame(&valid).is_ok());

        let truncated = encode_test_run_frame(&base[..5]);
        assert!(matches!(
            parse_sandbox_run_frame(&truncated),
            Err(SandboxError::InvalidPolicy(_))
        ));

        let missing_virtual_root = encode_test_run_frame(&base[..base.len() - 1]);
        assert!(matches!(
            parse_sandbox_run_frame(&missing_virtual_root),
            Err(SandboxError::InvalidPolicy(_))
        ));

        let mut relative_virtual_root = base.clone();
        relative_virtual_root[base.len() - 1] = "work";
        assert!(matches!(
            parse_sandbox_run_frame(&encode_test_run_frame(&relative_virtual_root)),
            Err(SandboxError::InvalidPolicy(_))
        ));

        let mut traversal_virtual_root = base.clone();
        traversal_virtual_root[base.len() - 1] = "/work/../escape";
        assert!(matches!(
            parse_sandbox_run_frame(&encode_test_run_frame(&traversal_virtual_root)),
            Err(SandboxError::InvalidPolicy(_))
        ));

        let mut bad_timeout = base.clone();
        bad_timeout[3] = "not-a-number";
        assert!(matches!(
            parse_sandbox_run_frame(&encode_test_run_frame(&bad_timeout)),
            Err(SandboxError::InvalidPolicy(_))
        ));

        let mut bad_network = base.clone();
        bad_network[4] = "host-only";
        assert!(matches!(
            parse_sandbox_run_frame(&encode_test_run_frame(&bad_network)),
            Err(SandboxError::InvalidPolicy(_))
        ));

        let mut relative_helper = base.clone();
        relative_helper[0] = "isomer";
        assert!(matches!(
            parse_sandbox_run_frame(&encode_test_run_frame(&relative_helper)),
            Err(SandboxError::InvalidPolicy(_))
        ));

        let mut malformed_env = base.clone();
        malformed_env[13] = "missing-equals";
        assert!(matches!(
            parse_sandbox_run_frame(&encode_test_run_frame(&malformed_env)),
            Err(SandboxError::InvalidPolicy(_))
        ));

        let mut trailing = base;
        trailing.push("extra");
        assert!(matches!(
            parse_sandbox_run_frame(&encode_test_run_frame(&trailing)),
            Err(SandboxError::InvalidPolicy(_))
        ));

        let invalid_utf8 = [0xff_u8, 0xfe_u8];
        assert!(matches!(
            parse_sandbox_run_frame(&invalid_utf8),
            Err(SandboxError::InvalidPolicy(_))
        ));
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn format_run_outcome_json_escapes_fields() {
        let outcome = RunOutcome {
            exit_code: 3,
            stdout: Vec::new(),
            stderr: b"line1\n\"quoted\"".to_vec(),
            fingerprint: "linux-namespaces/v1:abc".to_owned(),
            enforced: BTreeSet::from([Control::ImmutableInputs, Control::NoNetwork]),
        };
        let json = format_run_outcome_json(&outcome);
        assert!(json.starts_with("{\"exit_code\":3"));
        assert!(json.contains("\"linux-namespaces/v1:abc\""));
        assert!(json.contains("\"ImmutableInputs\""));
        assert!(json.contains("\"NoNetwork\""));
        assert!(json.contains("line1\\n\\\"quoted\\\""));
    }
}
