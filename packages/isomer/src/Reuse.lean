/-
Independent specification of the successful, tracked tree fragment of
evaluate.blood and reuse.blood (`Isomer` namespace) and the cross-evaluator
shared-reuse contract (`SharedReuse` namespace). One immutable revision
supplies every read. Scope limit: `Isomer.Rule` models acyclic rules as
inductive trees rather than shared DAGs; per-request DAG deduplication
(evaluating each shared goal at most once per request) and cycle/untracked
handling are verified in Blood (`reuse_tests.blood`, `verify_tests.blood`).
-/

import Lean.Data.Json

namespace Isomer

inductive Rule where
  | flag (slot : Nat)
  | present (slot : Nat)
  | negate (child : Rule)
  | select (condition yes no : Rule)
  deriving DecidableEq

structure Revision where
  flag : Nat → Bool
  file : Nat → Option String

-- A read consumes its whole input. A parent consumes child answers.
-- Within a fixed rule the selector also identifies the chosen child.
inductive Evidence where
  | flag (value : Bool)
  | present (file : Option String)
  | negate (child : Bool)
  | select (condition chosen : Bool)
  deriving DecidableEq

def Evidence.answer : Evidence → Bool
  | .flag b => b
  | .present file => file.isSome
  | .negate b => !b
  | .select _ b => b

structure Entry where
  rule : Rule
  evidence : Evidence
  answer : Bool

abbrev History := List Entry

structure Result where
  answer : Bool
  history : History

def record (r : Rule) (e : Evidence) (b : Bool) (children : History) : Result :=
  ⟨b, children ++ [⟨r, e, b⟩]⟩

-- Reference walk. No cache, validation code or stored answers.
def fresh (v : Revision) : Rule → Result
  | .flag i => record (.flag i) (.flag (v.flag i)) (v.flag i) []
  | .present i => record (.present i) (.present (v.file i)) (v.file i).isSome []
  | .negate r =>
    let x := fresh v r
    record (.negate r) (.negate x.answer) (!x.answer) x.history
  | .select c y n =>
    let a := fresh v c
    let b := if a.answer then fresh v y else fresh v n
    record (.select c y n) (.select a.answer b.answer) b.answer (a.history ++ b.history)

-- Local integrity only. The cache may omit entries or contain stale inputs.
-- No relation between current and previous revisions is required.
def Valid (h : History) : Prop := ∀ x ∈ h, x.answer = x.evidence.answer

def lookup (r : Rule) (e : Evidence) : History → Option Bool
  | [] => none
  | x :: xs =>
    if x.rule = r ∧ x.evidence = e then some x.answer else lookup r e xs

structure Work where
  result : Result
  hits : Nat

-- A hit uses the saved answer but always emits the current children.
def finish (h : History) (r : Rule) (e : Evidence) (children : History) (hits : Nat) : Work :=
  match lookup r e h with
  | some saved => ⟨record r e saved children, hits + 1⟩
  | none => ⟨record r e e.answer children, hits⟩

def incremental (v : Revision) (h : History) : Rule → Work
  | .flag i => finish h (.flag i) (.flag (v.flag i)) [] 0
  | .present i => finish h (.present i) (.present (v.file i)) [] 0
  | .negate r =>
    let x := incremental v h r
    finish h (.negate r) (.negate x.result.answer) x.result.history x.hits
  | .select c y n =>
    let a := incremental v h c
    let b := if a.result.answer then incremental v h y else incremental v h n
    finish h (.select c y n) (.select a.result.answer b.result.answer)
      (a.result.history ++ b.result.history) (a.hits + b.hits)

private theorem hitSound (r : Rule) (e : Evidence) (h : History) (ok : Valid h)
    (b : Bool) (hit : lookup r e h = some b) : b = e.answer := by
  induction h with
  | nil => simp [lookup] at hit
  | cons x xs ih =>
    simp only [lookup] at hit
    split at hit
    · rename_i matchesKey
      rw [← Option.some.inj hit, ← matchesKey.2]
      exact ok x (by simp)
    · exact ih (fun a ha => ok a (List.mem_cons_of_mem _ ha)) hit

private theorem finishSound (h : History) (ok : Valid h) (r : Rule) (e : Evidence)
    (children : History) (hits : Nat) :
    (finish h r e children hits).result = record r e e.answer children := by
  unfold finish
  split
  · rename_i b hit
    rw [hitSound r e h ok b hit]
  · rfl

-- Includes the entire ordered demand trace, even when answers are equal.
theorem fromScratch (v : Revision) (h : History) (ok : Valid h) (r : Rule) :
    (incremental v h r).result = fresh v r := by
  induction r with
  | flag | present => simp [incremental, fresh, finishSound h ok, Evidence.answer]
  | negate _ ih => simp [incremental, fresh, finishSound h ok, ih, Evidence.answer]
  | select _ _ _ ic iyes ino =>
    simp only [incremental, fresh, finishSound h ok, ic, Evidence.answer]
    split <;> simp only [iyes, ino]

theorem freshValid (v : Revision) (r : Rule) : Valid (fresh v r).history := by
  induction r with
  | flag | present => simp [fresh, Valid, record, Evidence.answer]
  | negate _ ih =>
    simp [fresh, Valid, record, or_imp, forall_and, Evidence.answer]
    exact ih
  | select _ _ _ ic iyes ino =>
    simp only [fresh]
    split
    · simp [Valid, record, or_imp, forall_and, Evidence.answer]
      exact ⟨ic, iyes⟩
    · simp [Valid, record, or_imp, forall_and, Evidence.answer]
      exact ⟨ic, ino⟩

theorem nextRevision (v : Revision) (h : History) (ok : Valid h) (r : Rule) :
    Valid (incremental v h r).result.history := by
  rw [fromScratch v h ok r]
  exact freshValid v r

-- Reject changes in the proof's transitive axiom dependencies at check time.
/-- info: 'Isomer.fromScratch' depends on axioms: [propext] -/
#guard_msgs in
#print axioms fromScratch
/-- info: 'Isomer.nextRevision' depends on axioms: [propext, Quot.sound] -/
#guard_msgs in
#print axioms nextRevision

-- Project only this fixture to the coordinator's goal numbers. The general
-- theorem above has no dependence on the fixture or its encoding.
private def goal : Rule := .negate (.select (.flag 0) (.present 1) (.present 2))

private def number : Rule → Nat
  | .flag i | .present i => i
  | .select .. => 3
  | .negate .. => 4

structure Sample where
  left : Bool
  file : Option String
  trace : List (Nat × Bool)
  hits : Nat
  deriving Lean.ToJson

private def exercise (h : History) (choice : Bool × Option String) : History × Sample :=
  let v : Revision := ⟨fun _ => choice.1, fun i => if i = 1 then some "red" else choice.2⟩
  let work := incremental v h goal
  let trace := work.result.history.map fun x => (number x.rule, x.answer)
  (work.result.history, ⟨choice.1, choice.2, trace, work.hits⟩)

-- Switch with equal answers, then change the newly demanded file, first
-- preserving presence and then removing it. Also cover the reverse switch.
def samples : List Sample :=
  let changes := [(true, some "red"), (false, some "red"), (false, some "blue"),
    (false, none), (false, none), (true, none), (true, some "blue"), (false, some "blue")]
  let (_, rows) := changes.foldl (fun (h, acc) input =>
    let (next, row) := exercise h input
    (next, row :: acc)) ([], [])
  rows.reverse

