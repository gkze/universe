// Formal state-machine model of packages/mise-sparkle/lib/sparkle.lua:
// trust establishment, upgrade checks, signature verification, and local tampering.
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
  }

  var hasInstalled: bool
  var installed: AppBundle
  var opts: Options
  var lastInstalledTrusted: bool
  var tamperedInstalledTrusted: bool
  var unintendedDowngrade: bool

  pure val GOOD_BUNDLE_ID = "com.example.app"
  pure val EVIL_BUNDLE_ID = "com.evil.app"

  action init = all {
    nondet mode = oneOf(Set(TeamPolicy, CertPolicy))
    nondet pinnedEd = oneOf(Set("K1", "NONE"))
    nondet pinnedApp = oneOf(Set(true, false))
    nondet allowDown = oneOf(Set(true, false))
    // M.options invariant: CertPolicy always requires pinnedBundleId and pinnedEdKey.
    val effectiveEd = if (mode == CertPolicy) "K1" else pinnedEd
    val effectiveBid = if (mode == CertPolicy) GOOD_BUNDLE_ID else ""
    opts' = {
      mode: mode,
      pinnedBundleId: effectiveBid,
      pinnedEdKey: effectiveEd,
      pinnedAppName: pinnedApp,
      allowDowngrade: allowDown,
    },
    hasInstalled' = false,
    installed' = {
      signer: Unsigned,
      codesignValid: false,
      notarized: false,
      bundleId: "",
      build: 0,
      edKey: "NONE",
    },
    lastInstalledTrusted' = true,
    tamperedInstalledTrusted' = false,
    unintendedDowngrade' = false,
  }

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

  pure def checkReplace(cand: AppBundle, hasInst: bool, inst: AppBundle, o: Options): bool =
    if (not(hasInst)) true
    else all {
      inst.bundleId == cand.bundleId,
      sameSigner(inst, o),
      o.allowDowngrade or (cand.build >= inst.build),
    }

  action stepInstall = {
    nondet signer = oneOf(Set(TeamValid, TeamOther, CertPinned, CertOther, Unsigned))
    nondet csValid = oneOf(Set(true, false))
    nondet notarized = oneOf(Set(true, false))
    nondet bid = oneOf(Set(GOOD_BUNDLE_ID, EVIL_BUNDLE_ID))
    nondet build = oneOf(Set(1, 2, 3))
    nondet edKey = oneOf(Set("K1", "K2", "NONE"))
    nondet archiveSignedBy = oneOf(Set("K1", "K2", "NONE"))
    val cand = {
      signer: signer,
      codesignValid: csValid,
      notarized: notarized,
      bundleId: bid,
      build: build,
      edKey: edKey,
    }
    val pre = preUnpackKey(hasInstalled, installed, opts)
    val preSigOk = (pre.key == "NONE") or (archiveSignedBy == pre.key)
    val appOk = verifyApp(cand, opts)
    val tk = trustedKey(cand, hasInstalled, installed, opts)
    val postSigOk = (tk.key == "NONE") or (tk.key == pre.key) or (archiveSignedBy == tk.key)
    val replaceOk = checkReplace(cand, hasInstalled, installed, opts)

    val usedTamperedInstalledKey =
      hasInstalled and not(installed.codesignValid) and (pre.usedInstalled or tk.usedInstalled)
    val didUnintendedDowngrade =
      hasInstalled and not(opts.allowDowngrade) and (cand.build < installed.build)

    all {
      preSigOk,
      appOk,
      tk.ok,
      postSigOk,
      replaceOk,
      hasInstalled' = true,
      installed' = cand,
      opts' = opts,
      lastInstalledTrusted' = (cand.codesignValid and (if (opts.mode == CertPolicy) cand.signer == CertPinned else (cand.signer == TeamValid and cand.notarized))),
      tamperedInstalledTrusted' = (tamperedInstalledTrusted or usedTamperedInstalledKey),
      unintendedDowngrade' = (unintendedDowngrade or didUnintendedDowngrade),
    }
  }

  action stepTamperInstalled = all {
    hasInstalled,
    installed.codesignValid,
    installed' = { ...installed, codesignValid: false, edKey: "K2" },
    hasInstalled' = hasInstalled,
    opts' = opts,
    lastInstalledTrusted' = lastInstalledTrusted,
    tamperedInstalledTrusted' = tamperedInstalledTrusted,
    unintendedDowngrade' = unintendedDowngrade,
  }

  action step = any {
    stepInstall,
    stepTamperInstalled,
  }

  // Every installed app satisfies signature and notarization or certificate-pin policy.
  val installedAlwaysVerified = lastInstalledTrusted

  // Never trust a Sparkle EdDSA key read from a locally tampered (broken-signature) app.
  val neverTrustsTamperedInstalledKey = not(tamperedInstalledTrusted)

  // Never downgrade an installed app unless allowDowngrade is explicitly set.
  val noUnintendedDowngrade = not(unintendedDowngrade)

  // Combined invariant checked by `quint run --invariant=allInvariants`.
  val allInvariants = installedAlwaysVerified and neverTrustsTamperedInstalledKey and noUnintendedDowngrade
}
