import QuantEvidence.N1
import QuantEvidence.R1.Invariant
import QuantEvidence.R1.T1

/-!
# R1: L-T1.0, L-T1.2 – L-T1.5

Spec §8, §13. Everything here is about all reachable or all partial histories
of `M_R1`, of any length. Closed-term facts about named histories are checked
by `decide`.
-/

set_option linter.unusedSimpArgs false

namespace QuantEvidence.R1

open Frame

/-! ## Base facts on every trace -/

theorem foldl_k0_s (x : List Ev) (k : K0) : (x.foldl k0Step k).s = x.foldl svalStep k.s := by
  induction x generalizing k with
  | nil => rfl
  | cons e x ih =>
    rw [List.foldl_cons, List.foldl_cons, ih]
    cases e with
    | stim a => cases a <;> rfl
    | _ => rfl

def lvStep (v : Nat) (e : Ev) : Nat := match e with | .exit r => r | _ => v

theorem foldl_k0_cval (x : List Ev) (k : K0) :
    (x.foldl k0Step k).cval = x.foldl lvStep k.cval := by
  induction x generalizing k with
  | nil => rfl
  | cons e x ih =>
    rw [List.foldl_cons, List.foldl_cons, ih]
    cases e with
    | stim a => cases a <;> rfl
    | _ => rfl

theorem πK₀_eq_fold (h : List Ev) : πK₀ h = h.foldl k0Step {} := by
  simpa [πK₀, full] using foldl_push_k {} h

theorem sval_eq_k0 (h : List Ev) : sval h = (πK₀ h).s := by
  rw [πK₀_eq_fold, foldl_k0_s]; rfl

theorem lastValue_eq_k0 (h : List Ev) : lastValue h = (πK₀ h).cval := by
  rw [πK₀_eq_fold, foldl_k0_cval]; rfl

theorem reach_partial {h : List Ev} (hr : frame.Reach () h) : frame.IsPartial () h :=
  ⟨h, hr, List.prefix_refl h⟩

theorem step_some (h : List Ev) (m : Mode) (a : Stim) : (step h m a).isSome = true := by
  rw [step_eq]; rfl

/-! ## L-T1.0: the state decision is observable -/

/-- L-T1.0. From any history and under any mode, the response to `demand`
enters the body exactly when `execNow` says `exec`. -/
theorem t1_0 (h : List Ev) (m : Mode) :
    ∃ w, step h m .demand = some w ∧ (execNow h = .exec ↔ Ev.enter ∈ w) := by
  refine ⟨_, step_eq h m .demand, ?_⟩
  unfold execNow stepOut
  cases owes h <;> cases m <;> simp [bodyTrace]

/-! ## L-T1.3: the one-bit residual -/

/-- The bit is maintainable over `K₀`: its update reads only the base before
the event, the bit and the event. -/
theorem t1_3_maintainable : frame.MaintainableOver () πK₀ ρBit bStep := by
  intro h e _
  simp [ρBit, πK₀, full_snoc, Full.push]

/-- `K₀` itself is maintained by `k0Step`. -/
theorem k0_maintainable (h : List Ev) (e : Ev) : πK₀ (h ++ [e]) = k0Step (πK₀ h) e := by
  simp [πK₀, full_snoc, Full.push]

/-- The phase invariant's central clause, on every partial history: in an
activation it says that `b` is "a change after the first read of the current
activation"; at quiescence it says that `b` is the obligation. -/
theorem t1_3_partial {t : List Ev} (hp : frame.IsPartial () t) :
    owes t = (!(πK₀ t).hasRun || ρBit t) := by
  rw [owes_eq_fold]; exact (partial_inv hp).owes

theorem t1_3_reach {t : List Ev} (hr : frame.Reach () t) :
    owes t = (!(πK₀ t).hasRun || ρBit t) :=
  t1_3_partial (reach_partial hr)

