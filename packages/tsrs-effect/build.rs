fn main() {
    napi_build::setup();
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let name = env!("CARGO_PKG_NAME").replace('-', "_");
        println!("cargo::rustc-link-arg-cdylib=-Wl,-install_name,@rpath/lib{name}.dylib");
        if std::env::var("PROFILE").as_deref() == Ok("release")
            && std::env::var("DEBUG").as_deref() == Ok("false")
        {
            println!("cargo::rustc-link-arg-cdylib=-Wl,-S");
        }
    }
}
