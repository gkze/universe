// Compare a structured Isomer declaration with a Pure/Bind/Perform interface.
// Both use the same trusted provider. Check ordered evidence, outcome and
// visible writes for one layer of composition over at most two requests.
// This finite design experiment proves neither minimality nor engine behavior.
module computation {
  type Request = Index | Item(int) | Write | Read
  type Reply = Ok(int) | Denied | Failed | Cancelled
  type Event = { request: Request, reply: Reply }
  type Result = { answer: Reply, trace: List[Event], cell: int }
  type World = { index: Reply, a: Reply, b: Reply, cut: int }
  pure val initial: Result = { answer: Ok(0), trace: List(), cell: 0 }

  // The snapshot fixes index and item replies, including denial and failure.
  // Only the cell changes. Its read and write are authorized. Cancellation
  // happens before request cut, without rolling back earlier effects.
  pure def perform(w: World, s: Result, q: Request): Result =
    if (s.trace.length() == w.cut) { ...s, answer: Cancelled }
    else {
      val reply = match q {
        | Index => w.index
        | Item(i) => if (i == 0) w.a else if (i == 1) w.b else Ok(2)
        | Write => Ok(1)
        | Read => Ok(s.cell)
      }
      { answer: reply, trace: s.trace.append({ request: q, reply: reply }),
        cell: if (q == Write) 1 else s.cell }
    }

  type Pair = { left: Request, right: Request }
  type Leaf = Pure(int) | Perform(Request)
  type Expression = Atom(Leaf) | MapValue(Request) | All(Pair) | Select | Bind
  pure val reads = { left: Item(0), right: Item(1) }
  pure val conflict = { left: Write, right: Read }

  // All has no data edge between its inputs. Its reference schedule is
  // left first, fail fast. Reverse is a candidate optimization. Pair digits
  // preserve argument positions regardless of the actual execution order.
  pure def collect(w: World, p: Pair, reverse: bool): Result = {
    val first = perform(w, initial, if (reverse) p.right else p.left)
    match first.answer {
      | Ok(x) => {
          val second = perform(w, first, if (reverse) p.left else p.right)
          match second.answer {
            | Ok(y) => { ...second, answer: Ok(if (reverse) 10 * y + x else 10 * x + y) }
            | _ => second
          }
        }
      | _ => first
    }
  }

  // Select knows both alternatives. Bind discovers an item address from
  // the index, which can name an item outside the two static alternatives.
  pure def structured(w: World, e: Expression): Result = match e {
    | Atom(leaf) => match leaf {
        | Pure(n) => { ...initial, answer: Ok(n) }
        | Perform(q) => perform(w, initial, q)
      }
    | All(p) => collect(w, p, false)
    | MapValue(q) => {
        val s = perform(w, initial, q)
        match s.answer {
          | Ok(x) => { ...s, answer: Ok(x + 1) }
          | _ => s
        }
      }
    | _ => {
        val s = perform(w, initial, Index)
        match s.answer {
          | Ok(x) => perform(w, s, Item(if (e == Select and x != 0) 1 else x))
          | _ => s
        }
      }
  }

  // Closed continuations give reproducible identities and explicit captures.
  // PairWith desugars to another Bind whose final Pure captures the first
  // digit. No host closures, untracked reads or unbounded recursion.
  type Continuation = Done | Increment | PairWith(Request) | Branch | Discover
  type Program = { start: Leaf, resume: Continuation }
  pure def lower(e: Expression): Program = match e {
    | Atom(leaf) => { start: leaf, resume: Done }
    | MapValue(q) => { start: Perform(q), resume: Increment }
    | All(p) => { start: Perform(p.left), resume: PairWith(p.right) }
    | Select => { start: Perform(Index), resume: Branch }
    | Bind => { start: Perform(Index), resume: Discover }
  }

  pure def execute(w: World, program: Program): Result = {
    val s = match program.start {
      | Pure(x) => { ...initial, answer: Ok(x) }
      | Perform(q) => perform(w, initial, q)
    }
    match s.answer {
      | Ok(n) => match program.resume {
          | Done => s
          | Increment => { ...s, answer: Ok(n + 1) }
          | Branch => perform(w, s, if (n == 0) reads.left else reads.right)
          | Discover => perform(w, s, Item(n))
          | PairWith(q) => {
              val t = perform(w, s, q)
              match t.answer {
                | Ok(m) => { ...t, answer: Ok(10 * n + m) }
                | _ => t
              }
            }
        }
      | _ => s
    }
  }

