//! Zed extension that starts `blood lsp`, the language server built into the
//! Blood compiler, for `*.blood` files.
//!
//! The command comes from the project's `lsp.blood.binary` setting when
//! present (path, arguments, environment), otherwise from `blood` on the
//! project shell's `PATH` with `["lsp"]`. The extension never downloads a
//! server.

use zed_extension_api::{
    self as zed, LanguageServerId, Result, Worktree,
    settings::{CommandSettings, LspSettings},
};

/// The extension's state: none, the command is resolved on every start.
#[derive(Debug)]
struct Blood;

impl zed::Extension for Blood {
    fn new() -> Self {
        Self
    }

    fn language_server_command(
        &mut self,
        language_server_id: &LanguageServerId,
        worktree: &Worktree,
    ) -> Result<zed::Command> {
        let binary = LspSettings::for_worktree(language_server_id.as_ref(), worktree)?.binary;
        server_command(binary, || worktree.which("blood"), worktree.shell_env())
    }
}

fn server_command(
    binary: Option<CommandSettings>,
    find_blood: impl FnOnce() -> Option<String>,
    mut env: Vec<(String, String)>,
) -> Result<zed::Command> {
    let (path, arguments, overrides) = binary.map_or((None, None, None), |settings| {
        (settings.path, settings.arguments, settings.env)
    });
    let command = path.or_else(find_blood).ok_or_else(|| {
        "Set lsp.blood.binary.path or install blood on the project's PATH".to_owned()
    })?;
    let args = arguments.unwrap_or_else(|| vec!["lsp".to_owned()]);
    if let Some(overrides) = overrides {
        env.retain(|(name, _)| !overrides.contains_key(name));
        env.extend(overrides);
    }
    Ok(zed::Command { command, args, env })
}

zed::register_extension!(Blood);

#[cfg(test)]
mod tests {
    use super::{CommandSettings, Result, server_command};

    #[test]
    fn requires_a_compiler_and_defaults_to_lsp() -> Result<()> {
        assert!(server_command(None, || None, vec![]).is_err());
        let cmd = server_command(None, || Some("/bin/blood".into()), vec![])?;
        assert_eq!(cmd.command, "/bin/blood");
        assert_eq!(cmd.args, ["lsp"]);
        Ok(())
    }

    #[test]
    fn explicit_command_can_clear_arguments_and_replace_shell_values() -> Result<()> {
        let binary = CommandSettings {
            path: Some("/bin/custom".into()),
            arguments: Some(vec![]),
            env: Some([("MODE".into(), "project".into())].into()),
        };
        let shell = vec![
            ("MODE".into(), "shell".into()),
            ("KEEP".into(), "yes".into()),
        ];
        let cmd = server_command(Some(binary), || None, shell)?;
        assert_eq!(cmd.command, "/bin/custom");
        assert_eq!(cmd.args, Vec::<String>::new());
        assert_eq!(
            cmd.env,
            [
                ("KEEP".into(), "yes".into()),
                ("MODE".into(), "project".into())
            ]
        );
        Ok(())
    }
}
