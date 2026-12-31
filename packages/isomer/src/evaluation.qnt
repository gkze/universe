// Model dependency tracking, publication, recovery and native reuse decisions.
// Quint compares incremental results with a fresh evaluation and checks the
// ownership rules implemented by the artifact store and execution journal.
// The scoped service cases test a proposed contract before implementation.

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

  // Two ordered observations, including absence. Unknown evidence cannot
  // justify admission. Under one revision transition between observations,
  // agreement implies the captured pair existed in one of the two revisions.
  // Repeated changes (ABA) require a stronger snapshot from the source owner.
  type ReadPair = { selector: File, source: File }
  pure val readPairs = files.map(selector => files.map(source =>
    { selector: selector, source: source })).flatten()
  pure def admitReads(captured: ReadPair, checked: ReadPair, complete: bool): bool =
    complete and captured.selector == checked.selector and captured.source == checked.source

  // Positions 0 and 1 capture selector and source. Positions 2 and 3
  // check them in the same order. Completeness is a collector obligation.
  pure def readAt(before: ReadPair, after: ReadPair, cut: int, position: int): ReadPair = {
    val first = if (position < cut) before else after
    val second = if (position + 1 < cut) before else after
    { selector: first.selector, source: second.source }
  }

  run revisionTest = assert(all {
    readPairs.size() == 9,
    readPairs.forall(before => readPairs.forall(after => {
      0.to(4).forall(cut => {
        val captured = readAt(before, after, cut, 0)
        val checked = readAt(before, after, cut, 2)
        all {
          not(admitReads(captured, checked, false)),
          admitReads(captured, checked, true) == (captured == checked),
          admitReads(captured, checked, true) implies (captured == before or captured == after),
        }
      })
    })),
  })

  // Live revisions are (Red, Red) and (Blue, Blue). Each of the four
  // ordered reads may see either. Enumerate schedules, not probabilities.
  run abaTest = {
    val pairs = readPairs.filter(p => p.selector != Missing and p.source != Missing)
    val schedules = pairs.map(first => pairs.map(second =>
      { captured: first, checked: second })).flatten()
    val accepted = schedules.filter(s => admitReads(s.captured, s.checked, true))
    val torn = accepted.filter(s => s.captured.selector != s.captured.source)
    assert(all {
      schedules.size() == 16,
      accepted.size() == 4,
      torn.size() == 2,
    })
  }

  // A trusted revision fixes both parts independently of the live tree.
  // The selector represents complete declaration evidence. The source
  // represents the proposal, producer and ordered object references.
  pure def pinned(expected: ReadPair, captured: ReadPair, checked: ReadPair): bool =
    expected.selector == captured.selector and expected.source == captured.source
      and admitReads(captured, checked, true)

  run pinnedTest = assert(readPairs.forall(expected => readPairs.forall(captured =>
    readPairs.forall(checked =>
      pinned(expected, captured, checked) == (captured == expected and checked == expected)))))

  // A trusted directory binds the entire expansion, including a sibling
  // the selected job will never read. Model an unavailable object outside
  // the value domain. A verified absence is a value, not a failed lookup.
  type Project = { selected: ReadPair, sibling: File }
  pure val projects = readPairs.map(selected => files.map(sibling =>
    { selected: selected, sibling: sibling })).flatten()
  pure def expand(root: Project, copy: Project, available: bool): bool =
    available and root.selected == copy.selected and root.sibling == copy.sibling

  run projectTest = assert(all {
    projects.size() == 27,
    projects.forall(root => projects.forall(copy => Bool.forall(available =>
      expand(root, copy, available) == (available and root == copy)))),
    projects.forall(root => projects.forall(other =>
      (root.selected == other.selected and root != other) implies
        (expand(other, other, true) and not(expand(root, other, true)) and
          pinned(root.selected, other.selected, other.selected)))),
  })

  // The selected edge changes even when both children are present. The
  // following revision invalidates only the newly selected input.
  run switchTest = assert(snapshots.forall(s => {
    val flip = { ...s, left: not(s.left) }
    val switched = evaluate(Saved(fresh(s)), flip)
    val saved = commit(Saved(fresh(s)), switched, true)
    correct(Saved(fresh(s)), flip, switched) and files.forall(value => {
      val later = if (flip.left) { ...flip, a: value } else { ...flip, b: value }
      correct(saved, later, evaluate(saved, later)) and
        not(evaluate(saved, later).childHit) == (value != fresh(flip).observed)
    })
  }))

  // Reuse of isolated work. The worker supplies evidence, never the goal.
  // A probe observes absence, a read error cannot witness absence.
  type Platform = MacOSARM64 | LinuxARM64 | LinuxX86_64
  type Pair = { execution: Platform, target: Platform }
  type Probe = Absent | Found(int) | Denied | Failed
  type Obligation = Filesystem | Environment | Network | Clock | Random | PrivateWrites
    | CompleteDiscovery | VerifiedOutputs | Deterministic | VerifiedTool | NoExternalEffect
  type ActionKey = { pair: Pair, tool: int, sdk: int, args: int, inputs: int, policy: int }
  type Attempt = { key: ActionKey, probe: Probe, proved: Set[Obligation] }
  type Stored = NoResult | Published({ key: ActionKey, probe: Probe })
  pure val families = Set(MacOSARM64, LinuxARM64, LinuxX86_64)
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
    val key = actionKey({execution: LinuxARM64, target: LinuxX86_64})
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

  // Two readers can pin the same toolchain or straddle an upgrade. A
  // publication retains the active installation and every reader's pin.
  // The provider supplies current authority and verified integrity.
  type Installation = { headers: int, validator: int }
  type ToolReader = { id: int, pin: Installation }
  type Provider = { active: Installation, readers: Set[ToolReader] }

  pure def acquireTool(p: Provider, id: int): Provider =
    if (p.readers.exists(r => r.id == id)) p
    else { ...p, readers: p.readers.union(Set({ id: id, pin: p.active })) }

  pure def releaseTool(p: Provider, id: int): Provider =
    { ...p, readers: p.readers.filter(r => r.id != id) }

  pure def resident(p: Provider): Set[Installation] =
    p.readers.map(r => r.pin).union(Set(p.active))

  pure def canValidate(p: Provider, id: int, saved: Installation,
      authorized: bool, intact: bool): bool =
    authorized and intact and p.readers.exists(r => r.id == id and r.pin == saved)

  run toolchainTest = {
    val versions = Set(0, 1)
    val choices = versions.map(h => versions.map(v => { headers: h, validator: v })).flatten()
    assert(choices.forall(first => choices.forall(second => choices.forall(latest => {
      val one = acquireTool({ active: first, readers: Set() }, 1)
      val both = acquireTool({ ...one, active: second }, 2)
      val switched = { ...both, active: latest }
      val remaining = releaseTool(switched, 1)
      val closed = releaseTool(remaining, 2)
      all {
        acquireTool(switched, 1) == switched,
        resident(switched) == Set(first, second, latest),
        resident(remaining) == Set(second, latest),
        resident(closed) == Set(latest),
        choices.forall(saved => Bool.forall(authorized => Bool.forall(intact => {
          val valid = authorized and intact
          all {
            canValidate(switched, 1, saved, authorized, intact) == (valid and first == saved),
            not(canValidate(remaining, 1, saved, authorized, intact)),
            canValidate(remaining, 2, saved, authorized, intact) == (valid and second == saved),
            not(canValidate(closed, 2, saved, authorized, intact)),
          }
        }))),
      }
    }))))
  }

  // One private owner serializes transitions for one action and profile.
  // Staging never changes the visible result. The journal and result pointer
  // move together, even if the worker loses the acknowledgement.
  type Object = OldBytes | OldTrace | NewBytes | NewTrace
  type Publication = { bytes: Object, trace: Object }
  type Ticket = { generation: int, attempt: int, nonce: int }
  type Candidate = { file: Publication, evidence: Attempt }
  type Journal = { key: ActionKey, ticket: Ticket, running: bool, published: Candidate }
  pure val priorFile = { bytes: OldBytes, trace: OldTrace }
  pure val nextFile = { bytes: NewBytes, trace: NewTrace }
  pure val requestedKey = actionKey({execution: MacOSARM64, target: MacOSARM64})
  pure val evidence = { key: requestedKey, probe: Found(1), proved: required }
  pure val proposal = { file: nextFile, evidence: evidence }
  pure val initial = {
    key: requestedKey, ticket: { generation: 1, attempt: 0, nonce: 0 }, running: false,
    published: { file: priorFile, evidence: { ...evidence, probe: Absent } }
  }
  pure def closure(file: Publication): Set[Object] = Set(file.bytes, file.trace)
  // Distinct inputs model successful fresh draws. An identical restored
  // snapshot is indistinguishable until rekeyed before accepting requests.
  pure def rekey(j: Journal, nonce: int): Journal =
    { ...j, ticket: { ...j.ticket, nonce: nonce } }
  pure def claim(j: Journal, nonce: int): Journal =
    rekey({ ...j, ticket: { ...j.ticket, attempt: j.ticket.attempt + 1 }, running: true }, nonce)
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
    val interrupted = claim(initial, 1)
    val replacement = claim(interrupted, 2)
    val old = interrupted.ticket
    val active = replacement.ticket
    val stopped = cancel(replacement, active)
    val afterLoss = claim(initial, 3)
    val restored = rekey(interrupted, 4)
    val retried = claim(restored, 5)
    val live = closure(priorFile)
    val allObjects = live.union(closure(nextFile))
    val complete = finish(replacement, active, proposal, Found(1), true, allObjects)
    assert(all {
      interrupted.published == initial.published and replacement.published == initial.published,
      stopped.published == initial.published and not(stopped.running),
      // Launch consults the journal under the owner lock, even without a stop file.
      owns(replacement, active) and not(owns(replacement, old)),
      not(owns(stopped, active)) and cancel(stopped, active) == stopped,
      complete.published == proposal and not(complete.running),
      cancel(replacement, old) == replacement and cancel(complete, active) == complete,
      Set(afterLoss, restored).forall(j => all {
        j.ticket.generation == old.generation and j.ticket.attempt == old.attempt,
        owns(j, j.ticket) and not(owns(j, old)),
        cancel(j, old) == j and finish(j, old, proposal, Found(1), true, allObjects) == j,
      }),
      retried.ticket.generation == active.generation and retried.ticket.attempt == active.attempt,
      cancel(retried, active) == retried,
      finish(retried, active, proposal, Found(1), true, allObjects) == retried,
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

  // Both writers see an unclaimed destination in their starting snapshot.
  // Snapshot isolation rejects overlapping writes, not overlapping reads.
  // Model physical rows separately from the logical destinations they name.
  type ClaimRequest = { writer: int, destination: int }
  type StoreRow = AttemptValue(int) | AttemptTrace(int) | Destination(int)
  pure def writes(request: ClaimRequest, shared: bool): Set[StoreRow] =
    Set(AttemptValue(request.writer), AttemptTrace(request.writer),
      Destination(if (shared) request.destination else request.writer))

  // Both started with an empty snapshot. A conflicting commit discards
  // the entire second write set. A fresh reader can see only committed rows.
  pure def race(first: ClaimRequest, second: ClaimRequest, shared: bool): Set[ClaimRequest] =
    if (writes(second, shared).forall(row => not(writes(first, shared).contains(row))))
      Set(first, second)
    else Set(first)

  pure def exclusive(claims: Set[ClaimRequest]): bool =
    claims.map(c => c.destination).size() == claims.size()

  run destinationTest = assert(Set(1, 2).forall(first => {
    val winner = { writer: first, destination: 0 }
    val contender = { writer: 3 - first, destination: 0 }
    val independent = { ...contender, destination: 1 }
    val conflict = race(winner, contender, true)
    val separate = race(winner, independent, true)
    // Mutation: change only the physical guard. Both clients still want
    // the same logical destination, but their disjoint writes both commit.
    val privateClaims = race(winner, contender, false)
    all {
      conflict == Set(winner) and exclusive(conflict),
      separate == Set(winner, independent) and exclusive(separate),
      privateClaims == Set(winner, contender) and not(exclusive(privateClaims)),
    }
  }))

  run placementTest = {
    val j = claim(initial, 1)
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

  // The two Blood invocations have separate proofs. A revision stands for a
  // complete inventory. Products are deterministic and distinct here. A
  // missing group also represents unreadable, aliased or unverified bytes.
  type Revision = A | B | C
  type Group = Invalid | Built(Revision)
  type Products = { library: Group, engine: Group }
  type Slots = { active: Revision, spare: Revision }
  type Build = { products: Products, restored: bool, commands: int }
  pure val revisions = Set(A, B, C)
  pure def clean(r: Revision): Products = { library: Built(r), engine: Built(r) }
  pure def variants(r: Revision): Set[Products] =
    Set(Invalid, Built(r)).map(l => Set(Invalid, Built(r)).map(e =>
      { library: l, engine: e })).flatten()

  // Model prepare_store before either product is compiled. A database can
  // affect emitted bytes even on a forced build. Only a complete inventory
  // and an uninterrupted owner bind its contents to the directory key.
  pure def prepareStores(stores: Set[Revision], want: Revision,
      complete: bool, interrupted: bool): Set[Revision] =
    stores.filter(key => complete and not(interrupted) and key == want)

  run compilerHistoryTest = assert(revisions.powerset().forall(stores =>
    revisions.forall(want => Bool.forall(complete => Bool.forall(interrupted => {
      val kept = prepareStores(stores, want, complete, interrupted)
      // An interrupted store or an incomplete key can hide any prior
      // revision. A cold compilation always has the requested answer.
      val possible = kept.map(key =>
        if (interrupted or not(complete)) revisions else Set(key)
      ).flatten().union(Set(want))
      all {
        possible.map(r => clean(r)) == Set(clean(want)),
        kept.size() <= 1,
        (complete and not(interrupted) and stores.contains(want)) implies kept.contains(want),
      }
    })))))

  // Check each group against the requested inventory, even when the
  // candidate was left by a failed activation. Only a complete result
  // can advance to publication. Forced execution ignores every copy.
  pure def choose(stage: Group, spare: Group, active: Group, want: Revision, reuse: bool):
      { product: Group, saved: bool, cost: int } = {
    val hit = reuse and stage == Built(want)
    val saved = reuse and not(hit) and (spare == Built(want) or active == Built(want))
    val product = if (hit) stage else if (saved and spare == Built(want)) spare
                  else if (saved) active else Built(want)
    { product: product, saved: saved, cost: if (hit or saved) 0 else 1 }
  }

  pure def build(stage: Products, spare: Products, active: Products,
      want: Revision, reuse: bool): Build = {
    val l = choose(stage.library, spare.library, active.library, want, reuse)
    val e = choose(stage.engine, spare.engine, active.engine, want, reuse)
    { products: { library: l.product, engine: e.product },
      restored: l.saved or e.saved, commands: l.cost + e.cost }
  }

  run restorationTest = {
    val copies = revisions.map(r => variants(r)).flatten()
    assert(copies.forall(stage => copies.forall(spare => copies.forall(active =>
      revisions.forall(want => Bool.forall(reuse => {
        val result = build(stage, spare, active, want, reuse)
        val available = Set(stage, spare, active)
        val library = available.exists(p => p.library == Built(want))
        val engine = available.exists(p => p.engine == Built(want))
        val misses = (if (library) 0 else 1) + (if (engine) 0 else 1)
        val needed = (if (stage.library == Built(want)) 0 else 1)
          + (if (stage.engine == Built(want)) 0 else 1)
        all {
          result.products == clean(want),
          result.restored == (reuse and misses < needed),
          result.commands == (if (reuse) misses else 2),
        }
      }))))))
  }

  // Only changed products rotate the two published slots. Model a successful
  // activation with the remaining products fixed. An interrupted writer may
  // invalidate the spare, so only the active slot is promised on failure.
  pure def activate(slots: Slots, result: Build): Slots =
    match result.products.library {
      | Invalid => slots
      | Built(revision) => if (revision == slots.active or result.products.engine != Built(revision))
          slots else { active: revision, spare: slots.active }
    }

  run rotationTest = {
    val old = { active: B, spare: A }
    val back = build(clean(B), clean(A), clean(B), A, true)
    val reverted = activate(old, back)
    val third = activate(old, build(clean(B), clean(A), clean(B), C, true))
    val mixed = { library: Built(A), engine: Built(B) }
    val evicted = build(clean(third.active), clean(third.spare), clean(third.active), A, true)
    assert(all {
      back.restored and reverted == { active: A, spare: B },
      activate(reverted, build(clean(A), clean(B), clean(A), A, true)) == reverted,
      third == { active: C, spare: B } and evicted.commands == 2,
      build(clean(B), mixed, clean(B), A, true).commands == 1,
      build(clean(C), clean(B), clean(A), A, true).commands == 0,
      activate(old, { ...back, products: mixed }) == old,
    })
  }

  // Hold the caller, interface, archive size and timestamp fixed. The driver
  // sees just the search directory. A verified receipt maps each archive to
  // a distinct directory. Changing the bytes in place hides that change.
  type Link = { directory: Revision, answer: Revision }
  pure def link(old: Link, directory: Revision, archive: Revision): Link =
    if (old.directory == directory) old else { directory: directory, answer: archive }

  run receiptLinkTest = assert(revisions.forall(first => revisions.forall(second => {
    val start = { directory: first, answer: first }
    val edit = link(start, second, second)
    val fixed = link(start, first, second)
    all {
      edit.answer == second,
      link(edit, first, first) == start,
      (fixed.answer == second) == (first == second),
    }
  })))

  // Two demands can consume zero, one or two reply indices. An oversized
  // request runs locally before sending. A limit on the reply still consumes
  // its index and counts as success only if the direct replay succeeds.
  type Delivery = Send | Local(bool)
  type Packet = Item(int) | Refused | EndBatch
  type Reader = Waiting(int) | Drained | Broken
  pure def receive(reader: Reader, packet: Packet, count: int): Reader =
    match reader {
      | Waiting(i) => match packet {
          | Item(n) => if (n == i and i < count) Waiting(i + 1) else Broken
          | EndBatch => if (i == count) Drained else Broken
          | Refused => Broken
        }
      | _ => Broken
    }

  run bindingBatchTest = {
    val routes = Set(Send, Local(true), Local(false))
    val packets = Set(Item(0), Item(1), Item(2), Refused, EndBatch)
    val empty: Set[List[Packet]] = Set(List())
    val streams = 1.to(4).fold(empty, (prefixes, _) =>
      prefixes.union(prefixes.map(xs => packets.map(p => xs.append(p))).flatten()))
    assert(all {
      streams.size() == 781,
      routes.forall(first => routes.forall(second => {
        val calls = List(first, second)
        val count = calls.foldl(0, (n, call) => if (call == Send) n + 1 else n)
        val ok = calls.foldl(true, (good, call) => good and call != Local(false))
        val expected =
          if (first == Send and second == Send) List(Item(0), Item(1), EndBatch)
          else if (first == Send or second == Send) List(Item(0), EndBatch)
          else List(EndBatch)
        streams.forall(xs => {
          val state = xs.foldl(Waiting(0), (reader, packet) => receive(reader, packet, count))
          Bool.forall(cleanExit => {
            val accept = ok and state == Drained and cleanExit
            accept == (cleanExit and first != Local(false) and second != Local(false) and xs == expected)
          })
        })
      })),
    })
  }

  // One service, two single-use client scopes. Assume the provider serializes
  // decisions, fences epochs at use and mutation, and authenticates grants.
  // The sharing key includes the isolation domain the provider enforces.
  type Sharing = { definition: int, authority: int, isolation: int }
  type Service = { epoch: int, sharing: Sharing, demand: Set[int], leases: Set[int] }
  type Live = Unknown | Vacant | Starting | Ready
  type Decision = Hold | Start | Serve | Stop | Cleaned
  pure val service: Service = {
    epoch: 1, sharing: { definition: 0, authority: 0, isolation: 0 },
    demand: Set(1, 2), leases: Set(),
  }

  // Demand is registered under a compatible grant. Recheck it on handoff
  // because authority or demand may have changed while awaiting readiness.
  pure def eligible(s: Service, owner: int, id: int, key: Sharing, granted: bool, live: Live): bool =
    owner == s.epoch and granted and key == s.sharing and live == Ready and s.demand.contains(id)

  pure def lease(s: Service, owner: int, id: int, key: Sharing, granted: bool, live: Live): Service =
    if (eligible(s, owner, id, key, granted, live))
      { ...s, leases: s.leases.union(Set(id)) }
    else s

  pure def canUse(s: Service, owner: int, id: int, key: Sharing, granted: bool, live: Live): bool =
    s.leases.contains(id) and eligible(s, owner, id, key, granted, live)

  pure def release(s: Service, owner: int, id: int): Service =
    if (owner != s.epoch) s
    else { ...s, demand: s.demand.exclude(Set(id)), leases: s.leases.exclude(Set(id)) }

  // Recovery requires a fresh observation of the exact instance under
  // owner authority. A lost reply alone supplies Unknown. A retry requires
  // proven idempotency even when the requested postcondition is absent.
  pure def reconcile(s: Service, owner: int, authorized: bool, live: Live, retrySafe: bool): Decision =
    if (owner != s.epoch or not(authorized) or live == Unknown) Hold
    else if (s.demand == Set())
      if (live == Vacant) Cleaned else if (retrySafe) Stop else Hold
    else if (live == Ready) Serve
    else if (live == Vacant and retrySafe) Start
    else Hold

  run lifetimeTest = {
    val key = service.sharing
    val one = lease(service, 1, 1, key, true, Ready)
    val both = lease(one, 1, 2, key, true, Ready)
    val incompatible = Set({ ...key, definition: 1 }, { ...key, authority: 1 }, { ...key, isolation: 1 })
    assert(all {
      Set(Unknown, Vacant, Starting).forall(live => lease(service, 1, 1, key, true, live) == service),
      incompatible.forall(other => lease(one, 1, 2, other, true, Ready) == one),
      lease(one, 1, 2, key, false, Ready) == one,
      not(canUse(one, 1, 2, key, true, Ready)),
      not(canUse(one, 1, 1, key, false, Ready)),
      not(canUse(one, 1, 1, key, true, Unknown)),
      both.leases == Set(1, 2),
      service.demand.forall(id => {
        val waiting = release(service, 1, id)
        val remaining = release(both, 1, id)
        val closed = release(remaining, 1, 3 - id)
        all {
          lease(waiting, 1, id, key, true, Ready) == waiting,
          reconcile(waiting, 1, true, Starting, true) == Hold,
          remaining.leases == Set(3 - id),
          not(canUse(remaining, 1, id, key, true, Ready)),
          canUse(remaining, 1, 3 - id, key, true, Ready),
          reconcile(remaining, 1, true, Ready, true) == Serve,
          release(remaining, 1, id) == remaining,
          closed.leases == Set() and closed.demand == Set(),
          reconcile(closed, 1, true, Ready, true) == Stop,
          reconcile(closed, 1, true, Vacant, true) == Cleaned,
        }
      }),
    })
  }

  // Crash during startup or teardown. Replacement scopes may reuse IDs
  // only under a new epoch. Lose either the request or its acknowledgement.
  run lifetimeRecoveryTest = assert(Bool.forall(starting => {
    val newOwner = { ...service, epoch: 2 }
    val recovered = if (starting) newOwner else { ...newOwner, demand: Set() }
    val before = if (starting) Vacant else Ready
    val after = if (starting) Ready else Vacant
    val replacement = lease(newOwner, 2, 1, newOwner.sharing, true, Ready)
    all {
      lease(newOwner, 1, 1, newOwner.sharing, true, Ready) == newOwner,
      not(canUse(replacement, 1, 1, newOwner.sharing, true, Ready)),
      canUse(replacement, 2, 1, newOwner.sharing, true, Ready),
      release(replacement, 1, 1) == replacement,
      reconcile(recovered, 1, true, before, true) == Hold,
      reconcile(recovered, 2, false, before, true) == Hold,
      reconcile(recovered, 2, true, Unknown, true) == Hold,
      reconcile(recovered, 2, true, before, false) == Hold,
      reconcile(recovered, 2, true, before, true) == (if (starting) Start else Stop),
      reconcile(recovered, 2, true, Starting, true) == (if (starting) Hold else Stop),
      Bool.forall(safe => reconcile(recovered, 2, true, after, safe) == (if (starting) Serve else Cleaned)),
    }
  }))

  // Bounded design model for two writers and a reader. Each writer reserves
  // its maximum encoded log entry before admission. Units include framing.
  // Physical allocation, WAL growth and elapsed times need separate trials.
  // This mirrors CheckpointGate in checkpoint.blood: pressure includes both
  // the threshold and outstanding reservations, a busy/failed drain latches
  // Stopped, and an oversized release also latches Stopped.
  type Gate = Open | Draining | Stopped
  type Log = { offset: int, writers: Set[int], reader: bool, gate: Gate }
  type Checkpoint = {
    succeeded: bool, busy: bool, total: int, copied: int,
    offset: int, walBytes: int, logBytes: int
  }
  type Reserve = { ok: bool, log: Log }

  pure val thresholdBytes = 4
  pure val maxFramed = 3
  pure val maxWriters = 2
  pure val logCap = thresholdBytes + maxWriters * maxFramed
  pure val clearedLog: Log = { offset: 0, writers: Set(), reader: false, gate: Open }
  pure val complete: Checkpoint = {
    succeeded: true, busy: false, total: 2, copied: 2,
    offset: 0, walBytes: 0, logBytes: 0
  }

  pure def reserved(s: Log): int = s.writers.size() * maxFramed
  pure def pressure(s: Log): bool =
    s.offset >= thresholdBytes or s.offset + reserved(s) + maxFramed > logCap

  // A failed final sync can leave both files empty. File sizes cannot
  // substitute for the operation's result, or vice versa.
  pure def drained(s: Log): bool = not(s.reader) and s.writers == Set()
  pure def checkpointVerified(result: Checkpoint): bool =
    result.succeeded and not(result.busy) and result.offset == 0
      and result.walBytes == 0 and result.logBytes == 0
      and result.total >= 0 and result.total == result.copied

  // One synchronous drain inside admission. Active reservations or a pinned
  // reader close admission; a failed or expired drain latches Stopped.
  pure def drain(s: Log, result: Checkpoint, expiredAfter: bool): Reserve = {
    val draining = { ...s, gate: Draining }
    if (draining.writers.size() > 0) { { ok: false, log: { ...draining, gate: Stopped } } }
    else if (not(drained(draining)) or not(checkpointVerified(result))) {
      { ok: false, log: { ...draining, gate: Stopped } }
    } else if (expiredAfter) { { ok: false, log: { ...clearedLog, gate: Stopped } } }
    else { { ok: true, log: clearedLog } }
  }

  pure def admitWriter(s: Log, id: int, result: Checkpoint, expired: bool, expiredAfter: bool): Reserve =
    if (s.gate == Stopped) { { ok: false, log: s } }
    else if (expired) { { ok: false, log: { ...s, gate: Stopped } } }
    else {
      val after = if (pressure(s)) drain(s, result, expiredAfter) else { ok: true, log: s }
      if (not(after.ok)) after
      else if (after.log.writers.size() >= maxWriters) {
        { ok: false, log: { ...after.log, gate: Stopped } }
      } else if (after.log.gate != Open) {
        { ok: false, log: { ...after.log, gate: Stopped } }
      } else { { ok: true, log: { ...after.log, writers: after.log.writers.union(Set(id)) } } }
    }

  // Zero bytes represents an abort. Later commits cannot renew a drain; only
  // an oversized transaction latches the gate from release.
  pure def releaseWriter(s: Log, id: int, bytes: int): Log =
    if (not(s.writers.contains(id))) s
    else if (bytes < 0) { { ...s, writers: s.writers.exclude(Set(id)) } }
    else {
      val endOffset = s.offset + bytes
      val gate = if (bytes > maxFramed) Stopped else s.gate
      { ...s, offset: endOffset, writers: s.writers.exclude(Set(id)), gate: gate }
    }

  run checkpointOverlapTest = assert(0.to(thresholdBytes - 1).forall(start => {
    val first = admitWriter({ ...clearedLog, offset: start }, 1, complete, false, false)
    val pair = admitWriter(first.log, 2, complete, false, false)
    val pairLog = pair.log
    val blocked = admitWriter(pairLog, 3, complete, false, false)
    val oversize = releaseWriter(pairLog, 1, maxFramed + 1)
    all {
      first.ok and pair.ok,
      pairLog.writers == Set(1, 2),
      reserved(pairLog) <= logCap,
      not(blocked.ok) and blocked.log.gate == Stopped,
      oversize.gate == Stopped and oversize.writers == Set(2),
      Set(1, 2).forall(firstId => 0.to(maxFramed).forall(a => 0.to(maxFramed).forall(b => {
        val crossed = releaseWriter(pairLog, firstId, a)
        val done = releaseWriter(crossed, 3 - firstId, b)
        val crossedNext = admitWriter(crossed, 3, complete, false, false)
        val admittedNext = admitWriter(done, 3, complete, false, false)
        all {
          reserved(done) <= reserved(crossed) and reserved(crossed) <= reserved(pairLog),
          done.offset == start + a + b,
          (crossed.offset >= thresholdBytes) implies
            (not(crossedNext.ok) and crossedNext.log.gate == Stopped),
          (done.offset >= thresholdBytes) implies
            (admittedNext.ok and admittedNext.log.offset == 0 and admittedNext.log.writers == Set(3) and admittedNext.log.gate == Open),
          (done.offset < thresholdBytes) implies
            (done.gate == Open and admittedNext.ok and admittedNext.log.offset == done.offset
              and admittedNext.log.writers == Set(3)),
        }
      }))),
    }
  }))

  run checkpointDrainTest = {
    val failures = Set({ ...complete, succeeded: false }, { ...complete, busy: true },
      { ...complete, offset: 1 }, { ...complete, walBytes: 1 }, { ...complete, logBytes: 1 },
      { ...complete, copied: 1 }, { ...complete, total: -1, copied: -1 },
      { ...complete, total: 2, copied: 3 })
    val pressureLog = { ...clearedLog, offset: thresholdBytes }
    val pinned = admitWriter({ ...pressureLog, reader: true }, 1, complete, false, false)
    val pinnedAgain = admitWriter({ ...pinned.log, reader: false }, 1, complete, false, false)
    val busy = admitWriter({ ...pressureLog, writers: Set(1) }, 2, complete, false, false)
    val reservedBusy = admitWriter({ ...clearedLog, offset: thresholdBytes - 1, writers: Set(1, 2) },
      3, complete, false, false)
    val expired = admitWriter(pressureLog, 1, complete, true, false)
    val expiredAfter = admitWriter(pressureLog, 1, complete, false, true)
    val expiredAfterAgain = admitWriter({ ...expiredAfter.log, reader: false }, 1, complete, false, false)
    val admitted = admitWriter(pressureLog, 1, complete, false, false)
    val released = releaseWriter(admitted.log, 1, 2)
    val releasedAgain = admitWriter(released, 2, complete, false, false)
    val oversize = releaseWriter(admitted.log, 1, maxFramed + 1)
    all {
      not(pinned.ok) and pinned.log.gate == Stopped and pinned.log.offset == pressureLog.offset,
      not(pinnedAgain.ok) and pinnedAgain.log.gate == Stopped
        and pinnedAgain.log.offset == pinned.log.offset,
      not(busy.ok) and busy.log.gate == Stopped and busy.log.offset == pressureLog.offset,
      reserved(reservedBusy.log) == 2 * maxFramed and reservedBusy.log.offset < thresholdBytes,
      not(reservedBusy.ok) and reservedBusy.log.gate == Stopped
        and reservedBusy.log.writers == Set(1, 2),
      not(expired.ok) and expired.log.gate == Stopped and expired.log.offset == pressureLog.offset,
      not(expiredAfter.ok) and expiredAfter.log.gate == Stopped
        and expiredAfter.log.offset == 0 and expiredAfter.log.writers == Set(),
      not(expiredAfterAgain.ok) and expiredAfterAgain.log.gate == Stopped,
      admitted.ok and admitted.log == { ...clearedLog, writers: Set(1) },
      released.offset == 2 and released.writers == Set() and released.gate == Open,
      releasedAgain.ok and releasedAgain.log.offset == 2 and releasedAgain.log.writers == Set(2)
        and releasedAgain.log.gate == Open,
      oversize.gate == Stopped and oversize.writers == Set() and oversize.offset == maxFramed + 1,
      not(admitWriter(oversize, 2, complete, false, false).ok),
      failures.forall(bad => {
        val stopped = admitWriter(pressureLog, 1, bad, false, false)
        not(stopped.ok) and stopped.log.gate == Stopped
          and stopped.log.offset == pressureLog.offset and stopped.log.writers == Set()
          and not(admitWriter(stopped.log, 1, complete, false, false).ok)
      }),
    }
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
