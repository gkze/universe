// One generate/save_blob call in an existing directory. A crash can persist
// any unsynced directory update. File sync commits the inode contents first.
module save_blob {
  type Content = Missing | Existing | Foreign | Partial | Full
  type Phase = Idle | Signed | Created | Written | FileSynced | Linked |
    Cleaned | DirSynced | Emitted | Failed | RollbackFailed | Crashed
  type State = {
    phase: Phase, target: Content, tmp: Content,
    original: Content, initialTmp: Content,
    created: bool, fileSynced: bool, dirSynced: bool, everLinked: bool, emitted: bool,
  }

  pure val initial = tuples(Set(Missing, Existing), Set(Missing, Foreign)).map(pair => {
    phase: Idle, target: pair._1, tmp: pair._2,
    original: pair._1, initialTmp: pair._2,
    created: false, fileSynced: false, dirSynced: false, everLinked: false, emitted: false,
  })

  // A removed name may survive a crash until the directory is synced.
  // Before file sync a surviving new inode may contain only a prefix.
  pure def recover(s: State): Set[State] = {
    val contents = if (s.fileSynced) Set(Full) else Set(Partial, Full)
    val targets = if (s.dirSynced) Set(s.target)
      else if (s.everLinked) contents.union(Set(Missing)) else Set(s.original)
    val temps = if (s.dirSynced or s.initialTmp == Foreign) Set(s.tmp)
      else if (s.created)
        contents.union(Set(Missing)) else Set(Missing)
    tuples(targets, temps).map(p => { ...s, phase: Crashed, target: p._1, tmp: p._2 })
  }

  pure def abortWrite(s: State): Set[State] = Set(
    { ...s, phase: Failed, tmp: Missing }, { ...s, phase: Failed })
  pure def rollback(s: State): Set[State] = Set(
    { ...s, phase: Failed, target: Missing }, { ...s, phase: RollbackFailed })

  pure def advance(s: State): Set[State] = match s.phase {
    | Idle => Set({ ...s, phase: Signed }, { ...s, phase: Failed })
    | Signed => if (s.tmp != Missing) Set({ ...s, phase: Failed })
        else Set({ ...s, phase: Created, created: true, tmp: Partial }, { ...s, phase: Failed })
    | Created => abortWrite(s).union(Set({ ...s, phase: Written, tmp: Full }))
    | Written => abortWrite(s).union(Set({ ...s, phase: FileSynced, fileSynced: true }))
    | FileSynced => if (s.target != Missing) abortWrite(s)
        else abortWrite(s).union(Set({ ...s, phase: Linked, everLinked: true, target: s.tmp }))
    | Linked => rollback(s).union(Set({ ...s, phase: Cleaned, tmp: Missing }))
    | Cleaned => rollback(s).union(Set({ ...s, phase: DirSynced, dirSynced: true }))
    | DirSynced => Set({ ...s, phase: Emitted, emitted: true })
    | _ => Set(s)
  }

  pure def successors(s: State): Set[State] =
    if (s.phase == Crashed) Set(s) else advance(s).union(recover(s))

  pure def safe(s: State): bool = all {
    s.original == Existing implies s.target == Existing,
    not(s.created) implies s.tmp == s.initialTmp,
    s.initialTmp == Foreign implies (not(s.created) and s.tmp == Foreign),
    Set(Missing, Existing, Full).contains(s.target),
    s.target == Full implies s.fileSynced,
    s.emitted implies (s.fileSynced and s.dirSynced and s.target == Full and s.tmp == Missing),
    s.phase == Failed implies s.target != Full,
    s.phase == RollbackFailed implies s.target == Full,
  }

  var state: State
  action init = { nondet s = initial.oneOf() state' = s }
  action step = { nondet s = successors(state).oneOf() state' = s }
  val allInvariants = safe(state)

  // Check closure as well as every state, so adding a phase cannot silently
  // leave part of the reachable graph beyond the exploration bound.
  pure def expand(states: Set[State]): Set[State] =
    states.union(states.map(s => successors(s)).flatten())
  pure val reachable = 1.to(10).fold(initial, (states, _) => expand(states))
  run exhaustiveTest = assert(expand(reachable) == reachable and reachable.forall(s => safe(s)))
  run coverageTest = assert(all {
    reachable.exists(s => s.phase == Emitted),
    reachable.exists(s => s.phase == Crashed and s.tmp == Partial),
    reachable.exists(s => s.phase == Crashed and s.target == Full and not(s.emitted)),
    reachable.exists(s => s.phase == Crashed and s.emitted),
    reachable.exists(s => s.phase == Crashed and s.everLinked and s.target == Missing),
    reachable.exists(s => s.phase == RollbackFailed),
    reachable.exists(s => s.phase == Failed and s.everLinked),
  })
  run mutationTest = assert(reachable.filter(s => s.emitted).forall(s =>
    not(safe({ ...s, dirSynced: false })) and not(safe({ ...s, fileSynced: false })) and
    not(safe({ ...s, target: Missing })) and not(safe({ ...s, tmp: Full }))))

  run simulationTest = init.expect(allInvariants).then(20.reps(_ => step.expect(allInvariants)))
}
