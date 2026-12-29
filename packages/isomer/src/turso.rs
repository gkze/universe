//! Link the pinned Turso C ABI into the Blood library using the workspace lock.
pub use turso_sdk_kit::capi;

use capi::c::turso_database_config_t as Config;
use std::mem::{offset_of, size_of};

// Blood passes eight words with the path in the second slot. Stop at build
// time if an SDK upgrade changes the layout of the configuration.
const _: () = {
    assert!(size_of::<Config>() == size_of::<[u64; 8]>());
    assert!(offset_of!(Config, path) == size_of::<u64>());
};
