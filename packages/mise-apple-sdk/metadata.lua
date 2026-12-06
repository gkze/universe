PLUGIN = {
    name = "apple-sdk",
    version = "0.1.0",
    description = "Install pinned Apple macOS SDKs from Apple's public Software Update catalog without sudo",
    -- Host programs the hooks run, all part of macOS.
    systemDependencies = {
        { bin = "ditto" },
        { bin = "ln" },
        { bin = "mkdir" },
        { bin = "mktemp" },
        { bin = "mv" },
        { bin = "pkgutil" },
        { bin = "plutil" },
        { bin = "rm" },
        { bin = "shasum" },
    },
}
