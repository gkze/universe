//! Run the declaration bundle from the bootstrap in a bounded `QuickJS` context.
//! The generated `DeclarationHost` service carries data between Blood and the
//! trusted `Effect` program. No storage handles enter the JavaScript context.
use rquickjs::{Context, Function, Promise, Runtime};
use std::{
    cell::Cell,
    rc::Rc,
    time::{Duration, Instant},
};

const PROGRAM: &str = include_str!("../.build/declare.js");
const MAX_EVENTS: usize = 1024;
const HEAP: usize = 32 * 1024 * 1024;
const STACK: usize = 512 * 1024;

// Effect's scheduler needs microtasks. Operations copied by Declaration.request
// contain only canonical JSON data. No user code or host callbacks are loaded.
const GLOBALS: &str = r"
globalThis.queueMicrotask = job => Promise.resolve().then(job);
globalThis.structuredClone = value => JSON.parse(JSON.stringify(value));
globalThis.Date = class { static now() { return 0; } };
Math.random = undefined;
globalThis.Intl = undefined;
";

fn declare(program: &str, text: &str, limit: u32) -> Option<String> {
    let runtime = Runtime::new().ok()?;
    runtime.set_memory_limit(HEAP);
    runtime.set_max_stack_size(STACK);
    let deadline = Instant::now() + Duration::from_secs(2);
    let events = Rc::new(Cell::new(0_usize));
    let counter = Rc::clone(&events);
    runtime.set_promise_hook(Some(Box::new(move |_, _, _, _| {
        counter.set(counter.get().saturating_add(1));
    })));
    let budget = Rc::clone(&events);
    runtime.set_interrupt_handler(Some(Box::new(move || {
        budget.get() > MAX_EVENTS || Instant::now() >= deadline
    })));
    let context = Context::full(&runtime).ok()?;
    let result = context
        .with(|ctx| {
            ctx.eval::<(), _>(GLOBALS)?;
            ctx.eval::<(), _>(program)?;
            let entry: Function<'_> = ctx.globals().get("declare")?;
            let reply: Promise<'_> = entry.call((ctx.json_parse(text)?, limit))?;
            reply.finish::<String>()
        })
        .ok()?;
    (events.get() <= MAX_EVENTS && Instant::now() < deadline && !runtime.is_job_pending())
        .then_some(result)
}

/// Copy one versioned declaration to the caller. Zero denotes a host error.
///
/// # Safety
/// Blood supplies disjoint input and output slices for this synchronous call.
/// A null input is permitted only for an empty string.
#[unsafe(no_mangle)]
unsafe extern "C" fn isomer_declare(
    input: *const u8,
    length: usize,
    output: *mut u8,
    capacity: usize,
) -> usize {
    let Ok(limit) = u32::try_from(capacity) else {
        return 0;
    };
    if output.is_null() || length >= capacity || (length > 0 && input.is_null()) {
        return 0;
    }
    let bytes = if length == 0 {
        &[]
    } else {
        // SAFETY: the caller keeps the input alive and immutable through return.
        unsafe { std::slice::from_raw_parts(input, length) }
    };
    let Ok(text) = std::str::from_utf8(bytes) else {
        return 0;
    };
    let Some(reply) = declare(PROGRAM, text, limit) else {
        return 0;
    };
    if reply.len() >= capacity {
        return capacity;
    }
    // SAFETY: the output slice is writable and disjoint from the owned reply.
    unsafe { std::ptr::copy_nonoverlapping(reply.as_ptr(), output, reply.len()) };
    reply.len()
}

#[cfg(test)]
mod tests {
    use super::{PROGRAM, declare};

    #[test]
    fn runs_effect_with_private_unicode_input() {
        let text = "λ😀";
        let result = declare(PROGRAM, r#"{"Text":{"content":"λ😀"}}"#, 65_536);
        assert!(result.is_some_and(|reply| reply.contains(text)));
    }

    #[test]
    fn refuses_a_blocked_or_rejected_declaration() {
        for script in [
            "globalThis.declare = () => new Promise(() => {})",
            "globalThis.declare = () => Promise.reject('cancelled')",
            "globalThis.declare = () => Promise.resolve(process.env.HOME)",
        ] {
            assert!(declare(script, "null", 128).is_none());
        }
    }

    #[test]
    fn rejects_excess_jobs_even_if_the_final_result_is_valid() {
        let program = r"
            globalThis.declare = () => {
                for (let i = 0; i < 2048; i++) Promise.resolve(i);
                return Promise.resolve('surplus');
            };
        ";
        assert!(declare(program, "null", 128).is_none());
    }
}
