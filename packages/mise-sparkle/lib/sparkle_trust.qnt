// Formal state-machine model of packages/mise-sparkle/lib/sparkle.lua:
// trust establishment, upgrade checks, signature verification, and local
// tampering, receipt publication and updater preferences.
module sparkle_trust {
  type Signer =
    | TeamValid
    | TeamOther
    | CertPinned
    | CertOther
    | Unsigned

  type EdKey = str

  type AppBundle = {
    signer: Signer,
    codesignValid: bool,
    notarized: bool,
    bundleId: str,
    build: int,
    short: str,
    cdhash: str,
    edKey: EdKey,
  }

  type PolicyMode =
    | TeamPolicy
    | CertPolicy

  type Options = {
    mode: PolicyMode,
    pinnedBundleId: str,
    pinnedEdKey: EdKey,
    pinnedAppName: bool,
    allowDowngrade: bool,
    feedShort: str,
  }

  type Placement = Success | CleanupError | PreferenceError | StageError | SwapError | ReceiptError | RestoreError | WithdrawError
  // Short versions are normalized as in appcast.version. Empty means build-only.
  type Receipt = Unchanged | Skipped | Owned({ bundleId: str, build: int, short: str, cdhash: str })
  type Event = Acquire | Commit | RecordSkip | Configure | ConfigFailed | Release
  type Site = { present: bool, app: AppBundle }
  type Attempt = {
    snapshot: Site, prior: Site, result: Site, candidate: AppBundle, signature: EdKey,
    checkedBefore: EdKey, unpacked: bool, usedInstalled: bool,
    receipt: Receipt, events: List[Event],
    hookFailed: bool, accepted: bool, placement: Placement, backup: bool,
  }
  pure val GOOD_BUNDLE_ID = "com.example.app"
  pure val EVIL_BUNDLE_ID = "com.evil.app"
  pure val good = {
    signer: TeamValid, codesignValid: true, notarized: true,
    bundleId: GOOD_BUNDLE_ID, build: 2, short: "2.0", cdhash: "H1", edKey: "K1",
  }
  pure val vacant = { present: false, app: good }
  pure val current = { present: true, app: good }
  pure val team = {
    mode: TeamPolicy, pinnedBundleId: "", pinnedEdKey: "NONE",
    pinnedAppName: true, allowDowngrade: false, feedShort: "2.0",
  }
  pure val pinned = { ...team, mode: CertPolicy, pinnedEdKey: "K1", pinnedBundleId: GOOD_BUNDLE_ID }
  pure val certApp = { ...good, signer: CertPinned, notarized: false }
  pure val placements = Set(Success, CleanupError, PreferenceError, StageError, SwapError, ReceiptError, RestoreError, WithdrawError)

  pure def sameSigner(a: AppBundle, o: Options): bool =
    if (o.mode == TeamPolicy) a.signer == TeamValid
    else a.signer == CertPinned

  pure def installedEdKey(hasInst: bool, inst: AppBundle, requiredBid: str, o: Options): { key: EdKey, usedInstalled: bool } =
    if (not(hasInst)) { key: "NONE", usedInstalled: false }
    else if (requiredBid != "" and inst.bundleId != requiredBid) { key: "NONE", usedInstalled: false }
    else if (not(inst.codesignValid) or not(sameSigner(inst, o))) { key: "NONE", usedInstalled: false }
    else { key: inst.edKey, usedInstalled: inst.edKey != "NONE" }

  pure def preUnpackKey(hasInst: bool, inst: AppBundle, o: Options): { key: EdKey, usedInstalled: bool } =
    if (o.pinnedEdKey != "NONE") { key: o.pinnedEdKey, usedInstalled: false }
    else if (not(o.pinnedAppName)) { key: "NONE", usedInstalled: false }
    else installedEdKey(hasInst, inst, o.pinnedBundleId, o)

  pure def verifyApp(cand: AppBundle, o: Options): bool = all {
    cand.codesignValid,
    if (o.mode == CertPolicy) (cand.signer == CertPinned)
    else (cand.signer == TeamValid and cand.notarized),
    cand.bundleId != "",
    o.pinnedBundleId == "" or cand.bundleId == o.pinnedBundleId,
  }

