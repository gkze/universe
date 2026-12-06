# universe

One polyglot monorepo for everything: the machines its users work on and every
piece of software they write, in any language, published to any ecosystem.
Open source, built to be forked, recombined or joined.

```text
apps/       executable entrypoints: devices, users and applications
packages/   reusable building blocks that apps compose
```

Both stay flat: one level of directories rather than nested category
folders. Apps are named `<kind>-<name>` ([`device-zeus`](apps/device-zeus),
[`user-gkze`](apps/user-gkze)); packages take their feature's name
([`shell`](packages/shell), [`rex`](packages/rex)). Packages are organized by
feature: everything one feature needs (tools, dotfiles, apps, agents, scripts)
lives in one package.

## Devices

A device is an app named `device-<name>` whose `mise-config/` directory becomes
`~/.config/mise`. Its `conf.d/` holds relative symlinks to the packages it uses;
[mise](https://mise.jdx.dev) merges them natively and `mise bootstrap` applies tools, dotfiles, macOS
defaults, launchd agents and apps.

- [`apps/device-zeus`](apps/device-zeus) — work MacBook Pro: user [user-gkze](apps/user-gkze);
  its packages are the links in
  [`mise-config/conf.d`](apps/device-zeus/mise-config/conf.d)

## Users

A user is an app named `user-<name>` holding everything about one person
(identity, git profiles, preferences); a device links it as `conf.d/user`.
Packages stay person-neutral, so anyone can fork the repository and add their
own user.

- [`apps/user-gkze`](apps/user-gkze)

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

A fresh Mac has nothing to read the repository with. These steps get it to
`mise bootstrap`, which does the rest (using `device-zeus` as the concrete
example). Run each one in order.

1. Install Apple's Command Line Tools, for the bootstrap `git` and linker
   (after bootstrap, [`packages/mise-apple-sdk`](packages/mise-apple-sdk) can
   provision pinned macOS SDKs via `SDKROOT` without `sudo`, independent of the
   host SDK; full Xcode in [`packages/xcode`](packages/xcode) is still required
   for GUI asset compilers such as `actool` and `ibtoold`):

   ```bash
   xcode-select --install
   ```

2. Install mise with its official installer (to `~/.local/bin/mise`):

   ```bash
   curl https://mise.run | sh
   ```

3. Clone the repository to its forge path. The device trusts configuration only
   under that path (`paranoid` mode: mise refuses untrusted configs and
   unverified checksums), and git chooses its identity by forge path:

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

5. Link the package-manager plugins ([Zed](https://zed.dev)'s and
   [Zoom](https://www.zoom.com/)'s). `[bootstrap.plugins]` can't install a
   plugin from a local directory yet (see [gotchas.md](docs/gotchas.md#mise)):

   ```bash
   ~/.local/bin/mise plugins link zed ~/.config/mise/conf.d/mise-zed
   ```

   ```bash
   ~/.local/bin/mise plugins link zoom ~/.config/mise/conf.d/mise-zoom
   ```

6. Install [gh](https://cli.github.com) and log in. mise gets its GitHub token from gh; without one,
   bootstrap's many GitHub release lookups hit the anonymous rate limit:

   ```bash
   ~/.local/bin/mise exec gh -- gh auth login
   ```

7. Do whatever the device's and its user's READMEs list before the first
   bootstrap ([device-zeus](apps/device-zeus/README.md#first-run),
   [user-gkze](apps/user-gkze/README.md#first-run)).

8. Bootstrap. It asks for your password when it renames the Mac:

   ```bash
   ~/.local/bin/mise bootstrap
   ```

Then log out and back in, so the LaunchAgents and the trackpad settings take
effect.

## Development setup

To work on the repository from a fresh checkout or worktree (without
bootstrapping a device), install [mise](https://mise.jdx.dev) and run:

```bash
mise run setup
```

This is idempotent and prepares every ecosystem declared in
[`mise.toml`](mise.toml): installs the repo toolchain (`mise install --locked`),
fetches project dependencies (`mise deps`: the [Bun](https://bun.sh) workspace and SwiftPM
packages), builds [`packages/oxlint-effect`](packages/oxlint-effect)'s native module, and wires
[hk](https://hk.jdx.dev) git hooks (`hk install`).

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
