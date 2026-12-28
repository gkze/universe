//! Builds the Swift package (Package.swift: src/Enclave.swift) and links it,
//! with the Swift runtime, into the crate. swift-rs runs `swift build` and
//! emits the linker arguments, and asks Cargo to rerun this script when
//! anything in the package directory changes: that's the whole crate, since
//! the Swift sits beside the Rust.

use std::env;
use std::error::Error;
use std::path::Path;

use swift_rs::SwiftLinker;

/// The Swift package and product name (Package.swift).
const PACKAGE: &str = "EnclaveShim";

fn main() -> Result<(), Box<dyn Error>> {
    // Package.swift declares the same minimum.
    SwiftLinker::new("13.0").with_package(PACKAGE, ".").link();

    // SwiftPM's build system (the default since Swift 6.3) writes products to
    // `out/Products/<Configuration>`. swift-rs looks there only when it detects
    // Xcode 27 through xcodebuild, which the Command Line Tools lack, so add
    // the directory here; swift-rs picks the configuration from DEBUG too.
    let configuration = if env::var("DEBUG")? == "true" {
        "Debug"
    } else {
        "Release"
    };
    let products = Path::new(&env::var("OUT_DIR")?)
        .join("swift-rs")
        .join(PACKAGE)
        .join("out")
        .join("Products")
        .join(configuration);
    println!("cargo::rustc-link-search=native={}", products.display());

    for framework in ["CryptoKit", "LocalAuthentication", "Security"] {
        println!("cargo::rustc-link-lib=framework={framework}");
    }
    Ok(())
}