  pure def trustedKey(cand: AppBundle, hasInst: bool, inst: AppBundle, o: Options): { ok: bool, key: EdKey, usedInstalled: bool } = {
    val sourced =
      if (o.pinnedEdKey != "NONE") { key: o.pinnedEdKey, usedInstalled: false }
      else installedEdKey(hasInst, inst, cand.bundleId, o)
    if (sourced.key != "NONE" and cand.edKey != sourced.key) { ok: false, key: "NONE", usedInstalled: sourced.usedInstalled }
    else { ok: true, key: if (sourced.key != "NONE") sourced.key else cand.edKey, usedInstalled: sourced.usedInstalled }
  }

  // Ranks abstract the dotted short versions in the test domain. Build-only comes first.
  pure def rank(short: str): int = if (short == "") 0 else if (short == "1.0") 1 else 2
  pure def newer(a: AppBundle, b: AppBundle): bool =
    a.build > b.build or (a.build == b.build and rank(a.short) > rank(b.short))

  pure def checkReplace(cand: AppBundle, hasInst: bool, inst: AppBundle, o: Options): bool =
    if (not(hasInst)) true
    else all {
      inst.bundleId == cand.bundleId,
      sameSigner(inst, o),
      o.allowDowngrade or not(newer(inst, cand)),
    }

  // The pre-unpack decision is observable even if a later check rejects the
  // app.
  pure def installAfter(snapshot: Site, site: Site, o: Options, cand: AppBundle, sig: EdKey, placement: Placement): Attempt = {
    val pre = preUnpackKey(snapshot.present, snapshot.app, o)
    val checked = if (pre.key != "NONE" and sig == pre.key) pre.key else "NONE"
    val unpacked = pre.key == "NONE" or checked != "NONE"
    val verified = unpacked and verifyApp(cand, o) and cand.short == o.feedShort
    // A competing install can finish between archive verification and lock acquisition.
    val early = trustedKey(cand, snapshot.present, snapshot.app, o)
    val tk = trustedKey(cand, site.present, site.app, o)
    val trusted = verified and early.ok and tk.ok and tk.key != "NONE" and (checked == tk.key or sig == tk.key)
    val accepted = trusted and checkReplace(cand, site.present, site.app, o)
    val skip = trusted and site.present and not(o.allowDowngrade) and newer(site.app, cand)
      and site.app.bundleId == cand.bundleId and verifyApp(site.app, o) and placement != ReceiptError
    val committed = accepted and (placement == Success or placement == CleanupError or placement == PreferenceError)
    val receipt = if (committed) Owned({ bundleId: cand.bundleId, build: cand.build, short: o.feedShort, cdhash: cand.cdhash })
      else if (skip) Skipped else Unchanged
    // Abstract away staging and rollback. Record only receipt and preference effects.
    val events = if (committed)
        [Acquire, Commit, if (placement == PreferenceError) ConfigFailed else Configure, Release]
      else if (skip) [Acquire, RecordSkip, Release] else []
    val backup = accepted and site.present and Set(RestoreError, WithdrawError).contains(placement)
    val result = if (accepted and Set(Success, CleanupError, PreferenceError, WithdrawError).contains(placement))
        { present: true, app: cand }
      else if (backup) vacant else site
    {
      snapshot: snapshot, prior: site, result: result, candidate: cand, signature: sig, checkedBefore: checked,
      unpacked: unpacked, usedInstalled: pre.usedInstalled or (verified and early.usedInstalled),
      receipt: receipt, events: events,
      hookFailed: not(committed or skip), accepted: accepted, placement: placement, backup: backup,
    }
  }

  pure def install(site: Site, o: Options, cand: AppBundle, sig: EdKey, placement: Placement): Attempt =
    installAfter(site, site, o, cand, sig, placement)

  // An uninstall may acquire the same destination only outside the critical section.
  pure def serialized(events: List[Event]): bool = {
    val endState = events.foldl({ locked: false, committed: false, valid: true }, (s, e) =>
      match e {
        | Acquire => { ...s, locked: true, valid: s.valid and not(s.locked) }
        | Release => { ...s, locked: false, committed: false, valid: s.valid and s.locked }
        | Commit => { ...s, committed: true, valid: s.valid and s.locked }
        | RecordSkip => { ...s, valid: s.valid and s.locked }
        | _ => { ...s, valid: s.valid and s.locked and s.committed }
      })
    endState.valid and not(endState.locked)
  }

