# Managed by universe/packages/xdg — edit there, not here.
#
# Loads the session environment from ~/.config/environment.d/*.conf (systemd's
# environment.d format: KEY=VALUE, values may use ${VAR}) and exports it.
#
#   source environment.zsh load       ~/.zshenv: every zsh, incl. SSH and cron
#   source environment.zsh publish    login LaunchAgent: also hand each
#                                     variable to launchd for GUI apps

typeset __env_dir=${XDG_CONFIG_HOME:-$HOME/.config}/environment.d
typeset __env_file __env_line __env_key
typeset -a __env_keys

# Every zsh pays for this loop, so it reads each file whole and matches with
# patterns: a `while read` loop with regexes took four times as long. A line
# counts only if it is NAME=value; comments and blanks fail the name test.
for __env_file in $__env_dir/*.conf(N); do
  for __env_line in ${(f)"$(<$__env_file)"}; do
    __env_key=${__env_line%%=*}
    [[ $__env_line == *=* && $__env_key == [A-Za-z_]* && $__env_key != *[^A-Za-z0-9_]* ]] || continue
    export "$__env_key=${(e)__env_line#*=}"
    __env_keys+=("$__env_key")
  done
done

# Directories some of these variables point into, which their tools won't
# create.
typeset __env_state=${XDG_STATE_HOME:-$HOME/.local/state}
for __env_line in "$XDG_RUNTIME_DIR" "$__env_state/python" "$__env_state/less"; do
  [[ -z $__env_line || -d $__env_line ]] || mkdir -p -m 700 "$__env_line"
done

if [[ $1 == publish ]]; then
  for __env_key in $__env_keys; do
    launchctl setenv "$__env_key" "${(P)__env_key}"
  done
fi

unset __env_state __env_dir __env_file __env_line __env_key __env_keys
