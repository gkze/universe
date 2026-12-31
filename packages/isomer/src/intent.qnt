// Bounded design experiment for one destination. Each mutation sets a
// value and emits an irreversible event. Only the tests see the event log.
// Assume authorized reads, nonrepeating revisions, authenticated grants
// and durable intent bindings retained across owner and attempt changes.
// The tests cannot establish these properties for a real provider.
module intent {
  type Intent = { id: int, payload: int }
  type Ticket = { owner: int, attempt: int }
  type View = { value: int, revision: int }
  type Destination = { live: View, active: Ticket, done: Set[Intent], events: List[int] }
  type Evidence = Unknown | Ledger(Set[Intent])
  type Decision = Hold | Retry | Recorded | Conflict
  type Outcome = Applied | Repeated | Rejected | Stale | Satisfied
  type Result = { state: Destination, outcome: Outcome }

  // Only an authoritative destination can attest to an effect. A missing
  // reply or an unavailable ledger cannot witness non-delivery.
  pure def recover(evidence: Evidence, job: Intent): Decision =
    match evidence {
      | Unknown => Hold
      | Ledger(done) =>
          if (done.contains(job)) Recorded
          else if (done.exists(i => i.id == job.id)) Conflict
          else Retry
    }

  // One destination transaction. A duplicate can confirm a past effect
  // even after its original precondition ceases to hold.
  pure def mutate(s: Destination, ticket: Ticket, grant: bool, seen: View, job: Intent): Result =
    if (ticket != s.active or not(grant)) { state: s, outcome: Rejected }
    else match recover(Ledger(s.done), job) {
      | Recorded => { state: s, outcome: Repeated }
      | Retry => if (seen.revision != s.live.revision) { state: s, outcome: Stale }
          else {
            state: { ...s, live: { value: job.payload, revision: s.live.revision + 1 },
              done: s.done.union(Set(job)), events: s.events.append(job.payload) },
            outcome: Applied,
          }
      | _ => { state: s, outcome: Rejected }
    }

  // Library policy for a desired value. The initial observation may precede
  // a competing write. An already satisfied read needs no mutation intent.
  // Verify again after submission, including when a receipt survived drift.
  pure def reconcile(seen: View, s: Destination, ticket: Ticket, grant: bool, job: Intent): Result =
    if (seen.value == job.payload)
      { state: s, outcome: if (s.live == seen) Satisfied else Stale }
    else {
      val result = mutate(s, ticket, grant, seen, job)
      if (result.outcome == Rejected or result.outcome == Stale) result
      else if (result.state.live.value == job.payload) { ...result, outcome: Satisfied }
      else { ...result, outcome: Stale }
    }

  pure val initial: Destination = {
    live: { value: 0, revision: 0 }, active: { owner: 1, attempt: 1 }, done: Set(), events: List(),
  }
  pure val first = { id: 1, payload: 7 }
  pure val second = { id: 2, payload: 7 }
  pure val conflict = { ...first, payload: 8 }
  pure val applied = mutate(initial, initial.active, true, initial.live, first)

  run identityTest = {
    val s = applied.state
    val independent = mutate(s, s.active, true, s.live, second)
    assert(all {
      applied.outcome == Applied and s.events == List(7) and s.done == Set(first),
      mutate(s, s.active, true, initial.live, first) == { state: s, outcome: Repeated },
      mutate(s, s.active, false, s.live, first) == { state: s, outcome: Rejected },
      mutate(s, s.active, true, s.live, conflict) == { state: s, outcome: Rejected },
      independent.outcome == Applied and independent.state.events == List(7, 7),
      independent.state.done == Set(first, second),
    })
  }

  run driftTest = {
    val s = applied.state
    val drift = { ...s, live: { value: 0, revision: 2 } }
    val repair = reconcile(drift.live, drift, s.active, true, second)
    assert(all {
      reconcile(s.live, s, s.active, false, second) == { state: s, outcome: Satisfied },
      reconcile(s.live, drift, s.active, true, second) == { state: drift, outcome: Stale },
      // The value changed and returned to zero between observation and commit.
      reconcile(initial.live, drift, s.active, true, second) == { state: drift, outcome: Stale },
      reconcile(drift.live, drift, s.active, true, first) == { state: drift, outcome: Stale },
      reconcile(drift.live, drift, s.active, false, second) == { state: drift, outcome: Rejected },
      repair.outcome == Satisfied and repair.state.live == { value: 7, revision: 3 },
      repair.state.events == List(7, 7),
    })
  }

  // Lose the request or its reply. The new attempt can race a delayed
  // original, including after restart with the same attempt number.
  run lostReplyTest = assert(Bool.forall(delivered => {
    val old = if (delivered) applied.state else initial
    val tickets = Set({ owner: 1, attempt: 2 }, { owner: 2, attempt: 1 })
    tickets.forall(ticket => {
      val s = { ...old, active: ticket }
      val retry = mutate(s, ticket, true, s.live, first)
      all {
        recover(Unknown, first) == Hold,
        recover(Ledger(s.done), first) == (if (delivered) Recorded else Retry),
        recover(Ledger(s.done), conflict) == (if (delivered) Conflict else Retry),
        mutate(s, initial.active, true, s.live, second) == { state: s, outcome: Rejected },
        mutate(s, initial.active, true, initial.live, first) == { state: s, outcome: Rejected },
        mutate(retry.state, initial.active, true, initial.live, first) ==
          { state: retry.state, outcome: Rejected },
        retry.outcome == (if (delivered) Repeated else Applied),
        retry.state.events == List(7) and retry.state.done == Set(first),
      }
    })
  }))

  // An owner that recorded only submission cannot distinguish loss of
  // the request from loss of the reply. Unconditional resubmission at
  // a destination without a ledger would duplicate the delivered effect.
  run uncertainTest = assert(Bool.forall(delivered => {
    val events = if (delivered) applied.state.events else initial.events
    val journal = List(first)
    all {
      recover(Unknown, journal[0]) == Hold,
      events.length() == (if (delivered) 1 else 0),
      events.append(journal[0].payload).length() == (if (delivered) 2 else 1),
    }
  }))

  // Falsify split commits. A crash on either side of an independently
  // written receipt permits a duplicate or a claim with no effect.
  run splitCommitTest = {
    val unrecorded = { ...applied.state, done: Set() }
    val phantom = { ...initial, done: Set(first) }
    assert(all {
      mutate(unrecorded, initial.active, true, unrecorded.live, first).state.events == List(7, 7),
      recover(Ledger(phantom.done), first) == Recorded and phantom.events == List(),
    })
  }
}
