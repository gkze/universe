//! Keep the embedded declarations identical to the files shipped to editors.
// Link the V8 build dependency for its feature selection.
use deno_core as _;
use std::{env, fs, path::PathBuf};

fn main() {
    let out = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo sets OUT_DIR"));
    let declarations = ["deno.d.ts", "effect.d.ts"].map(|name| {
        let path = format!("../meerkat-rules/{name}");
        println!("cargo::rerun-if-changed={path}");
        fs::read_to_string(&path).unwrap_or_else(|error| panic!("{path}: {error}"))
    });
    fs::write(out.join("deno.d.ts"), declarations.join("\n")).expect("writing runtime declarations");
}
