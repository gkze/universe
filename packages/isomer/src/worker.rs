//! Run an integer-only WebAssembly transform with Wasmi in the child process.
//! The generated `WasmHost` service lends byte slices. The guest has no host
//! imports and uses offset zero of private memory for both input and output.
use wasmi::{Config, Engine, Linker, Module, Store, StoreLimitsBuilder};

fn transform(module: &[u8], input: &[u8], output: &mut [u8]) -> Option<usize> {
    let mut config = Config::default();
    let _ = config
        .consume_fuel(true)
        .floats(false)
        .wasm_memory64(false)
        .wasm_multi_memory(false);
    let engine = Engine::new(&config);
    let program = Module::new(&engine, module).ok()?;
    if program.imports().next().is_some() {
        return None;
    }
    let limits = StoreLimitsBuilder::new()
        .instances(1)
        .tables(1)
        .table_elements(1024)
        .memories(1)
        .memory_size(1024 * 1024)
        .trap_on_grow_failure(true)
        .build();
    let mut store = Store::new(&engine, limits);
    store.limiter(|state| state);
    store.set_fuel(2_000_000).ok()?;
    let instance = Linker::new(&engine)
        .instantiate_and_start(&mut store, &program)
        .ok()?;
    let memory = instance.get_memory(&store, "memory")?;
    let function = instance
        .get_typed_func::<i32, i32>(&store, "transform")
        .ok()?;
    memory.write(&mut store, 0, input).ok()?;
    let count = function
        .call(&mut store, i32::try_from(input.len()).ok()?)
        .ok()?;
    let size = usize::try_from(count).ok()?;
    memory.read(&store, 0, output.get_mut(..size)?).ok()?;
    Some(size)
}

/// Return the number of bytes written plus one. Zero signals refusal or failure.
///
/// # Safety
/// Blood lends initialized disjoint slices through return. Empty input can be null.
#[unsafe(no_mangle)]
unsafe extern "C" fn isomer_transform(
    module: *const u8,
    size: usize,
    input: *const u8,
    length: usize,
    output: *mut u8,
    capacity: usize,
) -> usize {
    if module.is_null()
        || output.is_null()
        || (length != 0 && input.is_null())
        || size > 65_536
        || length > 65_536
        || capacity > 65_536
    {
        return 0;
    }
    // SAFETY: module is a non-null, bounded shared slice from Blood.
    let program = unsafe { std::slice::from_raw_parts(module, size) };
    let bytes = if length == 0 {
        &[]
    } else {
        // SAFETY: nonempty input is readable for the bounded length.
        unsafe { std::slice::from_raw_parts(input, length) }
    };
    // SAFETY: the caller owns this initialized slice exclusively.
    let target = unsafe { std::slice::from_raw_parts_mut(output, capacity) };
    transform(program, bytes, target).map_or(0, |n| n + 1)
}