  pure val replies = Set(Ok(0), Ok(1), Denied, Failed)
  pure val worlds = replies.union(Set(Ok(2))).map(i => replies.map(a => replies.map(b =>
    0.to(2).map(cut => { index: i, a: a, b: b, cut: cut })
  ).flatten()).flatten()).flatten()
  pure val programs = Set(Atom(Pure(7)), Atom(Perform(Index)), MapValue(Item(0)),
    All(reads), All(conflict), Select, Bind)

  run loweringTest = assert(all {
    worlds.size() == 240,
    programs.size() == 7,
    worlds.forall(w => programs.forall(e => structured(w, e) == execute(w, lower(e)))),
  })

  // A scheduler seeing only the next operation cannot inspect a continuation.
  // Exposing the code or retaining the structured plan can recover more.
  pure def frontier(leaf: Leaf): Set[Request] = match leaf {
    | Pure(_) => Set()
    | Perform(q) => Set(q)
  }
  // Ready means no missing value dependency. It does not imply permission
  // to start, commute, speculate or ignore the outcome of another request.
  type Shape = { ready: Set[Request], conditional: Set[Request], discovers: bool }
  pure def inspect(e: Expression): Shape = {
    val base: Shape = { ready: Set(Index), conditional: Set(), discovers: false }
    match e {
      | Atom(leaf) => { ...base, ready: frontier(leaf) }
      | MapValue(q) => { ...base, ready: Set(q) }
      | All(p) => { ...base, ready: Set(p.left, p.right) }
      | Select => { ...base, conditional: Set(reads.left, reads.right) }
      | Bind => { ...base, discovers: true }
    }
  }
  pure val sample = { index: Ok(0), a: Ok(0), b: Ok(1), cut: 2 }
  run visibilityTest = {
    val pair = All(reads)
    val mapped = MapValue(reads.left)
    val candidates = Set(reads.left, reads.right)
    val extra = { ...sample, index: Ok(2) }
    assert(all {
      frontier(lower(pair).start) == frontier(lower(mapped).start),
      inspect(pair).ready == candidates and inspect(mapped).ready == Set(reads.left),
      frontier(lower(Select).start) == frontier(lower(Bind).start),
      inspect(Select).ready == Set(Index) and inspect(Select).conditional == candidates,
      inspect(Bind).conditional == Set() and inspect(Bind).discovers,
      structured(extra, Select).trace.nth(1).request == reads.right,
      structured(extra, Bind).trace.nth(1).request == Item(2),
      not(candidates.contains(Item(2))),
    })
  }

  // Two successful immutable reads may finish in reverse order only if
  // physical timing is hidden and the evidence retains declaration order.
  run independentTest = assert(Set(Ok(0), Ok(1)).forall(a => Set(Ok(0), Ok(1)).forall(b => {
    val w = { ...sample, a: a, b: b }
    val reversed = collect(w, reads, true)
    val ordered = { ...reversed, trace: List(reversed.trace.nth(1), reversed.trace.nth(0)) }
    ordered == structured(w, All(reads)) and ordered != reversed
  })))

  // Mutants speculate on an unselected branch, reuse the wrong branch after
  // an equal-valued switch, or replace discovery with a closed choice.
  run demandTest = {
    val hidden = { ...sample, b: Denied, cut: 3 }
    val chosen = structured(hidden, Select)
    val same = { ...sample, b: Ok(0) }
    val switched = structured({ ...same, index: Ok(1) }, Select)
    val stale = structured(same, Select)
    val extra = { ...sample, index: Ok(2) }
    assert(all {
      chosen.answer == Ok(0) and chosen.trace.length() == 2,
      perform(hidden, chosen, reads.right).answer == Denied,
      stale.answer == switched.answer and stale.trace.nth(1) != switched.trace.nth(1),
      execute(extra, lower(Select)).answer != structured(extra, Bind).answer,
    })
  }

  // Data independence alone permits neither changing which failure wins
  // nor moving a write across a read or a cancellation boundary.
  run interferenceTest = {
    val blocked = { ...sample, a: Denied, b: Failed }
    val stopped = { ...sample, cut: 1 }
    val written = collect(stopped, conflict, false)
    val skipped = collect(stopped, conflict, true)
    assert(all {
      execute({ ...sample, cut: 0 }, lower(All(conflict))) == { ...initial, answer: Cancelled },
      collect(blocked, reads, false).answer == Denied,
      collect(blocked, reads, false).trace.length() == 1,
      collect(blocked, reads, true).answer == Failed,
      collect(sample, conflict, false).answer == Ok(11),
      collect(sample, conflict, true).answer == Ok(10),
      written.answer == Cancelled and skipped.answer == Cancelled,
      written.cell == 1 and skipped.cell == 0,
    })
  }
}
