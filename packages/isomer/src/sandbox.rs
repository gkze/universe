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
    for control in required_controls(policy) {
        if !offered.contains(&control) {
            return Err(SandboxError::MissingControl(control));
        }
    }
    Ok(offered)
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
const MNT_DETACH: c_int = 2;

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
#[cfg(all(target_os = "linux", target_arch = "aarch64"))]
const SYS_CAPSET: std::ffi::c_long = 91;
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
const SYS_CAPSET: std::ffi::c_long = 126;
#[cfg(target_os = "linux")]
const PR_SET_PDEATHSIG: c_int = 1;
#[cfg(target_os = "linux")]
const PR_SET_NO_NEW_PRIVS: c_int = 38;
#[cfg(target_os = "linux")]
const LINUX_CAPABILITY_VERSION_3: u32 = 0x2008_0522;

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
fn mirror_bind(src: &Path, newroot: &Path, readonly: bool) -> Result<(), SandboxError> {
    if !src.exists() {
        return Ok(());
    }
    let rel = src.strip_prefix("/").unwrap_or(src);
    let dst = newroot.join(rel);
    if src.is_dir() {
        fs::create_dir_all(&dst)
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
            .open(&dst)
            .map_err(|err| SandboxError::Io(format!("touch {} failed: {err}", dst.display())))?;
    }
    bind_mount_rw(src, &dst)?;
    if readonly {
        let c_dst = CString::new(dst.as_os_str().as_encoded_bytes())
            .map_err(|err| SandboxError::InvalidPolicy(format!("NUL byte in mount path: {err}")))?;
        // Preserve locked parent-namespace mount flags so unprivileged MS_REMOUNT succeeds.
        // SAFETY: LinuxStatvfs is a plain C struct; zeroed before statvfs populates it.
        let mut svfs: LinuxStatvfs = unsafe { std::mem::zeroed() };
        // SAFETY: c_dst is NUL-terminated and svfs is a valid out pointer.
        let preserved = if unsafe { statvfs(c_dst.as_ptr(), &raw mut svfs) } == 0 {
            svfs.f_flag
                & (MS_NOSUID | MS_NODEV | MS_NOEXEC | MS_NOATIME | MS_NODIRATIME | MS_RELATIME)
        } else {
            0
        };
        // SAFETY: remount mirrored bind mount read-only while preserving locked flags.
        if unsafe {
            mount(
                std::ptr::null(),
                c_dst.as_ptr(),
                std::ptr::null(),
                MS_BIND | MS_REMOUNT | MS_RDONLY | preserved,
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
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn pivot_into_staged_root(policy: &SandboxPolicy) -> Result<(), SandboxError> {
    let Some(work) = policy.filesystem.read_write.first() else {
        return Err(SandboxError::InvalidPolicy(
            "LinuxNamespaces requires at least one read_write root for pivot_root".to_owned(),
        ));
    };
    let newroot = work.join(".isomer-newroot");
    fs::create_dir_all(&newroot)
        .map_err(|err| SandboxError::Io(format!("create newroot failed: {err}")))?;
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
        mirror_bind(Path::new(dev), &newroot, false)?;
    }
    for path in policy
        .filesystem
        .read_only
        .iter()
        .chain(&policy.filesystem.executable)
    {
        mirror_bind(path, &newroot, true)?;
    }
    for path in &policy.filesystem.read_write {
        mirror_bind(path, &newroot, false)?;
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
}

/// Apply rootless Linux namespaces (User + Mount + UTS + optional Net/IPC),
/// read-only bind mounts, and optional `virtual_work_root` to the current
/// single-threaded helper process before `exec`.
///
/// # Errors
/// Returns `SandboxError` if `probe`, `unshare`, UID/GID mapping, or `mount` fails.
#[cfg(target_os = "linux")]
pub fn apply_linux_namespaces_current_process(policy: &SandboxPolicy) -> Result<(), SandboxError> {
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

    // Pivot into a private tmpfs rootfs containing only declared grants so
    // undeclared host paths are completely unreachable.
    pivot_into_staged_root(policy)?;

    // Ensure child dies with SIGKILL if parent disappears.
    // SAFETY: prctl(PR_SET_PDEATHSIG, SIGKILL) is a standard Linux syscall.
    let _ = unsafe { prctl(PR_SET_PDEATHSIG, 9, 0, 0, 0) };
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
    let canonical = canonicalize_policy(policy)?;
    apply_linux_namespaces_current_process(&canonical)?;
    drop_all_linux_capabilities()?;
    let target_cwd = canonical
        .filesystem
        .virtual_work_root
        .as_deref()
        .unwrap_or(cwd);
    let mut cmd = Command::new(program);
    let _ = cmd.args(args).current_dir(target_cwd);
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

/// Spawn a child in its own process group with optional piped stdin, a wall-clock
/// timeout, and guaranteed process-group teardown (`SIGKILL` to `-pgid`) on timeout.
///
/// # Errors
/// Returns `SandboxError::TimedOut` if `timeout_ms` expires, or `SandboxError::Io`
/// if spawning or reading output fails.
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

#[cfg(target_os = "macos")]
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

#[cfg(target_os = "macos")]
struct ParsedSeatbeltRunFrame<'a> {
    helper_path: &'a str,
    program: &'a str,
    cwd: &'a str,
    argv: Vec<String>,
    policy: SandboxPolicy,
}

#[cfg(target_os = "macos")]
const MAX_FRAME_ITEMS: usize = 4096;

#[cfg(target_os = "macos")]
fn next_frame_field<'a>(
    parts: &mut std::slice::Split<'a, u8, fn(&u8) -> bool>,
) -> Result<&'a str, SandboxError> {
    let slice = parts
        .next()
        .ok_or_else(|| SandboxError::InvalidPolicy("truncated seatbelt-run frame".to_owned()))?;
    std::str::from_utf8(slice)
        .map_err(|err| SandboxError::InvalidPolicy(format!("non-UTF-8 frame field: {err}")))
}

#[cfg(target_os = "macos")]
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

#[cfg(target_os = "macos")]
fn parse_seatbelt_run_frame(bytes: &[u8]) -> Result<ParsedSeatbeltRunFrame<'_>, SandboxError> {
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
    if parts.next().is_some() {
        return Err(SandboxError::InvalidPolicy(
            "unexpected trailing fields in seatbelt-run frame".to_owned(),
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
    Ok(ParsedSeatbeltRunFrame {
        helper_path,
        program,
        cwd,
        argv,
        policy,
    })
}

#[cfg(target_os = "macos")]
fn run_sealed_seatbelt_framed(bytes: &[u8]) -> Result<String, SandboxError> {
    let ParsedSeatbeltRunFrame {
        helper_path,
        program,
        cwd,
        argv,
        policy,
    } = parse_seatbelt_run_frame(bytes)?;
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
    Ok(json)
}

#[cfg(not(target_os = "macos"))]
const fn run_sealed_seatbelt_framed(_bytes: &[u8]) -> Result<String, SandboxError> {
    Err(SandboxError::UnsupportedPlatform(
        ProfileKind::MacOSSeatbelt,
    ))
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
    match run_sealed_seatbelt_framed(bytes) {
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
            virtual_work_root: None,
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
    close_extra_fds_linux()?;
    let canonical = canonicalize_policy(&policy)?;
    apply_linux_namespaces_current_process(&canonical)?;
    // Unshare PID namespace after CLONE_NEWUSER so rootless unshare succeeds,
    // then fork so the child enters the new PID namespace as PID 1.
    // SAFETY: unshare(CLONE_NEWPID) inside the already-created user namespace.
    if unsafe { unshare(CLONE_NEWPID) } != 0 {
        return Err(SandboxError::Io(format!(
            "unshare CLONE_NEWPID failed: {}",
            io::Error::last_os_error()
        )));
    }
    // SAFETY: single-threaded helper forks PID 1 child into the new PID namespace.
    let pid = unsafe { fork() };
    if pid < 0 {
        return Err(SandboxError::Io(format!(
            "fork failed: {}",
            io::Error::last_os_error()
        )));
    }
    if pid == 0 {
        // Re-arm PDEATHSIG inside the child (Linux clears PDEATHSIG across fork).
        // SAFETY: prctl(PR_SET_PDEATHSIG, SIGKILL) is a standard Linux syscall.
        let _ = unsafe { prctl(PR_SET_PDEATHSIG, 9, 0, 0, 0) };
        // Drop all capabilities and lock no_new_privs BEFORE exec so the sandboxed
        // child cannot undo read-only bind mounts via mount(MS_BIND | MS_REMOUNT).
        if let Err(err) = drop_all_linux_capabilities() {
            let _ = io::Write::write_all(
                &mut io::stderr(),
                format!("linux-ns-exec: {err}\n").as_bytes(),
            );
            std::process::exit(125);
        }
        let mut cmd = Command::new(program);
        let _ = cmd.args(&argv).current_dir(cwd);
        if canonical.environment.clear {
            let _ = cmd.env_clear();
        }
        for (key, value) in &canonical.environment.vars {
            let _ = cmd.env(key, value);
        }
        let err = cmd.exec();
        let _ = io::Write::write_all(
            &mut io::stderr(),
            format!("linux-ns-exec: exec {program} failed: {err}\n").as_bytes(),
        );
        std::process::exit(if err.kind() == io::ErrorKind::NotFound {
            127
        } else {
            126
        });
    }
    let mut status: c_int = 0;
    // SAFETY: waitpid on direct child pid with valid out pointer.
    let waited = unsafe { waitpid(pid, &raw mut status, 0) };
    if waited < 0 {
        return Err(SandboxError::Io(format!(
            "waitpid failed: {}",
            io::Error::last_os_error()
        )));
    }
    let exit_status = std::process::ExitStatus::from_raw(status);
    Ok(exit_status
        .code()
        .or_else(|| exit_status.signal().map(|sig| 128 + sig))
        .unwrap_or(126))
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

                apply_linux_namespaces_current_process(&canonical)?;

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

                // 6. CLONE_NEWPID + fork enters a dedicated PID namespace as PID 1,
                //    then drops all capabilities so hostile RW remount of read-only input fails EPERM.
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
                    let my_pid = std::process::id();
                    if my_pid != 1 {
                        std::process::exit(42);
                    }
                    if drop_all_linux_capabilities().is_err() {
                        std::process::exit(43);
                    }
                    let c_in = CString::new(allowed_in.as_os_str().as_encoded_bytes())
                        .expect("valid input path");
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
                    std::process::exit(0);
                }
                let mut status: c_int = 0;
                // SAFETY: waitpid on direct child pid.
                let waited = unsafe { waitpid(pid, &raw mut status, 0) };
                assert_eq!(waited, pid);
                assert_eq!(
                    std::process::ExitStatus::from_raw(status).code(),
                    Some(0),
                    "expected child inside CLONE_NEWPID to observe PID 1"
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
        Ok(())
    }
}
