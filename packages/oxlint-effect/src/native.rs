//! Lint source text in memory with Oxlint's native rules, the way Oxlint's
//! language server does: a one-file virtual file system fed to
//! `LintService::run_source`. JS plugins and type-aware rules live in the
//! Oxlint app, not in `oxc_linter`, so they don't run here.
//!
//! Diagnostics reuse `oxc_napi`'s `ErrorLabel` and `Severity`, the types Oxc's
//! other N-API packages (Oxfmt's `format`) return. Label offsets are UTF-8
//! byte offsets.

use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

use napi::{Error, Result};
use napi_derive::napi;
use oxc_allocator::Allocator;
use oxc_linter::{
    ConfigStore, ConfigStoreBuilder, ExternalPluginStore, LintOptions, LintPlugins, LintService,
    LintServiceOptions, Linter, Oxlintrc, RuntimeFileSystem, read_to_arena_str,
};
use oxc_napi::{ErrorLabel, Severity};
use rustc_hash::FxHashMap;

/// One diagnostic: an `OxcError` plus the rule that reported it.
#[napi(object, use_nullable = true)]
pub struct Diagnostic {
    /// The rule as `plugin(rule)`, such as `eslint(no-debugger)`.
    pub code: Option<String>,
    pub severity: Severity,
    pub message: String,
    pub labels: Vec<ErrorLabel>,
    pub help_message: Option<String>,
    /// The rule's documentation.
    pub url: Option<String>,
}

/// Lint `sourceText` as if it were the file `fileName`.
///
/// The file name's extension picks the parser, and a relative path resolves
/// against the working directory. `config` is in `.oxlintrc.json` form;
/// without one, Oxlint's defaults apply: the `correctness` rules of its
/// default plugins.
///
/// # Errors
///
/// Fails when the working directory can't be read or `config` isn't a valid
/// Oxlint configuration.
#[napi(
    ts_args_type = "fileName: string, sourceText: string, config?: import('oxlint').OxlintConfig"
)]
pub fn lint_text(
    file_name: String,
    source_text: String,
    config: Option<serde_json::Value>,
) -> Result<Vec<Diagnostic>> {
    let cwd = std::env::current_dir()?;
    let path = cwd.join(file_name);

    let mut oxlintrc = match config {
        Some(json) => Oxlintrc::from_json_value(&json).map_err(invalid)?,
        None => Oxlintrc::default(),
    };
    if oxlintrc.plugins.is_none() {
        oxlintrc.plugins = Some(LintPlugins::default());
    }
    let mut plugins = ExternalPluginStore::new(false);
    let config = ConfigStoreBuilder::from_oxlintrc(false, oxlintrc, None, &mut plugins, None)
        .and_then(|builder| builder.build(&mut plugins))
        .map_err(invalid)?;
    let store = ConfigStore::new(config, FxHashMap::default(), plugins);
    let service = LintService::new(
        Linter::new(LintOptions::default(), store, None),
        LintServiceOptions::new(cwd),
    );

    let file = MemoryFile {
        path,
        text: source_text,
    };
    let messages = service.run_source(&file, vec![Arc::from(file.path.as_os_str())]);
    Ok(messages
        .into_iter()
        .map(|message| {
            let error = message.error;
            let code = error.code.to_string();
            Diagnostic {
                code: (!code.is_empty()).then_some(code),
                severity: Severity::from(error.severity),
                message: error.message.to_string(),
                labels: error.labels.iter().map(ErrorLabel::from).collect(),
                help_message: error.help.as_ref().map(ToString::to_string),
                url: error.url.as_ref().map(ToString::to_string),
            }
        })
        .collect())
}

// Oxc's `Severity` and `ErrorLabel` don't implement `Debug`, so they're left
// out (`finish_non_exhaustive` marks the omission).
impl std::fmt::Debug for Diagnostic {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("Diagnostic")
            .field("code", &self.code)
            .field("message", &self.message)
            .field("help_message", &self.help_message)
            .field("url", &self.url)
            .finish_non_exhaustive()
    }
}

fn invalid(error: impl std::fmt::Display) -> Error {
    Error::from_reason(format!("invalid Oxlint config: {error}"))
}

/// The file being linted, held in memory; other paths (configs the linter
/// resolves) read from disk.
struct MemoryFile {
    path: PathBuf,
    text: String,
}

impl RuntimeFileSystem for MemoryFile {
    fn read_to_arena_str<'a>(
        &self,
        path: &Path,
        allocator: &'a Allocator,
    ) -> std::io::Result<&'a str> {
        if path == self.path {
            Ok(allocator.alloc_str(&self.text))
        } else {
            read_to_arena_str(path, allocator)
        }
    }

    fn write_file(&self, path: &Path, _content: &str) -> std::io::Result<()> {
        Err(std::io::Error::other(format!(
            "lintText never writes ({})",
            path.display()
        )))
    }
}
