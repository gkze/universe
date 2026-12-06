// Formal state-machine model of sequoia-secure-enclave's `generate` and `save_blob`
// (src/main.rs) under crashes, pre-existing keys, and post-link failures.
module save_blob {
  type FileContent = str
  type ProcPhase =
    | Idle
    | KeyGenerated
    | CertSigned
    | TempCreated
    | TempWritten
    | Linked
    | TempCleaned
    | DirSynced
    | Emitted
    | Failed

  // Abstract filesystem state: maps filename -> content.
  // "target.key" is `<fingerprint>.key`; "target.key.tmp" is the exclusive temp file.
  var fs: str -> FileContent
  var phase: ProcPhase
  var emittedCert: bool
  var primaryFailed: bool
  var rollbackFailed: bool
  var hadExistingTarget: bool
  var hadUnownedTmp: bool

  pure val EXISTING = "existing-key-blob"
  pure val UNOWNED_TMP = "unowned-tmp-file"
  pure val NEW_BLOB = "new-enclave-blob"
  pure val TARGET = "target.key"
  pure val TMP = "target.key.tmp"

  action init = {
    nondet preExists = oneOf(Set(true, false))
    nondet preTmp = oneOf(Set(true, false))
    val base = if (preExists) Map(TARGET -> EXISTING) else Map()
    all {
      fs' = if (preTmp) base.put(TMP, UNOWNED_TMP) else base,
      phase' = Idle,
      emittedCert' = false,
      primaryFailed' = false,
      rollbackFailed' = false,
      hadExistingTarget' = preExists,
      hadUnownedTmp' = preTmp,
    }
  }

  action stepGenerateKey = all {
    phase == Idle,
    phase' = KeyGenerated,
    fs' = fs,
    emittedCert' = emittedCert,
    primaryFailed' = primaryFailed,
    rollbackFailed' = rollbackFailed,
    hadExistingTarget' = hadExistingTarget,
    hadUnownedTmp' = hadUnownedTmp,
  }

  action stepSignCert = all {
    phase == KeyGenerated,
    any {
      all { phase' = CertSigned, primaryFailed' = false },
      all { phase' = Failed, primaryFailed' = true },
    },
    fs' = fs,
    emittedCert' = emittedCert,
    rollbackFailed' = rollbackFailed,
    hadExistingTarget' = hadExistingTarget,
    hadUnownedTmp' = hadUnownedTmp,
  }

  action stepCreateTemp = all {
    phase == CertSigned,
    if (fs.keys().contains(TMP)) all {
      phase' = Failed,
      primaryFailed' = true,
      fs' = fs,
    } else all {
      phase' = TempCreated,
      primaryFailed' = false,
      fs' = fs.put(TMP, ""),
    },
    emittedCert' = emittedCert,
    rollbackFailed' = rollbackFailed,
    hadExistingTarget' = hadExistingTarget,
    hadUnownedTmp' = hadUnownedTmp,
  }

  action stepWriteTemp = all {
    phase == TempCreated,
    any {
      all {
        phase' = TempWritten,
        fs' = fs.put(TMP, NEW_BLOB),
        primaryFailed' = false,
      },
      all {
        primaryFailed' = true,
        phase' = Failed,
        any {
          fs' = fs.keys().exclude(Set(TMP)).mapBy(k => fs.get(k)),
          fs' = fs,
        },
      },
    },
    emittedCert' = emittedCert,
    rollbackFailed' = rollbackFailed,
    hadExistingTarget' = hadExistingTarget,
    hadUnownedTmp' = hadUnownedTmp,
  }

  action stepHardLink = all {
    phase == TempWritten,
    if (fs.keys().contains(TARGET)) all {
      primaryFailed' = true,
      phase' = Failed,
      any {
        fs' = fs.keys().exclude(Set(TMP)).mapBy(k => fs.get(k)),
        fs' = fs,
      },
    } else all {
      primaryFailed' = false,
      phase' = Linked,
      fs' = fs.put(TARGET, fs.get(TMP)),
    },
    emittedCert' = emittedCert,
    rollbackFailed' = rollbackFailed,
    hadExistingTarget' = hadExistingTarget,
    hadUnownedTmp' = hadUnownedTmp,
  }