theorem foldl_push_kb (x : List Ev) (f g : Full) (hk : f.k = g.k) (hb : f.b = g.b) :
    (x.foldl Full.push f).k = (x.foldl Full.push g).k ∧
    (x.foldl Full.push f).b = (x.foldl Full.push g).b := by
  induction x generalizing f g with
  | nil => exact ⟨hk, hb⟩
  | cons e x ih =>
    apply ih
    · simp [Full.push, hk]
    · simp [Full.push, hk, hb]

theorem step_out {h w : List Ev} {m : Mode} {a : Stim} (hs : frame.step () h m a = some w) :
    w = stepOut (owes h) (sval h) (lastValue h) m a := by
  have := hs; simp only [frame] at this; rw [step_eq] at this
  exact (Option.some.inj this).symm

/-- L-T1.3. `(K₀, b)` is sufficient for `Q_exec`. -/
theorem t1_3_sufficient : frame.SufficientOver () execNow πK₀ ρBit := by
  intro h₁ h₂ r₁ r₂ heq
  obtain ⟨hk, hb⟩ := Prod.mk.inj heq
  let R : List Ev → List Ev → Prop := fun a b =>
    frame.Reach () a ∧ frame.Reach () b ∧ πK₀ a = πK₀ b ∧ ρBit a = ρBit b
  have hdet : ∀ {a b}, R a b →
      owes a = owes b ∧ sval a = sval b ∧ lastValue a = lastValue b := by
    rintro a b ⟨ra, rb, hk, hb⟩
    refine ⟨?_, ?_, ?_⟩
    · rw [t1_3_reach ra, t1_3_reach rb, hk, hb]
    · rw [sval_eq_k0, sval_eq_k0, hk]
    · rw [lastValue_eq_k0, lastValue_eq_k0, hk]
  have hc : frame.RightCong () R := by
    intro a b w₁ w₂ s e hR s₁ s₂
    obtain ⟨ra, rb, hk, hb⟩ := hR
    obtain ⟨ho, hv, hl⟩ := hdet ⟨ra, rb, hk, hb⟩
    have hw : w₁ = w₂ := by rw [step_out s₁, step_out s₂, ho, hv, hl]
    subst hw
    have := foldl_push_kb w₁ (full a) (full b) hk hb
    refine ⟨Reach.step ra s₁, Reach.step rb s₂, ?_, ?_⟩
    · simpa [πK₀, full, List.foldl_append] using this.1
    · simpa [ρBit, full, List.foldl_append] using this.2
  have hr : frame.RefinesNow () execNow R := by
    intro a b hR
    refine ⟨?_, fun s e => ?_⟩
    · unfold execNow; rw [(hdet hR).1]
    · show (step a e s).isSome = (step b e s).isSome
      rw [step_some, step_some]
  exact le_completedNerodeEq execNow hc hr ⟨r₁, r₂, hk, hb⟩

/-! ## L-T1.2: what the first-observation number needs from the base -/

/-- The update of the version residual: it reads `K₀.readNow` to place a
read, and `K₀.s` to judge a write. -/
def δVer (k : K0) (x : Nat × Nat) (e : Ev) : Nat × Nat :=
  (firstObsStep k.readNow x.2 x.1 e, verStep k x.2 e)

/-- L-T1.2 (a). Over `K₀`, the first-version residual is maintainable. -/
theorem t1_2_maintainable : frame.MaintainableOver () πK₀ ρVer δVer := by
  intro h e hp
  obtain ⟨hw, hok⟩ := placed_snoc_inv (partial_placed hp)
  have hi := placed_inv hw
  simp only [ρVer, πK₀, full_snoc, Full.push, δVer]
  cases e with
  | read v =>
    simp only [ok, πK₀] at hok
    have := hi.readNow
    rw [hok, Bool.true_and] at this
    simp [firstObsStep, this]
  | _ => rfl

/-- The response to `demand` under mode `A`, from `g₁ · write true`. -/
def Ta : List Ev :=
  g₁ ++ [.stim (.write true), .stim .demand, .enter, .read true, .write false, .read false,
         .exit 0, .value 0]

def Tb : List Ev := Ta ++ [.stim .demand, .enter, .read false, .read false, .exit 0, .value 0]

