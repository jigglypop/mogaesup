import Init

/- Little-endian MaterialGrain. Word arithmetic is in Nat. The upper bounds
   ensure equality to unsigned shifts, masks and addition with no overflow. -/
namespace MaterialPacking

def w0 (phase flags density : Nat) := phase + 16*flags + 65536*density
def pair (low high : Nat) := low + 65536*high
def w6 (ior rough metal : Nat) := ior + 65536*rough + 16777216*metal
def w7 (rgb scatter : Nat) := rgb + 16777216*scatter

theorem phase_flags_density (p f d : Nat)
    (hp : p < 16) (hf : f < 4096) (hd : d < 65536) :
    let v := w0 p f d
    v < 4294967296 ∧ v%16=p ∧ (v/16)%4096=f ∧ v/65536=d := by
  unfold w0
  omega

-- This statement applies independently to each of words 1, 2, 3, 4 and 5.
theorem short_pair (x y : Nat) (hx : x < 65536) (hy : y < 65536) :
    let v := pair x y
    v < 4294967296 ∧ v%65536=x ∧ v/65536=y := by
  unfold pair
  omega

theorem optical_coefficients (i r m : Nat)
    (hi : i < 65536) (hr : r < 256) (hm : m < 256) :
    let v := w6 i r m
    v < 4294967296 ∧ v%65536=i ∧ (v/65536)%256=r ∧ v/16777216=m := by
  unfold w6
  omega

theorem absorption_scatter (c s : Nat) (hc : c < 16777216) (hs : s < 256) :
    let v := w7 c s
    v < 4294967296 ∧ v%16777216=c ∧ v/16777216=s := by
  unfold w7
  omega

theorem every_word_reencodes (v : Nat) (_hv : v < 4294967296) :
    w0 (v%16) ((v/16)%4096) (v/65536) = v ∧
    pair (v%65536) (v/65536) = v ∧
    w6 (v%65536) ((v/65536)%256) (v/16777216) = v ∧
    w7 (v%16777216) (v/16777216) = v := by
  unfold w0 pair w6 w7
  omega

theorem byte_ranges (i j x y : Nat) (hi : i < 64) (hj : j < 64)
    (hx : x < 32) (hy : y < 32) :
    32*i+x < 2048 ∧ 32*j+y < 2048 ∧
    (32*i+x = 32*j+y ↔ i=j ∧ x=y) := by
  omega

-- Numerical identities of the CPU and shader stencils, independent of
-- material phase. These do not assert a continuum constitutive law.
def nearest (n d : Int) :=
  if n < 0 then -((-n + d/2)/d) else (n + d/2)/d

theorem nearest_odd (n d : Int) (hd : 0 < d) :
    nearest (-n) d = -nearest n d := by
  by_cases z : n = 0
  · subst n
    have b : d/2/d = 0 := Int.ediv_eq_zero_of_lt (by omega) (by omega)
    simp [nearest, b]
  · unfold nearest
    split <;> split <;> simp_all <;> omega

def repose (friction cohesion : Int) := (4096*friction)/65535 + cohesion
def amount (a b threshold : Int) :=
  min ((max 0 (a-b-threshold)+7)/8) (a/4)
def flux (a b s : Int) :=
  if a < b then -(amount b a s) else amount a b s

theorem repose_dry : repose 38000 0 = 2375 := by decide

theorem repose_threshold (dy friction cohesion : Int) :
    dy > repose friction cohesion ↔ (dy-cohesion)*65535 > 4096*friction := by
  unfold repose
  omega

theorem folded_quotient (n : Nat) (hn : n ≤ 4096*65535) :
    (n + n/65536 + 1)/65536 = n/65535 := by
  omega

theorem flux_opposite (a b s : Int) (ha : 0 ≤ a) (_hb : 0 ≤ b) (hs : 0 ≤ s) :
    flux a b s = -flux b a s := by
  unfold flux amount
  split <;> split <;> omega

theorem mass_conserved (a b s : Int) (ha : 0 ≤ a) (hb : 0 ≤ b) (hs : 0 ≤ s) :
    (a - flux a b s) + (b - flux b a s) = a+b := by
  have h := flux_opposite a b s ha hb hs
  omega

theorem bounded_outflow (a b s : Int) (ha : 0 ≤ a) (_hb : 0 ≤ b) :
    4 * flux a b s ≤ a := by
  unfold flux amount
  split <;> omega

theorem resting (a b s : Int) (ha : 0 ≤ a) (hb : 0 ≤ b)
    (hx : a-b ≤ s) (hy : b-a ≤ s) : flux a b s = 0 := by
  unfold flux amount
  split <;> omega

theorem cohesion_reduces_transfer (a b f c d : Int) (h : c ≤ d) :
    amount a b (repose f d) ≤ amount a b (repose f c) := by
  unfold amount repose
  omega

end MaterialPacking