#guard samples.map (·.hits) == [0, 1, 3, 1, 4, 0, 4, 1]
#guard samples.map (fun s => s.trace.map Prod.fst) ==
  [[0, 1, 3, 4], [0, 2, 3, 4], [0, 2, 3, 4], [0, 2, 3, 4],
    [0, 2, 3, 4], [0, 1, 3, 4], [0, 1, 3, 4], [0, 2, 3, 4]]

end Isomer

namespace SharedReuse

abbrev Operation := String
abbrev SemanticsVersion := Nat
abbrev Argument := String
abbrev OutputKind := String
abbrev ChildIdentity := String
abbrev Policy := String
abbrev Authority := String
abbrev Producer := String

abbrev trustedHostPolicy : Policy := "trusted-host"
abbrev isolatedPolicy : Policy := "isolated"

-- The canonical identity of one demanded operation. Ordered child identities,
-- argument order and explicit policy participate in equality.
structure NodeKey where
  operation : Operation
  semanticsVersion : SemanticsVersion
  args : List Argument
  outputKind : OutputKind
  children : List ChildIdentity
  policy : Policy
  producer : Producer
  deriving DecidableEq, Repr

inductive Question where
  | input (name : String)
  | child (key : NodeKey)
  deriving DecidableEq, Repr

-- Versioned tagged value with canonical payload.
inductive Value where
  | bool (value : Bool)
  | nat (value : Nat)
  | text (value : String)
  | bytes (digest : String) (length : Nat)
  | absent
  deriving DecidableEq, Repr

structure TraceEntry where
  position : Nat
  authority : Authority
  question : Question
  answer : Value
  deriving DecidableEq, Repr

abbrev Trace := List TraceEntry

structure CacheEntry where
  value : Value
  trace : Trace
  policy : Policy
  authority : Authority
  deriving DecidableEq, Repr

abbrev Cache := List (NodeKey × CacheEntry)

namespace Cache

def lookup (key : NodeKey) : Cache → Option CacheEntry
  | [] => none
  | (k, e) :: rest => if k = key then some e else lookup key rest

def insert (key : NodeKey) (entry : CacheEntry) : Cache → Cache
  | [] => [(key, entry)]
  | (k, e) :: rest =>
    if k = key then (k, entry) :: rest else (k, e) :: insert key entry rest

end Cache

theorem lookup_insert_self (key : NodeKey) (entry : CacheEntry) (cache : Cache) :
    (Cache.insert key entry cache).lookup key = some entry := by
  induction cache with
  | nil => simp [Cache.insert, Cache.lookup]
  | cons pair rest ih =>
    rcases pair with ⟨k, e⟩
    by_cases h : k = key
    · simp [Cache.insert, Cache.lookup, h]
    · simp [Cache.insert, Cache.lookup, h, ih]

