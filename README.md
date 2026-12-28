# universe

Universe brings machine configuration and software development into one
repository. Each device combines reusable packages with one user's settings.
The same repository builds, tests and distributes software such as
[Meerkat](packages/meerkat).

- **Contributing?** Start with [development setup](#development-setup).
  You can run checks without applying any device settings.
- **Setting up your own Mac?** [Create a user and device](#using-this-for-yourself)
  before following the [first run](#first-run).
- **Exploring the design?** Read the [architecture](docs/architecture.md)
  and [philosophy](docs/philosophy.md).

## Development setup

Install [mise](https://mise.jdx.dev), then run this in a fresh checkout
or worktree.

```bash
mise run setup
```

The [setup task](mise.toml) provisions locked tools and the
[Bun](https://bun.sh) workspace, builds the
[`oxlint-effect`](packages/oxlint-effect) native module, resolves the Swift packages and
installs [hk](https://hk.jdx.dev) Git hooks.

Run `mise run lint` for fast feedback and `mise run check` for the full
[pre-push checks](docs/architecture.md#quality-gates).

## Devices

A device selects its [packages](packages) through symlinks in
[`mise-config/conf.d`](apps/device-zeus/mise-config/conf.d).
For example, [device-zeus](apps/device-zeus) links [user-gkze](apps/user-gkze)
as `conf.d/user`. [mise](https://mise.jdx.dev) merges those settings and
`mise bootstrap` applies them to the machine.

## Users

A [user app](apps/user-gkze) holds one person's identity, Git profiles and
preferences. You can reuse the same feature packages across users and devices.

## Using this for yourself

To fork or join `universe` on your own machine:

1. Fork (or branch) the repository.
2. Copy [`apps/user-gkze`](apps/user-gkze) to `apps/user-<you>` and replace its
   identity, git profiles, and personal preferences with your own.
3. Copy [`apps/device-zeus`](apps/device-zeus) to `apps/device-<name>`, update
   `mise-config/conf.d/user` to point at `apps/user-<you>`, and keep only the
   package symlinks in `mise-config/conf.d/` that your machine needs.
4. Follow [First run](#first-run) below, substituting your repository URL and
   device name.

## First run

These commands set up [device-zeus](apps/device-zeus) on a fresh Mac.
Substitute your own checkout path and device name throughout.

1. Install Apple's Command Line Tools for Git and the linker.

   ```bash
   xcode-select --install
   ```

2. Install mise with its official installer (to `~/.local/bin/mise`):

   ```bash
   curl https://mise.run | sh
   ```

3. Clone the repository to its forge path. Check the [device's trusted paths](apps/device-zeus/mise-config/config.toml)
   before using a different forge or organization. Git also selects its
   identity by forge path.

   ```bash
   git clone https://github.com/gkze/universe ~/Development/github.com/gkze/universe
   ```

4. Make the device's `mise-config/` your mise configuration:

   ```bash
   mkdir -p ~/.config
   ```

   ```bash
   ln -s ~/Development/github.com/gkze/universe/apps/device-zeus/mise-config \
     ~/.config/mise
   ```

5. Link the package-manager plugins for [Zed](https://zed.dev),
   [Zeron](https://zeron.sh) and [Zoom](https://www.zoom.com/).
   `[bootstrap.plugins]` can't install a
   plugin from a relative path (see [local plugin troubleshooting](docs/gotchas.md#local-plugins-fail-to-load)):

   ```bash
   ~/.local/bin/mise plugins link zed ~/.config/mise/conf.d/mise-zed
   ```

   ```bash
   ~/.local/bin/mise plugins link zeron ~/.config/mise/conf.d/mise-zeron
   ```

   ```bash
   ~/.local/bin/mise plugins link zoom ~/.config/mise/conf.d/mise-zoom
   ```

6. Install [gh](https://cli.github.com) and log in. mise gets its GitHub token from gh; without one,
   bootstrap's many GitHub release lookups hit the anonymous rate limit:

   ```bash
   ~/.local/bin/mise exec gh -- gh auth login
   ```

7. Complete the prerequisites for your device and user ([device-zeus](apps/device-zeus/README.md#first-run),
   [user-gkze](apps/user-gkze/README.md#first-run)).

8. Bootstrap. It asks for your password when it renames the Mac:

   ```bash
   ~/.local/bin/mise bootstrap
   ```

Then log out and back in, so the LaunchAgents and the trackpad settings take
effect.

## Documentation

- [Philosophy](docs/philosophy.md): what universe is and why its rules exist
- [Decisions](docs/decisions.md): design choices and the roads not taken
- [Architecture](docs/architecture.md): composition, bootstrap order, build
  graph, quality gates, supply chain, identity
- [Gotchas](docs/gotchas.md): non-obvious behavior
- [Roadmap](docs/roadmap.md): planned work and open decisions
- [Research](docs/research.md): directions kept ready to explore
- [AGENTS.md](AGENTS.md): the standing rules

## Conventions

All standing rules live in [AGENTS.md](AGENTS.md). Highlights:

- **Strict [XDG](https://specifications.freedesktop.org/basedir-spec/latest/)
  & person-neutral packages:** [`packages/xdg`](packages/xdg) guards `$HOME`
  and `~/.local/bin`; personal identity and preferences live only in
  `apps/user-<name>`.
- **Git identity by forge path:** `~/Development/github.com/<org>/` selects the
  profile through `includeIf`; there is no fallback identity.
- **One quality bar across every format:** [hk](https://hk.jdx.dev) enforces
  formatters, linters, type checks, schemas, and tests (`mise run lint`,
  `mise run fix`, `mise run check`).