  action stepCleanupTemp = all {
    phase == Linked,
    any {
      all {
        phase' = TempCleaned,
        fs' = fs.keys().exclude(Set(TMP)).mapBy(k => fs.get(k)),
        primaryFailed' = false,
        rollbackFailed' = false,
      },
      // remove_file(tmp) fails -> roll back newly linked TARGET (succeeds).
      all {
        phase' = Failed,
        fs' = fs.keys().exclude(Set(TARGET)).mapBy(k => fs.get(k)),
        primaryFailed' = true,
        rollbackFailed' = false,
      },
      // remove_file(tmp) fails and rollback remove_file(TARGET) also fails.
      all {
        phase' = Failed,
        fs' = fs,
        primaryFailed' = true,
        rollbackFailed' = true,
      },
    },
    emittedCert' = emittedCert,
    hadExistingTarget' = hadExistingTarget,
    hadUnownedTmp' = hadUnownedTmp,
  }

  action stepSyncDir = all {
    phase == TempCleaned,
    any {
      all {
        phase' = DirSynced,
        primaryFailed' = false,
        rollbackFailed' = false,
        fs' = fs,
      },
      // dir.sync_all() fails -> roll back newly linked TARGET (succeeds).
      all {
        phase' = Failed,
        primaryFailed' = true,
        rollbackFailed' = false,
        fs' = fs.keys().exclude(Set(TARGET)).mapBy(k => fs.get(k)),
      },
      // dir.sync_all() fails and rollback remove_file(TARGET) also fails.
      all {
        phase' = Failed,
        primaryFailed' = true,
        rollbackFailed' = true,
        fs' = fs,
      },
    },
    emittedCert' = emittedCert,
    hadExistingTarget' = hadExistingTarget,
    hadUnownedTmp' = hadUnownedTmp,
  }

  action stepEmitCert = all {
    phase == DirSynced,
    phase' = Emitted,
    emittedCert' = true,
    fs' = fs,
    primaryFailed' = primaryFailed,
    rollbackFailed' = rollbackFailed,
    hadExistingTarget' = hadExistingTarget,
    hadUnownedTmp' = hadUnownedTmp,
  }

  action stutter = all {
    phase == Emitted or phase == Failed,
    phase' = phase,
    fs' = fs,
    emittedCert' = emittedCert,
    primaryFailed' = primaryFailed,
    rollbackFailed' = rollbackFailed,
    hadExistingTarget' = hadExistingTarget,
    hadUnownedTmp' = hadUnownedTmp,
  }

  action step = any {
    stepGenerateKey,
    stepSignCert,
    stepCreateTemp,
    stepWriteTemp,
    stepHardLink,
    stepCleanupTemp,
    stepSyncDir,
    stepEmitCert,
    stutter,
  }

  // An existing target key is never overwritten or deleted.
  val existingTargetNeverLost =
    hadExistingTarget implies (fs.keys().contains(TARGET) and fs.get(TARGET) == EXISTING)

  // A pre-existing unowned temp file is never overwritten or deleted.
  val unownedTmpNeverClobbered =
    hadUnownedTmp implies (fs.keys().contains(TMP) and fs.get(TMP) == UNOWNED_TMP)

  // No partial blob ever appears at TARGET.
  val noPartialBlobAtTarget =
    fs.keys().contains(TARGET) implies (fs.get(TARGET) == EXISTING or fs.get(TARGET) == NEW_BLOB)

  // If a cert is emitted, the full NEW_BLOB is durably at TARGET and no TMP remains.
  val emittedImpliesDurableBlob =
    emittedCert implies (fs.keys().contains(TARGET) and fs.get(TARGET) == NEW_BLOB and not(fs.keys().contains(TMP)))

  // A failed generate() whose rollback succeeded never leaves NEW_BLOB orphaned at TARGET.
  val failedLeavesNoOrphanedNewBlob =
    (phase == Failed and not(rollbackFailed)) implies not(fs.keys().contains(TARGET) and fs.get(TARGET) == NEW_BLOB)

  // Combined invariant checked by `quint run --invariant=allInvariants`.
  val allInvariants =
    existingTargetNeverLost and unownedTmpNeverClobbered and noPartialBlobAtTarget and emittedImpliesDurableBlob and failedLeavesNoOrphanedNewBlob
}
