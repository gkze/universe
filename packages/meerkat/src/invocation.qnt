// The first and last reads run on RuleEngine. The host reads liveness
// between them. Tokens, runs and invocation IDs cannot be reused.
module invocation {
  type Phase = Queued | Checking | Confirming | Admitted | Refused | Completed
  type State = {
    phase: Phase, sameToken: bool, sameRun: bool, running: bool,
    observed: bool, liveAtLookup: bool, currentAtConfirmation: bool, replies: int,
  }
  pure val start = {
    phase: Queued, sameToken: true, sameRun: true, running: true,
    observed: false, liveAtLookup: false, currentAtConfirmation: false, replies: 0,
  }
  pure def current(s: State): bool = s.sameToken and s.sameRun
  pure def refuse(s: State): State = { ...s, phase: Refused, replies: 1 }
  pure def confirm(s: State, recheck: bool): State = {
    val checked = { ...s, currentAtConfirmation: current(s) }
    if (s.observed and (not(recheck) or current(s))) { ...checked, phase: Admitted }
    else refuse(checked)
  }
  pure def successors(s: State): Set[State] = {
    val changes = Set({ ...s, sameToken: false }, { ...s, sameRun: false }, { ...s, running: false })
    match s.phase {
      | Queued => changes.union(Set(if (current(s)) { ...s, phase: Checking } else refuse(s)))
      | Checking => changes.union(Set({ ...s, phase: Confirming, observed: s.running,
                                        liveAtLookup: current(s) and s.running }))
      | Confirming => changes.union(Set(confirm(s, true)))
      | Admitted => changes.union(Set({ ...s, phase: Completed, replies: s.replies + 1 }))
      | _ => Set(s)
    }
  }
  pure def safe(s: State): bool = all {
    (s.phase == Admitted or s.phase == Completed) == (s.liveAtLookup and s.currentAtConfirmation),
    s.replies == (if (s.phase == Completed or s.phase == Refused) 1 else 0),
    s.phase == Refused implies not(current(s) and s.running),
  }
  pure def expand(states: Set[State]): Set[State] =
    states.union(states.map(s => successors(s)).flatten())
  pure val reachable = 1.to(8).fold(Set(start), (states, _) => expand(states))
  run exhaustiveTest = assert(expand(reachable) == reachable and reachable.forall(s => safe(s)))
  run coverageTest = assert(all {
    reachable.exists(s => s.phase == Completed and not(s.sameToken)),
    reachable.exists(s => s.phase == Refused and s.sameToken and not(s.sameRun) and s.running),
    reachable.exists(s => s.phase == Refused and s.sameToken and s.sameRun and not(s.running)),
    reachable.exists(s => s.phase == Refused and s.liveAtLookup),
  })
  run mutationTest = assert(all {
    reachable.exists(s => s.phase == Completed and not(safe({ ...s, replies: 2 }))),
    reachable.exists(s => s.phase == Confirming and not(s.sameToken) and not(safe(confirm(s, false)))),
    reachable.exists(s => s.phase == Confirming and not(s.sameRun) and not(safe(confirm(s, false)))),
  })
  var state: State
  action init = state' = start
  action step = { nondet s = successors(state).oneOf() state' = s }
  val allInvariants = safe(state)
  run simulationTest = init.expect(allInvariants).then(20.reps(_ => step.expect(allInvariants)))
}
