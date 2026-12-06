# Load shedding

Reclaim CPU, memory, and swap from running work that has no live consumer:
abandoned agent sessions, hung codegen or test runs, orphaned dev servers,
duplicate app helpers, and runaway loops.

## Stance

- Live user work is not waste. Active builds, tests, agent sessions, and
  editors the user is driving cost what they cost.
- "Unnecessary" is an evidence question, never a process-name question. Decide
  from elapsed time, absent consumers, idle or defunct children, and absent
  durable state.
- High load average with low CPU usually indicates I/O wait or swap thrashing,
  not a busy loop. Diagnose which before proposing kills.
- Signal the smallest subtree root containing the waste. Killing a child often
  leaves its parent to hang or respawn.

## Measure

Run one read-only pass before proposing anything:

```sh
# macOS
uptime
sysctl -n hw.ncpu
vm_stat | head -6
sysctl -n vm.swapusage
ps -Ao pid,ppid,%cpu,rss,etime,comm -r | head -30
ps -Ao stat= | grep -c '^Z'

# Linux
uptime
nproc
free -h
ps -eo pid,ppid,%cpu,rss,etime,comm --sort=-%cpu | head -30
ps -eo stat= | grep -c '^Z'
```

Instantaneous `%cpu` is noisy. For sustained evidence, sample twice about 30
seconds apart and keep repeat offenders, or rely on elapsed time proving
sustained cost. Attribute RSS and CPU to **subtrees**, not lone PIDs:

```zsh
descendants() {
  local q=("$1") p c
  while ((${#q[@]})); do
    p=${q[1]}; shift q
    for c in $(pgrep -P "$p"); do echo "$c"; q+=("$c"); done
  done
}
weight() {
  local t=0 c=0 r x
  for p in "$1" $(descendants "$1"); do
    r=$(ps -o rss= -p "$p" 2>/dev/null | tr -d ' '); t=$((t + ${r:-0}))
    x=$(ps -o %cpu= -p "$p" 2>/dev/null | tr -d ' '); c=$((c + ${x:-0}))
  done
  echo "$((t / 1024)) $c"
}
```

## Classify and rank

Assign every nonzero-cost subtree to one bucket:

| Bucket    | Test                                                                             | Action                               |
| --------- | -------------------------------------------------------------------------------- | ------------------------------------ |
| Protected | On the never-signal list below, or an ancestor of this shell                     | Exclude from proposals; mention only |
| Active    | Recent child CPU, live tty/session attached, active output, or user-started task | Leave alone                          |
| Abandoned | Root of a long-lived session with no attached consumer and idle children         | Top proposal (whole subtree)         |
| Orphaned  | Reparented to PID 1, no listening socket or tty, parent gone                     | Safe to shed                         |
| Hung      | Alive far past plausible runtime, or accumulating `<defunct>` children           | Top proposal (cite elapsed time)     |

Rank proposals by leverage (`RSS freed + CPU freed × remaining time + swap
relieved`), not raw `%cpu`. Under memory pressure, freeing 3 GiB of idle RSS
beats killing a short-lived 60% CPU task. Present one table per subtree root
(`Root | What it is | Age | RSS | CPU | Why unnecessary | If killed`) and ask
for authorization per tier without bundling risky kills into safe tiers.

## Never signal

- Core macOS processes: `kernel_task` (0), `launchd` (1), `WindowServer`,
  `loginwindow`, `Finder`, `Dock`, `SystemUIServer`, `coreaudiod`, `securityd`,
  `syspolicyd`.
- Core Linux processes: `systemd` / `init` (1), kernel threads (`[kthreadd]`,
  `[kswapd0]`, etc.), `dbus-daemon`, `systemd-journald`, `systemd-logind`,
  `sshd`, display/compositor daemons (`Xorg`, `wayland`, `pipewire`).
- The current agent's own ancestor chain: walk `ps -o ppid=` upward from `$$`
  and exclude every PID along that path.
- Active package-manager or toolchain installs/switches (`mise`, `cargo`,
  `swift build`, `bun install`) and anything holding an exclusive database, VM,
  or container lock unless the user marks the workload disposable.

## Apply and verify (after explicit approval)

- **Re-verify PID identity immediately before signalling** (PID + command +
  start time via `ps -o pid,lstart,comm -p <pid>`) because PIDs recycle between
  proposal and approval.
- Never use broad `pkill` patterns; target verified root PIDs only.
- Signal root-first: `kill -TERM <root>`, wait ~5 seconds, re-check with
  `ps -p`, and send `kill -KILL <root>` only if still alive and authorized.
- Re-run the measurement pass and report load average, free memory, swap used,
  and remaining count of shed processes (should be zero). If swap did not move,
  say so plainly. Do not disable login items, unload LaunchAgents/systemd units,
  or change power settings during a load-shedding pass.
