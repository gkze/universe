//! In-memory TypeScript type-checking backed by `oxc-project/tsrs`.
//!
//! Mounts virtual files over the OS filesystem via a `tsrs_vfs::FS` overlay
//! and collects structured diagnostics through `tsrs_execute`'s
//! `System::diagnostic_sink`—zero temp files, zero subprocesses.

use std::{
    io::Write,
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicPtr, Ordering},
    },
    time::{Duration, Instant, SystemTime},
};

use napi::{Error, Result};
use napi_derive::napi;
use rustc_hash::{FxHashMap, FxHashSet};
use tsrs_ast::Diagnostic as TsrsDiagnostic;
use tsrs_compiler::Context;
use tsrs_core::{P, tspath};
use tsrs_diagnostics::Category;
use tsrs_execute::{
    execute,
    tsc::{ExitStatus, ReadWriteCloser, System},
};
use tsrs_vfs::{Entries, FS, FileInfo, FileMode, bundled, osvfs};

/// Severity category reported by `tsrs`.
#[derive(Debug)]
#[napi(string_enum = "lowercase")]
pub enum DiagnosticCategory {
    Error,
    Warning,
    Suggestion,
    Message,
}

/// One TypeScript diagnostic reported by `tsrs`.
#[derive(Debug)]
#[napi(object)]
pub struct Diagnostic {
    /// TypeScript diagnostic code (e.g. `2322` for TS2322).
    pub code: i32,
    /// Severity category.
    pub category: DiagnosticCategory,
    /// Localized human-readable message.
    pub message: String,
    /// File path where the diagnostic occurred, when associated with a file.
    pub file: Option<String>,
    /// UTF-8 byte start offset within `file`, when available.
    pub start: Option<u32>,
    /// UTF-8 byte length within `file`, when available.
    pub length: Option<u32>,
}

/// One virtual file to overlay in memory during type-checking.
#[derive(Debug)]
#[napi(object)]
pub struct VirtualFile {
    /// Absolute or cwd-relative filepath.
    pub file_name: String,
    /// In-memory UTF-8 source text.
    pub source_text: String,
}

/// State for one `check_files` call, installed into [`SYSTEM`] while the
/// call runs and released by [`StateGuard`] when it returns.
struct CallState {
    fs: Arc<dyn FS>,
    default_library_path: String,
    cwd: String,
    start: Instant,
    sink: Box<dyn Fn(P<TsrsDiagnostic>) + Sync>,
}

/// `System` that delegates to the active call's state.
///
/// `tsrs_execute::execute::command_line` requires `&'static dyn System`, so a
/// single static instance stays alive for the process while its per-call state
/// is swapped in and out under [`ActiveSystem::call`].
struct ActiveSystem {
    call: Mutex<()>,
    current: AtomicPtr<CallState>,
}

static SYSTEM: ActiveSystem = ActiveSystem {
    call: Mutex::new(()),
    current: AtomicPtr::new(std::ptr::null_mut()),
};

impl ActiveSystem {
    fn state(&self) -> Option<&'static CallState> {
        let pointer = self.current.load(Ordering::Acquire);
        if pointer.is_null() {
            None
        } else {
            // SAFETY: `install` stores a live `Box<CallState>` pointer while
            // holding the call lock, and the guard clears it and reclaims the
            // box only after `command_line` and its threads have finished.
            Some(unsafe { &*pointer })
        }
    }
}

/// RAII guard that removes the call state from [`SYSTEM`], releases the
/// overlay's source strings, and frees the boxed state on drop.
struct StateGuard {
    system: &'static ActiveSystem,
    state: *mut CallState,
    overlay: Arc<OverlayShared>,
}

impl Drop for StateGuard {
    fn drop(&mut self) {
        self.system
            .current
            .store(std::ptr::null_mut(), Ordering::Release);
        self.overlay.release();
        // SAFETY: `state` came from `Box::into_raw` in `check_files`, was
        // cleared from the global slot above, and is reclaimed exactly once
        // here after the serialized call completed.
        unsafe { drop(Box::from_raw(self.state)) };
    }
}

