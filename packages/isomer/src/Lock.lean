/-
Formal model of `Isomer.Lock`: pins selected by slot and target, consumer
node keys over a demanded dependency closure, canonical lock encoding, and
the `checkLock` edge-resolution check. The model keeps provider provenance
outside `PinKey` so provider choices cannot perturb a consumer node key, and
models `requires` edges as demanded `(slot, target)` keys resolved with
exact-target precedence and a `Portable` fallback.
-/

namespace Isomer
namespace Lock

inductive TargetState where
  | Unsupported
  | Resolved
  | Realized
  deriving DecidableEq, Repr

structure Pin where
  slot : String
  target : String
  state : TargetState
  fetchDigest : String
  treeDigest : String
  prefixId : String
  requires : List String
  providerProvenance : String
  deriving DecidableEq, Repr

abbrev Lock := List Pin

structure CanonicalPin where
  slot : String
  target : String
  state : TargetState
  fetchDigest : String
  treeDigest : String
  prefixId : String
  requires : List String
  providerProvenance : String
  deriving DecidableEq, Repr

def canonicalPin (p : Pin) : CanonicalPin :=
  ⟨p.slot, p.target, p.state, p.fetchDigest, p.treeDigest, p.prefixId, p.requires,
    p.providerProvenance⟩

def canonicalEncode (lock : Lock) : List CanonicalPin :=
  lock.map canonicalPin

def ValidLock (lock : Lock) : Prop :=
  (lock.map (fun p => (p.slot, p.target))).Nodup

theorem canonicalPin_injective : Function.Injective canonicalPin := by
  intro left right h
  cases left with
  | mk lslot ltarget lstate lfetch ltree lprefix lrequires lprov =>
    cases right with
    | mk rslot rtarget rstate rfetch rtree rprefix rrequires rprov =>
      simp only [canonicalPin, CanonicalPin.mk.injEq] at h
      obtain ⟨rfl, rfl, rfl, rfl, rfl, rfl, rfl, rfl⟩ := h
      rfl

private theorem map_injective {α β : Type} {f : α → β}
    (hf : Function.Injective f) {xs ys : List α}
    (h : xs.map f = ys.map f) : xs = ys := by
  induction xs generalizing ys with
  | nil =>
    cases ys with
    | nil => rfl
    | cons _ _ => simp at h
  | cons x xs ih =>
    cases ys with
    | nil => simp at h
    | cons y ys =>
      simp only [List.map, List.cons.injEq] at h
      obtain ⟨hhead, htail⟩ := h
      have hxy : x = y := hf hhead
      subst hxy
      exact congrArg (List.cons x) (ih htail)

-- Canonical lock encoding retains every pin field in order, so distinct valid
-- locks cannot collapse to one encoded form.
theorem canonical_unique {left right : Lock} (_leftValid : ValidLock left)
    (_rightValid : ValidLock right) (h : canonicalEncode left = canonicalEncode right) :
    left = right :=
  map_injective canonicalPin_injective h

def portableTarget : String := "Portable"

abbrev LockKey := String × String

def keepPin (keys : List LockKey) (p : Pin) : Bool :=
  decide ((p.slot, p.target) ∈ keys)

def lockHasPin (lock : Lock) (key : LockKey) : Bool :=
  lock.any (fun p => decide (p.slot = key.1 ∧ p.target = key.2))

def resolveRequired (lock : Lock) (slot : String) (target : String) : Option LockKey :=
  if lockHasPin lock (slot, target) then
    some (slot, target)
  else if target ≠ portableTarget ∧ lockHasPin lock (slot, portableTarget) then
    some (slot, portableTarget)
  else
    none

def resolvedKeysOf (lock : Lock) (p : Pin) : List LockKey :=
  p.requires.flatMap (fun required =>
    match resolveRequired lock required p.target with
    | some key => [key]
    | none => [])

def step (lock : Lock) (keys : List LockKey) : List LockKey :=
  keys ++ (lock.filter (keepPin keys)).flatMap (fun p => resolvedKeysOf lock p)