theorem lookup_insert_ne {key k : NodeKey} (h : k ≠ key)
    (entry : CacheEntry) (cache : Cache) :
    (Cache.insert key entry cache).lookup k = cache.lookup k := by
  induction cache with
  | nil =>
    have h' : key ≠ k := fun he => h he.symm
    simp [Cache.insert, Cache.lookup, h']
  | cons pair rest ih =>
    rcases pair with ⟨k₀, e₀⟩
    by_cases hk : k₀ = key
    · have h' : key ≠ k := fun hkk => h hkk.symm
      simp [Cache.insert, Cache.lookup, hk, h']
    · by_cases hkk : k₀ = k
      · simp [Cache.insert, Cache.lookup, hkk, h]
      · simp [Cache.insert, Cache.lookup, hk, hkk, ih]

structure Environment where
  observe : Question → Value

-- Every observation must have the next position, the caller's authority and
-- the answer the current environment supplies.
def traceMatchesFrom (env : Environment) (callerAuthority : Authority)
    (start : Nat) : Trace → Bool
  | [] => true
  | e :: rest =>
    decide (e.position = start) &&
    decide (e.authority = callerAuthority) &&
    decide (env.observe e.question = e.answer) &&
    traceMatchesFrom env callerAuthority (start + 1) rest

def traceMatches (env : Environment) (authority : Authority) (trace : Trace) : Bool :=
  traceMatchesFrom env authority 0 trace

def traceValid (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (entry : CacheEntry) : Bool :=
  decide (entry.policy = callerPolicy) &&
  decide (entry.authority = callerAuthority) &&
  traceMatches env callerAuthority entry.trace

theorem traceValid_policy {env : Environment} {callerPolicy : Policy}
    {callerAuthority : Authority} {entry : CacheEntry}
    (h : traceValid env callerPolicy callerAuthority entry = true) :
    entry.policy = callerPolicy := by
  unfold traceValid at h
  simp only [Bool.and_eq_true, decide_eq_true_eq] at h
  exact h.1.1

theorem traceValid_authority {env : Environment} {callerPolicy : Policy}
    {callerAuthority : Authority} {entry : CacheEntry}
    (h : traceValid env callerPolicy callerAuthority entry = true) :
    entry.authority = callerAuthority := by
  unfold traceValid at h
  simp only [Bool.and_eq_true, decide_eq_true_eq] at h
  exact h.1.2

theorem traceValid_trace {env : Environment} {callerPolicy : Policy}
    {callerAuthority : Authority} {entry : CacheEntry}
    (h : traceValid env callerPolicy callerAuthority entry = true) :
    traceMatches env callerAuthority entry.trace = true := by
  unfold traceValid at h
  simp only [Bool.and_eq_true, decide_eq_true_eq] at h
  exact h.2

theorem traceValid_self (env : Environment) (entry : CacheEntry) :
    traceValid env entry.policy entry.authority entry = true ↔
      traceMatches env entry.authority entry.trace = true := by
  simp [traceValid]

theorem traceValid_self_of {env : Environment} {callerPolicy : Policy}
    {callerAuthority : Authority} {entry : CacheEntry}
    (h : traceValid env callerPolicy callerAuthority entry = true) :
    traceValid env entry.policy entry.authority entry = true := by
  have hp := traceValid_policy h
  have ha := traceValid_authority h
  have ht := traceValid_trace h
  simp [traceValid, hp, ha, ht]

theorem policyMismatchRefusesReuse (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (entry : CacheEntry)
    (h : callerPolicy ≠ entry.policy) :
    traceValid env callerPolicy callerAuthority entry = false := by
  unfold traceValid
  have hp : entry.policy ≠ callerPolicy := fun he => h he.symm
  simp [hp]

theorem trustedHostRefusesIsolated (env : Environment)
    (callerAuthority : Authority) (entry : CacheEntry)
    (h : entry.policy = trustedHostPolicy) :
    traceValid env isolatedPolicy callerAuthority entry = false := by
  apply policyMismatchRefusesReuse env isolatedPolicy callerAuthority entry
  simp [h, trustedHostPolicy, isolatedPolicy]

def traceOfInputsFrom (env : Environment) (authority : Authority) (start : Nat)
    (names : List String) : Trace :=
  match names with
  | [] => []
  | name :: rest =>
    { position := start
      authority := authority
      question := .input name
      answer := env.observe (.input name) } ::
      traceOfInputsFrom env authority (start + 1) rest

def traceOfInputs (env : Environment) (authority : Authority)
    (names : List String) : Trace :=
  traceOfInputsFrom env authority 0 names

theorem traceOfInputsFrom_matches (env : Environment) (authority : Authority)
    (start : Nat) (names : List String) :
    traceMatchesFrom env authority start
      (traceOfInputsFrom env authority start names) = true := by
  induction names generalizing start with
  | nil => simp [traceOfInputsFrom, traceMatchesFrom]
  | cons name rest ih =>
    simp [traceOfInputsFrom, traceMatchesFrom, ih]

theorem traceOfInputs_matches (env : Environment) (authority : Authority)
    (names : List String) :
    traceMatches env authority
      (traceOfInputs env authority names) = true :=
  traceOfInputsFrom_matches env authority 0 names

inductive ChildKind where
  | anyPresent
  | allTrue
  deriving DecidableEq, Repr

structure ChildSpec where
  key : NodeKey
  identity : ChildIdentity
  inputs : List String
  kind : ChildKind
  deriving DecidableEq, Repr

def isPresentValue : Value → Bool
  | .bool _ => true
  | .nat _ => true
  | .text _ => true
  | .bytes _ _ => true
  | .absent => false

def isTrueValue : Value → Bool
  | .bool true => true
  | .bool false => false
  | .nat _ => false
  | .text _ => false
  | .bytes _ _ => false
  | .absent => false

def anyPresent (values : List Value) : Bool :=
  values.any isPresentValue

def allTrue (values : List Value) : Bool :=
  values.all isTrueValue

def ChildSpec.compute (child : ChildSpec) (values : List Value) : Value :=
  match child.kind with
  | .anyPresent => .bool (anyPresent values)
  | .allTrue => .bool (allTrue values)

def Environment.fromInputs (child : ChildSpec) (inputs : String → Value) : Environment where
  observe
    | .input name => inputs name
    | .child key =>
      if key = child.key then child.compute (child.inputs.map inputs) else .absent

def freshChildValue (env : Environment) (child : ChildSpec) : Value :=
  child.compute (child.inputs.map fun name => env.observe (.input name))

def freshChildTrace (env : Environment) (authority : Authority)
    (child : ChildSpec) : Trace :=
  traceOfInputs env authority child.inputs

def Coherent (env : Environment) (child : ChildSpec) : Prop :=
  env.observe (.child child.key) = freshChildValue env child

theorem fromInputs_coherent (child : ChildSpec) (inputs : String → Value) :
    Coherent (Environment.fromInputs child inputs) child := by
  unfold Coherent freshChildValue Environment.fromInputs
  simp

inductive RuleMode where
  | conjunction
  | disjunction
  | passThrough
  deriving DecidableEq, Repr

structure RuleSpec where
  key : NodeKey
  childIdentity : ChildIdentity
  flagInput : String
  mode : RuleMode
  deriving DecidableEq, Repr

def truthy : Value → Bool
  | .bool b => b
  | .nat _ => false
  | .text _ => false
  | .bytes _ _ => false
  | .absent => false

def applyRule (mode : RuleMode) (childValue : Value) (flagValue : Value) : Value :=
  match mode with
  | .conjunction => .bool (truthy childValue && truthy flagValue)
  | .disjunction => .bool (truthy childValue || truthy flagValue)
  | .passThrough => childValue

inductive TransformMode where
  | wrapped (label : String)
  | preserved
  deriving DecidableEq, Repr

structure TransformSpec where
  key : NodeKey
  childIdentity : ChildIdentity
  headerInput : String
  mode : TransformMode
  deriving DecidableEq, Repr

def headerText : Value → String
  | .text s => s
  | .bool b => if b then "true" else "false"
  | .nat n => toString n
  | .bytes digest length => digest ++ ":" ++ toString length
  | .absent => ""

def applyTransform (mode : TransformMode) (childValue : Value)
    (headerValue : Value) : Value :=
  match mode with
  | .wrapped label =>
    .text (label ++ ":" ++ headerText headerValue ++ ":" ++ headerText childValue)
  | .preserved => childValue

def parentTrace (env : Environment) (authority : Authority) (child : ChildSpec)
    (childValue : Value) (inputName : String) : Trace :=
  [ { position := 0
      authority := authority
      question := .child child.key
      answer := childValue },
    { position := 1
      authority := authority
      question := .input inputName
      answer := env.observe (.input inputName) } ]

def freshRuleTrace (env : Environment) (authority : Authority)
    (child : ChildSpec) (rule : RuleSpec) : Trace :=
  parentTrace env authority child (freshChildValue env child) rule.flagInput

def freshRule (env : Environment) (child : ChildSpec) (rule : RuleSpec) : Value :=
  applyRule rule.mode (freshChildValue env child)
    (env.observe (.input rule.flagInput))

def freshTransformTrace (env : Environment) (authority : Authority)
    (child : ChildSpec) (transform : TransformSpec) : Trace :=
  parentTrace env authority child (freshChildValue env child) transform.headerInput

def freshTransform (env : Environment) (child : ChildSpec)
    (transform : TransformSpec) : Value :=
  applyTransform transform.mode (freshChildValue env child)
    (env.observe (.input transform.headerInput))

def freshForKey (env : Environment) (child : ChildSpec) (rule : RuleSpec)
    (transform : TransformSpec) (key : NodeKey) : Value :=
  if key = child.key then freshChildValue env child
  else if key = rule.key then freshRule env child rule
  else if key = transform.key then freshTransform env child transform
  else .absent

theorem freshForKey_child (env : Environment) (child : ChildSpec)
    (rule : RuleSpec) (transform : TransformSpec) :
    freshForKey env child rule transform child.key = freshChildValue env child := by
  simp [freshForKey]

theorem freshForKey_rule (env : Environment) (child : ChildSpec)
    (rule : RuleSpec) (transform : TransformSpec)
    (h : rule.key ≠ child.key) :
    freshForKey env child rule transform rule.key = freshRule env child rule := by
  simp [freshForKey, h]

theorem freshForKey_transform (env : Environment) (child : ChildSpec)
    (rule : RuleSpec) (transform : TransformSpec)
    (hChild : transform.key ≠ child.key) (hRule : transform.key ≠ rule.key) :
    freshForKey env child rule transform transform.key =
      freshTransform env child transform := by
  simp [freshForKey, hChild, hRule]

def KeysDistinct (child : ChildSpec) (rule : RuleSpec)
    (transform : TransformSpec) : Prop :=
  rule.key ≠ child.key ∧
  transform.key ≠ child.key ∧
  transform.key ≠ rule.key

def CacheInvariant (env : Environment) (child : ChildSpec) (rule : RuleSpec)
    (transform : TransformSpec) (cache : Cache) : Prop :=
  ∀ key entry, cache.lookup key = some entry →
    traceValid env entry.policy entry.authority entry = true →
      entry.value = freshForKey env child rule transform key

theorem cacheInvariant_empty (env : Environment) (child : ChildSpec)
    (rule : RuleSpec) (transform : TransformSpec) :
    CacheInvariant env child rule transform [] := by
  intro key entry h
  simp [Cache.lookup] at h

theorem cacheInvariant_insert (env : Environment) (child : ChildSpec)
    (rule : RuleSpec) (transform : TransformSpec) (cache : Cache)
    (hInv : CacheInvariant env child rule transform cache)
    (key : NodeKey) (entry : CacheEntry)
    (hEntry : traceValid env entry.policy entry.authority entry = true →
      entry.value = freshForKey env child rule transform key) :
    CacheInvariant env child rule transform (cache.insert key entry) := by
  intro k e hlookup hvalid
  by_cases hk : k = key
  · rw [hk] at hlookup ⊢
    rw [lookup_insert_self key entry cache] at hlookup
    cases hlookup
    exact hEntry hvalid
  · rw [lookup_insert_ne hk entry cache] at hlookup
    exact hInv k e hlookup hvalid

structure FreshChild where
  value : Value
  trace : Trace

def freshChild (env : Environment) (authority : Authority)
    (child : ChildSpec) : FreshChild :=
  ⟨freshChildValue env child, freshChildTrace env authority child⟩

structure ChildWork where
  value : Value
  trace : Trace
  cache : Cache
  recomputations : Nat

def evalChild (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (cache : Cache)
    (child : ChildSpec) : ChildWork :=
  match cache.lookup child.key with
  | some entry =>
    if traceValid env callerPolicy callerAuthority entry then
      ⟨entry.value, entry.trace, cache, 0⟩
    else
      let fresh := freshChild env callerAuthority child
      let entry : CacheEntry :=
        ⟨fresh.value, fresh.trace, callerPolicy, callerAuthority⟩
      ⟨entry.value, entry.trace, cache.insert child.key entry, 1⟩
  | none =>
    let fresh := freshChild env callerAuthority child
    let entry : CacheEntry :=
      ⟨fresh.value, fresh.trace, callerPolicy, callerAuthority⟩
    ⟨entry.value, entry.trace, cache.insert child.key entry, 1⟩

theorem evalChild_value (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (cache : Cache) (child : ChildSpec)
    (rule : RuleSpec) (transform : TransformSpec)
    (hInv : CacheInvariant env child rule transform cache) :
    (evalChild env callerPolicy callerAuthority cache child).value =
      freshChildValue env child := by
  unfold evalChild
  cases hlookup : cache.lookup child.key with
  | none => simp [freshChild]
  | some entry =>
    cases hvalid : traceValid env callerPolicy callerAuthority entry with
    | true =>
      simp only [hvalid, ite_true]
      have hself := traceValid_self_of hvalid
      have hval := hInv child.key entry hlookup hself
      rw [hval]
      simp [freshForKey]
    | false =>
      simp only [hvalid]
      simp [freshChild]

theorem evalChild_preservesInvariant (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (cache : Cache) (child : ChildSpec)
    (rule : RuleSpec) (transform : TransformSpec)
    (hInv : CacheInvariant env child rule transform cache) :
    CacheInvariant env child rule transform
      (evalChild env callerPolicy callerAuthority cache child).cache := by
  unfold evalChild
  cases hlookup : cache.lookup child.key with
  | none =>
    apply cacheInvariant_insert
    · exact hInv
    · intro _
      simp [freshChild, freshForKey]
  | some entry =>
    by_cases hvalid : traceValid env callerPolicy callerAuthority entry = true
    · simp only [hvalid, ite_true]
      exact hInv
    · simp only [hvalid]
      apply cacheInvariant_insert
      · exact hInv
      · intro _
        simp [freshChild, freshForKey]

theorem evalChild_hit_recomputations (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (cache : Cache) (child : ChildSpec)
    (entry : CacheEntry)
    (hLookup : cache.lookup child.key = some entry)
    (hValid : traceValid env callerPolicy callerAuthority entry = true) :
    (evalChild env callerPolicy callerAuthority cache child).recomputations = 0 := by
  simp [evalChild, hLookup, hValid]

theorem evalChild_cache_lookup_valid (env : Environment)
    (callerPolicy : Policy) (callerAuthority : Authority) (cache : Cache)
    (child : ChildSpec) :
    ∃ entry,
      (evalChild env callerPolicy callerAuthority cache child).cache.lookup child.key =
        some entry ∧
      traceValid env callerPolicy callerAuthority entry = true := by
  unfold evalChild
  cases hlookup : cache.lookup child.key with
  | none =>
    dsimp only
    refine ⟨⟨freshChildValue env child, freshChildTrace env callerAuthority child,
      callerPolicy, callerAuthority⟩, ?_, ?_⟩
    · exact lookup_insert_self child.key _ cache
    · simp [traceValid, freshChildTrace, traceOfInputs_matches]
  | some entry =>
    by_cases hvalid : traceValid env callerPolicy callerAuthority entry = true
    · simp only [hvalid, ite_true]
      exact ⟨entry, hlookup, hvalid⟩
    · simp only [hvalid]
      refine ⟨⟨freshChildValue env child, freshChildTrace env callerAuthority child,
        callerPolicy, callerAuthority⟩, ?_, ?_⟩
      · exact lookup_insert_self child.key _ cache
      · simp [traceValid, freshChildTrace, traceOfInputs_matches]

structure Work where
  value : Value
  cache : Cache
  childRecomputations : Nat
  parentExecutions : Nat

def finishRule (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (child : ChildSpec) (rule : RuleSpec)
    (childWork : ChildWork) : Work :=
  match childWork.cache.lookup rule.key with
  | some entry =>
    if traceValid env callerPolicy callerAuthority entry then
      ⟨entry.value, childWork.cache, childWork.recomputations, 0⟩
    else
      let value := applyRule rule.mode childWork.value
        (env.observe (.input rule.flagInput))
      let trace := parentTrace env callerAuthority child childWork.value rule.flagInput
      let newEntry : CacheEntry := ⟨value, trace, callerPolicy, callerAuthority⟩
      ⟨value, childWork.cache.insert rule.key newEntry,
        childWork.recomputations, 1⟩
  | none =>
    let value := applyRule rule.mode childWork.value
      (env.observe (.input rule.flagInput))
    let trace := parentTrace env callerAuthority child childWork.value rule.flagInput
    let newEntry : CacheEntry := ⟨value, trace, callerPolicy, callerAuthority⟩
    ⟨value, childWork.cache.insert rule.key newEntry,
      childWork.recomputations, 1⟩

def evalRule (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (cache : Cache) (child : ChildSpec)
    (rule : RuleSpec) : Work :=
  finishRule env callerPolicy callerAuthority child rule
    (evalChild env callerPolicy callerAuthority cache child)

def finishTransform (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (child : ChildSpec)
    (transform : TransformSpec) (childWork : ChildWork) : Work :=
  match childWork.cache.lookup transform.key with
  | some entry =>
    if traceValid env callerPolicy callerAuthority entry then
      ⟨entry.value, childWork.cache, childWork.recomputations, 0⟩
    else
      let value := applyTransform transform.mode childWork.value
        (env.observe (.input transform.headerInput))
      let trace := parentTrace env callerAuthority child childWork.value
        transform.headerInput
      let newEntry : CacheEntry := ⟨value, trace, callerPolicy, callerAuthority⟩
      ⟨value, childWork.cache.insert transform.key newEntry,
        childWork.recomputations, 1⟩
  | none =>
    let value := applyTransform transform.mode childWork.value
      (env.observe (.input transform.headerInput))
    let trace := parentTrace env callerAuthority child childWork.value
      transform.headerInput
    let newEntry : CacheEntry := ⟨value, trace, callerPolicy, callerAuthority⟩
    ⟨value, childWork.cache.insert transform.key newEntry,
      childWork.recomputations, 1⟩

def evalTransform (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (cache : Cache) (child : ChildSpec)
    (transform : TransformSpec) : Work :=
  finishTransform env callerPolicy callerAuthority child transform
    (evalChild env callerPolicy callerAuthority cache child)

theorem finishRule_value (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (child : ChildSpec) (rule : RuleSpec)
    (transform : TransformSpec) (childWork : ChildWork)
    (hChildVal : childWork.value = freshChildValue env child)
    (hInvChild : CacheInvariant env child rule transform childWork.cache)
    (hRuleNe : rule.key ≠ child.key) :
    (finishRule env callerPolicy callerAuthority child rule childWork).value =
      freshRule env child rule := by
  unfold finishRule
  cases hlookup : childWork.cache.lookup rule.key with
  | none => simp [freshRule, hChildVal]
  | some entry =>
    by_cases hvalid : traceValid env callerPolicy callerAuthority entry = true
    · simp only [hvalid, ite_true]
      have hself := traceValid_self_of hvalid
      have hval := hInvChild rule.key entry hlookup hself
      rw [hval, freshForKey_rule env child rule transform hRuleNe]
    · simp only [hvalid]
      simp [freshRule, hChildVal]

theorem finishRule_preservesInvariant (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (child : ChildSpec) (rule : RuleSpec)
    (transform : TransformSpec) (childWork : ChildWork)
    (hChildVal : childWork.value = freshChildValue env child)
    (hInvChild : CacheInvariant env child rule transform childWork.cache)
    (hRuleNe : rule.key ≠ child.key) :
    CacheInvariant env child rule transform
      (finishRule env callerPolicy callerAuthority child rule childWork).cache := by
  unfold finishRule
  cases hlookup : childWork.cache.lookup rule.key with
  | none =>
    apply cacheInvariant_insert
    · exact hInvChild
    · intro _
      dsimp only
      rw [freshForKey_rule env child rule transform hRuleNe, hChildVal]
      simp [freshRule]
  | some entry =>
    by_cases hvalid : traceValid env callerPolicy callerAuthority entry = true
    · simp only [hvalid, ite_true]
      exact hInvChild
    · simp only [hvalid]
      apply cacheInvariant_insert
      · exact hInvChild
      · intro _
        dsimp only
        rw [freshForKey_rule env child rule transform hRuleNe, hChildVal]
        simp [freshRule]

theorem finishTransform_value (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (child : ChildSpec) (rule : RuleSpec)
    (transform : TransformSpec) (childWork : ChildWork)
    (hChildVal : childWork.value = freshChildValue env child)
    (hInvChild : CacheInvariant env child rule transform childWork.cache)
    (hTransformChild : transform.key ≠ child.key)
    (hTransformRule : transform.key ≠ rule.key) :
    (finishTransform env callerPolicy callerAuthority child transform childWork).value =
      freshTransform env child transform := by
  unfold finishTransform
  cases hlookup : childWork.cache.lookup transform.key with
  | none => simp [freshTransform, hChildVal]
  | some entry =>
    by_cases hvalid : traceValid env callerPolicy callerAuthority entry = true
    · simp only [hvalid, ite_true]
      have hself := traceValid_self_of hvalid
      have hval := hInvChild transform.key entry hlookup hself
      rw [hval,
        freshForKey_transform env child rule transform hTransformChild hTransformRule]
    · simp only [hvalid]
      simp [freshTransform, hChildVal]

theorem finishTransform_preservesInvariant (env : Environment)
    (callerPolicy : Policy) (callerAuthority : Authority) (child : ChildSpec)
    (rule : RuleSpec) (transform : TransformSpec) (childWork : ChildWork)
    (hChildVal : childWork.value = freshChildValue env child)
    (hInvChild : CacheInvariant env child rule transform childWork.cache)
    (hTransformChild : transform.key ≠ child.key)
    (hTransformRule : transform.key ≠ rule.key) :
    CacheInvariant env child rule transform
      (finishTransform env callerPolicy callerAuthority child transform childWork).cache := by
  unfold finishTransform
  cases hlookup : childWork.cache.lookup transform.key with
  | none =>
    apply cacheInvariant_insert
    · exact hInvChild
    · intro _
      dsimp only
      rw [freshForKey_transform env child rule transform hTransformChild hTransformRule,
        hChildVal]
      simp [freshTransform]
  | some entry =>
    by_cases hvalid : traceValid env callerPolicy callerAuthority entry = true
    · simp only [hvalid, ite_true]
      exact hInvChild
    · simp only [hvalid]
      apply cacheInvariant_insert
      · exact hInvChild
      · intro _
        dsimp only
        rw [freshForKey_transform env child rule transform hTransformChild hTransformRule,
          hChildVal]
        simp [freshTransform]

theorem evalRule_value (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (cache : Cache) (child : ChildSpec)
    (rule : RuleSpec) (transform : TransformSpec)
    (hInv : CacheInvariant env child rule transform cache)
    (hRuleNe : rule.key ≠ child.key) :
    (evalRule env callerPolicy callerAuthority cache child rule).value =
      freshRule env child rule := by
  unfold evalRule
  exact finishRule_value env callerPolicy callerAuthority child rule transform
    (evalChild env callerPolicy callerAuthority cache child)
    (evalChild_value env callerPolicy callerAuthority cache child rule transform hInv)
    (evalChild_preservesInvariant env callerPolicy callerAuthority cache child
      rule transform hInv)
    hRuleNe

theorem evalRule_preservesInvariant (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (cache : Cache) (child : ChildSpec)
    (rule : RuleSpec) (transform : TransformSpec)
    (hInv : CacheInvariant env child rule transform cache)
    (hRuleNe : rule.key ≠ child.key) :
    CacheInvariant env child rule transform
      (evalRule env callerPolicy callerAuthority cache child rule).cache := by
  unfold evalRule
  exact finishRule_preservesInvariant env callerPolicy callerAuthority child rule
    transform (evalChild env callerPolicy callerAuthority cache child)
    (evalChild_value env callerPolicy callerAuthority cache child rule transform hInv)
    (evalChild_preservesInvariant env callerPolicy callerAuthority cache child
      rule transform hInv)
    hRuleNe

theorem evalTransform_value (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (cache : Cache) (child : ChildSpec)
    (rule : RuleSpec) (transform : TransformSpec)
    (hInv : CacheInvariant env child rule transform cache)
    (hTransformChild : transform.key ≠ child.key)
    (hTransformRule : transform.key ≠ rule.key) :
    (evalTransform env callerPolicy callerAuthority cache child transform).value =
      freshTransform env child transform := by
  unfold evalTransform
  exact finishTransform_value env callerPolicy callerAuthority child rule transform
    (evalChild env callerPolicy callerAuthority cache child)
    (evalChild_value env callerPolicy callerAuthority cache child rule transform hInv)
    (evalChild_preservesInvariant env callerPolicy callerAuthority cache child
      rule transform hInv)
    hTransformChild hTransformRule

theorem evalTransform_preservesInvariant (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (cache : Cache) (child : ChildSpec)
    (rule : RuleSpec) (transform : TransformSpec)
    (hInv : CacheInvariant env child rule transform cache)
    (hTransformChild : transform.key ≠ child.key)
    (hTransformRule : transform.key ≠ rule.key) :
    CacheInvariant env child rule transform
      (evalTransform env callerPolicy callerAuthority cache child transform).cache := by
  unfold evalTransform
  exact finishTransform_preservesInvariant env callerPolicy callerAuthority child
    rule transform (evalChild env callerPolicy callerAuthority cache child)
    (evalChild_value env callerPolicy callerAuthority cache child rule transform hInv)
    (evalChild_preservesInvariant env callerPolicy callerAuthority cache child
      rule transform hInv)
    hTransformChild hTransformRule

theorem parentTrace_matches_of (envTrace envValid : Environment)
    (authority : Authority) (child : ChildSpec) (childValue : Value)
    (inputName : String)
    (hChild : envValid.observe (.child child.key) = childValue)
    (hInput : envValid.observe (.input inputName) =
      envTrace.observe (.input inputName)) :
    traceMatches envValid authority
      (parentTrace envTrace authority child childValue inputName) = true := by
  simp [parentTrace, traceMatches, traceMatchesFrom, hChild, hInput]

theorem evalChild_lookup_other (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (cache : Cache) (child : ChildSpec)
    (key : NodeKey) (hNe : child.key ≠ key) :
    (evalChild env callerPolicy callerAuthority cache child).cache.lookup key =
      cache.lookup key := by
  unfold evalChild
  cases hlookup : cache.lookup child.key with
  | none =>
    dsimp only
    exact lookup_insert_ne (key := child.key) (k := key)
      (fun h => hNe h.symm) _ cache
  | some entry =>
    by_cases hvalid : traceValid env callerPolicy callerAuthority entry = true
    · simp only [hvalid, ite_true]
    · simp [hvalid]
      exact lookup_insert_ne (key := child.key) (k := key)
        (fun h => hNe h.symm) _ cache

theorem finishRule_parentHit (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (child : ChildSpec) (rule : RuleSpec)
    (childWork : ChildWork) (entry : CacheEntry)
    (hLookup : childWork.cache.lookup rule.key = some entry)
    (hValid : traceValid env callerPolicy callerAuthority entry = true) :
    (finishRule env callerPolicy callerAuthority child rule childWork).parentExecutions =
      0 ∧
    (finishRule env callerPolicy callerAuthority child rule childWork).value =
      entry.value := by
  unfold finishRule
  cases hlookup : childWork.cache.lookup rule.key with
  | none => simp [hLookup] at hlookup
  | some parentEntry =>
    have hEq : parentEntry = entry := by
      rw [hLookup] at hlookup
      cases hlookup
      rfl
    rw [hEq]
    simp [hValid]

theorem evalRule_parentHit (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (cache : Cache) (child : ChildSpec)
    (rule : RuleSpec) (entry : CacheEntry)
    (hChildRule : child.key ≠ rule.key)
    (hLookup : cache.lookup rule.key = some entry)
    (hValid : traceValid env callerPolicy callerAuthority entry = true) :
    (evalRule env callerPolicy callerAuthority cache child rule).parentExecutions =
      0 ∧
    (evalRule env callerPolicy callerAuthority cache child rule).value =
      entry.value := by
  have hChildLookup :
      (evalChild env callerPolicy callerAuthority cache child).cache.lookup rule.key =
        some entry := by
    rw [evalChild_lookup_other env callerPolicy callerAuthority cache child
      rule.key hChildRule, hLookup]
  unfold evalRule
  exact finishRule_parentHit env callerPolicy callerAuthority child rule
    (evalChild env callerPolicy callerAuthority cache child) entry hChildLookup hValid

theorem finishRule_preservesChildEntry (env : Environment)
    (callerPolicy : Policy) (callerAuthority : Authority) (child : ChildSpec)
    (rule : RuleSpec) (childWork : ChildWork) (entry : CacheEntry)
    (hChildRule : child.key ≠ rule.key)
    (hLookup : childWork.cache.lookup child.key = some entry) :
    (finishRule env callerPolicy callerAuthority child rule childWork).cache.lookup
      child.key = some entry := by
  unfold finishRule
  cases hlookup : childWork.cache.lookup rule.key with
  | none =>
    dsimp only
    rw [lookup_insert_ne hChildRule]
    exact hLookup
  | some parentEntry =>
    by_cases hvalid : traceValid env callerPolicy callerAuthority parentEntry = true
    · simp only [hvalid, ite_true]
      exact hLookup
    · simp [hvalid]
      rw [lookup_insert_ne hChildRule]
      exact hLookup

theorem finishTransform_preservesChildEntry (env : Environment)
    (callerPolicy : Policy) (callerAuthority : Authority) (child : ChildSpec)
    (transform : TransformSpec) (childWork : ChildWork) (entry : CacheEntry)
    (hChildTransform : child.key ≠ transform.key)
    (hLookup : childWork.cache.lookup child.key = some entry) :
    (finishTransform env callerPolicy callerAuthority child transform childWork).cache.lookup
      child.key = some entry := by
  unfold finishTransform
  cases hlookup : childWork.cache.lookup transform.key with
  | none =>
    dsimp only
    rw [lookup_insert_ne hChildTransform]
    exact hLookup
  | some parentEntry =>
    by_cases hvalid : traceValid env callerPolicy callerAuthority parentEntry = true
    · simp only [hvalid, ite_true]
      exact hLookup
    · simp [hvalid]
      rw [lookup_insert_ne hChildTransform]
      exact hLookup

theorem evalRule_childEntryValid (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (cache : Cache) (child : ChildSpec)
    (rule : RuleSpec) (hChildRule : child.key ≠ rule.key) :
    ∃ entry,
      (evalRule env callerPolicy callerAuthority cache child rule).cache.lookup
          child.key = some entry ∧
        traceValid env callerPolicy callerAuthority entry = true := by
  obtain ⟨entry, hLookup, hValid⟩ :=
    evalChild_cache_lookup_valid env callerPolicy callerAuthority cache child
  refine ⟨entry, ?_, hValid⟩
  unfold evalRule
  exact finishRule_preservesChildEntry env callerPolicy callerAuthority child
    rule (evalChild env callerPolicy callerAuthority cache child) entry
    hChildRule hLookup

theorem evalTransform_childEntryValid (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (cache : Cache) (child : ChildSpec)
    (transform : TransformSpec) (hChildTransform : child.key ≠ transform.key) :
    ∃ entry,
      (evalTransform env callerPolicy callerAuthority cache child transform).cache.lookup
          child.key = some entry ∧
        traceValid env callerPolicy callerAuthority entry = true := by
  obtain ⟨entry, hLookup, hValid⟩ :=
    evalChild_cache_lookup_valid env callerPolicy callerAuthority cache child
  refine ⟨entry, ?_, hValid⟩
  unfold evalTransform
  exact finishTransform_preservesChildEntry env callerPolicy callerAuthority child
    transform (evalChild env callerPolicy callerAuthority cache child) entry
    hChildTransform hLookup

theorem finishRule_childRecomputations (env : Environment)
    (callerPolicy : Policy) (callerAuthority : Authority) (child : ChildSpec)
    (rule : RuleSpec) (childWork : ChildWork) :
    (finishRule env callerPolicy callerAuthority child rule childWork).childRecomputations =
      childWork.recomputations := by
  unfold finishRule
  cases hlookup : childWork.cache.lookup rule.key with
  | none => simp
  | some entry =>
    by_cases hvalid : traceValid env callerPolicy callerAuthority entry = true
    · simp [hvalid]
    · simp [hvalid]

theorem finishTransform_childRecomputations (env : Environment)
    (callerPolicy : Policy) (callerAuthority : Authority) (child : ChildSpec)
    (transform : TransformSpec) (childWork : ChildWork) :
    (finishTransform env callerPolicy callerAuthority child transform
      childWork).childRecomputations = childWork.recomputations := by
  unfold finishTransform
  cases hlookup : childWork.cache.lookup transform.key with
  | none => simp
  | some entry =>
    by_cases hvalid : traceValid env callerPolicy callerAuthority entry = true
    · simp [hvalid]
    · simp [hvalid]

theorem evalRule_childRecomputations (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (cache : Cache) (child : ChildSpec)
    (rule : RuleSpec) :
    (evalRule env callerPolicy callerAuthority cache child rule).childRecomputations =
      (evalChild env callerPolicy callerAuthority cache child).recomputations := by
  unfold evalRule
  exact finishRule_childRecomputations env callerPolicy callerAuthority child
    rule (evalChild env callerPolicy callerAuthority cache child)

theorem evalTransform_childRecomputations (env : Environment)
    (callerPolicy : Policy) (callerAuthority : Authority) (cache : Cache)
    (child : ChildSpec) (transform : TransformSpec) :
    (evalTransform env callerPolicy callerAuthority cache child transform).childRecomputations =
      (evalChild env callerPolicy callerAuthority cache child).recomputations := by
  unfold evalTransform
  exact finishTransform_childRecomputations env callerPolicy callerAuthority child
    transform (evalChild env callerPolicy callerAuthority cache child)

theorem sharedSoundnessRule (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (cache : Cache) (child : ChildSpec)
    (rule : RuleSpec) (transform : TransformSpec)
    (hInv : CacheInvariant env child rule transform cache)
    (hKeys : KeysDistinct child rule transform) :
    (evalRule env callerPolicy callerAuthority cache child rule).value =
      freshRule env child rule :=
  evalRule_value env callerPolicy callerAuthority cache child rule transform
    hInv hKeys.1

theorem sharedSoundnessTransform (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (cache : Cache) (child : ChildSpec)
    (rule : RuleSpec) (transform : TransformSpec)
    (hInv : CacheInvariant env child rule transform cache)
    (hKeys : KeysDistinct child rule transform) :
    (evalTransform env callerPolicy callerAuthority cache child transform).value =
      freshTransform env child transform :=
  evalTransform_value env callerPolicy callerAuthority cache child rule transform
    hInv hKeys.2.1 hKeys.2.2

theorem crossEvaluatorReuse (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (cache : Cache) (child : ChildSpec)
    (rule : RuleSpec) (transform : TransformSpec)
    (hInv : CacheInvariant env child rule transform cache)
    (hKeys : KeysDistinct child rule transform) :
    ((evalTransform env callerPolicy callerAuthority
        (evalRule env callerPolicy callerAuthority cache child rule).cache
        child transform).childRecomputations = 0 ∧
      (evalTransform env callerPolicy callerAuthority
        (evalRule env callerPolicy callerAuthority cache child rule).cache
        child transform).value = freshTransform env child transform) ∧
    ((evalRule env callerPolicy callerAuthority
        (evalTransform env callerPolicy callerAuthority cache child transform).cache
        child rule).childRecomputations = 0 ∧
      (evalRule env callerPolicy callerAuthority
        (evalTransform env callerPolicy callerAuthority cache child transform).cache
        child rule).value = freshRule env child rule) := by
  have hRuleChild : child.key ≠ rule.key := fun h => hKeys.1 h.symm
  have hTransformChild : child.key ≠ transform.key := fun h => hKeys.2.1 h.symm
  constructor
  · obtain ⟨afterRuleChild, hAfterRuleLookup, hAfterRuleValid⟩ :=
      evalRule_childEntryValid env callerPolicy callerAuthority cache child rule
        hRuleChild
    have hInvAfterRule :=
      evalRule_preservesInvariant env callerPolicy callerAuthority cache child
        rule transform hInv hKeys.1
    have hTransformValue :=
      evalTransform_value env callerPolicy callerAuthority
        (evalRule env callerPolicy callerAuthority cache child rule).cache
        child rule transform hInvAfterRule hKeys.2.1 hKeys.2.2
    have hChildRecomputedZero :
        (evalChild env callerPolicy callerAuthority
          (evalRule env callerPolicy callerAuthority cache child rule).cache
          child).recomputations = 0 :=
      evalChild_hit_recomputations env callerPolicy callerAuthority
        (evalRule env callerPolicy callerAuthority cache child rule).cache
        child afterRuleChild hAfterRuleLookup hAfterRuleValid
    have hResultRecomputedZero :
        (evalTransform env callerPolicy callerAuthority
          (evalRule env callerPolicy callerAuthority cache child rule).cache
          child transform).childRecomputations = 0 := by
      rw [evalTransform_childRecomputations]
      exact hChildRecomputedZero
    exact ⟨hResultRecomputedZero, hTransformValue⟩
  · obtain ⟨afterTransformChild, hAfterTransformLookup, hAfterTransformValid⟩ :=
      evalTransform_childEntryValid env callerPolicy callerAuthority cache child
        transform hTransformChild
    have hInvAfterTransform :=
      evalTransform_preservesInvariant env callerPolicy callerAuthority cache
        child rule transform hInv hKeys.2.1 hKeys.2.2
    have hRuleValue :=
      evalRule_value env callerPolicy callerAuthority
        (evalTransform env callerPolicy callerAuthority cache child transform).cache
        child rule transform hInvAfterTransform hKeys.1
    have hChildRecomputedZero :
        (evalChild env callerPolicy callerAuthority
          (evalTransform env callerPolicy callerAuthority cache child transform).cache
          child).recomputations = 0 :=
      evalChild_hit_recomputations env callerPolicy callerAuthority
        (evalTransform env callerPolicy callerAuthority cache child transform).cache
        child afterTransformChild hAfterTransformLookup hAfterTransformValid
    have hResultRecomputedZero :
        (evalRule env callerPolicy callerAuthority
          (evalTransform env callerPolicy callerAuthority cache child transform).cache
          child rule).childRecomputations = 0 := by
      rw [evalRule_childRecomputations]
      exact hChildRecomputedZero
    exact ⟨hResultRecomputedZero, hRuleValue⟩

def ChildInputChanged (child : ChildSpec) (env₁ env₂ : Environment) : Prop :=
  ∃ name, name ∈ child.inputs ∧
    env₁.observe (.input name) ≠ env₂.observe (.input name)

theorem traceMatchesFrom_false_of_changed (env₁ env₂ : Environment)
    (authority : Authority) (start : Nat) (names : List String)
    (name : String) (hMem : name ∈ names)
    (hDiff : env₁.observe (.input name) ≠ env₂.observe (.input name)) :
    traceMatchesFrom env₂ authority start
      (traceOfInputsFrom env₁ authority start names) = false := by
  induction names generalizing start with
  | nil => simp at hMem
  | cons head rest ih =>
    rcases List.mem_cons.mp hMem with hEq | hTail
    · subst hEq
      have hDiff' : env₂.observe (.input name) ≠ env₁.observe (.input name) :=
        fun h => hDiff h.symm
      simp [traceOfInputsFrom, traceMatchesFrom, hDiff']
    · have hRec := ih (start := start + 1) hTail
      simp [traceOfInputsFrom, traceMatchesFrom, hRec]

theorem evalRule_empty_childEntry (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (child : ChildSpec) (rule : RuleSpec)
    (hRuleNe : rule.key ≠ child.key) :
    ∃ entry,
      (evalRule env callerPolicy callerAuthority [] child rule).cache.lookup
          child.key = some entry ∧
        entry.value = freshChildValue env child ∧
        entry.trace = freshChildTrace env callerAuthority child ∧
        entry.policy = callerPolicy ∧
        entry.authority = callerAuthority := by
  let entry : CacheEntry :=
    ⟨freshChildValue env child, freshChildTrace env callerAuthority child,
      callerPolicy, callerAuthority⟩
  refine ⟨entry, ?_, ?_, ?_, ?_, ?_⟩
  · simp [evalRule, evalChild, freshChild, finishRule, entry, Cache.lookup,
      Cache.insert, hRuleNe.symm]
  · simp [entry]
  · simp [entry]
  · simp [entry]
  · simp [entry]

theorem evalRule_empty_parentEntry (env : Environment) (callerPolicy : Policy)
    (callerAuthority : Authority) (child : ChildSpec) (rule : RuleSpec)
    (hRuleNe : rule.key ≠ child.key) :
    ∃ entry,
      (evalRule env callerPolicy callerAuthority [] child rule).cache.lookup
          rule.key = some entry ∧
        entry.value = freshRule env child rule ∧
        entry.trace =
          parentTrace env callerAuthority child (freshChildValue env child)
            rule.flagInput ∧
        entry.policy = callerPolicy ∧
        entry.authority = callerAuthority ∧
        (evalRule env callerPolicy callerAuthority [] child rule).parentExecutions = 1 := by
  let parentValue := applyRule rule.mode (freshChildValue env child)
    (env.observe (.input rule.flagInput))
  let entry : CacheEntry :=
    ⟨parentValue,
      parentTrace env callerAuthority child (freshChildValue env child)
        rule.flagInput,
      callerPolicy, callerAuthority⟩
  refine ⟨entry, ?_, ?_, ?_, ?_, ?_, ?_⟩
  · simp [evalRule, evalChild, freshChild, finishRule, entry, parentValue,
      Cache.lookup, Cache.insert, hRuleNe.symm]
  · simp [entry, parentValue, freshRule]
  · simp [entry]
  · simp [entry]
  · simp [entry]
  · simp [evalRule, evalChild, freshChild, finishRule, Cache.lookup,
      Cache.insert, hRuleNe.symm]

theorem equalOutputEarlyCutoff (env₁ env₂ : Environment)
    (callerPolicy : Policy) (callerAuthority : Authority)
    (child : ChildSpec) (rule : RuleSpec) (transform : TransformSpec)
    (hKeys : KeysDistinct child rule transform)
    (hChildValue : freshChildValue env₁ child = freshChildValue env₂ child)
    (hOwn : env₁.observe (.input rule.flagInput) =
      env₂.observe (.input rule.flagInput))
    (hCoherent : Coherent env₂ child)
    (hChanged : ChildInputChanged child env₁ env₂) :
    let cache₁ := (evalRule env₁ callerPolicy callerAuthority [] child rule).cache
    let second := evalRule env₂ callerPolicy callerAuthority cache₁ child rule
    ∃ parentEntry : CacheEntry,
      cache₁.lookup rule.key = some parentEntry ∧
      traceValid env₂ callerPolicy callerAuthority parentEntry = true ∧
      parentEntry.value = freshRule env₂ child rule ∧
      second.childRecomputations = 1 ∧
      second.parentExecutions = 0 ∧
      second.value = freshRule env₂ child rule := by
  dsimp only
  have hChildRule : child.key ≠ rule.key := fun h => hKeys.1 h.symm
  obtain ⟨childEntry, hChildLookup, hChildValue₁, hChildTrace₁,
    hChildPolicy, hChildAuthority⟩ :=
    evalRule_empty_childEntry env₁ callerPolicy callerAuthority child rule hKeys.1
  obtain ⟨parentEntry, hParentLookup, hParentValue₁, hParentTrace₁,
    hParentPolicy, hParentAuthority, _⟩ :=
    evalRule_empty_parentEntry env₁ callerPolicy callerAuthority child rule hKeys.1
  have hChildTraceMatchesFalse :
      traceMatches env₂ callerAuthority childEntry.trace = false := by
    rw [hChildTrace₁]
    unfold freshChildTrace traceMatches
    obtain ⟨name, hMem, hDiff⟩ := hChanged
    exact traceMatchesFrom_false_of_changed env₁ env₂ callerAuthority 0
      child.inputs name hMem hDiff
  have hChildValidFalse :
      traceValid env₂ callerPolicy callerAuthority childEntry = false := by
    simp [traceValid, hChildPolicy, hChildAuthority, hChildTraceMatchesFalse]
  have hChildRecomputed :
      (evalChild env₂ callerPolicy callerAuthority
        (evalRule env₁ callerPolicy callerAuthority [] child rule).cache
        child).recomputations = 1 := by
    simp [evalChild, hChildLookup, hChildValidFalse]
  have hSecondChildRecomputed :
      (evalRule env₂ callerPolicy callerAuthority
        (evalRule env₁ callerPolicy callerAuthority [] child rule).cache
        child rule).childRecomputations = 1 := by
    rw [evalRule_childRecomputations]
    exact hChildRecomputed
  have hObsChild₂ :
      env₂.observe (.child child.key) = freshChildValue env₁ child :=
    hCoherent.trans hChildValue.symm
  have hParentValid₂ :
      traceValid env₂ callerPolicy callerAuthority parentEntry = true := by
    simp [traceValid, hParentPolicy, hParentAuthority, hParentTrace₁,
      parentTrace_matches_of env₁ env₂ callerAuthority child
        (freshChildValue env₁ child) rule.flagInput hObsChild₂ hOwn.symm]
  have hFreshRuleEqual : freshRule env₁ child rule = freshRule env₂ child rule := by
    simp [freshRule, hChildValue, hOwn]
  have hParentValue₂ : parentEntry.value = freshRule env₂ child rule :=
    hParentValue₁.trans hFreshRuleEqual
  have hParentHit :=
    evalRule_parentHit env₂ callerPolicy callerAuthority
      (evalRule env₁ callerPolicy callerAuthority [] child rule).cache
      child rule parentEntry hChildRule hParentLookup hParentValid₂
  refine ⟨parentEntry, hParentLookup, hParentValid₂, hParentValue₂,
    hSecondChildRecomputed, hParentHit.1, ?_⟩
  exact hParentHit.2.trans hParentValue₂

-- The shared-cache theorems depend only on Lean's standard axioms.
/-- info: 'SharedReuse.sharedSoundnessRule' depends on axioms: [propext] -/
#guard_msgs in
#print axioms sharedSoundnessRule
/-- info: 'SharedReuse.sharedSoundnessTransform' depends on axioms: [propext] -/
#guard_msgs in
#print axioms sharedSoundnessTransform
/-- info: 'SharedReuse.crossEvaluatorReuse' depends on axioms: [propext, Quot.sound] -/
#guard_msgs in
#print axioms crossEvaluatorReuse
/-- info: 'SharedReuse.equalOutputEarlyCutoff' depends on axioms: [propext] -/
#guard_msgs in
#print axioms equalOutputEarlyCutoff
/-- info: 'SharedReuse.policyMismatchRefusesReuse' depends on axioms: [propext] -/
#guard_msgs in
#print axioms policyMismatchRefusesReuse

end SharedReuse

def main : IO Unit := IO.println (Lean.toJson Isomer.samples).compress