theorem reach_g₁ : frame.Reach () g₁ :=
  Reach.step (h := []) (a := Stim.demand) (e := (Mode.N : frame.Env ())) Reach.nil (by decide)

theorem reach_Ta : frame.Reach () Ta := by
  have r₁ : frame.Reach () (g₁ ++ [Ev.stim (.write true)]) :=
    Reach.step (a := Stim.write true) (e := (Mode.N : frame.Env ())) reach_g₁ (by decide)
  exact Reach.step (a := Stim.demand) (e := (Mode.A : frame.Env ()))
    (w := ([.stim .demand, .enter, .read true, .write false, .read false, .exit 0, .value 0] : List Ev))
    r₁ (by decide)

theorem reach_Tb : frame.Reach () Tb :=
  Reach.step (a := Stim.demand) (e := (Mode.N : frame.Env ())) reach_Ta (by decide)

/-- L-T1.2 (b). Over the base without the activation's reads, the
first-version residual is not maintainable. -/
theorem t1_2_noncongruent : frame.NonCongruentOver () πK₀NoReads ρVer := by
  refine ⟨g₁ ++ [.stim (.write true), .stim .demand, .enter, .read true, .write false],
          Ta ++ [.stim .demand, .enter], .read false, ?_, ?_, by decide, by decide, by decide⟩
  · exact ⟨Ta, reach_Ta, ⟨[.exit 0, .value 0], by decide⟩⟩
  · exact ⟨Tb, reach_Tb, ⟨[.read false, .exit 0, .value 0], by decide⟩⟩

theorem t1_2_not_maintainable : ¬ ∃ δ, frame.MaintainableOver () πK₀NoReads ρVer δ :=
  not_maintainableOver_of_nonCongruentOver frame () t1_2_noncongruent

/-! ## L-T1.4: quotients -/