def iterate (lock : Lock) : Nat → List LockKey → List LockKey
  | 0, keys => keys
  | n + 1, keys => iterate lock n (step lock keys)

def demandedSlots (lock : Lock) (root : LockKey) : List LockKey :=
  iterate lock (lock.length + 1) [root]

structure PinKey where
  slot : String
  target : String
  state : TargetState
  fetchDigest : String
  treeDigest : String
  prefixId : String
  requires : List String
  deriving DecidableEq, Repr

namespace Pin

def key (p : Pin) : PinKey :=
  ⟨p.slot, p.target, p.state, p.fetchDigest, p.treeDigest, p.prefixId, p.requires⟩

end Pin

abbrev NodeKey := List PinKey

def demandedPins (lock : Lock) (root : LockKey) : List Pin :=
  lock.filter (fun p => decide ((p.slot, p.target) ∈ demandedSlots lock root))

def nodeKey (lock : Lock) (root : LockKey) : NodeKey :=
  (demandedPins lock root).map Pin.key

def mutatePinOne (slot target : String) (change : Pin → Pin) (p : Pin) : Pin :=
  if p.slot = slot ∧ p.target = target then
    { change p with slot := p.slot, target := p.target }
  else p

def mutatePin (slot target : String) (change : Pin → Pin) (lock : Lock) : Lock :=
  lock.map (mutatePinOne slot target change)

def mutateProvenanceOne (slot target : String) (provenance : String) (p : Pin) : Pin :=
  if p.slot = slot ∧ p.target = target then
    { p with providerProvenance := provenance }
  else p

def mutateProvenance (lock : Lock) (slot target : String) (provenance : String) : Lock :=
  lock.map (mutateProvenanceOne slot target provenance)

private theorem mutatePinOne_slot (slot target : String) (change : Pin → Pin) (p : Pin) :
    (mutatePinOne slot target change p).slot = p.slot := by
  unfold mutatePinOne
  split <;> simp

private theorem mutatePinOne_target (slot target : String) (change : Pin → Pin) (p : Pin) :
    (mutatePinOne slot target change p).target = p.target := by
  unfold mutatePinOne
  split <;> simp

private theorem keepPin_mutatePinOne (slot target : String) (change : Pin → Pin)
    (keys : List LockKey) (p : Pin) :
    keepPin keys (mutatePinOne slot target change p) = keepPin keys p := by
  unfold keepPin
  rw [mutatePinOne_slot, mutatePinOne_target]

private theorem lockHasPin_mutatePin (lock : Lock) (slot target : String) (change : Pin → Pin)
    (key : LockKey) :
    lockHasPin (mutatePin slot target change lock) key = lockHasPin lock key := by
  unfold lockHasPin mutatePin
  induction lock with
  | nil => rfl
  | cons p rest ih =>
    have hsel := mutatePinOne_slot slot target change p
    have htgt := mutatePinOne_target slot target change p
    simp only [List.map, List.any_cons, hsel, htgt, ih]

private theorem resolvedKeysOf_mutatePin (lock : Lock) (slot target : String)
    (change : Pin → Pin) (p : Pin) :
    resolvedKeysOf (mutatePin slot target change lock) p = resolvedKeysOf lock p := by
  unfold resolvedKeysOf resolveRequired
  simp only [lockHasPin_mutatePin]

private theorem step_subset_self (lock : Lock) (keys : List LockKey) :
    ∀ key, key ∈ keys → key ∈ step lock keys := by
  intro key hkey
  unfold step
  exact List.mem_append.mpr (Or.inl hkey)

private theorem step_subset_iterate (lock : Lock) (keys : List LockKey) :
    ∀ (n : Nat) (key : LockKey), key ∈ step lock keys →
      key ∈ iterate lock (n + 1) keys := by
  intro n
  induction n generalizing keys with
  | zero =>
    intro key hkey
    exact hkey
  | succ n ih =>
    intro key hkey
    exact ih (step lock keys) key (step_subset_self lock (step lock keys) key hkey)