  // Policy oracle, independent of the install helpers. A failed withdrawal
  // leaves the new app visible. A failed restoration leaves the backup only.
  pure def safe(a: Attempt, o: Options): bool = {
    val c = a.candidate
    val old = a.prior.app
    val signer = if (o.mode == CertPolicy) CertPinned else TeamValid
    val priorKey = a.prior.present and old.codesignValid and old.signer == signer and old.edKey != "NONE"
    val before = a.snapshot.app
    val earlyKey = a.snapshot.present and before.codesignValid and before.signer == signer and before.edKey != "NONE"
    val pinnedId = o.pinnedBundleId != ""
    val required = if (o.pinnedEdKey != "NONE") o.pinnedEdKey
      else if (earlyKey and o.pinnedAppName and (not(pinnedId) or before.bundleId == o.pinnedBundleId))
        before.edKey else "NONE"
    all {
      a.unpacked and required != "NONE" implies (a.checkedBefore == required and a.signature == required),
      a.usedInstalled implies earlyKey,
      serialized(a.events),
      a.hookFailed == (a.receipt == Unchanged),
      (a.accepted or a.receipt == Skipped) implies all {
        c.short == o.feedShort,
        a.unpacked, c.codesignValid, c.signer == signer, o.mode == CertPolicy or c.notarized,
        c.bundleId != "", not(pinnedId) or c.bundleId == o.pinnedBundleId,
        c.edKey != "NONE", c.edKey == a.signature,
        o.pinnedEdKey == "NONE" or c.edKey == o.pinnedEdKey,
        earlyKey and before.bundleId == c.bundleId and o.pinnedEdKey == "NONE" implies c.edKey == before.edKey,
        priorKey and o.pinnedEdKey == "NONE" implies c.edKey == old.edKey,
        a.prior.present implies (old.signer == signer and old.bundleId == c.bundleId and
          (a.receipt == Skipped or o.allowDowngrade or c.build > old.build or
            (c.build == old.build and rank(c.short) >= rank(old.short)))),
      },
      a.receipt == Skipped implies all {
        not(a.accepted), a.prior.present, old.codesignValid, o.mode == CertPolicy or old.notarized,
        not(o.allowDowngrade), newer(old, c), a.placement != ReceiptError,
        a.events == [Acquire, RecordSkip, Release],
      },
      match (a.receipt) {
        | Owned(r) => all {
          a.accepted, Set(Success, CleanupError, PreferenceError).contains(a.placement),
          r.cdhash == c.cdhash, r.bundleId == c.bundleId, r.short == c.short, r.build == c.build,
          a.events.foldl(false, (seen, e) => seen or e == (if (a.placement == PreferenceError) ConfigFailed else Configure)),
        }
        | _ => not(a.accepted and Set(Success, CleanupError, PreferenceError).contains(a.placement))
          and (a.receipt == Skipped or a.events == [])
      },
      not(a.accepted) or Set(StageError, SwapError, ReceiptError).contains(a.placement)
        implies (a.result == a.prior and not(a.backup)),
      a.accepted and Set(Success, CleanupError, PreferenceError, WithdrawError).contains(a.placement)
        implies (a.result.present and a.result.app == c),
      a.accepted and a.placement == RestoreError implies not(a.result.present),
      a.backup == (a.accepted and a.prior.present and Set(RestoreError, WithdrawError).contains(a.placement)),
    }
  }

  // Track one version's receipt independently from the shared app destination.
  // A different version can replace the app without changing this receipt.
  pure def persist(old: Receipt, update: Receipt): Receipt =
    if (update == Unchanged) old else update

  type Access = Readable | Unreadable | Busy
  type Removal = { result: Site, failed: bool, cleanup: bool }
  pure def uninstall(s: Site, receipt: Receipt, access: Access): Removal = {
    val matches = match receipt {
      | Owned(r) => r.bundleId == s.app.bundleId and r.build == s.app.build and r.short == s.app.short
        and (if (r.cdhash == "") r.short != "" else s.app.codesignValid and r.cdhash == s.app.cdhash)
      | _ => false
    }
    val remove = access == Readable and s.present and matches
    { result: if (remove) vacant else s, failed: access != Readable, cleanup: remove }
  }

