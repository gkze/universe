# gnu-userland

The current GNU userland from [conda-forge](https://conda-forge.org), in place of the copies macOS ships
(BSD tools, GNU make 3.81, bash 3.2, openrsync). [mise](https://mise.jdx.dev)'s `PATH` entries come
before the system directories, so these answer to their usual names.

## What it provides

coreutils, findutils, diffutils, gawk, sed, grep, tar, gzip, bzip2, xz, zstd,
zip and unzip, patch, make, m4, bc, file, less, rsync, curl, ed, cpio,
indent, bison, gperf, ncurses (tic, infocmp, tput, clear, reset),
Screen, nano and bash (for scripts and `env bash`; the login shell stays the
OS zsh), plus
[`files/environment.d/20-gnu-userland.conf`](files/environment.d/20-gnu-userland.conf).

git and OpenSSH come from conda-forge too, but live with their features:
[git](../git) and [ssh](../ssh). Current versions of the other, non-GNU tools
macOS ships are in [unix-userland](../unix-userland).
