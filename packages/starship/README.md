# starship

The [Starship](https://starship.rs) prompt, with one config per [Catppuccin](https://catppuccin.com)
flavor.

## What it provides

- **Starship.** The prompt omits cloud account and region indicators so
  local credentials do not change the prompt between machines.
- **Two configs**, rendered by [mise](https://mise.jdx.dev) from templates:
  [`latte.toml.tera`](files/starship/latte.toml.tera) and
  [`frappe.toml.tera`](files/starship/frappe.toml.tera) each join the shared
  [`settings.toml`](files/starship/settings.toml) with that flavor's palette
  from Catppuccin's [official repository](https://github.com/catppuccin/starship), pinned to a commit and cloned before
  dotfiles apply.
- **Zsh completions**, in [`completions.toml`](completions.toml).

The per-appearance configs land in
`~/.local/state/appearance/{light,dark}/starship.toml`, exposed at Starship's
standard XDG path `~/.config/starship.toml` through
`~/.local/state/appearance/current` (switched by [appearance](../appearance)).