/// Type-check one or more in-memory virtual files against `tsconfigPath` (or
/// the working directory's `tsconfig.json` when omitted) without writing any
/// files to disk.
///
/// # Errors
///
/// Fails when the working directory cannot be determined, a lock is poisoned,
/// `tsrs` exits with a failure status, or a requested virtual file was not
/// included by the project configuration.
#[napi]
pub fn check_files(
    files: Vec<VirtualFile>,
    tsconfig_path: Option<String>,
    cwd: Option<String>,
) -> Result<Vec<Diagnostic>> {
    let call = SYSTEM
        .call
        .lock()
        .map_err(|err| Error::from_reason(format!("tsrs-effect call lock poisoned: {err}")))?;

    let base_dir = if let Some(dir) = cwd {
        tspath::normalize_path(&dir)
    } else {
        let current =
            osvfs::getwd().map_err(|err| Error::from_reason(format!("cannot read cwd: {err}")))?;
        tspath::normalize_path(&current)
    };

    let mut overlays = FxHashMap::default();
    let mut overlay_dirs: FxHashMap<String, Vec<String>> = FxHashMap::default();
    let mut requested = Vec::with_capacity(files.len());
    for entry in files {
        let abs = if Path::new(&entry.file_name).is_absolute() {
            tspath::normalize_path(&entry.file_name)
        } else {
            tspath::normalize_path(&format!("{base_dir}/{}", entry.file_name))
        };
        if let Some((parent, name)) = split_parent(&abs) {
            overlay_dirs.entry(parent).or_default().push(name);
        }
        requested.push(abs.clone());
        let _ = overlays.insert(abs, entry.source_text);
    }

    let overlay = Arc::new(OverlayShared {
        inner: osvfs::fs(),
        data: Mutex::new(Some(OverlayData {
            files: overlays,
            dirs: overlay_dirs,
            reads: FxHashSet::default(),
        })),
    });
    let fs: Arc<dyn FS> = Arc::new(bundled::wrap_fs(OverlayFs {
        shared: Arc::clone(&overlay),
    }));
    let collected: Arc<Mutex<Vec<Diagnostic>>> = Arc::new(Mutex::new(Vec::new()));
    let sink_target = Arc::clone(&collected);

    let sink: Box<dyn Fn(P<TsrsDiagnostic>) + Sync> = Box::new(move |diag| {
        if let Ok(mut guard) = sink_target.lock() {
            guard.push(to_napi_diagnostic(diag));
        }
    });

    let state = Box::into_raw(Box::new(CallState {
        fs,
        default_library_path: bundled::default_lib_path(),
        cwd: base_dir,
        start: Instant::now(),
        sink,
    }));
    SYSTEM.current.store(state, Ordering::Release);
    let guard = StateGuard {
        system: &SYSTEM,
        state,
        overlay: Arc::clone(&overlay),
    };

    let mut args = vec!["--noEmit".to_owned(), "--fast".to_owned()];
    if let Some(config) = tsconfig_path {
        args.push("-p".to_owned());
        args.push(config);
    }

    let ctx = Context::background();
    let outcome = execute::command_line(&ctx, &SYSTEM, args);
    match outcome.status {
        ExitStatus::Success
        | ExitStatus::DiagnosticsPresentOutputsSkipped
        | ExitStatus::DiagnosticsPresentOutputsGenerated => {}
        status => {
            return Err(Error::from_reason(format!(
                "tsrs command_line failed with exit status {status:?}"
            )));
        }
    }

    let diagnostics = collected
        .lock()
        .map_err(|err| Error::from_reason(format!("diagnostic lock poisoned: {err}")))?
        .drain(..)
        .collect::<Vec<_>>();
    let reads = overlay.reads();
    let unread = requested
        .iter()
        .filter(|path| !reads.contains(*path))
        .map(String::as_str)
        .collect::<Vec<_>>();
    let has_global_diagnostic = diagnostics
        .iter()
        .any(|diagnostic| diagnostic.file.is_none());
    if !unread.is_empty() && !has_global_diagnostic {
        return Err(Error::from_reason(format!(
            "tsrs did not include requested virtual file(s) in the program: {}",
            unread.join(", ")
        )));
    }

    drop(guard);
    drop(call);
    Ok(diagnostics)
}

fn split_parent(normalized: &str) -> Option<(String, String)> {
    let idx = normalized.rfind('/')?;
    let parent = if idx == 0 {
        "/".to_owned()
    } else {
        normalized[..idx].to_owned()
    };
    let name = normalized[idx + 1..].to_owned();
    (!name.is_empty()).then_some((parent, name))
}

const fn to_category(category: Category) -> DiagnosticCategory {
    match category {
        Category::Error => DiagnosticCategory::Error,
        Category::Warning => DiagnosticCategory::Warning,
        Category::Suggestion => DiagnosticCategory::Suggestion,
        Category::Message => DiagnosticCategory::Message,
    }
}

fn to_napi_diagnostic(diag: P<TsrsDiagnostic>) -> Diagnostic {
    let inner = diag.get();
    Diagnostic {
        code: inner.code(),
        category: to_category(inner.category()),
        message: inner.localize(),
        file: inner.file().map(|file| file.get().file_name().to_owned()),
        start: inner.pos(),
        length: inner.len(),
    }
}

/// Per-call overlay contents and the set of virtual paths `tsrs` actually read.
struct OverlayData {
    files: FxHashMap<String, String>,
    dirs: FxHashMap<String, Vec<String>>,
    reads: FxHashSet<String>,
}

/// Overlay storage shared by the wrapped filesystem given to `tsrs` and the
/// guard that clears its source strings after every call.
struct OverlayShared {
    inner: &'static dyn FS,
    data: Mutex<Option<OverlayData>>,
}

impl OverlayShared {
    fn reads(&self) -> FxHashSet<String> {
        self.data.lock().map_or_else(
            |_| FxHashSet::default(),
            |guard| {
                guard
                    .as_ref()
                    .map_or_else(FxHashSet::default, |data| data.reads.clone())
            },
        )
    }

