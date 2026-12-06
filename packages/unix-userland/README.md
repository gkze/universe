# unix-userland

Current versions of the non-GNU Unix tools macOS ships, from [conda-forge](https://conda-forge.org).
[mise](https://mise.jdx.dev)'s `PATH` entries come before the system directories, so these answer to
their usual names. The GNU ones are in [gnu-userland](../gnu-userland), and
Perl, Ruby and Tcl in [runtimes](../runtimes).

## What it provides

SQLite's `sqlite3`, tcsh, libarchive's `bsdtar` and
friends, tidy-html5's `tidy`, libxml2's `xmllint`, libxslt's `xsltproc`,
OpenLDAP's clients and Universal Ctags.

## What it leaves to the OS

Apple's builds of `lsof`, `sudo`, `tcpdump` and similar tools stay: they
follow Apple's kernel and security model. The login shell stays the OS zsh.
`dig`, `iperf3`, `whois`, `expect` and net-snmp have no conda-forge builds for
macOS on Apple silicon. conda-forge's Vim for macOS links Homebrew's pixman
by absolute path and fails to load ([neovim](../neovim) is the editor), and
its libiconv ships no `iconv` binary, so the OS copies of both stay.
