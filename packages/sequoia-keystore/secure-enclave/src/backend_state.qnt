// Backend::scan_internal and CertDCache::refresh. Tags advance on imports.
// A corrupt .key and a non-key file can each claim a real key identifier.
module backend_state {
  type Key = str
  type File = { id: Key, keyExtension: bool, decodes: bool }
  type State = {
    files: Set[File], certs: Set[Key], tag: int,
    cache: Set[Key], cachedTag: int, keys: Set[Key], sources: Set[File],
    scanned: bool, failed: bool,
  }
  pure val ids = Set("K1", "K2", "K3")
  pure def blob(k: Key): File = { id: k, keyExtension: true, decodes: true }
  pure val corrupt = { ...blob("K1"), decodes: false }
  pure val unrelated = { ...blob("K2"), keyExtension: false }
  pure val files = ids.map(k => blob(k)).union(Set(corrupt, unrelated))
  pure val empty = {
    files: Set(), certs: Set(), tag: 0, cache: Set(), cachedTag: -1,
    keys: Set(), sources: Set(), scanned: false, failed: false,
  }

  pure def changeFiles(s: State, entries: Set[File]): State =
    { ...s, files: entries, scanned: false, failed: false }
  pure def addCert(s: State, k: Key): State = {
    ...s, certs: s.certs.union(Set(k)), tag: if (s.certs.contains(k)) s.tag else s.tag + 1,
    scanned: false, failed: false,
  }

  pure def scan(s: State, readError: bool): State = {
    val candidates = s.files.filter(f => f.keyExtension and f.decodes)
    val refresh = candidates != Set() and s.cachedTag != s.tag
    val certs = if (refresh) s.certs else s.cache
    val found = candidates.filter(f => certs.contains(f.id))
    if (refresh and readError) { ...s, failed: true, scanned: false }
    else {
      ...s, keys: found.map(f => f.id), sources: found, cache: certs,
      cachedTag: if (refresh) s.tag else s.cachedTag, failed: false, scanned: true,
    }
  }

  // Derive expected discoveries from the authoritative certificates and
  // exact valid input records, independently of scan's candidate predicate.
  pure def safe(before: State, after: State): bool = all {
    after.cachedTag == after.tag implies after.cache == after.certs,
    after.scanned implies after.keys == after.certs.filter(k => after.files.contains(blob(k))),
    after.scanned implies after.sources == after.keys.map(k => blob(k)),
    after.failed implies (after.cachedTag == before.cachedTag and after.cache == before.cache and
      after.keys == before.keys and after.sources == before.sources and not(after.scanned)),
  }

  var state: State
  var previous: State
  action init = all { state' = empty, previous' = empty }
  action step = all {
    previous' = state,
    any {
      { nondet f = files.oneOf() state' = changeFiles(state, state.files.union(Set(f))) },
      { nondet f = files.oneOf() state' = changeFiles(state, state.files.exclude(Set(f))) },
      { nondet k = ids.oneOf() state' = addCert(state, k) },
      { nondet err = Bool.oneOf() state' = scan(state, err) },
    },
  }
  val allInvariants = safe(previous, state)

  // All file/certificate subsets, for cold, warm and stale caches. A failed
  // refresh must preserve the snapshot and allow a retry at the same tag.
  pure def scanCases(s: State): bool = {
    val ok = scan(s, false)
    val attempt = scan(s, true)
    all {
      ok.scanned, safe(s, ok), safe(s, attempt),
      scan(attempt, false) == ok,
      attempt.failed == (s.cachedTag != s.tag and ids.exists(k => s.files.contains(blob(k)))),
    }
  }
  run exhaustiveTest = assert(files.powerset().forall(entries => ids.powerset().forall(certs => {
    val cold = { ...empty, files: entries, certs: certs, tag: certs.size() }
    scanCases(cold) and certs.powerset().forall(old =>
      scanCases({ ...cold, cache: old, cachedTag: old.size() }))
  })))

  pure val loaded = scan(addCert(changeFiles(empty, Set(blob("K1"))), "K1"), false)
  pure val pending = addCert(changeFiles(loaded, Set(blob("K2"), corrupt, unrelated)), "K2")
  pure val interrupted = scan(pending, true)
  pure val retried = scan(interrupted, false)
  run coverageTest = assert(all {
    loaded.keys == Set("K1"), interrupted.failed, safe(pending, interrupted),
    retried.scanned, retried.keys == Set("K2"), safe(interrupted, retried),
    scan(changeFiles(retried, Set(corrupt, unrelated)), false).keys == Set(),
  })
  run mutationTest = assert(all {
    not(safe(pending, { ...interrupted, cachedTag: pending.tag, cache: pending.certs })),
    not(safe(interrupted, { ...retried, cache: loaded.cache })),
    not(safe(interrupted, { ...retried, sources: Set(unrelated) })),
    not(safe(interrupted, { ...retried, sources: Set(corrupt), keys: Set("K1") })),
    not(safe(interrupted, { ...retried, keys: loaded.keys, sources: loaded.sources })),
  })

  run simulationTest = init.expect(allInvariants).then(20.reps(_ => step.expect(allInvariants)))
}
