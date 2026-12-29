// Model dependency tracking, publication and recovery independently of Blood.
// Quint compares incremental results with a fresh evaluation and checks the
// ownership rules implemented by the artifact store and execution journal.

// A parent asks whether the selected file isPresent, optionally negating the
// answer. The child observes content. Only presence crosses the parent edge.
module evaluation {
  type File = Missing | Red | Blue
  type Snapshot = { left: bool, a: File, b: File, negate: bool }
  type Trace = { left: bool, observed: File, present: bool, negate: bool, answer: bool }
  type Cache = Cold | Saved(Trace)
  type Result = { trace: Trace, childHit: bool, parentHit: bool }

  // Independent denotation. No cache, validation or shared branch helper.
  pure def fresh(s: Snapshot): Trace = {
    val isPresent = if (s.left) s.a != Missing else s.b != Missing
    { left: s.left, observed: if (s.left) s.a else s.b, present: isPresent,
      negate: s.negate, answer: if (s.negate) not(isPresent) else isPresent }
  }

  pure def evaluate(cache: Cache, s: Snapshot): Result = {
    val file = if (s.left) s.a else s.b
    val childHit = match cache {
      | Cold => false
      | Saved(old) => old.left == s.left and old.observed == file
    }
    val present = match cache {
      | Saved(old) => if (childHit) old.present else file != Missing
      | Cold => file != Missing
    }
    val parentHit = match cache {
      | Cold => false
      | Saved(old) => old.negate == s.negate and old.present == present
    }
    val answer = match cache {
      | Saved(old) => if (parentHit) old.answer else present != s.negate
      | Cold => present != s.negate
    }
    { trace: { left: s.left, observed: file, present: present, negate: s.negate, answer: answer },
      childHit: childHit, parentHit: parentHit }
  }

  // Compare both the answer and the evidence used by the next evaluation.
  // Hit flags specify the precision target for this single-entry example.
  pure def correct(cache: Cache, s: Snapshot, result: Result): bool = {
    val expected = fresh(s)
    result.trace == expected and (match cache {
      | Cold => not(result.childHit or result.parentHit)
      | Saved(old) => all {
          result.childHit == (old.left == s.left and old.observed == expected.observed),
          result.parentHit == (old.negate == s.negate and old.present == expected.present),
        }
    })
  }

  pure val files = Set(Missing, Red, Blue)
  pure val snapshots = Bool.map(left => files.map(a => files.map(b =>
    Bool.map(negate => { left: left, a: a, b: b, negate: negate })
  ).flatten()).flatten()).flatten()
  pure val caches = snapshots.map(s => Saved(fresh(s))).union(Set(Cold))

  pure def commit(previous: Cache, result: Result, publish: bool): Cache =
    if (publish) Saved(result.trace) else previous

  pure def committed(previous: Cache, s: Snapshot, publish: bool, after: Cache): bool =
    if (publish) after == Saved(fresh(s)) else after == previous

  run exhaustiveTest = assert(all {
    snapshots.size() == 36,
    caches.size() == 13,
    caches.forall(c => snapshots.forall(s => {
      val result = evaluate(c, s)
      correct(c, s, result) and Bool.forall(publish => {
        val after = commit(c, result, publish)
        caches.contains(after) and committed(c, s, publish, after)
      })
    })),
  })

  pure val sample = { left: true, a: Red, b: Blue, negate: false }
  pure val prior = Saved(fresh(sample))
  run precisionTest = assert(all {
    evaluate(prior, { ...sample, b: Missing }).childHit,
    not(evaluate(prior, { ...sample, a: Blue }).childHit),
    evaluate(prior, { ...sample, a: Blue }).parentHit,
    not(evaluate(prior, { ...sample, negate: true }).parentHit),
    not(evaluate(prior, { ...sample, a: Missing }).parentHit),
  })
  run mutationTest = {
    val switched = { ...sample, left: false }
    val result = evaluate(prior, switched)
    val missing = { ...sample, a: Missing }
    val absent = Saved(fresh(missing))
    val restored = evaluate(absent, sample)
    val inverted = { ...sample, negate: true }
    val changed = evaluate(prior, inverted)
    assert(all {
      result.parentHit and not(result.childHit),
      not(correct(prior, switched, { ...result, trace: fresh(sample) })),
      not(correct(prior, switched, { ...result, childHit: true })),
      not(correct(absent, sample, { ...restored, trace: fresh(missing) })),
      not(correct(prior, inverted, { ...changed, trace: { ...changed.trace, answer: true } })),
      not(committed(prior, switched, false, Saved(result.trace))),
      not(committed(prior, switched, true, Saved({ ...result.trace, observed: Red }))),
    })
  }

