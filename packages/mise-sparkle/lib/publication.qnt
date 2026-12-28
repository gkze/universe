// Process death between completed operations in sparkle.lua publish/exclusive.
// The lock directory survives a process exit. This assumes atomic same-volume
// moves and receipt replacement, not power-loss durability.
module publication {
  type Bundle = Absent | Old | New
  type Phase = Locked | Saved | Swapped | Recorded | Withdrawn | Restored | Released | Interrupted
  type State = {
    phase: Phase, target: Bundle, backup: Bundle, receipt: Bundle, original: Bundle,
  }

  pure val initial = Set(Old, Absent).map(b => {
    phase: Locked, target: b, backup: Absent, receipt: b, original: b,
  })

  pure def advance(s: State): Set[State] = match s.phase {
    | Locked => Set({ ...s, phase: Saved, target: Absent, backup: s.target })
    | Saved => Set({ ...s, phase: Swapped, target: New }, { ...s, phase: Withdrawn })
    | Swapped => Set({ ...s, phase: Recorded, receipt: New },
                    { ...s, phase: Withdrawn, target: Absent })
    | Withdrawn => Set({ ...s, phase: Restored, target: s.backup, backup: Absent })
    | Recorded => Set({ ...s, phase: Released, backup: Absent })
    | Restored => Set({ ...s, phase: Released })
    | _ => Set(s)
  }

  pure def successors(s: State): Set[State] =
    if (s.phase == Released) Set(s)
    else advance(s).union(Set({ ...s, phase: Interrupted }))

  pure def safe(s: State): bool = all {
    s.receipt == New implies s.target == New,
    (s.original == Old and s.receipt != New) implies (s.target == Old or s.backup == Old),
    s.phase == Released implies (s.target == s.receipt and s.backup == Absent),
    s.phase == Interrupted implies successors(s) == Set(s),
  }
  pure def expand(states: Set[State]): Set[State] =
    states.union(states.map(s => successors(s)).flatten())
  pure val reachable = 1.to(7).fold(initial, (states, _) => expand(states))
  run exhaustiveTest = assert(expand(reachable) == reachable and reachable.forall(s => safe(s)))
  run coverageTest = assert(all {
    reachable.exists(s => s.phase == Interrupted and s.target == New and s.receipt == Old),
    reachable.exists(s => s.phase == Interrupted and s.target == Absent and s.backup == Old),
    reachable.exists(s => s.phase == Released and s.target == Old),
    reachable.exists(s => s.phase == Released and s.target == New),
  })
  run mutationTest = assert(reachable.filter(s => s.phase == Swapped and s.original == Old)
    .forall(s => not(safe({ ...s, backup: Absent })) and not(safe({ ...s, phase: Released }))))
  var state: State
  action init = { nondet s = initial.oneOf() state' = s }
  action step = { nondet s = successors(state).oneOf() state' = s }
  val allInvariants = safe(state)
  run simulationTest = init.expect(allInvariants).then(20.reps(_ => step.expect(allInvariants)))
}