/-- The value of `s` and the obligation after one stimulus. -/
def summ (ow v : Bool) (m : Mode) : Stim → Bool × Bool
  | .write v' => (v', ow || (v' != v))
  | .demand => if ow then ((if m = .N then v else !v), m == .A) else (v, false)

theorem refFold_reach {h : List Ev} (hr : frame.Reach () h) :
    refFold h = { es := (πK₀ h).hasRun, ar := (πK₀ h).hasRun, ow := owes h, sv := sval h } := by
  have hi := partial_inv (reach_partial hr)
  have hb := (reach_placed hr).2
  have hrf := refFold_eq h
  rcases hx : refFold h with ⟨es, ar, ow, sv⟩
  rw [hx] at hrf hi
  simp only [Ref.mk.injEq] at hrf
  obtain ⟨-, -, rfl, rfl⟩ := hrf
  have hes := hi.es; have harr := hi.ar_run; have harn := hi.ar_norun
  simp only [πK₀] at hb ⊢
  simp only at hes harr harn
  rw [hb] at harr
  subst hes
  cases hh : (full h).k.hasRun
  · rw [harn hh]
  · rw [harr hh]; simp

theorem summary {h w : List Ev} {m : Mode} {a : Stim} (hr : frame.Reach () h)
    (hs : frame.step () h m a = some w) :
    (sval (h ++ w), owes (h ++ w)) = summ (owes h) (sval h) m a := by
  have hw := step_out hs
  have ho := t1_3_reach hr
  rw [owes_eq_fold, sval_eq_fold, refFold, List.foldl_append, ← refFold, refFold_reach hr, hw]
  rw [ho]
  cases (πK₀ h).hasRun <;> cases ρBit h <;> cases sval h <;> cases m <;> cases a <;>
    simp [stepOut, bodyTrace, Ref.push, summ] <;> rename_i v <;> cases v <;> rfl

/-- The continuation that separates the value of `s`. -/
def cStar : frame.Cont () := [(.demand, (Mode.N : frame.Env ())), (.write false, (Mode.N : frame.Env ()))]

theorem Q_cStar {h : List Ev} (hr : frame.Reach () h) :
    frame.Q () execNow h cStar = some (if sval h then .exec else .cutoff) := by
  obtain ⟨w₁, s₁⟩ : ∃ w, frame.step () h Mode.N .demand = some w := ⟨_, step_eq h .N .demand⟩
  have r₁ : frame.Reach () (h ++ w₁) := Reach.step hr s₁
  obtain ⟨w₂, s₂⟩ : ∃ w, frame.step () (h ++ w₁) Mode.N (.write false) = some w :=
    ⟨_, step_eq (h ++ w₁) .N (.write false)⟩
  have e₁ := summary hr s₁
  have e₂ := summary r₁ s₂
  simp only [cStar]
  rw [Q_cons_some s₁, Q_cons_some s₂, Q_nil]
  simp only [summ, Prod.mk.injEq] at e₁ e₂
  unfold execNow
  rw [e₂.2]
  cases ho : owes h <;> rw [ho] at e₁ <;> simp at e₁ <;> rw [e₁.1, e₁.2] <;>
    cases sval h <;> rfl

/-- L-T1.4 (a). On reachable histories, `≈_{Q_exec}` is exactly equality of
`(s, owes)`. -/
theorem t1_4_global {h₁ h₂ : List Ev} (r₁ : frame.Reach () h₁) (r₂ : frame.Reach () h₂) :
    frame.CompletedNerodeEq () execNow h₁ h₂ ↔ (sval h₁, owes h₁) = (sval h₂, owes h₂) := by
  constructor
  · intro hn
    have h0 := hn []
    rw [Q_nil, Q_nil] at h0
    have hc := hn cStar
    rw [Q_cStar r₁, Q_cStar r₂] at hc
    simp only [execNow, Option.some.injEq] at h0 hc
    have ho : owes h₁ = owes h₂ := by
      cases a : owes h₁ <;> cases b : owes h₂ <;> simp_all
    have hv : sval h₁ = sval h₂ := by
      cases a : sval h₁ <;> cases b : sval h₂ <;> simp_all
    rw [ho, hv]
  · intro heq
    obtain ⟨hv, ho⟩ := Prod.mk.inj heq
    let R : List Ev → List Ev → Prop := fun a b =>
      frame.Reach () a ∧ frame.Reach () b ∧ sval a = sval b ∧ owes a = owes b
    have hc : frame.RightCong () R := by
      intro a b w₁ w₂ s e hR s₁ s₂
      obtain ⟨ra, rb, hv, ho⟩ := hR
      have e₁ := summary ra s₁
      have e₂ := summary rb s₂
      rw [hv, ho, ← e₂] at e₁
      obtain ⟨hv', ho'⟩ := Prod.mk.inj e₁
      exact ⟨Reach.step ra s₁, Reach.step rb s₂, hv', ho'⟩
    have hr : frame.RefinesNow () execNow R := by
      intro a b hR
      refine ⟨?_, fun s e => ?_⟩
      · unfold execNow; rw [hR.2.2.2]
      · show (step a e s).isSome = (step b e s).isSome
        rw [step_some, step_some]
    exact le_completedNerodeEq execNow hc hr ⟨r₁, r₂, hv, ho⟩

def w₁₁ : List Ev :=
  g₁ ++ [.stim (.write true), .stim .demand, .enter, .read true, .read true, .exit 0, .value 0]

theorem reach_w₁₁ : frame.Reach () w₁₁ := by
  have r₁ : frame.Reach () (g₁ ++ [Ev.stim (.write true)]) :=
    Reach.step (a := Stim.write true) (e := (Mode.N : frame.Env ())) reach_g₁ (by decide)
  exact Reach.step (a := Stim.demand) (e := (Mode.N : frame.Env ()))
    (w := ([.stim .demand, .enter, .read true, .read true, .exit 0, .value 0] : List Ev)) r₁ (by decide)

theorem reach_w₁ : frame.Reach () [Ev.stim (.write true)] :=
  Reach.step (h := []) (a := Stim.write true) (e := (Mode.N : frame.Env ())) Reach.nil (by decide)

/-- L-T1.4 (a), the classes are four: every value of `(s, owes)` is reached. -/
theorem t1_4_four : ∀ p : Bool × Bool, ∃ h, frame.Reach () h ∧ (sval h, owes h) = p := by
  rintro ⟨v, o⟩
  cases v <;> cases o
  · exact ⟨g₁, reach_g₁, by decide⟩
  · exact ⟨[], Reach.nil, by decide⟩
  · exact ⟨w₁₁, reach_w₁₁, by decide⟩
  · exact ⟨[.stim (.write true)], reach_w₁, by decide⟩

/-- L-T1.4 (b). For a fixed `K₀`, the residual quotient is the bit when `c`
has run, and a single class when it has not. -/
theorem t1_4_residual {h₁ h₂ : List Ev} (r₁ : frame.Reach () h₁) (r₂ : frame.Reach () h₂)
    (hk : πK₀ h₁ = πK₀ h₂) :
    frame.CompletedNerodeEq () execNow h₁ h₂ ↔ ((πK₀ h₁).hasRun = true → ρBit h₁ = ρBit h₂) := by
  rw [t1_4_global r₁ r₂, t1_3_reach r₁, t1_3_reach r₂, sval_eq_k0, sval_eq_k0, hk]
  cases (πK₀ h₂).hasRun <;> cases ρBit h₁ <;> cases ρBit h₂ <;> simp

/-- Both residual classes are realized at one `K₀` value (with `hasRun`). -/
theorem t1_4_two :
    πK₀ H₁ = πK₀ H₂ ∧ (πK₀ H₁).hasRun = true ∧ ρBit H₁ ≠ ρBit H₂ := by decide

/-! ## L-T1.5: versions strictly refine the bit -/

/-- L-T1.5. On every partial history, equal `K₀` and equal version residual
force an equal bit. `K₀` carries the control phase and the reads so far. -/
theorem t1_5_refines : frame.RefinesOver (frame.IsPartial ()) πK₀ ρVer ρBit := by
  intro h₁ h₂ p₁ p₂ hk hv
  have i₁ := (partial_inv p₁).bit
  have i₂ := (partial_inv p₂).bit
  simp only [ρVer, Prod.mk.injEq] at hv
  simp only [ρBit, i₁, i₂, hv.1, hv.2]
  simp only [πK₀] at hk
  rw [hk]

/-- Corollary on quiescent histories. -/
theorem t1_5_refines_reach : frame.RefinesOver (frame.Reach ()) πK₀ ρVer ρBit :=
  fun p₁ p₂ hk hv => t1_5_refines (reach_partial p₁) (reach_partial p₂) hk hv

/-- Same `K₀` and bit as `g₁`, after two committed changes of `s` that cancel
out before the first run of `c`. The versions count them; the bit does not. -/
def hFlipBeforeRun : List Ev :=
  [.stim (.write true), .stim (.write false), .stim .demand, .enter, .read false, .read false,
   .exit 0, .value 0]

theorem reach_hFlipBeforeRun : frame.Reach () hFlipBeforeRun := by
  have r₁ := reach_w₁
  have r₂ : frame.Reach () ([Ev.stim (.write true)] ++ [Ev.stim (.write false)]) :=
    Reach.step (a := Stim.write false) (e := (Mode.N : frame.Env ())) r₁ (by decide)
  exact Reach.step (a := Stim.demand) (e := (Mode.N : frame.Env ())) r₂ (by decide)

/-- L-T1.5, strictness: same `K₀`, same bit, different versions. -/
theorem t1_5_strict :
    frame.Reach () g₁ ∧ frame.Reach () hFlipBeforeRun ∧
    πK₀ g₁ = πK₀ hFlipBeforeRun ∧ ρBit g₁ = ρBit hFlipBeforeRun ∧ ρVer g₁ ≠ ρVer hFlipBeforeRun :=
  ⟨reach_g₁, reach_hFlipBeforeRun, by decide, by decide, by decide⟩

end QuantEvidence.R1