    fn release(&self) {
        if let Ok(mut guard) = self.data.lock() {
            *guard = None;
        }
    }
}

/// Overlay filesystem: serves virtual files from memory and delegates all
/// other reads (`tsconfig.json`, `node_modules`, sibling sources) to disk.
struct OverlayFs {
    shared: Arc<OverlayShared>,
}

impl FS for OverlayFs {
    fn use_case_sensitive_file_names(&self) -> bool {
        self.shared.inner.use_case_sensitive_file_names()
    }

    fn file_exists(&self, path: &str) -> bool {
        if let Ok(guard) = self.shared.data.lock()
            && let Some(data) = guard.as_ref()
            && data.files.contains_key(path)
        {
            return true;
        }
        self.shared.inner.file_exists(path)
    }

    fn read_file(&self, path: &str) -> Option<String> {
        if let Ok(mut guard) = self.shared.data.lock()
            && let Some(data) = guard.as_mut()
            && let Some(content) = data.files.get(path)
        {
            let _ = data.reads.insert(path.to_owned());
            return Some(content.clone());
        }
        self.shared.inner.read_file(path)
    }

    fn write_file(&self, path: &str, _data: &str) -> std::result::Result<(), String> {
        Err(format!("tsrs-effect never writes to disk ({path})"))
    }

    fn append_file(&self, path: &str, _data: &str) -> std::result::Result<(), String> {
        Err(format!("tsrs-effect never writes to disk ({path})"))
    }

    fn remove(&self, path: &str) -> std::result::Result<(), String> {
        Err(format!("tsrs-effect never modifies disk ({path})"))
    }

    fn chtimes(
        &self,
        path: &str,
        _a_time: SystemTime,
        _m_time: SystemTime,
    ) -> std::result::Result<(), String> {
        Err(format!("tsrs-effect never modifies disk ({path})"))
    }

    fn directory_exists(&self, path: &str) -> bool {
        if let Ok(guard) = self.shared.data.lock()
            && let Some(data) = guard.as_ref()
            && data.dirs.contains_key(path)
        {
            return true;
        }
        self.shared.inner.directory_exists(path)
    }

    fn get_accessible_entries(&self, path: &str) -> Entries {
        let mut entries = self.shared.inner.get_accessible_entries(path);
        if let Ok(guard) = self.shared.data.lock()
            && let Some(data) = guard.as_ref()
            && let Some(virtual_files) = data.dirs.get(path)
        {
            for name in virtual_files {
                if !entries.files.iter().any(|existing| existing == name) {
                    entries.files.push(name.clone());
                }
            }
        }
        entries
    }

    fn stat(&self, path: &str) -> Option<FileInfo> {
        if let Ok(guard) = self.shared.data.lock()
            && let Some(data) = guard.as_ref()
            && let Some(content) = data.files.get(path)
        {
            let name = path.rsplit('/').next().unwrap_or(path).to_owned();
            return Some(FileInfo {
                name,
                size: content.len().try_into().unwrap_or(i64::MAX),
                mode: FileMode::from_bits_truncate(0o644),
                mod_time: Some(SystemTime::UNIX_EPOCH),
            });
        }
        self.shared.inner.stat(path)
    }

    fn realpath(&self, path: &str) -> String {
        if let Ok(guard) = self.shared.data.lock()
            && let Some(data) = guard.as_ref()
            && data.files.contains_key(path)
        {
            return path.to_owned();
        }
        self.shared.inner.realpath(path)
    }
}

impl System for ActiveSystem {
    fn fs(&self) -> Arc<dyn FS> {
        match self.state() {
            Some(state) => Arc::clone(&state.fs),
            None => Arc::new(osvfs::fs()),
        }
    }

    fn default_library_path(&self) -> &str {
        self.state()
            .map_or("", |state| state.default_library_path.as_str())
    }

    fn get_current_directory(&self) -> &str {
        self.state().map_or(".", |state| state.cwd.as_str())
    }

    fn write(&self, _text: &str) {}

    fn flush(&self) {}

    fn write_output_is_tty(&self) -> bool {
        false
    }

    fn get_environment_variable(&self, name: &str) -> Option<String> {
        std::env::var(name).ok()
    }

    fn spawn(
        &self,
        _command: &[String],
        _dir: &str,
        _stderr: Option<Box<dyn Write + Send>>,
    ) -> std::result::Result<ReadWriteCloser, String> {
        Err("tsrs-effect does not spawn external processes".to_owned())
    }

    fn now(&self) -> Instant {
        Instant::now()
    }

    fn since_start(&self) -> Duration {
        self.state()
            .map_or(Duration::ZERO, |state| state.start.elapsed())
    }

    fn diagnostic_sink(&self) -> Option<&(dyn Fn(P<TsrsDiagnostic>) + Sync)> {
        let state = self.state()?;
        Some(&*state.sink)
    }
}
