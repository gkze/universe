//! Zed extension that starts `tg lsp` (Tangram's language server) for
//! Tangram TypeScript (`tangram.ts`, `*.tg.ts`) modules.
//!
//! The command comes from the project's `lsp.tangram.binary` setting when
//! present (path, arguments, environment), otherwise from `tg` on the project
//! shell's `PATH` with `["lsp"]`. The extension never downloads a server.

use zed_extension_api::{self as zed, LanguageServerId, Result, Worktree, settings::LspSettings};

/// The extension's state: none, the command is resolved on every start.
#[derive(Debug)]
struct Tangram;

impl zed::Extension for Tangram {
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
            .or_else(|| worktree.which("tg"))
            .ok_or_else(|| "tg is not on the project's PATH (mise install)".to_owned())?;
        let args = binary
            .as_ref()
            .and_then(|binary| binary.arguments.clone())
            .unwrap_or_else(|| vec!["lsp".to_owned()]);
        let mut env = worktree.shell_env();
        env.extend(binary.and_then(|binary| binary.env).unwrap_or_default());
        Ok(zed::Command { command, args, env })
    }
}

zed::register_extension!(Tangram);
