PLUGIN = {
    name = "sparkle",
    version = "0.1.0",
    description = "Install macOS apps from their Sparkle appcasts, verified, with mise as their updater",
    -- OpenSSL 3 checks Sparkle signatures (macOS's own openssl is LibreSSL,
    -- which can't). mise hides its shims from hooks, so a mise-installed
    -- OpenSSL reaches them only through depends; mise skips the names a config
    -- doesn't declare. Another name goes in the tool's own depends option.
    depends = { "conda:openssl", "openssl" },
    -- Host programs the hooks run, all part of macOS.
    systemDependencies = {
        { bin = "codesign" },
        { bin = "defaults" },
        { bin = "diskutil" },
        { bin = "ditto" },
        { bin = "mktemp" },
        { bin = "plutil" },
        { bin = "ps" },
        { bin = "spctl" },
        { bin = "sw_vers" },
        { bin = "tar" },
    },
}
