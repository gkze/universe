//! Zed extension that starts efm-langserver for the languages in
//! `extension.toml`.
//!
//! The command comes from the project's `lsp.efm.binary` setting when it has
//! one (path, arguments, environment), otherwise from `efm-langserver` on the
//! project shell's `PATH`. The extension never downloads a server.

use zed_extension_api::{self as zed, LanguageServerId, Result, Worktree, settings::LspSettings};

/// The extension's state: none, the command is resolved on every start.
#[derive(Debug)]
struct Efm;

impl zed::Extension for Efm {
    fn new() -> Self {
        Self
    }

    fn language_server_command(
        &mut self,
        language_server_id: &LanguageServerId,
        worktree: &Worktree,
    ) -> Result<zed::Command> {
        let binary = LspSettings::for_worktree(language_server_id.as_ref(), worktree)?.binary;
        let command = binary
            .as_ref()
            .and_then(|binary| binary.path.clone())
            .or_else(|| worktree.which("efm-langserver"))
            .ok_or_else(|| {
                "efm-langserver is not on the project's PATH (mise install)".to_owned()
            })?;
        let args = binary
            .as_ref()
            .and_then(|binary| binary.arguments.clone())
            .unwrap_or_default();
        let mut env = worktree.shell_env();
        env.extend(binary.and_then(|binary| binary.env).unwrap_or_default());
        Ok(zed::Command { command, args, env })
    }
}

zed::register_extension!(Efm);
