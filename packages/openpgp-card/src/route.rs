//! Choose once, before either provider is called. A refusal is terminal.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Route<T> {
    Card,
    Enclave(T),
    Refuse,
}

pub(crate) fn select<T, I: PartialEq>(
    local: Option<(I, T)>,
    requested: &I,
    flags: u32,
) -> Route<T> {
    match local.filter(|(identity, _)| identity == requested) {
        None => Route::Card,
        Some((_, key)) if flags == 0 => Route::Enclave(key),
        Some(_) => Route::Refuse,
    }
}

#[cfg(kani)]
#[kani::proof]
fn only_unmatched_requests_reach_the_card() {
    let available: bool = kani::any();
    let identity: u8 = kani::any();
    let requested: u8 = kani::any();
    let flags: u32 = kani::any();
    let local = available.then_some((identity, identity));
    let matched = available && identity == requested;
    assert!(match select(local, &requested, flags) {
        Route::Card => !matched,
        Route::Enclave(id) => matched && id == requested && flags == 0,
        Route::Refuse => matched && flags != 0,
    });
    kani::cover!(matched && flags != 0);
    kani::cover!(matched && flags == 0);
    kani::cover!(!matched);
}
