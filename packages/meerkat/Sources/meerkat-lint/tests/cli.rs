//! Exercise the executable's traversal, status precedence and on-disk fixes.
use std::fs;
use std::io;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::process::{Command, Output};

fn lint(dir: &Path, arguments: &[&str]) -> io::Result<Output> {
    Command::new(env!("CARGO_BIN_EXE_meerkat-lint")).current_dir(dir).args(arguments).output()
}

#[test]
fn missing_paths_and_unknown_options_are_usage_errors() -> io::Result<()> {
    for args in [&[][..], &["--unknown"], &["--fix"]] {
        let report = lint(Path::new("."), args)?;
        assert_eq!(report.status.code(), Some(2));
        assert!(String::from_utf8_lossy(&report.stderr).contains("usage: meerkat-lint"));
    }
    Ok(())
}

#[test]
fn recursive_fixes_are_selective_and_idempotent() -> io::Result<()> {
    let dir = std::env::temp_dir().join(format!("meerkat-lint-cli-{}", std::process::id()));
    fs::create_dir(&dir)?;
    let result = exercise(&dir);
    fs::remove_dir_all(&dir)?;
    result
}

fn exercise(dir: &Path) -> io::Result<()> {
    let input = "export const double = (value: number): number => { return value * 2; };\n";
    let skipped = [".hidden/a.ts", "node_modules/a.ts", "nested/types.d.ts", "notes.txt"];
    for folder in [".hidden", "node_modules", "nested"] {
        fs::create_dir(dir.join(folder))?;
    }
    for name in skipped {
        fs::write(dir.join(name), input)?;
    }
    let file = dir.join("nested/a.ts");
    fs::write(&file, input)?;
    fs::set_permissions(&file, fs::Permissions::from_mode(0o600))?;
    let report = lint(dir, &["."])?;
    assert_eq!(report.status.code(), Some(1));
    let findings = String::from_utf8_lossy(&report.stdout);
    assert_eq!(findings.lines().count(), 1);
    assert!(findings.contains("nested/a.ts:1:"));
    assert!(findings.contains("compact-arrow-returns"));
    assert_eq!(fs::read_to_string(&file)?, input);
    let missing = lint(dir, &["missing.ts", "nested/a.ts"])?;
    assert_eq!(missing.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&missing.stdout).contains("compact-arrow-returns"));
    assert!(String::from_utf8_lossy(&missing.stderr).contains("missing.ts"));
    for _ in 0..2 {
        let fixed = lint(dir, &["--fix", "."])?;
        assert!(fixed.status.success());
        assert_eq!(fixed.stdout, b"");
        assert_eq!(fs::read_to_string(&file)?, "export const double = (value: number): number => value * 2;\n");
        assert_eq!(fs::metadata(&file)?.permissions().mode() & 0o777, 0o600);
        for name in skipped {
            assert_eq!(fs::read_to_string(dir.join(name))?, input);
        }
    }
    fs::write(&file, "const = ;")?;
    let syntax = lint(dir, &["--fix", "nested/a.ts", "notes.txt"])?;
    assert!(syntax.status.success());
    let errors = String::from_utf8_lossy(&syntax.stderr);
    assert!(errors.contains("syntax error") && errors.contains("not JavaScript or TypeScript"));
    assert_eq!(fs::read_to_string(file)?, "const = ;");
    Ok(())
}
