# Managed by universe/packages/shell — edit there, not here.
# The one PATH list for every zsh and, through launchd, every GUI app.
# Sourced by ~/.zshenv (all shells) and $ZDOTDIR/.zprofile (login shells,
# after macOS path_helper has reordered PATH). See path.md for the diagram.
# Idempotent: it rebuilds PATH into the same order however often it runs.

typeset -U path
() {
  # mise shims: the same directory `mise activate --shims` prepends, without
  # forking mise in every shell. Interactive shells replace them in .zshrc.
  local -a front=(
    "${MISE_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/mise}/shims"
    "$HOME/.local/bin"
  )
  # CLIs linked by mise's brew-cask store (e.g. flashspace, hex): after system tools.
  # Probe only the current OS's prefix: on macOS /home is an autofs mount, and
  # touching it costs ~15 ms in every shell.
  local -a back
  case $OSTYPE in
  darwin*) back=(/opt/homebrew/bin(N/)) ;;
  linux*) back=(/home/linuxbrew/.linuxbrew/bin(N/)) ;;
  esac
  local -a rest=(${path:|front})
  rest=(${rest:|back})
  path=($front $rest $back)
}