  pure def safeRemoval(s: Site, receipt: Receipt, access: Access, out: Removal): bool = all {
    out.failed == (access != Readable),
    out.cleanup == (s.present and not(out.result.present)),
    not(out.cleanup) implies out.result == s,
    out.cleanup implies (access == Readable and (match receipt {
      | Owned(r) => all {
        r.bundleId == s.app.bundleId, r.build == s.app.build, r.short == s.app.short,
        r.cdhash == "" implies r.short != "",
        r.cdhash != "" implies (s.app.codesignValid and s.app.cdhash == r.cdhash),
      }
      | _ => false
    })),
  }

  // A failed rollback retains the entire prior bundle. A committed install
  // with cleanup trouble only needs its transaction directory cleared.
  type Recovery = Ready | Restore(Site) | ClearDirectory
  pure def pending(a: Attempt): Recovery =
    if (a.backup) Restore(a.prior)
    else if (a.accepted and a.placement == CleanupError) ClearDirectory
    else Ready

  var recovery: Recovery
  var ownership: Receipt
  var snapshot: Site
  var opts: Options
  var site: Site
  var valid: bool
  action init = {
    nondet mode = Set(TeamPolicy, CertPolicy).oneOf()
    nondet key = Set("K1", "NONE").oneOf()
    nondet bid = Set(GOOD_BUNDLE_ID, "").oneOf()
    nondet named = Bool.oneOf()
    nondet downgrade = Bool.oneOf()
    nondet feedShort = Set("2.0", "1.0", "").oneOf()
    nondet existing = Bool.oneOf()
    val policy = if (mode == CertPolicy) pinned else { ...team, pinnedEdKey: key, pinnedBundleId: bid }
    all {
      opts' = { ...policy, feedShort: feedShort, pinnedAppName: named, allowDowngrade: downgrade },
      site' = { present: existing, app: if (mode == CertPolicy) certApp else good },
      snapshot' = { present: existing, app: if (mode == CertPolicy) certApp else good },
      recovery' = Ready, ownership' = Unchanged, valid' = true,
    }
  }
  action finishInstall(attempt: Attempt, sameVersion: bool): bool = {
    val nextReceipt = if (sameVersion) persist(ownership, attempt.receipt) else ownership
    all {
      recovery == Ready,
      recovery' = pending(attempt),
      site' = attempt.result, snapshot' = site, ownership' = nextReceipt, opts' = opts,
      valid' = (valid and safe(attempt, opts) and
        (attempt.backup implies pending(attempt) == Restore(site)) and
        (if (sameVersion and attempt.receipt != Unchanged) nextReceipt == attempt.receipt else nextReceipt == ownership)),
    }
  }
  action stepInstall = {
    nondet signer = Set(TeamValid, TeamOther, CertPinned, CertOther, Unsigned).oneOf()
    nondet intact = Bool.oneOf()
    nondet notarized = Bool.oneOf()
    nondet bid = Set(GOOD_BUNDLE_ID, EVIL_BUNDLE_ID).oneOf()
    nondet short = Set("2.0", "1.0", "").oneOf()
    nondet build = Set(1, 2, 3).oneOf()
    nondet key = Set("K1", "K2", "NONE").oneOf()
    nondet sig = Set("K1", "K2", "NONE").oneOf()
    nondet hash = Set("H1", "H2").oneOf()
    nondet sameVersion = Bool.oneOf()
    nondet placement = placements.oneOf()
    val cand = {
      signer: signer, codesignValid: intact, notarized: notarized,
      bundleId: bid, short: short, cdhash: hash, build: build, edKey: key,
    }
    val attempt = installAfter(snapshot, site, opts, cand, sig, placement)
    finishInstall(attempt, sameVersion)
  }
  action stepUninstall = {
    nondet access = Set(Readable, Unreadable, Busy).oneOf()
    val out = uninstall(site, ownership, access)
    all {
      recovery == Ready, recovery' = Ready,
      site' = out.result, snapshot' = site, opts' = opts,
      ownership' = if (out.failed) ownership else Unchanged,
      valid' = (valid and safeRemoval(site, ownership, access, out)),
    }
  }
  // A retry of either operation fails at mkdir without touching the backup.
  action blockedRetry = all {
    recovery != Ready, recovery' = recovery, site' = site, snapshot' = snapshot,
    ownership' = ownership, opts' = opts, valid' = valid,
  }
  action manualRecovery = {
    val restored = match recovery {
      | Restore(previous) => previous
      | _ => site
    }
    all {
      recovery != Ready, recovery' = Ready, site' = restored, snapshot' = restored,
      ownership' = ownership, opts' = opts, valid' = valid,
    }
  }
  // Check the directory before generating candidates. A blocked install
  // would otherwise explore every input combination looking for an enabled step.
  action step = if (recovery != Ready) any { blockedRetry, manualRecovery } else any {
    stepInstall, stepUninstall,
    all {
      recovery == Ready, recovery' = Ready, site.present, site.app.codesignValid,
      site' = { ...site, app: { ...site.app, codesignValid: false, edKey: "K2" } },
      opts' = opts, snapshot' = site, ownership' = ownership, valid' = valid,
    },
  }
  val allInvariants = valid

  pure val tampered = { ...current, app: { ...good, codesignValid: false, edKey: "K2" } }
  pure val older = { ...good, build: 1 }
  pure val wrongId = { ...certApp, bundleId: EVIL_BUNDLE_ID }
  pure val alternate = { ...certApp, edKey: "K2" }
  pure val first = install(vacant, pinned, certApp, "K1", Success)
  pure val upgrade = install(current, team, { ...good, build: 3 }, "K1", Success)
  pure val skipped = install(current, team, older, "K1", Success)
  pure val rejected = install(current, team, good, "K2", Success)

  // Exhaust the policy and placement matrix for representative candidate
  // classes.
  run exhaustiveTest = assert(Set(team, pinned, { ...team, pinnedAppName: false },
    { ...team, allowDowngrade: true }, { ...team, pinnedBundleId: GOOD_BUNDLE_ID }).forall(o =>
      Set(vacant, current, tampered, first.result).forall(s =>
        Set(good, older, certApp, wrongId, alternate, { ...good, notarized: false },
          { ...good, codesignValid: false }, { ...good, signer: TeamOther },
          { ...good, edKey: "K2" }, { ...good, bundleId: EVIL_BUNDLE_ID }).forall(c =>
            Set("K1", "K2", "NONE").forall(sig =>
              placements.forall(p => safe(install(s, o, c, sig, p), o)))))))
  run coverageTest = assert(all {
    first.accepted, upgrade.accepted, upgrade.result.app.build == 3,
    not(rejected.unpacked), not(install(vacant, pinned, wrongId, "K1", Success).accepted),
    skipped.receipt == Skipped, skipped.result == current,
    install(tampered, team, older, "K1", Success).receipt == Unchanged,
    not(install(current, team, { ...good, short: "1.0" }, "K1", Success).accepted),
    install(current, team, good, "K1", PreferenceError).receipt == Owned({ bundleId: GOOD_BUNDLE_ID, build: 2, short: "2.0", cdhash: "H1" }),
    install(current, team, good, "K1", ReceiptError).receipt == Unchanged,
    install(current, { ...team, allowDowngrade: true }, older, "K1", Success).accepted,
    install(tampered, team, good, "K1", Success).accepted,
    install(current, team, good, "K1", ReceiptError).result == current,
    install(current, team, good, "K1", RestoreError).backup,
  })
  pure val changedKey = { ...current, app: { ...good, edKey: "K2" } }
  pure val buildOnly = { ...good, short: "" }
  pure val written = install(vacant, { ...team, feedShort: "" }, buildOnly, "K1", Success)
  pure val replaced = { ...written.result, app: { ...buildOnly, cdhash: "H2" } }
  run ownershipTest = assert(all {
    not(installAfter(vacant, changedKey, team, good, "K1", Success).accepted),
    not(installAfter(current, changedKey, team, older, "K1", Success).receipt == Skipped),
    persist(written.receipt, Unchanged) == written.receipt,
    persist(written.receipt, skipped.receipt) == Skipped,
    uninstall(written.result, written.receipt, Readable).cleanup,
    uninstall(replaced, written.receipt, Readable).result == replaced,
    uninstall(written.result, Skipped, Readable).result == written.result,
    uninstall(written.result, written.receipt, Unreadable).failed,
    uninstall(written.result, written.receipt, Busy).result == written.result,
    not(uninstall(written.result, Owned({ bundleId: GOOD_BUNDLE_ID, build: 2, short: "", cdhash: "" }), Readable).cleanup),
  })
  pure val tied = { ...good, short: "1.0" }
  pure val earlier = { ...team, feedShort: "1.0" }
  run tieTest = assert(all {
    install(current, earlier, tied, "K1", Success).receipt == Skipped,
    install(current, { ...earlier, allowDowngrade: true }, tied, "K1", Success).accepted,
    install({ ...current, app: tied }, team, good, "K1", Success).accepted,
    install(current, { ...team, feedShort: "" }, buildOnly, "K1", Success).receipt == Skipped,
  })

  action startOwned = all {
    site' = current, snapshot' = current, recovery' = Ready, opts' = team, valid' = true,
    ownership' = Owned({ bundleId: GOOD_BUNDLE_ID, build: 2, short: "2.0", cdhash: "H1" }),
  }
  run rollbackTest = startOwned
    .then(finishInstall(install(current, team, upgrade.candidate, "K1", RestoreError), true))
    .expect(allInvariants and recovery == Restore(current) and not(site.present))
    .then(blockedRetry).expect(recovery == Restore(current) and not(site.present))
    .then(manualRecovery).expect(site == current and recovery == Ready)
    .then(finishInstall(install(current, team, upgrade.candidate, "K1", WithdrawError), true))
    .then(blockedRetry).expect(allInvariants and recovery == Restore(current) and site == upgrade.result)
    .then(manualRecovery).expect(site == current and recovery == Ready)
  run cleanupTest = startOwned
    .then(finishInstall(install(current, team, upgrade.candidate, "K1", CleanupError), true))
    .then(blockedRetry).expect(recovery == ClearDirectory and ownership == upgrade.receipt)
    .then(manualRecovery).expect(allInvariants and site == upgrade.result and recovery == Ready)
  run mutationTest = assert(all {
    not(safe({ ...upgrade, hookFailed: true }, team)),
    not(safe({ ...upgrade, prior: changedKey }, team)),
    not(safeRemoval(replaced, written.receipt, Readable, { result: vacant, failed: false, cleanup: true })),
    not(safeRemoval(written.result, Skipped, Readable, { result: vacant, failed: false, cleanup: true })),
    not(safeRemoval(current, Unchanged, Unreadable, { result: current, failed: false, cleanup: false })),
  })
  run trustMutationTest = assert(all {
    not(safe(upgrade, { ...team, feedShort: "1.0" })),
    not(safe({ ...upgrade, events: [Acquire, Commit, Release, Configure] }, team)),
    not(safe({ ...upgrade, events: [Acquire, Commit, Release, Acquire, Configure, Release] }, team)),
    not(safe({ ...upgrade, events: [Acquire, Configure, Commit, Release] }, team)),
    not(safe({ ...upgrade, receipt: Owned({ bundleId: GOOD_BUNDLE_ID, build: 3, short: "1.0", cdhash: "H1" }) }, team)),
    not(safe({ ...skipped, receipt: upgrade.receipt }, team)),
    not(safe({ ...first, candidate: wrongId, result: { present: true, app: wrongId } }, pinned)),
    not(safe({ ...first, candidate: alternate, signature: "K2",
      checkedBefore: "K2", result: { present: true, app: alternate } }, pinned)),
    not(safe({ ...first, checkedBefore: "NONE" }, pinned)),
    not(safe({ ...rejected, result: vacant }, team)),
    not(safe({ ...upgrade, candidate: older, result: { present: true, app: older } }, team)),
    not(safe({ ...upgrade, snapshot: tampered, usedInstalled: true }, team)),
  })

  run simulationTest = init.expect(allInvariants).then(20.reps(_ => step.expect(allInvariants)))
}
