# Managed by universe/packages/shell — edit there, not here.
# The one PATH list for every zsh and, through launchd, every GUI app.
# Sourced by ~/.zshenv in all shells. See path.md for the diagram.
# Idempotent: it rebuilds PATH into the same order however often it runs.

typeset -U path
() {
  local mise_data=${MISE_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/mise}
  # mise shims: the same directory `mise activate --shims` prepends, without
  # forking mise in every shell. Interactive shells replace them in .zshrc.
  local -a front=(
    "$mise_data/shims"
    "$HOME/.local/bin"
    # pnpm's global bin directory (PNPM_HOME, packages/runtimes): pnpm fails
    # every `-g` command, Topgrade's pnpm step included, when it is not on
    # PATH. Last of the three, so mise's shims still win a name.
    "${PNPM_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/pnpm}/bin"
  )
  # NO_GLOBAL_RCS skips path_helper. Read the system list in every shell,
  # sorting numbered fragments by their numeric prefix.
  local -a sys
  if [[ $OSTYPE == darwin* ]]; then
    local f
    for f in /etc/paths /etc/paths.d/*(Nn); do
      [[ -f $f && -r $f ]] && sys+=(${(f)"$(<$f)"})
    done
  fi
  # CLIs linked by mise's brew-cask store (e.g. flashspace, hex): after system
  # tools. Probe only the current OS's prefix: on macOS /home is an autofs
  # mount, and touching it costs ~15 ms in every shell.
  local -a back
  case $OSTYPE in
  darwin*) back=(/opt/homebrew/bin(N/)) ;;
  linux*) back=(/home/linuxbrew/.linuxbrew/bin(N/)) ;;
  esac
  local -a rest=(${path:|front})
  rest=(${rest:|sys})
  rest=(${rest:|back})
  # GUI apps like Zed probe an interactive login shell at startup and inject
  # its activated ~10 KB PATH into new terminals without __MISE_SESSION or
  # __MISE_DIFF. Drop those stale mise install paths when no mise session is
  # active so shims (and interactive mise activate) own tool resolution and
  # PATH stays short.
  if [[ -z $__MISE_SESSION$__MISE_DIFF ]]; then
    rest=(${rest:#$mise_data/(installs|command-wrappers)/*})
  fi
  path=($front $rest $sys $back)
}
