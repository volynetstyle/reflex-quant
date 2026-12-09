import QuantEvidence.R2b.Model

/-!
# R2b: adversarial observability and L-T2.8 (order necessity)

Spec §3.8 (L-ord-1), §9.4.

The literal form "every correct strategy makes exactly `σ_ref`'s pulls" is
false: a second pull of a source the strategy has already pulled is a pull of
a settled source, which runs nothing. `dup_correct` and `dup_pulls_ne` prove
that. What is necessary is the sequence of *effectful* pulls, the pulls of
pending sources: it must be D1's spine, in order, with no pending source
skipped (`t2_8`). And it must be so even on programs whose callbacks are
silent (`t2_8_silent`): the strategy sees only answers, and cannot tell those
programs from ones whose callbacks announce themselves.
-/

namespace QuantEvidence.R2b

variable {d : Nat} {W V : Type}

/-! ## Effectful pulls -/

/-- The pulls in a run that ran user code: pulls of sources pending at the
time. -/
def effPulls (O : Oracle d W) : Strat (Act d) Ans V → Cfg d W → List (Fin d)
  | .stop _, _ => []
  | .ask a k, c =>
    (match a with
     | .pull i => if c.pending i then [i] else []
     | _ => []) ++
    effPulls O (k (sem O a c).1) (sem O a c).2.1

/-- The pull actions of a run, effectful or not. -/
def isPull : Act d → Bool
  | .pull _ => true
  | _ => false

/-! ## Adversarial observability -/

/-- Under the token family, a pull of a pending source `i` emits exactly
`enter i`, and a pull of a settled source emits nothing. Distinct sources have
distinct tokens. This is the adversary's instrument, not a property of every
program. -/
theorem token_pull (ans : Fin d → Res) (i : Fin d) (c : Cfg d W) :
    (sem (tokenOracle ans) (.pull i) c).2.2 = (if c.pending i then [.enter i] else []) := by
  simp only [sem, tokenOracle]; split <;> rfl

theorem enter_inj {i j : Fin d} : (Tok.enter i : Tok d) = .enter j ↔ i = j :=
  ⟨Tok.enter.inj, fun h => h ▸ rfl⟩

/-- Under the token family, the observable trace of any run is the sequence of
its effectful pulls. -/
theorem obs_token (ans : Fin d → Res) (σ : Strat (Act d) Ans V) (c : Cfg d W) :
    ((sys (tokenOracle ans)).run σ c).obs = (effPulls (tokenOracle ans) σ c).map .enter := by
  induction σ generalizing c with
  | stop v => rfl
  | ask a k ih =>
    simp only [ProbeSys.run, effPulls, List.map_append]
    rw [ih]
    congr 1
    cases a with
    | probe i => simp [sem]
    | readMark i => simp [sem]
    | member k => simp [sem]
    | pull i =>
      show (sem (tokenOracle ans) (.pull i) c).2.2 = _
      rw [token_pull]
      show _ = List.map Tok.enter (if c.pending i then [i] else [])
      split <;> rfl

/-- The token and the silent oracle give the same answers and the same
configurations; only the traces differ. -/
theorem sem_token_silent (ans : Fin d → Res) (a : Act d) (c : Cfg d W) :
    (sem (tokenOracle ans) a c).1 = (sem (silentOracle ans) a c).1 ∧
    (sem (tokenOracle ans) a c).2.1 = (sem (silentOracle ans) a c).2.1 := by
  cases a <;> simp only [sem, tokenOracle, silentOracle] <;> (try split) <;> simp

theorem effPulls_token_silent (ans : Fin d → Res) (σ : Strat (Act d) Ans V) (c : Cfg d W) :
    effPulls (tokenOracle ans) σ c = effPulls (silentOracle ans) σ c := by
  induction σ generalizing c with
  | stop v => rfl
  | ask a k ih =>
    obtain ⟨h₁, h₂⟩ := sem_token_silent ans a c
    simp only [effPulls]
    rw [h₁, h₂, ih]

/-! ## The D1 spine -/

/-- D1's effectful spine from position `i` under the answers `ans`: the
pending sources in read order, up to the first that does not answer
`unchanged`, and not past a settled source that changed. -/
def spineFrom (c : Cfg d W) (ans : Fin d → Res) (i : Nat) : List (Fin d) :=
  if h : i < d then
    if c.pending ⟨i, h⟩ then
      ⟨i, h⟩ :: (if ans ⟨i, h⟩ = .unchanged then spineFrom c ans (i + 1) else [])
    else if c.x ⟨i, h⟩ then [] else spineFrom c ans (i + 1)
  else []
termination_by d - i

def spine (c : Cfg d W) (ans : Fin d → Res) : List (Fin d) := spineFrom c ans 0

