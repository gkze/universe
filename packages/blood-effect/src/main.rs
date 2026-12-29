mod abi;
mod ast;
mod declarations;
mod imports;
mod service;

use std::io::{self, Read, Write};

fn main() -> Result<(), String> {
    let mut input = String::new();
    let _ = io::stdin()
        .read_to_string(&mut input)
        .map_err(|error| error.to_string())?;
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    let source = match args.as_slice() {
        [mode, name, library] if mode == "service" => {
            service::emit(&input, name.clone(), library.clone())?
        }
        [mode] if mode == "observe" => abi::observe(&input)?,
        [mode] if mode == "schema" => declarations::emit(&input)?,
        [mode, namespace, service, functions @ ..] if mode == "imports" => {
            imports::emit(&input, namespace, service, functions)?
        }
        _ => return Err("expected observe, service, imports or schema".into()),
    };
    io::stdout()
        .write_all(source.as_bytes())
        .map_err(|error| error.to_string())
}