private theorem filter_mutatePin_eq (lock : Lock) (slot target : String) (change : Pin → Pin)
    (keys : List LockKey) (hOutside : (slot, target) ∉ keys) :
    (mutatePin slot target change lock).filter (keepPin keys) =
      lock.filter (keepPin keys) := by
  unfold mutatePin
  induction lock with
  | nil => rfl
  | cons p rest ih =>
    have hkeep := keepPin_mutatePinOne slot target change keys p
    cases hp : keepPin keys p with
    | false =>
      have hkeep' : keepPin keys (mutatePinOne slot target change p) = false := by
        rw [hkeep, hp]
      simp only [List.map, List.filter, hp, hkeep', ih]
    | true =>
      have hmem : (p.slot, p.target) ∈ keys := by
        unfold keepPin at hp
        exact of_decide_eq_true hp
      have hnot : ¬ (p.slot = slot ∧ p.target = target) := by
        intro hsame
        apply hOutside
        rw [← hsame.1, ← hsame.2]
        exact hmem
      have hsame : mutatePinOne slot target change p = p := by
        unfold mutatePinOne
        simp [hnot]
      simp only [List.map, List.filter, hp, hsame, ih]

private theorem step_mutatePin_eq (lock : Lock) (slot target : String) (change : Pin → Pin)
    (keys : List LockKey) (hOutside : (slot, target) ∉ keys) :
    step (mutatePin slot target change lock) keys = step lock keys := by
  unfold step
  rw [filter_mutatePin_eq lock slot target change keys hOutside]
  simp only [resolvedKeysOf_mutatePin]

private theorem iterate_mutatePin_eq (lock : Lock) (slot target : String) (change : Pin → Pin) :
    ∀ (n : Nat) (keys : List LockKey),
      (slot, target) ∉ iterate lock (n + 1) keys →
      iterate (mutatePin slot target change lock) (n + 1) keys =
        iterate lock (n + 1) keys := by
  intro n
  induction n with
  | zero =>
    intro keys hOutside
    have hNotKeys : (slot, target) ∉ keys := by
      intro hmem
      exact hOutside (step_subset_self lock keys (slot, target) hmem)
    exact step_mutatePin_eq lock slot target change keys hNotKeys
  | succ n ih =>
    intro keys hOutside
    have hNotStep : (slot, target) ∉ step lock keys := by
      intro hmem
      exact hOutside (step_subset_iterate lock keys (n + 1) (slot, target) hmem)
    have hNotKeys : (slot, target) ∉ keys := by
      intro hmem
      exact hNotStep (step_subset_self lock keys (slot, target) hmem)
    change iterate (mutatePin slot target change lock) (n + 1)
        (step (mutatePin slot target change lock) keys) =
      iterate lock (n + 1) (step lock keys)
    rw [step_mutatePin_eq lock slot target change keys hNotKeys]
    exact ih (step lock keys) hOutside

-- Changing a pin outside a consumer's demanded closure cannot change the
-- closure or the key of its demanded pins.
theorem select_noninterference (lock : Lock) (root : LockKey) (slot target : String)
    (change : Pin → Pin) (hOutside : (slot, target) ∉ demandedSlots lock root) :
    nodeKey (mutatePin slot target change lock) root = nodeKey lock root := by
  unfold demandedSlots at hOutside
  unfold nodeKey demandedPins demandedSlots
  have hlen : (mutatePin slot target change lock).length = lock.length := by
    simp [mutatePin]
  rw [hlen]
  have hiter : iterate (mutatePin slot target change lock) (lock.length + 1) [root] =
      iterate lock (lock.length + 1) [root] :=
    iterate_mutatePin_eq lock slot target change lock.length [root] hOutside
  rw [hiter]
  change List.map Pin.key
      (List.filter (keepPin (iterate lock (lock.length + 1) [root]))
        (mutatePin slot target change lock)) =
    List.map Pin.key
      (List.filter (keepPin (iterate lock (lock.length + 1) [root])) lock)
  rw [filter_mutatePin_eq lock slot target change
    (iterate lock (lock.length + 1) [root]) hOutside]

private theorem mutateProvenanceOne_slot (slot target : String) (provenance : String) (p : Pin) :
    (mutateProvenanceOne slot target provenance p).slot = p.slot := by
  unfold mutateProvenanceOne
  split <;> simp

private theorem mutateProvenanceOne_target (slot target : String) (provenance : String)
    (p : Pin) :
    (mutateProvenanceOne slot target provenance p).target = p.target := by
  unfold mutateProvenanceOne
  split <;> simp

private theorem mutateProvenanceOne_requires (slot target : String) (provenance : String)
    (p : Pin) :
    (mutateProvenanceOne slot target provenance p).requires = p.requires := by
  unfold mutateProvenanceOne
  split <;> simp

private theorem keepPin_mutateProvenanceOne (slot target : String) (provenance : String)
    (keys : List LockKey) (p : Pin) :
    keepPin keys (mutateProvenanceOne slot target provenance p) = keepPin keys p := by
  unfold keepPin
  rw [mutateProvenanceOne_slot, mutateProvenanceOne_target]

private theorem lockHasPin_mutateProvenance (lock : Lock) (slot target : String)
    (provenance : String) (key : LockKey) :
    lockHasPin (lock.map (mutateProvenanceOne slot target provenance)) key =
      lockHasPin lock key := by
  unfold lockHasPin
  induction lock with
  | nil => rfl
  | cons p rest ih =>
    have hsel := mutateProvenanceOne_slot slot target provenance p
    have htgt := mutateProvenanceOne_target slot target provenance p
    simp only [List.map, List.any_cons, hsel, htgt, ih]

private theorem filter_map_keep (f : Pin → Pin) (keys : List LockKey)
    (hf : ∀ p, keepPin keys (f p) = keepPin keys p) (lock : Lock) :
    (lock.map f).filter (keepPin keys) = (lock.filter (keepPin keys)).map f := by
  induction lock with
  | nil => rfl
  | cons p rest ih =>
    cases hp : keepPin keys p with
    | false =>
      have hf' : keepPin keys (f p) = false := by rw [hf p, hp]
      simp only [List.map, List.filter, hp, hf', ih]
    | true =>
      have hf' : keepPin keys (f p) = true := by rw [hf p, hp]
      simp only [List.map, List.filter, hp, hf', ih]

private theorem resolvedKeysOf_mutateProvenanceOne (lock : Lock) (slot target : String)
    (provenance : String) (p : Pin) :
    resolvedKeysOf (lock.map (mutateProvenanceOne slot target provenance))
        (mutateProvenanceOne slot target provenance p) =
      resolvedKeysOf lock p := by
  unfold resolvedKeysOf resolveRequired
  have ht := mutateProvenanceOne_target slot target provenance p
  have hr := mutateProvenanceOne_requires slot target provenance p
  simp only [ht, hr, lockHasPin_mutateProvenance]

private theorem step_mutateProvenance_eq (lock : Lock) (slot target : String)
    (provenance : String) (keys : List LockKey) :
    step (mutateProvenance lock slot target provenance) keys = step lock keys := by
  unfold step mutateProvenance
  have hf : ∀ p, keepPin keys (mutateProvenanceOne slot target provenance p) =
      keepPin keys p :=
    fun p => keepPin_mutateProvenanceOne slot target provenance keys p
  rw [filter_map_keep (mutateProvenanceOne slot target provenance) keys hf lock]
  have hmap : ∀ items : List Pin,
      (items.map (mutateProvenanceOne slot target provenance)).flatMap
          (fun p => resolvedKeysOf (lock.map (mutateProvenanceOne slot target provenance)) p) =
        items.flatMap (fun p => resolvedKeysOf lock p) := by
    intro items
    induction items with
    | nil => rfl
    | cons p rest ih =>
      simp only [List.flatMap_cons, List.map_cons, resolvedKeysOf_mutateProvenanceOne, ih]
  exact congrArg (fun tail => keys ++ tail) (hmap (lock.filter (keepPin keys)))

private theorem iterate_mutateProvenance_eq (lock : Lock) (slot target : String)
    (provenance : String) :
    ∀ (n : Nat) (keys : List LockKey),
      iterate (mutateProvenance lock slot target provenance) n keys =
        iterate lock n keys := by
  intro n
  induction n with
  | zero => intro keys; rfl
  | succ n ih =>
    intro keys
    simp only [iterate, step_mutateProvenance_eq]
    exact ih (step lock keys)

private theorem pinKey_mutateProvenanceOne (slot target : String) (provenance : String)
    (p : Pin) :
    Pin.key (mutateProvenanceOne slot target provenance p) = Pin.key p := by
  unfold mutateProvenanceOne Pin.key
  split <;> simp

private theorem map_pinKey_mutateProvenanceOne (slot target : String) (provenance : String)
    (lock : Lock) :
    (lock.map (mutateProvenanceOne slot target provenance)).map Pin.key =
      lock.map Pin.key := by
  induction lock with
  | nil => rfl
  | cons p rest ih =>
    simp only [List.map, pinKey_mutateProvenanceOne, ih]

private theorem key_map_mutateProvenance (lock : Lock) (slot target : String)
    (provenance : String) (keys : List LockKey) :
    ((mutateProvenance lock slot target provenance).filter (keepPin keys)).map Pin.key =
      (lock.filter (keepPin keys)).map Pin.key := by
  unfold mutateProvenance
  have hf : ∀ p, keepPin keys (mutateProvenanceOne slot target provenance p) =
      keepPin keys p :=
    fun p => keepPin_mutateProvenanceOne slot target provenance keys p
  rw [filter_map_keep (mutateProvenanceOne slot target provenance) keys hf lock]
  exact map_pinKey_mutateProvenanceOne slot target provenance (lock.filter (keepPin keys))

-- Provider provenance is excluded from `PinKey`, so changing it leaves every
-- consumer node key unchanged.
theorem provider_irrelevant (lock : Lock) (slot target : String) (provenance : String)
    (root : LockKey) :
    nodeKey (mutateProvenance lock slot target provenance) root = nodeKey lock root := by
  unfold nodeKey demandedPins demandedSlots
  have hlen : (mutateProvenance lock slot target provenance).length = lock.length := by
    simp [mutateProvenance]
  rw [hlen]
  have hiter := iterate_mutateProvenance_eq lock slot target provenance (lock.length + 1) [root]
  rw [hiter]
  exact key_map_mutateProvenance lock slot target provenance
    (iterate lock (lock.length + 1) [root])

def targetAllowed (supported : List String) (target : String) : Bool :=
  decide (target ∈ supported)

def checkLockTargets (supported : List String) (lock : Lock) : Bool :=
  lock.all (fun p => targetAllowed supported p.target)

-- A requirement resolves to the exact target when one exists, otherwise to a
-- `Portable` pin. A usable consumer cannot require an `Unsupported` provider.
def edgeResolved (lock : Lock) (consumer : Pin) (requiredSlot : String) : Bool :=
  lock.any (fun p =>
    decide (
      p.slot = requiredSlot ∧
        (p.target = consumer.target ∨
          (p.target = portableTarget ∧
            lock.any (fun other =>
              decide (other.slot = requiredSlot ∧ other.target = consumer.target)) = false)) ∧
        (consumer.state = TargetState.Unsupported ∨
          p.state ≠ TargetState.Unsupported)
    ))

def pinValid (lock : Lock) (p : Pin) : Bool :=
  p.requires.all (edgeResolved lock p)

def checkLock (root : LockKey) (lock : Lock) : Bool :=
  (demandedPins lock root).all (pinValid lock)

def pinsAgree (workspacePin devicePin : Pin) : Bool :=
  decide (
    workspacePin.state = devicePin.state ∧
      workspacePin.fetchDigest = devicePin.fetchDigest ∧
      workspacePin.treeDigest = devicePin.treeDigest ∧
      workspacePin.prefixId = devicePin.prefixId ∧
      workspacePin.requires = devicePin.requires
  )

def effectivePin (lock : Lock) (slot target : String) : Option Pin :=
  match List.find? (fun p => decide (p.slot = slot ∧ p.target = target)) lock with
  | some p => some p
  | none =>
    if target ≠ portableTarget then
      List.find? (fun p => decide (p.slot = slot ∧ p.target = portableTarget)) lock
    else none

def agreementTargets (workspaceLock deviceLock : Lock) : List String :=
  workspaceLock.map (fun p => p.target) ++ deviceLock.map (fun p => p.target) ++
    [portableTarget]

def checkLockAgreement (allowedOverrides : List String)
    (workspaceLock deviceLock : Lock) : Bool :=
  workspaceLock.all (fun workspacePin =>
    if workspacePin.slot ∈ allowedOverrides then true
    else
      (agreementTargets workspaceLock deviceLock).all (fun target =>
        match effectivePin workspaceLock workspacePin.slot target,
              effectivePin deviceLock workspacePin.slot target with
        | some workspaceEffective, some deviceEffective =>
          pinsAgree workspaceEffective deviceEffective
        | _, _ => true))

-- A lock that passes `checkLock` resolves every demanded `requires` edge to a
-- pin in the lock with the required slot and a compatible target.
theorem check_sound (root : LockKey) (lock : Lock) (h : checkLock root lock = true) :
    ∀ (p : Pin) (requiredSlot : String), p ∈ lock →
      (p.slot, p.target) ∈ demandedSlots lock root → requiredSlot ∈ p.requires →
      ∃ q ∈ lock, q.slot = requiredSlot ∧ (q.target = p.target ∨ q.target = portableTarget) := by
  intro p requiredSlot hMem hSlot hReq
  unfold checkLock at h
  have hpInDemanded : p ∈ demandedPins lock root := by
    unfold demandedPins
    exact List.mem_filter.mpr ⟨hMem, by rw [decide_eq_true_eq]; exact hSlot⟩
  have hpValid : pinValid lock p = true := (List.all_eq_true.mp h) p hpInDemanded
  unfold pinValid at hpValid
  have hEdge : edgeResolved lock p requiredSlot = true :=
    (List.all_eq_true.mp hpValid) requiredSlot hReq
  unfold edgeResolved at hEdge
  obtain ⟨q, hqMem, hqMatch⟩ := List.any_eq_true.mp hEdge
  rw [decide_eq_true_eq] at hqMatch
  obtain ⟨hslot, hrest⟩ := hqMatch
  obtain ⟨htarget, _hstate⟩ := hrest
  refine ⟨q, hqMem, hslot, ?_⟩
  rcases htarget with hsame | ⟨hportable, _exactMissing⟩
  · exact Or.inl hsame
  · exact Or.inr hportable

theorem checkLockTargets_allowed {supported : List String} {lock : Lock}
    (h : checkLockTargets supported lock = true) {p : Pin} (hp : p ∈ lock) :
    p.target ∈ supported := by
  unfold checkLockTargets at h
  have hpAll := List.all_eq_true.mp h p hp
  unfold targetAllowed at hpAll
  exact of_decide_eq_true hpAll

-- The lock theorems depend only on Lean's standard axioms.
/-- info: 'Isomer.Lock.canonical_unique' depends on axioms: [propext] -/
#guard_msgs in
#print axioms canonical_unique
/-- info: 'Isomer.Lock.select_noninterference' depends on axioms: [propext, Classical.choice, Quot.sound] -/
#guard_msgs in
#print axioms select_noninterference
/-- info: 'Isomer.Lock.provider_irrelevant' depends on axioms: [propext, Classical.choice, Quot.sound] -/
#guard_msgs in
#print axioms provider_irrelevant
/-- info: 'Isomer.Lock.check_sound' depends on axioms: [propext, Classical.choice, Quot.sound] -/
#guard_msgs in
#print axioms check_sound

end Lock
end Isomer
