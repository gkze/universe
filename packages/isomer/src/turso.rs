//! Link the pinned Turso SDK, declaration host and worker into the archive
//! used by Blood. The generated Turso service calls this bridge to copy row
//! bytes while the statement still owns them.
mod host;
mod worker;

pub use turso_sdk_kit::capi;

use capi::c::turso_database_config_t as Config;
use std::mem::{offset_of, size_of};

// Blood passes eight words with the path in the second slot. Stop at build
// time if an SDK upgrade changes the layout of the configuration.
const _: () = {
    assert!(size_of::<capi::c::turso_status_code_t>() == size_of::<u32>());
    assert!(capi::c::turso_status_code_t::TURSO_DONE as u32 == 1);
    assert!(capi::c::turso_status_code_t::TURSO_ROW as u32 == 2);
    assert!(size_of::<Config>() == size_of::<[u64; 8]>());
    assert!(offset_of!(Config, path) == size_of::<u64>());
};

/// Copy while the row still owns the column. No borrowed pointer crosses the ABI.
///
/// # Safety
/// The statement must be live on the same row, with a valid column index.
/// Blood lends an exclusive output slice for the duration of the copy.
#[unsafe(no_mangle)]
unsafe extern "C" fn isomer_column(
    statement: *const capi::c::turso_statement_t,
    index: usize,
    output: *mut u8,
    length: usize,
) -> usize {
    if statement.is_null()
        || output.is_null()
        || length == 0
        || usize::try_from(capi::turso_statement_row_value_bytes_count(
            statement, index,
        )) != Ok(length)
    {
        return 0;
    }
    let ptr = capi::turso_statement_row_value_bytes_ptr(statement, index);
    if ptr.is_null() {
        return 0;
    }
    // SAFETY: the current row backs the checked length and cannot alias the output.
    unsafe { std::ptr::copy_nonoverlapping(ptr.cast::<u8>(), output, length) };
    length
}
