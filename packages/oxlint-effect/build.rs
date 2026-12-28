fn main() {
    napi_build::setup();
    // The Darwin linker otherwise records Cargo's absolute output path in
    // LC_ID_DYLIB. Use the same identity for every private target directory.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let name = env!("CARGO_PKG_NAME").replace('-', "_");
        println!("cargo::rustc-link-arg-cdylib=-Wl,-install_name,@rpath/lib{name}.dylib");
        // OSO path lengths can affect LC_UUID before rustc strips the
        // finished binary. Omit those debug records at link time for the
        // stripped release profile. Keep debug builds and the UUID intact.
        if std::env::var("PROFILE").as_deref() == Ok("release")
            && std::env::var("DEBUG").as_deref() == Ok("false")
        {
            println!("cargo::rustc-link-arg-cdylib=-Wl,-S");
        }
    }
}
