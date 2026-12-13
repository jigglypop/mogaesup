import Init
/- GRN2. The theorem statements refer to all valid inputs, not a sample of files. -/
namespace GrainPacking

-- Shift and mask are represented by multiplication and Euclidean remainder.
-- The proven 32-bit bound rules out overflow of any intermediate partial sum.
def xyz (x y z : Nat) := x + 2048*y + 4194304*z
def optics (rgb mat bone flags : Nat) :=
  rgb + 65536*mat + 4194304*bone + 268435456*flags

theorem xyz_roundtrip (x y z : Nat)
    (hx : x < 2048) (hy : y < 2048) (hz : z < 1024) :
    let v := xyz x y z
    v < 4294967296 ∧ v%2048 = x ∧ (v/2048)%2048 = y ∧ v/4194304 = z := by
  unfold xyz
  omega

theorem optics_roundtrip (c m b f : Nat)
    (hc : c < 65536) (hm : m < 64) (hb : b < 64) (hf : f < 16) :
    let v := optics c m b f
    v < 4294967296 ∧ v%65536 = c ∧ (v/65536)%64 = m ∧
    (v/4194304)%64 = b ∧ v/268435456 = f := by
  unfold optics
  omega

theorem rgb_roundtrip (r g b : Nat) (hr : r < 32) (hg : g < 64) (hb : b < 32) :
    let c := r*2048 + g*32 + b
    c < 65536 ∧ c/2048 = r ∧ (c/32)%64 = g ∧ c%32 = b := by
  omega

theorem every_word_reencodes (v : Nat) (hv : v < 4294967296) :
    xyz (v%2048) ((v/2048)%2048) (v/4194304) = v ∧
    optics (v%65536) ((v/65536)%64) ((v/4194304)%64) (v/268435456) = v := by
  unfold xyz optics
  omega

-- Lower bound for the specified independent field domains, not for a correlated
-- corpus or an entropy code. The roundtrip above attains this fixed width.
theorem width_lower_bound (bits : Nat)
    (room : 2048*2048*1024*65536*64*64*16 ≤ 2^bits) : 64 ≤ bits := by
  apply Classical.byContradiction
  intro h
  have le : bits ≤ 63 := by omega
  have small := Nat.pow_le_pow_right (n := 2) (by decide) le
  omega

-- For grid steps M=2047 or 1023 and nonzero span d. Quantization error
-- measured before the final fixed-point rescale is at most half a grid step.
def quant (x m d : Nat) := (x*m + d/2) / d
theorem grid_nearest (x m d : Nat) (hd : 0 < d) (hx : x ≤ d) :
    quant x m d ≤ m ∧
    2 * (x*m) ≤ 2 * (d*quant x m d) + d ∧
    2 * (d*quant x m d) ≤ 2 * (x*m) + d := by
  have h := Nat.mod_add_div (x*m + d/2) d
  have b := Nat.mod_lt (x*m + d/2) hd
  have v := Nat.mul_le_mul_right m hx
  unfold quant
  refine ⟨?_, by omega, by omega⟩
  apply Nat.le_of_lt_succ
  apply (Nat.div_lt_iff_lt_mul hd).mpr
  rw [Nat.succ_mul, Nat.mul_comm m d]
  omega

-- Fused quotient/remainder position decode avoids the wide product span*q.
theorem split_decode (span q m : Nat) (hm : 0 < m) :
    (span*q + m/2)/m = (span/m)*q + ((span%m)*q + m/2)/m := by
  have h := Nat.mod_add_div span m
  have e : span*q + m/2 = (span%m)*q + m/2 + m*((span/m)*q) := by
    rw [← Nat.mul_assoc m, Nat.add_right_comm, ← Nat.add_mul, h]
  rw [e, Nat.add_mul_div_left _ _ hm, Nat.add_comm]

def forward (p phase q r h : Int) : Int × Int :=
  if phase + r < h then (p+q,phase+r) else (p+q+1,phase+r-h)
def backward (p phase q r h : Int) : Int × Int :=
  if phase < r then (p-q-1,phase-r+h) else (p-q,phase-r)

theorem seam_inverse (p phase q r h : Int)
    (a : 0 ≤ phase) (b : phase < h) (c : 0 ≤ r) (d : r < h) :
    let t := forward p phase q r h
    0 ≤ t.2 ∧ t.2 < h ∧ backward t.1 t.2 q r h = (p,phase) := by
  unfold forward
  split <;> simp only [backward] <;> split <;> simp_all <;> omega

theorem seam_endpoint (x delta h phase : Int)
    (a : 0 ≤ phase) (b : phase < h) :
    x + h * (delta / h) + (phase + h * (delta % h)) / h = x + delta := by
  have pos : 0 < h := by omega
  rw [Int.add_mul_ediv_left _ _ (by omega : h ≠ 0), Int.ediv_eq_zero_of_lt a b]
  have eq := Int.emod_add_mul_ediv delta h
  omega

-- Even when a lane is signed, the modular bit delta is its exact inverse.
theorem word_delta (a b : BitVec 32) : a + (b - a) = b ∧ b - (b - a) = a := by
  have h : a + (b - a) = b := by rw [BitVec.add_comm, BitVec.sub_add_cancel]
  exact ⟨h, (congrArg (fun v => v - (b - a)) h.symm).trans (BitVec.add_sub_cancel _ _)⟩

end GrainPacking