  // Reuse of isolated work. The worker supplies evidence, never the goal.
  // A probe observes absence, a read error cannot witness absence.
  type Platform = MacOSArm64 | LinuxArm64 | LinuxX86_64
  type Pair = { execution: Platform, target: Platform }
  type Probe = Absent | Found(int) | Denied | Failed
  type Obligation = Filesystem | Environment | Network | Clock | Random | PrivateWrites
    | CompleteDiscovery | VerifiedOutputs | Deterministic | VerifiedTool | NoExternalEffect
  type ActionKey = { pair: Pair, tool: int, sdk: int, args: int, inputs: int, policy: int }
  type Attempt = { key: ActionKey, probe: Probe, proved: Set[Obligation] }
  type Stored = NoResult | Published({ key: ActionKey, probe: Probe })
  pure val families = Set(MacOSArm64, LinuxArm64, LinuxX86_64)
  pure val pairs = families.map(e => families.map(t => {execution: e, target: t})).flatten()
  pure val required = Set(Filesystem, Environment, Network, Clock, Random, PrivateWrites,
    CompleteDiscovery, VerifiedOutputs, Deterministic, VerifiedTool, NoExternalEffect)
  pure val observable = Set(Absent, Found(0), Found(1))
  pure val errors = Set(Denied, Failed)
  pure def actionKey(pair: Pair): ActionKey =
    { pair: pair, tool: 0, sdk: 0, args: 0, inputs: 0, policy: 0 }

  pure def publish(old: Stored, requested: ActionKey, a: Attempt, complete: bool): Stored =
    if (not(complete) or requested != a.key or not(required.subseteq(a.proved))
      or errors.contains(a.probe)) old
    else Published({ key: a.key, probe: a.probe })

  pure def hit(record: Stored, key: ActionKey, probe: Probe): bool =
    match record {
      | NoResult => false
      | Published(trace) => trace.key == key and trace.probe == probe and not(errors.contains(probe))
    }

  run platformTest = assert(all {
    pairs.size() == 9,
    pairs.forall(previous => observable.forall(observed => {
      val key = actionKey(previous)
      val saved = publish(NoResult, key, {key: key, probe: observed, proved: required}, true)
      pairs.forall(current => observable.union(errors).forall(probe =>
        hit(saved, actionKey(current), probe) == (previous == current and observed == probe)))
    })),
  })

  run refusalTest = {
    val key = actionKey({execution: LinuxArm64, target: LinuxX86_64})
    val clean = {key: key, probe: Found(1), proved: required}
    val old = Published({key: key, probe: Absent})
    val saved = publish(old, key, clean, true)
    val mutations = Set({ ...key, tool: 1 }, { ...key, sdk: 1 }, { ...key, args: 1 },
      { ...key, inputs: 1 }, { ...key, policy: 1 })
    assert(all {
      hit(saved, key, Found(1)),
      publish(old, key, clean, false) == old,
      errors.forall(p => publish(old, key, { ...clean, probe: p }, true) == old),
      mutations.forall(k => not(hit(saved, k, Found(1))) and publish(old, k, clean, true) == old),
      required.forall(obligation => {
        val partial = { ...clean, proved: required.exclude(Set(obligation)) }
        publish(old, key, partial, true) == old and publish(NoResult, key, partial, true) == NoResult
      }),
    })
  }

  // One private owner serializes transitions for one action and profile.
  // Staging never changes the visible result. The journal and result pointer
  // move together, even if the worker loses the acknowledgement.
  type Object = OldBytes | OldTrace | NewBytes | NewTrace
  type Publication = { bytes: Object, trace: Object }
  type Ticket = { generation: int, attempt: int }
  type Candidate = { file: Publication, evidence: Attempt }
  type Journal = { key: ActionKey, ticket: Ticket, running: bool, published: Candidate }
  pure val priorFile = { bytes: OldBytes, trace: OldTrace }
  pure val nextFile = { bytes: NewBytes, trace: NewTrace }
  pure val requestedKey = actionKey({execution: MacOSArm64, target: MacOSArm64})
  pure val evidence = { key: requestedKey, probe: Found(1), proved: required }
  pure val proposal = { file: nextFile, evidence: evidence }
  pure val initial = {
    key: requestedKey, ticket: { generation: 0, attempt: 0 }, running: false,
    published: { file: priorFile, evidence: { ...evidence, probe: Absent } }
  }
  pure def closure(file: Publication): Set[Object] = Set(file.bytes, file.trace)
  pure def claim(j: Journal): Journal =
    { ...j, ticket: { ...j.ticket, attempt: j.ticket.attempt + 1 }, running: true }
  pure def owns(j: Journal, ticket: Ticket): bool = j.running and j.ticket == ticket
  pure def cancel(j: Journal, ticket: Ticket): Journal =
    if (owns(j, ticket)) { ...j, running: false } else j