theorem ref_effPulls (ans : Fin d → Res) (c : Cfg d W) :
    ∀ n i (c' : Cfg d W), d - i = n →
      (∀ j : Fin d, i ≤ j.val → c'.pending j = c.pending j ∧ c'.x j = c.x j) →
      effPulls (tokenOracle ans) (walkFrom i) c' = spineFrom c ans i := by
  intro n
  induction n with
  | zero =>
    intro i c' hn _
    rw [walkFrom, spineFrom]
    simp [show ¬ i < d by omega, effPulls]
  | succ n ih =>
    intro i c' hn hag
    have hi : i < d := by omega
    obtain ⟨hp, hx⟩ := hag ⟨i, hi⟩ (Nat.le_refl _)
    rw [walkFrom, spineFrom]
    simp only [hi, ↓reduceDIte]
    have hag' : ∀ c'' : Cfg d W, (∀ j : Fin d, i + 1 ≤ j.val →
        c''.pending j = c'.pending j ∧ c''.x j = c'.x j) →
        ∀ j : Fin d, i + 1 ≤ j.val → c''.pending j = c.pending j ∧ c''.x j = c.x j := by
      intro c'' h j hj
      obtain ⟨a, b⟩ := h j hj
      obtain ⟨a', b'⟩ := hag j (by omega)
      exact ⟨a.trans a', b.trans b'⟩
    have hsettle : ∀ r, ∀ j : Fin d, i + 1 ≤ j.val →
        (settle ⟨i, hi⟩ r (settled ⟨i, hi⟩ c')).pending j = c'.pending j ∧
        (settle ⟨i, hi⟩ r (settled ⟨i, hi⟩ c')).x j = c'.x j := by
      intro r j hj
      have hne : j ≠ ⟨i, hi⟩ := fun h => by
        have := congrArg Fin.val h; simp only at this; omega
      cases r <;> simp [settle, settled, upd, hne]
    cases hpc : c.pending ⟨i, hi⟩
    · -- settled
      cases hxc : c.x ⟨i, hi⟩
      · simp only [effPulls, sem, hp, hpc, hx, hxc, Bool.false_eq_true, ↓reduceIte,
          List.nil_append]
        exact ih (i + 1) c' (by omega) (hag' c' fun _ _ => ⟨rfl, rfl⟩)
      · simp [effPulls, sem, hp, hpc, hx, hxc]
    · -- pending: probe, then pull
      simp only [effPulls, sem, hp, hpc, ↓reduceIte, tokenOracle, List.nil_append,
        List.singleton_append]
      congr 1
      cases ha : ans ⟨i, hi⟩
      · simp only [↓reduceIte]
        exact ih (i + 1) _ (by omega) (hag' _ (hsettle .unchanged))
      · simp [effPulls]
      · simp [effPulls]

theorem ref_spine (ans : Fin d → Res) (c : Cfg d W) :
    effPulls (tokenOracle ans) ref c = spine c ans :=
  ref_effPulls ans c _ 0 c rfl fun _ _ => ⟨rfl, rfl⟩

/-! ## L-T2.8 -/

theorem map_enter_inj {l₁ l₂ : List (Fin d)} (h : l₁.map Tok.enter = l₂.map Tok.enter) :
    l₁ = l₂ := by
  induction l₁ generalizing l₂ with
  | nil => cases l₂ <;> simp_all
  | cons a l ih =>
    cases l₂ with
    | nil => simp at h
    | cons b l' =>
      simp only [List.map_cons, List.cons.injEq, enter_inj] at h
      rw [h.1, ih h.2]

/-- L-T2.8 (order necessity). A strategy correct for every program of the
token family makes, on every configuration of `γ`, exactly D1's effectful
pulls: the pending sources in read order up to the first decisive one. It may
pull more often, but every further pull is of a settled source. -/
theorem t2_8 (γ : Cfg d W → Prop) (σ : Strat (Act d) Ans Verdict)
    (hσ : ∀ ans, (sys (tokenOracle ans)).Correct (task (tokenOracle ans)) γ σ)
    (ans : Fin d → Res) (c : Cfg d W) (hc : γ c) :
    effPulls (tokenOracle ans) σ c = spine c ans := by
  have h := (hσ ans c hc).1
  rw [obs_token, show (task (tokenOracle ans) : (sys (tokenOracle (W := W) ans)).Task Verdict).ref
    = ref from rfl, obs_token, ref_spine] at h
  exact map_enter_inj h

/-- L-T2.8 on silent programs: the same holds where no callback emits
anything, because the strategy sees only answers. -/
theorem t2_8_silent (γ : Cfg d W → Prop) (σ : Strat (Act d) Ans Verdict)
    (hσ : ∀ ans, (sys (tokenOracle ans)).Correct (task (tokenOracle ans)) γ σ)
    (ans : Fin d → Res) (c : Cfg d W) (hc : γ c) :
    effPulls (silentOracle ans) σ c = spine c ans := by
  rw [← effPulls_token_silent]; exact t2_8 γ σ hσ ans c hc

/-! ## The literal form is false: a harmless duplicate pull -/

/-- `σ_ref` with a second pull of every source it pulled and found unchanged. -/
def walkDup (i : Nat) : Strat (Act d) Ans Verdict :=
  if h : i < d then
    .ask (.probe ⟨i, h⟩) fun a =>
      match a with
      | .st .pending =>
        .ask (.pull ⟨i, h⟩) fun r =>
          match r with
          | .res .changed => .stop .exec
          | .res .threw => .stop .threw
          | _ => .ask (.pull ⟨i, h⟩) fun _ => walkDup (i + 1)
      | .st (.settled true) => .stop .exec
      | _ => walkDup (i + 1)
  else .stop .cutoff
termination_by d - i

theorem walkDup_eq (O : Oracle d W) (hO : Settles O) :
    ∀ n i (c : Cfg d W), d - i = n →
      ((sys O).run (walkDup i) c).dec = ((sys O).run (walkFrom i) c).dec ∧
      ((sys O).run (walkDup i) c).obs = ((sys O).run (walkFrom i) c).obs ∧
      ((sys O).run (walkDup i) c).fin = ((sys O).run (walkFrom i) c).fin := by
  intro n
  induction n with
  | zero =>
    intro i c hn
    rw [walkDup, walkFrom]
    simp [show ¬ i < d by omega]
  | succ n ih =>
    intro i c hn
    have hi : i < d := by omega
    rw [walkDup, walkFrom]
    simp only [hi, ↓reduceDIte]
    cases hpc : c.pending ⟨i, hi⟩
    · cases hxc : c.x ⟨i, hi⟩
      · simp only [ProbeSys.run, sem, hpc, hxc, Bool.false_eq_true, ↓reduceIte, List.nil_append]
        exact ih (i + 1) c (by omega)
      · simp [ProbeSys.run, sem, hpc, hxc]
    · rcases hO' : O.run ⟨i, hi⟩ c with ⟨r, c', τ, m⟩
      cases r
      · -- unchanged: the second pull is of a settled source
        let c₁ : Cfg d W :=
          { settle ⟨i, hi⟩ Res.unchanged c' with
            mark := fun j => c.mark j || m.contains j
            elist := c.elist ++ newOf c.mark m }
        have hset : c₁.pending ⟨i, hi⟩ = false := by
          have := hO ⟨i, hi⟩ c; rw [hO'] at this; simpa [c₁, settle] using this
        have := ih (i + 1) c₁ (by omega)
        simp only [ProbeSys.run, sem, hpc, hO', ↓reduceIte,
          List.nil_append] at this ⊢
        simp only [show (settle ⟨i, hi⟩ Res.unchanged c').pending ⟨i, hi⟩ = false from hset,
          Bool.false_eq_true, ↓reduceIte, List.nil_append]
        exact ⟨this.1, by rw [this.2.1], this.2.2⟩
      · simp [ProbeSys.run, sem, hpc, hO']
      · simp [ProbeSys.run, sem, hpc, hO']

/-- The duplicate-pull strategy is correct for every oracle that settles the
sources it runs (the token family among them), and every `γ`. -/
theorem dup_correct (O : Oracle d W) (hO : Settles O) (γ : Cfg d W → Prop) :
    (sys O).Correct (task O) γ (walkDup 0) := by
  intro c _
  obtain ⟨h₁, h₂, h₃⟩ := walkDup_eq O hO _ 0 c rfl
  exact ⟨h₂, h₁, by rw [h₃]; rfl, trivial⟩

/-- … and its pulls are not `σ_ref`'s: with one pending relation that answers
`unchanged`, `σ_ref` pulls once and the duplicate strategy twice. -/
theorem dup_pulls_ne :
    let O : Oracle 1 Unit := tokenOracle fun _ => .unchanged
    let c : Cfg 1 Unit := ⟨fun _ => true, fun _ => false, fun _ => false, [], ()⟩
    ((sys O).run (walkDup 0) c).acts.filter isPull ≠ ((sys O).run ref c).acts.filter isPull := by
  intro O c
  have e₁ : ((sys O).run (walkDup 0) c).acts.filter isPull = [.pull 0, .pull 0] := by
    rw [walkDup]; simp only [show 0 < 1 by omega, ↓reduceDIte]
    simp only [ProbeSys.run, sem, c, O, tokenOracle, ↓reduceIte, settle, upd]
    rw [walkDup]; simp [ProbeSys.run, isPull]
  have e₂ : ((sys O).run ref c).acts.filter isPull = [.pull 0] := by
    rw [ref, walkFrom]; simp only [show 0 < 1 by omega, ↓reduceDIte]
    simp only [ProbeSys.run, sem, c, O, tokenOracle, ↓reduceIte, settle, settled]
    rw [walkFrom]; simp [ProbeSys.run, isPull]
  rw [e₁, e₂]; simp

end QuantEvidence.R2b
