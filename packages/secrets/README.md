# secrets

Where secrets live: [Infisical](https://infisical.com), whose `infisical run`
injects them into one command at a time, and [1Password](https://1password.com). Secrets are never
exported from shell startup or written to files; see
[decisions.md](../../docs/decisions.md#secrets-paper-roots-infisical-for-operational-secrets-2026-11).

## What it provides

- **Tools:** the Infisical CLI and the 1Password CLI (`op`, through aqua so
  the lock pins checksums).
- **1Password.app**, in `/Applications`, where it requires to run.
- **Environment** ([`files/environment.d/20-secrets.conf`](files/environment.d/20-secrets.conf)):
  Infisical's update check and telemetry off; `op`'s config under XDG.
- **`home_allow_secrets`:** `~/.infisical`, which the Infisical CLI
  hardcodes.
- **Zsh completions**, in [`completions.toml`](completions.toml).
