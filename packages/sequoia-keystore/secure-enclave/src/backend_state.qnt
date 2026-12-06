// Formal state-machine model of packages/sequoia-keystore/secure-enclave:
// Backend::scan_internal, CertD::rescan tag-based cache invalidation,
// key discovery, and key deletion invariants.
module backend_state {
  type KeyId = str

  pure val ALL_KEYS: Set[KeyId] = Set("K1", "K2", "K3")

  // On-disk state: valid `.key` blobs in `<keystore>/secure-enclave/` and
  // certificates imported into `cert-d`.
  var diskBlobs: Set[KeyId]
  var corruptFiles: Set[str]
  var certdKeys: Set[KeyId]
  var certdTag: int

  // In-memory `CertD` cache state (src/certd.rs).
  var cacheValid: bool
  var cachedTag: int
  var cachedKeys: Set[KeyId]

  // In-memory `Backend` discovered keys and whether the last action was a scan.
  var backendKeys: Set[KeyId]
  var justScanned: bool
  var exposedCorrupt: bool

  action init = all {
    diskBlobs' = Set(),
    corruptFiles' = Set(),
    certdKeys' = Set(),
    certdTag' = 0,
    cacheValid' = false,
    cachedTag' = -1,
    cachedKeys' = Set(),
    backendKeys' = Set(),
    justScanned' = true,
    exposedCorrupt' = false,
  }

  // A new valid `.key` blob is written to the backend directory.
  action stepAddBlob = {
    nondet k = oneOf(ALL_KEYS)
    all {
      diskBlobs' = diskBlobs.union(Set(k)),
      corruptFiles' = corruptFiles,
      certdKeys' = certdKeys,
      certdTag' = certdTag,
      cacheValid' = cacheValid,
      cachedTag' = cachedTag,
      cachedKeys' = cachedKeys,
      backendKeys' = backendKeys,
      justScanned' = false,
      exposedCorrupt' = exposedCorrupt,
    }
  }

  // A corrupt or non-`.key` file appears in the backend directory.
  action stepAddCorruptFile = {
    nondet f = oneOf(Set("notes.txt", "partial.key.tmp", "corrupt.key"))
    all {
      diskBlobs' = diskBlobs,
      corruptFiles' = corruptFiles.union(Set(f)),
      certdKeys' = certdKeys,
      certdTag' = certdTag,
      cacheValid' = cacheValid,
      cachedTag' = cachedTag,
      cachedKeys' = cachedKeys,
      backendKeys' = backendKeys,
      justScanned' = false,
      exposedCorrupt' = exposedCorrupt,
    }
  }

  // A `.key` blob is deleted from the backend directory.
  action stepRemoveBlob = {
    nondet k = oneOf(ALL_KEYS)
    all {
      diskBlobs' = diskBlobs.exclude(Set(k)),
      corruptFiles' = corruptFiles,
      certdKeys' = certdKeys,
      certdTag' = certdTag,
      cacheValid' = cacheValid,
      cachedTag' = cachedTag,
      cachedKeys' = cachedKeys,
      backendKeys' = backendKeys,
      justScanned' = false,
      exposedCorrupt' = exposedCorrupt,
    }
  }

  // A certificate is imported into `cert-d`, advancing its monotonic tag.
  action stepImportCert = {
    nondet k = oneOf(ALL_KEYS)
    val changed = not(certdKeys.contains(k))
    all {
      diskBlobs' = diskBlobs,
      corruptFiles' = corruptFiles,
      certdKeys' = certdKeys.union(Set(k)),
      certdTag' = if (changed) certdTag + 1 else certdTag,
      cacheValid' = cacheValid,
      cachedTag' = cachedTag,
      cachedKeys' = cachedKeys,
      backendKeys' = backendKeys,
      justScanned' = false,
      exposedCorrupt' = exposedCorrupt,
    }
  }

  // `BackendInternal::scan_internal` + `CertD::rescan`:
  // If `certdTag` matches `cachedTag`, reuses `cachedKeys`; otherwise rebuilds
  // the cache from `certdKeys` and updates `cachedTag`. Discovered keys are
  // exactly valid on-disk blobs whose keygrip exists in `cert-d`.
  action stepScan = {
    val refreshedKeys = if (cacheValid and cachedTag == certdTag) cachedKeys else certdKeys
    val discovered = diskBlobs.intersect(refreshedKeys)
    all {
      diskBlobs' = diskBlobs,
      corruptFiles' = corruptFiles,
      certdKeys' = certdKeys,
      certdTag' = certdTag,
      cacheValid' = true,
      cachedTag' = certdTag,
      cachedKeys' = refreshedKeys,
      backendKeys' = discovered,
      justScanned' = true,
      exposedCorrupt' = (exposedCorrupt or not(discovered.subseteq(ALL_KEYS))),
    }
  }

  action step = any {
    stepAddBlob,
    stepAddCorruptFile,
    stepRemoveBlob,
    stepImportCert,
    stepScan,
  }

  // Whenever the CertD cache tag matches cert-d's current tag, the cached keys
  // are identical to cert-d's keys (no stale cache entries).
  val cacheConsistentWithTag =
    (cacheValid and cachedTag == certdTag) implies (cachedKeys == certdKeys)

  // Immediately after a scan, backendKeys is the exact intersection of valid
  // on-disk blobs and cert-d certificates (deleted blobs removed, missing certs skipped).
  val scanMatchesAuthoritativeState =
    justScanned implies (backendKeys == diskBlobs.intersect(certdKeys))

  // Corrupt or non-key files never produce discovered keys.
  val neverExposesCorruptFile = not(exposedCorrupt)

  // Combined invariant checked by `quint run --invariant=allInvariants`.
  val allInvariants =
    cacheConsistentWithTag and scanMatchesAuthoritativeState and neverExposesCorruptFile
}