  // Authority covers the complete candidate. Only verified copies count.
  // Use NoResult so rejected evidence cannot fall back to an older hit.
  pure def reusable(c: Candidate, key: ActionKey, current: Probe,
                    authorized: bool, verified: Set[Object]): bool =
    authorized and closure(c.file).subseteq(verified)
      and hit(publish(NoResult, key, c.evidence, true), key, current)

  // Publication needs durable pins. A successful read alone is insufficient.
  pure def finish(j: Journal, ticket: Ticket, c: Candidate, current: Probe,
                  authorized: bool, pinned: Set[Object]): Journal =
    if (owns(j, ticket) and reusable(c, j.key, current, authorized, pinned))
      { ...j, running: false, published: c }
    else j

  run recoveryTest = {
    val interrupted = claim(initial)
    val replacement = claim(interrupted)
    val old = interrupted.ticket
    val active = replacement.ticket
    val stopped = cancel(replacement, active)
    // Restoring an earlier snapshot can issue the same attempt number again.
    val restored = claim({ ...initial, ticket: { generation: 1, attempt: 0 } })
    val live = closure(priorFile)
    val allObjects = live.union(closure(nextFile))
    val complete = finish(replacement, active, proposal, Found(1), true, allObjects)
    assert(all {
      interrupted.published == initial.published and replacement.published == initial.published,
      stopped.published == initial.published and not(stopped.running),
      complete.published == proposal and not(complete.running),
      cancel(replacement, old) == replacement and cancel(complete, active) == complete,
      restored.ticket.attempt == old.attempt and cancel(restored, old) == restored,
      finish(restored, old, proposal, Found(1), true, allObjects) == restored,
      allObjects.powerset().forall(pinned => {
        val after = finish(replacement, active, proposal, Found(1), true, pinned)
        val intact = pinned.contains(NewBytes) and pinned.contains(NewTrace)
        all {
          finish(replacement, old, proposal, Found(1), true, pinned) == replacement,
          finish(stopped, active, proposal, Found(1), true, pinned) == stopped,
          finish(complete, active, proposal, Found(1), true, pinned) == complete,
          after == (if (intact) complete else replacement),
          closure(after.published.file).subseteq(pinned) ==
            (intact or (pinned.contains(OldBytes) and pinned.contains(OldTrace))),
        }
      }),
    })
  }

  run placementTest = {
    val j = claim(initial)
    val copies = closure(nextFile).powerset()
    val changed = { ...requestedKey, policy: 1 }
    val wrong = { ...proposal, evidence: { ...evidence, key: changed } }
    assert(all {
      copies.forall(local => copies.forall(remote => {
        val available = local.union(remote)
        val bytes = local.contains(NewBytes) or remote.contains(NewBytes)
        val trace = local.contains(NewTrace) or remote.contains(NewTrace)
        all {
          reusable(proposal, j.key, Found(1), true, available) == (bytes and trace),
          not(reusable(proposal, j.key, Found(1), false, available)),
          not(reusable(proposal, changed, Found(1), true, available)),
          not(reusable(proposal, j.key, Absent, true, available)),
          // This owner pins only local copies, regardless of remote availability.
          finish(j, j.ticket, proposal, Found(1), true, local).running ==
            not(local.contains(NewBytes) and local.contains(NewTrace)),
        }
      })),
      finish(j, j.ticket, wrong, Found(1), true, closure(nextFile)) == j,
      finish(j, j.ticket, proposal, Found(1), false, closure(nextFile)) == j,
      finish(j, j.ticket, proposal, Absent, true, closure(nextFile)) == j,
      required.forall(proof => {
        val partial = { ...proposal, evidence: { ...evidence, proved: required.exclude(Set(proof)) } }
        finish(j, j.ticket, partial, Found(1), true, closure(nextFile)) == j
      }),
    })
  }

  // Interrupt before publication or atomically replace the entire trace.
  var cache: Cache
  var valid: bool
  action init = all { cache' = Cold, valid' = true }
  action step = {
    nondet s = snapshots.oneOf()
    nondet publish = Bool.oneOf()
    val result = evaluate(cache, s)
    val after = commit(cache, result, publish)
    all {
      cache' = after,
      valid' = (correct(cache, s, result) and committed(cache, s, publish, after)),
    }
  }
  val allInvariants = valid and caches.contains(cache)
  run simulationTest = init.expect(allInvariants).then(20.reps(_ => step.expect(allInvariants)))
}
