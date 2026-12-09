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

variable {R : Type} [DecidableEq R] {W V : Type} (F : Frontier R)

/-! ## Effectful pulls -/

/-- The pulls in a run that ran user code: pulls of sources pending at the
time. -/
def effPulls (O : Oracle R W) : Strat (Act R) (Ans R) V → Cfg R W → List R
  | .stop _, _ => []
  | .ask a k, c =>
    (match a with
     | .pull i => if c.pending i then [i] else []
     | _ => []) ++
    effPulls O (k (sem F O a c).1) (sem F O a c).2.1

/-- The pull actions of a run, effectful or not. -/
def isPull : Act R → Bool
  | .pull _ => true
  | _ => false

/-! ## Adversarial observability -/

/-- Under the token family, a pull of a pending source `i` emits exactly
`enter i`, and a pull of a settled source emits nothing. Distinct sources have
distinct tokens. This is the adversary's instrument, not a property of every
program. -/
theorem token_pull (ans : R → Res) (i : R) (c : Cfg R W) :
    (sem F (tokenOracle ans) (.pull i) c).2.2 = (if c.pending i then [.enter i] else []) := by
  simp only [sem, tokenOracle]; split <;> rfl

omit [DecidableEq R] in
theorem enter_inj {i j : R} : (Tok.enter i : Tok R) = .enter j ↔ i = j :=
  ⟨Tok.enter.inj, fun h => h ▸ rfl⟩

/-- Under the token family, the observable trace of any run is the sequence of
its effectful pulls. -/
theorem obs_token (ans : R → Res) (σ : Strat (Act R) (Ans R) V) (c : Cfg R W) :
    ((sys F (tokenOracle ans)).run σ c).obs = (effPulls F (tokenOracle ans) σ c).map .enter := by
  induction σ generalizing c with
  | stop v => rfl
  | ask a k ih =>
    simp only [ProbeSys.run, effPulls, List.map_append]
    rw [ih]
    congr 1
    cases a with
    | pull i =>
      show (sem F (tokenOracle ans) (.pull i) c).2.2 = _
      rw [token_pull]
      show _ = List.map Tok.enter (if c.pending i then [i] else [])
      split <;> rfl
    | _ => simp [sem]

/-- The token and the silent oracle give the same answers and the same
configurations; only the traces differ. -/
theorem sem_token_silent (ans : R → Res) (a : Act R) (c : Cfg R W) :
    (sem F (tokenOracle ans) a c).1 = (sem F (silentOracle ans) a c).1 ∧
    (sem F (tokenOracle ans) a c).2.1 = (sem F (silentOracle ans) a c).2.1 := by
  cases a <;> simp only [sem, tokenOracle, silentOracle] <;> (try split) <;> simp

theorem effPulls_token_silent (ans : R → Res) (σ : Strat (Act R) (Ans R) V) (c : Cfg R W) :
    effPulls F (tokenOracle ans) σ c = effPulls F (silentOracle ans) σ c := by
  induction σ generalizing c with
  | stop v => rfl
  | ask a k ih =>
    obtain ⟨h₁, h₂⟩ := sem_token_silent F ans a c
    simp only [effPulls]
    rw [h₁, h₂, ih]

/-! ## The D1 spine -/

/-- D1's effectful spine over a suffix of the read order under the answers
`ans`: the pending sources in order, up to the first that does not answer
`unchanged`, and not past a settled source that changed. -/
def spineL (c : Cfg R W) (ans : R → Res) : List R → List R
  | [] => []
  | e :: l =>
    if c.pending e then e :: (if ans e = .unchanged then spineL c ans l else [])
    else if c.x e then [] else spineL c ans l

def spine (c : Cfg R W) (ans : R → Res) : List R := spineL c ans F.order

theorem ref_effPulls (ans : R → Res) (c : Cfg R W) :
    ∀ (l : List R) (c' : Cfg R W), l.Nodup →
      (∀ j ∈ l, c'.pending j = c.pending j ∧ c'.x j = c.x j) →
      effPulls F (tokenOracle ans) (walkL l) c' = spineL c ans l := by
  intro l
  induction l with
  | nil => intro c' _ _; rfl
  | cons e l ih =>
    intro c' hnd hag
    obtain ⟨hp, hx⟩ := hag e (List.mem_cons_self ..)
    have hel : e ∉ l := (List.nodup_cons.1 hnd).1
    have hag' : ∀ c'' : Cfg R W, (∀ j ∈ l, c''.pending j = c'.pending j ∧ c''.x j = c'.x j) →
        ∀ j ∈ l, c''.pending j = c.pending j ∧ c''.x j = c.x j := by
      intro c'' h j hj
      obtain ⟨a, b⟩ := h j hj
      obtain ⟨a', b'⟩ := hag j (List.mem_cons_of_mem _ hj)
      exact ⟨a.trans a', b.trans b'⟩
    have hsettle : ∀ r, ∀ j ∈ l,
        (settle e r (settled e c')).pending j = c'.pending j ∧
        (settle e r (settled e c')).x j = c'.x j := by
      intro r j hj
      have hne : j ≠ e := fun h => hel (h ▸ hj)
      cases r <;> simp [settle, settled, upd, hne]
    have ih' := fun c'' => ih c'' (List.nodup_cons.1 hnd).2
    simp only [walkL, spineL]
    cases hpc : c.pending e
    · cases hxc : c.x e
      · simp only [effPulls, sem, hp, hpc, hx, hxc, Bool.false_eq_true, ↓reduceIte,
          List.nil_append]
        exact ih' c' (hag' c' fun _ _ => ⟨rfl, rfl⟩)
      · simp [effPulls, sem, hp, hpc, hx, hxc]
    · simp only [effPulls, sem, hp, hpc, ↓reduceIte, tokenOracle, List.nil_append,
        List.singleton_append]
      congr 1
      cases ha : ans e
      · simp only [↓reduceIte]
        exact ih' _ (hag' _ (hsettle .unchanged))
      · simp [effPulls]
      · simp [effPulls]

theorem ref_spine (ans : R → Res) (c : Cfg R W) :
    effPulls F (tokenOracle ans) (ref F) c = spine F c ans :=
  ref_effPulls F ans c F.order c F.nodup fun _ _ => ⟨rfl, rfl⟩

/-! ## L-T2.8 -/

omit [DecidableEq R] in
theorem map_enter_inj {l₁ l₂ : List R} (h : l₁.map Tok.enter = l₂.map Tok.enter) :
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
theorem t2_8 (γ : Cfg R W → Prop) (σ : Strat (Act R) (Ans R) Verdict)
    (hσ : ∀ ans, (sys F (tokenOracle ans)).Correct (task F (tokenOracle ans)) γ σ)
    (ans : R → Res) (c : Cfg R W) (hc : γ c) :
    effPulls F (tokenOracle ans) σ c = spine F c ans := by
  have h := (hσ ans c hc).1
  rw [obs_token, show (task F (tokenOracle ans) : (sys F (tokenOracle (W := W) ans)).Task Verdict).ref
    = ref F from rfl, obs_token, ref_spine] at h
  exact map_enter_inj h

/-- L-T2.8 on silent programs: the same holds where no callback emits
anything, because the strategy sees only answers. -/
theorem t2_8_silent (γ : Cfg R W → Prop) (σ : Strat (Act R) (Ans R) Verdict)
    (hσ : ∀ ans, (sys F (tokenOracle ans)).Correct (task F (tokenOracle ans)) γ σ)
    (ans : R → Res) (c : Cfg R W) (hc : γ c) :
    effPulls F (silentOracle ans) σ c = spine F c ans := by
  rw [← effPulls_token_silent]; exact t2_8 F γ σ hσ ans c hc

/-! ## The literal form is false: a harmless duplicate pull -/

/-- `σ_ref` with a second pull of every source it pulled and found unchanged. -/
def walkDup : List R → Strat (Act R) (Ans R) Verdict
  | [] => .stop .cutoff
  | e :: l =>
    .ask (.probe e) fun a =>
      match a with
      | .st .pending =>
        .ask (.pull e) fun r =>
          match r with
          | .res .changed => .stop .exec
          | .res .threw => .stop .threw
          | _ => .ask (.pull e) fun _ => walkDup l
      | .st (.settled true) => .stop .exec
      | _ => walkDup l

theorem walkDup_eq (O : Oracle R W) (hO : Settles O) :
    ∀ (l : List R) (c : Cfg R W),
      ((sys F O).run (walkDup l) c).dec = ((sys F O).run (walkL l) c).dec ∧
      ((sys F O).run (walkDup l) c).obs = ((sys F O).run (walkL l) c).obs ∧
      ((sys F O).run (walkDup l) c).fin = ((sys F O).run (walkL l) c).fin := by
  intro l
  induction l with
  | nil => intro c; exact ⟨rfl, rfl, rfl⟩
  | cons e l ih =>
    intro c
    simp only [walkDup, walkL]
    cases hpc : c.pending e
    · cases hxc : c.x e
      · simp only [ProbeSys.run, sem, hpc, hxc, Bool.false_eq_true, ↓reduceIte, List.nil_append]
        exact ih c
      · simp [ProbeSys.run, sem, hpc, hxc]
    · rcases hO' : O.run e c with ⟨r, c', τ, m⟩
      cases r
      · -- unchanged: the second pull is of a settled source
        let c₁ : Cfg R W :=
          { settle e Res.unchanged c' with
            mark := fun j => c.mark j || m.contains j
            elist := c.elist ++ newOf c.mark m }
        have hset : c₁.pending e = false := by
          have := hO e c; rw [hO'] at this; simpa [c₁, settle] using this
        have := ih c₁
        simp only [ProbeSys.run, sem, hpc, hO', ↓reduceIte,
          List.nil_append] at this ⊢
        simp only [show (settle e Res.unchanged c').pending e = false from hset,
          Bool.false_eq_true, ↓reduceIte, List.nil_append]
        exact ⟨this.1, by rw [this.2.1], this.2.2⟩
      · simp [ProbeSys.run, sem, hpc, hO']
      · simp [ProbeSys.run, sem, hpc, hO']

/-- The duplicate-pull strategy is correct for every oracle that settles the
sources it runs (the token family among them), and every `γ`. -/
theorem dup_correct (O : Oracle R W) (hO : Settles O) (γ : Cfg R W → Prop) :
    (sys F O).Correct (task F O) γ (walkDup F.order) := by
  intro c _
  obtain ⟨h₁, h₂, h₃⟩ := walkDup_eq F O hO F.order c
  exact ⟨h₂, h₁, by rw [h₃]; rfl, trivial⟩

/-- One relation. -/
def F₁ : Frontier Unit := ⟨[()], by simp⟩

/-- … and its pulls are not `σ_ref`'s: with one pending relation that answers
`unchanged`, `σ_ref` pulls once and the duplicate strategy twice. -/
theorem dup_pulls_ne :
    let O : Oracle Unit Unit := tokenOracle fun _ => .unchanged
    let c : Cfg Unit Unit := ⟨fun _ => true, fun _ => false, fun _ => false, [], ()⟩
    ((sys F₁ O).run (walkDup F₁.order) c).acts.filter isPull ≠
      ((sys F₁ O).run (ref F₁) c).acts.filter isPull := by
  intro O c
  have e₁ : ((sys F₁ O).run (walkDup F₁.order) c).acts.filter isPull = [.pull (), .pull ()] := by
    simp [F₁, walkDup, ProbeSys.run, sem, c, O, tokenOracle, settle, settled, upd, isPull]
  have e₂ : ((sys F₁ O).run (ref F₁) c).acts.filter isPull = [.pull ()] := by
    simp [F₁, ref, walkL, ProbeSys.run, sem, c, O, tokenOracle, settle, settled, isPull]
  rw [e₁, e₂]; simp

end QuantEvidence.R2b
