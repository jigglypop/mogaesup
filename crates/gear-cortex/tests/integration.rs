//! End-to-end verification suite for `gear-cortex` v0.3:
//! 1. 12-prime (318-bin) Ch24 closed-loop stability over 10,000 adversarial ticks (0 divergences).
//! 2. Lossless Role-Filler binding/unbinding & nested `(Subject, Verb, Object)` / `(Op, Left, Right)` trees.
//! 3. v0.1 (6-prime/90-bin/16-trace) & v0.2 (8-prime/150-bin/64-trace) JSON backward compatibility.
//! 4. 128-step EligibilityTrace credit assignment & L4 32-branch x depth-8 Verified Tree Rollout.
//! 5. `SymbolicMathPort`: exact `i128` rationals, polynomials, symbolic differentiation, multi-step
//!    equation proofs, number theory, Sleep Lemma consolidation, and 0% hallucination rejection.
//! 6. `PhysicsPort`: SI dimensional consistency (`DIM:`), elastic collision conservation (`COLLISION:`),
//!    and bit-exact time-reversible integer symplectic oscillator (`SYMPLECTIC:`).
//! 7. `CompositionalDecoder` & `/explain` multi-sentence natural-language reasoning tree explainer.
//! 8. Streaming corpus ingestion, multi-cortex merge, `SensoryMotorPort`, and zero-float/zero-unsafe audit.

use gear_cortex::cortex::{
    GoalHypothesis, LayerId, MAX_L4_BRANCHES, MAX_L4_DEPTH, TRACE_CAPACITY,
};
use gear_cortex::gear::{
    bind_role_filler, fnv1a_64, torus_lcm, unbind, BoundTree, Gear16, MultiEpgTorus, RoleTag,
    SplitMix64, SvoTriple, SyntaxTree, TorusCoord, CH24_CELL_MAX, CH24_RING_ENERGY_CAP,
    CH24_TORUS_L1_CAP, NUM_PRIMES, PRIMES, TORUS_DIM,
};
use gear_cortex::lang::{attach_korean_particle, CausalLink, CompositionalDecoder};
use gear_cortex::math_port::{parse_poly, Rational, SymbolicMathPort};
use gear_cortex::physics_port::{
    eval_dim_expr, DimVec, PhysicsPort, SymplecticOscillator, SymplecticState,
};
use gear_cortex::reason::GridMaze;
use gear_cortex::tool::{
    FlyPetEnvPort, IntegerCalcPort, MotorCommand, MotorKind, SensoryMotorPort, TextCliPort,
};
use gear_cortex::GearCortex;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

struct TempDirGuard(PathBuf);

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn make_temp_dir(label: &str) -> TempDirGuard {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let path = std::env::temp_dir().join(format!(
        "gear_cortex_v03_{label}_{}_{nanos}",
        std::process::id()
    ));
    fs::create_dir_all(&path).expect("create temp test dir");
    TempDirGuard(path)
}

#[test]
fn ch24_stability_10000_ticks_zero_divergence() {
    assert_eq!(NUM_PRIMES, 12);
    assert_eq!(PRIMES, [7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47]);
    assert_eq!(TORUS_DIM, 318);
    assert_eq!(torus_lcm(), 20_496_326_086_283_047);

    let mut brain = GearCortex::new(2026_0024);
    let mut rng = SplitMix64::new(0xdead_beef_cafe_0001);

    for tick in 0..10_000u64 {
        let key = rng.next_u64();
        let coord = TorusCoord::from_hash(key);
        let amp = if tick % 2 == 0 {
            Gear16::MAX
        } else {
            Gear16::MIN
        };
        let input = MultiEpgTorus::encode_coord(coord, amp);
        let goal = MultiEpgTorus::encode_coord(TorusCoord::from_integer(tick as i64), Gear16::MAX);

        let out = brain
            .cortex
            .step_closed_loop(&input, key, Some(key ^ 0x55aa), Some(&goal));
        assert!(out.ch24_stable, "Ch24 instability at tick {tick}: {out:?}");

        if tick % 125 == 0 {
            let pam = if tick % 250 == 0 {
                Gear16::from_raw(256)
            } else {
                Gear16::ZERO
            };
            let ppl1 = if tick % 250 == 0 {
                Gear16::ZERO
            } else {
                Gear16::from_raw(256)
            };
            brain.cortex.apply_delayed_reward(pam, ppl1, None);
        }

        if tick % 500 == 0 {
            for layer in &brain.cortex.layers {
                let rep = layer.state.verify_ch24_invariants();
                assert!(
                    rep.stable,
                    "layer {:?} violated Ch24 at tick {tick}: {rep:?}",
                    layer.id
                );
                assert!(rep.max_cell_abs <= CH24_CELL_MAX);
                assert!(rep.max_ring_energy <= CH24_RING_ENERGY_CAP);
                assert!(rep.total_l1 <= CH24_TORUS_L1_CAP);
            }
        }
    }

    assert_eq!(brain.cortex.tick, 10_000);
    assert_eq!(brain.cortex.divergence_count, 0);
    let stats = brain.stats();
    assert!(stats.all_ch24_stable);
    assert_eq!(stats.trace_capacity, TRACE_CAPACITY);
    assert_eq!(stats.l4_max_branches, MAX_L4_BRANCHES);
    assert_eq!(stats.l4_max_depth, MAX_L4_DEPTH);
}

#[test]
fn role_filler_binding_unbinding_and_nested_svo_expr_trees() {
    // 1. Exact coordinate-level bind/unbind & depth permutation invertibility across 200 pairs.
    for i in 0..200i64 {
        let role = TorusCoord::from_integer(i * 17 + 3);
        let filler = TorusCoord::from_integer(i * 97 - 51);
        let bound = bind_role_filler(role, filler);
        assert_eq!(unbind(bound, role), filler);
        for d in 0..=8u8 {
            assert_eq!(filler.permute_depth(d).unpermute_depth(d), filler);
        }
    }

    // 2. Holographic 12-prime SVO bundle recovery against a 40-symbol distractor codebook.
    let svo = SvoTriple::new("뉴턴역학", "보존한다", "운동량");
    let bundle = svo.encode_torus();
    assert!(bundle.verify_ch24_invariants().stable);

    let mut codebook: Vec<(String, TorusCoord)> = vec![
        ("뉴턴역학".to_string(), TorusCoord::from_symbol("뉴턴역학")),
        ("보존한다".to_string(), TorusCoord::from_symbol("보존한다")),
        ("운동량".to_string(), TorusCoord::from_symbol("운동량")),
    ];
    for idx in 0..37 {
        let sym = format!("교란어휘_{idx}");
        codebook.push((sym.clone(), TorusCoord::from_symbol(&sym)));
    }
    let decoded_svo =
        SvoTriple::decode_from_torus(&bundle, &codebook).expect("SVO torus unbind must succeed");
    assert_eq!(decoded_svo, svo);

    // 3. Deeply nested (Subject, Verb, Object) syntax tree lossless encode -> decode.
    let nested_svo = SyntaxTree::svo(
        SyntaxTree::svo(
            SyntaxTree::leaf("태양"),
            SyntaxTree::leaf("방출한다"),
            SyntaxTree::leaf("빛에너지"),
        ),
        SyntaxTree::leaf("유발한다"),
        SyntaxTree::svo(
            SyntaxTree::leaf("식물"),
            SyntaxTree::leaf("합성한다"),
            SyntaxTree::leaf("산소"),
        ),
    );
    let mut tree_cb = BTreeMap::new();
    nested_svo.collect_codebook(&mut tree_cb);
    let bound_svo_tree = BoundTree::encode(&nested_svo);
    assert!(bound_svo_tree.root_torus.verify_ch24_invariants().stable);
    let recovered_svo_tree = bound_svo_tree
        .decode(&tree_cb)
        .expect("nested SVO BoundTree decode");
    assert_eq!(recovered_svo_tree, nested_svo);

    // 4. Deeply nested (Op, Left, Right) mathematical expression tree lossless encode -> decode.
    let nested_expr = SyntaxTree::op(
        "==",
        SyntaxTree::op(
            "+",
            SyntaxTree::op("*", SyntaxTree::leaf("3"), SyntaxTree::op("^", SyntaxTree::leaf("x"), SyntaxTree::leaf("2"))),
            SyntaxTree::op("-", SyntaxTree::op("*", SyntaxTree::leaf("2"), SyntaxTree::leaf("x")), SyntaxTree::leaf("5")),
        ),
        SyntaxTree::op(
            "/",
            SyntaxTree::op("*", SyntaxTree::leaf("m"), SyntaxTree::op("^", SyntaxTree::leaf("v"), SyntaxTree::leaf("2"))),
            SyntaxTree::leaf("2"),
        ),
    );
    let mut expr_cb = BTreeMap::new();
    nested_expr.collect_codebook(&mut expr_cb);
    let bound_expr = BoundTree::encode(&nested_expr);
    assert!(bound_expr.root_torus.verify_ch24_invariants().stable);
    let recovered_expr = bound_expr
        .decode(&expr_cb)
        .expect("nested OpTree BoundTree decode");
    assert_eq!(recovered_expr, nested_expr);
    // Role tags must have distinct non-trivial coordinates.
    assert_ne!(RoleTag::Subject.coord(), RoleTag::Object.coord());
    assert_ne!(RoleTag::Left.coord(), RoleTag::Right.coord());
}

#[test]
fn v01_and_v02_json_backward_compat_6_and_8_primes() {
    // 1. Legacy v0.1 JSON snapshot (6 primes, 90 bins, 16 trace slots, no l4_hypotheses, no lemmas).
    let bins90_json = serde_json::to_string(&vec![0i16; 90]).unwrap();
    let v01_json = format!(
        r#"{{
            "cortex": {{
                "tick": 123,
                "layers": [
                    {{"id": "L1Token", "state": {{"bins": {bins90_json}}}, "predicted": {{"bins": {bins90_json}}}, "error": {{"bins": {bins90_json}}}}},
                    {{"id": "L2Concept", "state": {{"bins": {bins90_json}}}, "predicted": {{"bins": {bins90_json}}}, "error": {{"bins": {bins90_json}}}}},
                    {{"id": "L3Relation", "state": {{"bins": {bins90_json}}}, "predicted": {{"bins": {bins90_json}}}, "error": {{"bins": {bins90_json}}}}},
                    {{"id": "L4Goal", "state": {{"bins": {bins90_json}}}, "predicted": {{"bins": {bins90_json}}}, "error": {{"bins": {bins90_json}}}}}
                ],
                "synapses": {{
                    "edges": [
                        {{
                            "layer": "L2Concept",
                            "src_key": 111,
                            "dst_key": 222,
                            "weight": 320,
                            "phase_delta": [1, -1, 2, 0, -2, 1],
                            "hits": 4,
                            "consolidated": true
                        }}
                    ]
                }},
                "trace": {{
                    "slots": [
                        {{"tick": 10, "layer": "L2Concept", "src_key": 111, "dst_key": 222, "phase_delta": [1, 0, -1, 0, 1, 0], "strength": 256}}
                    ],
                    "head": 1,
                    "len": 1
                }}
            }},
            "lang": {{
                "lexicon": {{
                    "111": {{"hash": 111, "text": "사과", "coord": {{"phases": [1, 2, 3, 4, 5, 6]}}, "count": 3, "familiarity": 256, "consolidated": true}}
                }}
            }},
            "sleep_sessions": 2
        }}"#
    );

    let r1 = GearCortex::from_json(&v01_json).expect("v0.1 JSON must deserialize cleanly");
    assert_eq!(r1.cortex.tick, 123);
    assert!(r1.stats().all_ch24_stable);
    let e1 = r1.cortex.synapses.get(LayerId::L2Concept, 111, 222).unwrap();
    assert_eq!(e1.phase_delta, [1, -1, 2, 0, -2, 1, 0, 0, 0, 0, 0, 0]);
    assert_eq!(
        r1.lang.lexicon.get(&111).unwrap().coord.phases,
        [1, 2, 3, 4, 5, 6, 0, 0, 0, 0, 0, 0]
    );

    // 2. Legacy v0.2 JSON snapshot (8 primes, 150 bins, 64 trace slots, v0.2 GoalHypothesis without parent_id/depth).
    let bins150_json = serde_json::to_string(&vec![0i16; 150]).unwrap();
    let v02_json = format!(
        r#"{{
            "cortex": {{
                "tick": 456,
                "layers": [
                    {{"id": "L1Token", "state": {{"bins": {bins150_json}}}, "predicted": {{"bins": {bins150_json}}}, "error": {{"bins": {bins150_json}}}}},
                    {{"id": "L2Concept", "state": {{"bins": {bins150_json}}}, "predicted": {{"bins": {bins150_json}}}, "error": {{"bins": {bins150_json}}}}},
                    {{"id": "L3Relation", "state": {{"bins": {bins150_json}}}, "predicted": {{"bins": {bins150_json}}}, "error": {{"bins": {bins150_json}}}}},
                    {{"id": "L4Goal", "state": {{"bins": {bins150_json}}}, "predicted": {{"bins": {bins150_json}}}, "error": {{"bins": {bins150_json}}}}}
                ],
                "synapses": {{
                    "edges": [
                        {{
                            "layer": "L3Relation",
                            "src_key": 333,
                            "dst_key": 444,
                            "weight": 512,
                            "phase_delta": [1, 2, 3, 4, 5, 6, 7, 8],
                            "hits": 9,
                            "consolidated": true
                        }}
                    ]
                }},
                "l4_hypotheses": [
                    {{
                        "id": 99,
                        "label": "legacy_hyp",
                        "goal_coord": {{"phases": [1, 2, 3, 4, 5, 6, 7, 8]}},
                        "score_q8": 256,
                        "verified": true,
                        "pruned": false,
                        "steps": []
                    }}
                ]
            }},
            "sleep_sessions": 5
        }}"#
    );

    let r2 = GearCortex::from_json(&v02_json).expect("v0.2 JSON must deserialize cleanly");
    assert_eq!(r2.cortex.tick, 456);
    assert_eq!(r2.cortex.l4_hypotheses.len(), 1);
    assert_eq!(r2.cortex.l4_hypotheses[0].depth, 0);
    assert_eq!(r2.cortex.l4_hypotheses[0].parent_id, None);
    let e2 = r2.cortex.synapses.get(LayerId::L3Relation, 333, 444).unwrap();
    assert_eq!(e2.phase_delta, [1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 0, 0]);
    assert!(r2.stats().all_ch24_stable);
}

#[test]
fn trace_128_steps_and_l4_32_branch_depth8_verified_tree() {
    assert_eq!(TRACE_CAPACITY, 128);
    assert_eq!(MAX_L4_BRANCHES, 32);
    assert_eq!(MAX_L4_DEPTH, 8);

    let mut brain = GearCortex::new(128_032);

    // Record 110 transitions (> 64 v0.2 capacity) and apply single delayed PAM reward.
    let mut keys = Vec::new();
    for i in 0..110u64 {
        let src = fnv1a_64(&format!("step128_src_{i}").into_bytes());
        let dst = fnv1a_64(&format!("step128_dst_{i}").into_bytes());
        keys.push((src, dst));
        brain.cortex.record_trace_step(
            LayerId::L3Relation,
            src,
            dst,
            [1, 0, -1, 0, 1, 0, -1, 1, 0, 1, -1, 1],
            Gear16::ONE,
        );
    }
    assert_eq!(brain.cortex.trace.len, 110);

    let report = brain
        .cortex
        .apply_delayed_reward(Gear16::from_raw(256), Gear16::ZERO, Some("horizon-110"));
    assert_eq!(report.entries_updated, 110);
    assert!(report.total_weight_delta > 0);

    let earliest = brain
        .cortex
        .synapses
        .get(LayerId::L3Relation, keys[0].0, keys[0].1)
        .expect("step 0 edge must exist");
    let latest = brain
        .cortex
        .synapses
        .get(LayerId::L3Relation, keys[109].0, keys[109].1)
        .expect("step 109 edge must exist");
    assert!(earliest.weight.raw() > 0);
    assert!(latest.weight.raw() > earliest.weight.raw());

    // Build an 8-depth chain + 40 sibling branches in L4 -> verify cap at 32 branches, depth <= 8.
    brain.cortex.clear_l4_hypotheses();
    let mut parent: Option<u64> = None;
    for d in 0..=MAX_L4_DEPTH {
        let id = 1000 + (d as u64);
        assert!(brain.cortex.expand_l4_branch(
            parent,
            d,
            id,
            format!("chain_d{d}"),
            format!("rule_d{d}"),
            "verified",
            TorusCoord::from_integer(d as i64),
            Gear16::from_raw(500),
            Vec::new(),
        ));
        brain.cortex.set_l4_hypothesis_status(id, true);
        parent = Some(id);
    }
    // Depth 9 must be rejected by MAX_L4_DEPTH == 8.
    assert!(!brain.cortex.expand_l4_branch(
        parent,
        MAX_L4_DEPTH + 1,
        9999,
        "too_deep",
        "overflow",
        "",
        TorusCoord::default(),
        Gear16::ONE,
        Vec::new(),
    ));

    // Add 35 extra unverified branches -> pool stays strictly bounded at 32 while keeping all 9 verified chain nodes.
    for i in 1..=35u64 {
        brain.cortex.register_l4_hypothesis(GoalHypothesis {
            id: i,
            depth: 1,
            label: format!("extra_{i}"),
            goal_coord: TorusCoord::from_integer(i as i64),
            score_q8: Gear16::from_raw((i as i16) * 10),
            ..GoalHypothesis::default()
        });
    }
    assert_eq!(brain.cortex.l4_hypotheses.len(), MAX_L4_BRANCHES);

    let chain = brain.cortex.verified_tree_path(1000 + MAX_L4_DEPTH as u64);
    assert_eq!(chain.len(), (MAX_L4_DEPTH as usize) + 1);
    assert_eq!(chain[0].depth, 0);
    assert_eq!(chain.last().unwrap().depth, MAX_L4_DEPTH);
}

#[test]
fn symbolic_math_port_multistep_proofs_diff_equations_and_zero_hallucination() {
    // 1. Direct Rational & Poly algebraic invariants.
    let half = Rational::new(2, 4).unwrap();
    assert_eq!(half, Rational { num: 1, den: 2 });
    let p = parse_poly("(x - 2) * (2*x - 1)").unwrap();
    assert_eq!(p.to_string(), "2*x^2 - 5*x + 2");
    assert_eq!(p.diff().unwrap().to_string(), "4*x - 5");
    assert_eq!(p.rational_roots(), vec![half, Rational::from_int(2)]);

    // 2. Direct SymbolicMathPort SensoryMotorPort checks (valid & invalid).
    let mut port = SymbolicMathPort::new();
    let pass_step = port.act(&MotorCommand {
        kind: MotorKind::MathVerify,
        text: Some("STEP: (x + 3)^2 == x^2 + 6*x + 9".to_string()),
        action_id: 0,
        target_coord: None,
        confidence: Gear16::ONE,
    });
    assert!(pass_step.accepted);
    let fail_step = port.act(&MotorCommand {
        kind: MotorKind::MathVerify,
        text: Some("STEP: (x + 3)^2 == x^2 + 9".to_string()),
        action_id: 1,
        target_coord: None,
        confidence: Gear16::ONE,
    });
    assert!(!fail_step.accepted);
    assert!(fail_step.penalty_ppl1.raw() > 0);

    // 3. End-to-end L4 Verified Tree Rollout via GearCortex::solve_math_str.
    let mut brain = GearCortex::new(202_603);

    // Symbolic differentiation (cubic + expanded binomial).
    let diff1 = brain
        .solve_math_str("diff 3*x^3 - 2*x^2 + 5*x - 7")
        .expect("diff cubic");
    assert!(diff1.verified);
    assert_eq!(diff1.answer.as_deref(), Some("9*x^2 - 4*x + 5"));
    assert!(diff1.branches_pruned > 0, "distractor derivative must be pruned by PPL1");
    assert!(diff1.pam_trace_report.total_weight_delta > 0);

    let diff2 = brain.solve_math_str("diff (x + 1)^2").expect("diff square");
    assert!(diff2.verified);
    assert_eq!(diff2.answer.as_deref(), Some("2*x + 2"));

    // Multi-step rational quadratic equation (`2*x^2 - 5*x + 2 == 0` -> x = 1/2, 2).
    let quad = brain
        .solve_math_str("2*x^2 - 5*x + 2 == 0")
        .expect("solve rational quad");
    assert!(quad.verified);
    assert_eq!(quad.answer.as_deref(), Some("x = 1/2, 2"));
    assert!(quad.reasoning_tree.steps.len() >= 3);
    assert!(quad.branches_pruned > 0);

    // Multi-step cubic equation (`x^3 - 6*x^2 + 11*x - 6 == 0` -> x = 1, 2, 3).
    let cubic = brain
        .solve_math_str("x^3 - 6*x^2 + 11*x - 6 == 0")
        .expect("solve cubic");
    assert!(cubic.verified);
    assert_eq!(cubic.answer.as_deref(), Some("x = 1, 2, 3"));
    assert!(cubic.depth_reached >= 3);

    // Rational linear equation (`3/2*x + 1 == 7/2` -> x = 5/3).
    let lin = brain
        .solve_math_str("3/2*x + 1 == 7/2")
        .expect("solve rational linear");
    assert!(lin.verified);
    assert_eq!(lin.answer.as_deref(), Some("x = 5/3"));

    // Algebraic identity: valid PASS vs false 0% hallucination REJECT.
    let id_ok = brain
        .solve_math_str("prove (x + 2)^2 == x^2 + 4*x + 4")
        .expect("prove valid id");
    assert!(id_ok.verified);

    let id_bad = brain
        .solve_math_str("prove (x + 2)^2 == x^2 + 4")
        .expect("prove false id");
    assert!(!id_bad.verified);
    assert_eq!(id_bad.answer, None);
    assert_eq!(id_bad.pam_trace_report.total_weight_delta, 0);
    assert!(id_bad.ppl1_pruned_delta < 0);

    // Contradictory equation & irreducible quadratic -> 0% hallucination REJECT.
    let contra = brain
        .solve_math_str("2*x + 3 == 2*x + 5")
        .expect("contradiction");
    assert!(!contra.verified);
    assert_eq!(contra.answer, None);

    let no_rat = brain.solve_math_str("x^2 + 1 == 0").expect("no rational root");
    assert!(!no_rat.verified);
    assert_eq!(no_rat.answer, None);
    assert!(no_rat.branches_pruned > 0);

    // Number theory: primality, composite rejection, mod_pow, mod_inv.
    assert!(brain.solve_math_str("prime 97").unwrap().verified);
    let comp = brain.solve_math_str("prime 91").unwrap();
    assert!(!comp.verified);
    assert_eq!(comp.answer, None);
    assert!(comp.reasoning_tree.conclusion.contains("7"));

    let mp = brain.solve_math_str("2^10 mod 17").unwrap();
    assert!(mp.verified);
    assert_eq!(mp.answer.as_deref(), Some("4 (mod 17)"));

    let mi = brain.solve_math_str("inv 7 mod 26").unwrap();
    assert!(mi.verified);
    assert_eq!(mi.answer.as_deref(), Some("15 (mod 26)"));

    // Sleep Replay must consolidate queued verified math proofs into reusable lemmas!
    let sleep = brain.sleep_consolidate(16);
    assert!(sleep.all_ch24_stable);
    assert!(sleep.lemmas_consolidated >= 4);
    assert!(brain.stats().lemma_count >= 4);

    // Re-running a proved problem must recognize and reuse the consolidated lemma!
    let rerun = brain
        .solve_math_str("diff 3*x^3 - 2*x^2 + 5*x - 7")
        .expect("rerun diff with lemma");
    assert!(rerun.verified);
    assert!(rerun.lemma_reused.is_some());
}

#[test]
fn physics_port_dimensional_analysis_and_conservation_laws() {
    // 1. Direct DimVec verification.
    let (d_ke, _) = eval_dim_expr("1/2 * m * v^2").unwrap();
    assert_eq!(d_ke, DimVec::ENERGY);
    assert!(eval_dim_expr("m * v + m * a").is_err(), "inhomogeneous sum must fail");

    // 2. Direct PhysicsPort checks.
    let mut pport = PhysicsPort::new();
    let ok_dim = pport.act(&MotorCommand {
        kind: MotorKind::PhysicsVerify,
        text: Some("DIM: E == m*c^2".to_string()),
        action_id: 0,
        target_coord: None,
        confidence: Gear16::ONE,
    });
    assert!(ok_dim.accepted);
    let bad_dim = pport.act(&MotorCommand {
        kind: MotorKind::PhysicsVerify,
        text: Some("DIM: E == m*v".to_string()),
        action_id: 1,
        target_coord: None,
        confidence: Gear16::ONE,
    });
    assert!(!bad_dim.accepted);
    assert!(bad_dim.penalty_ppl1.raw() > 0);

    // 3. End-to-end L4 Physics Verified Rollout: 100% pass on valid SI formulas, 100% reject on invalid.
    let mut brain = GearCortex::new(202_604);

    for valid_formula in [
        "F == m*a",
        "E == m*c^2",
        "E == m*v^2/2",
        "p == m*v",
        "V == I*R",
        "P == I^2*R",
        "E == m*g*h + 1/2*m*v^2",
    ] {
        let res = brain.solve_physics_str(valid_formula).expect(valid_formula);
        assert!(res.verified, "valid formula rejected: {valid_formula} -> {res:?}");
        assert!(res.answer.is_some());
        assert!(res.pam_trace_report.total_weight_delta > 0);
    }

    for invalid_formula in [
        "E == m*v",
        "F == m*v",
        "E == m*a",
        "v == a*t^2",
        "F == m*a + m*v",
    ] {
        let res = brain.solve_physics_str(invalid_formula).expect(invalid_formula);
        assert!(!res.verified, "invalid formula accepted: {invalid_formula}");
        assert_eq!(res.answer, None);
        assert_eq!(res.pam_trace_report.total_weight_delta, 0);
        assert!(res.ppl1_pruned_delta < 0);
    }

    // 4. Exact 1D elastic collision: m1=2, v1=6, m2=4, v2=0 => v1'=-2, v2'=4.
    let coll = brain
        .solve_physics_str("collision m1=2 v1=6 m2=4 v2=0")
        .expect("elastic collision");
    assert!(coll.verified, "elastic collision failed: {coll:?}");
    assert_eq!(coll.answer.as_deref(), Some("v1' = -2, v2' = 4"));
    assert!(
        coll.branches_pruned >= 2,
        "inelastic & momentum-violating distractors must be pruned by PPL1: {coll:?}"
    );
    assert!(coll.ppl1_pruned_delta < 0);

    // Explicitly claimed inelastic/non-conservative collision must be REJECTED by PPL1!
    let bad_coll = brain
        .solve_physics_str("collision m1=2 v1=6 m2=4 v2=0 => v1'=2 v2'=2")
        .expect("bad collision");
    assert!(!bad_coll.verified);
    assert_eq!(bad_coll.answer, None);
    assert!(bad_coll.ppl1_pruned_delta < 0);

    // 5. Bijective integer-lattice symplectic oscillator: exact time-reversibility + bounded energy!
    let osc = SymplecticOscillator::new(1, 1).unwrap();
    let init = SymplecticState { q: 1000, p: 0 };
    let (end_s, rev_s, e0, max_drift) = osc.simulate(init, 512);
    assert_eq!(rev_s, init, "bijective Stormer-Verlet must reverse to exact initial integer state");
    assert_ne!(end_s, init);
    assert!(max_drift * 100 <= e0 * 5, "symplectic energy drift must remain bounded: {max_drift} / {e0}");

    let symp = brain
        .solve_physics_str("oscillator m=1 k=1 q0=1000 p0=0 steps=128")
        .expect("symplectic rollout");
    assert!(symp.verified, "symplectic scenario failed: {symp:?}");
    assert!(symp.branches_pruned >= 1, "energy-violating hypothesis must be pruned by PPL1");
    assert!(brain.stats().all_ch24_stable);
}

#[test]
fn compositional_decoder_and_reasoning_tree_explainer() {
    // 1. Hangul batchim particle helper accuracy.
    assert_eq!(attach_korean_particle("운동량", "은", "는"), "운동량은");
    assert_eq!(attach_korean_particle("에너지", "은", "는"), "에너지는");
    assert_eq!(attach_korean_particle("공식", "을", "를"), "공식을");
    assert_eq!(attach_korean_particle("속도", "을", "를"), "속도를");

    // 2. Multi-clause SVO torus binding -> compositional Korean multi-sentence discourse.
    let clauses = vec![
        CompositionalDecoder::encode_clause(CausalLink::Premise, "계", "유지한다", "총운동량"),
        CompositionalDecoder::encode_clause(CausalLink::Conclusion, "탄성충돌", "보존한다", "운동에너지"),
    ];
    let disc = CompositionalDecoder::compose_discourse(&clauses);
    assert_eq!(disc.sentences.len(), 2);
    assert!(disc.paragraph.contains("먼저"));
    assert!(disc.paragraph.contains("결론적으로"));
    assert!(disc.bound_summary_torus.verify_ch24_invariants().stable);

    // 3. `/explain` after verified math proof produces premise -> steps -> law -> conclusion narrative.
    let mut brain = GearCortex::new(202_605);
    let math_res = brain
        .solve_math_str("2*x^2 - 5*x + 2 == 0")
        .expect("solve math");
    assert!(math_res.verified);

    let exp_math = brain.explain_last().expect("explain_last must exist after /math");
    assert!(exp_math.sentences.len() >= 4, "expected multi-sentence explanation: {:?}", exp_math.sentences);
    assert!(exp_math.paragraph.contains("기호 수학"));
    assert!(exp_math.paragraph.contains("PPL1"));
    assert!(exp_math.paragraph.contains("1/2, 2"));

    // 4. `/explain` after rejected physics formula clearly explains the rejection.
    let phys_bad = brain.solve_physics_str("E == m*v").expect("invalid physics");
    assert!(!phys_bad.verified);
    let exp_phys = brain.explain_last().expect("explain_last after /physics");
    assert!(exp_phys.paragraph.contains("물리 법칙"));
    assert!(exp_phys.paragraph.contains("기각"));
}

#[test]
fn realtime_vocab_relation_learning_sleep_consolidation_and_serde_roundtrip() {
    let mut brain = GearCortex::new(42);

    for _ in 0..2 {
        brain.process_text("사과는 과일이다");
        brain.process_text("고양이 좋아 생선");
        brain.process_text("기어 는 격자");
    }

    assert!(brain.recall("사과", 2).iter().any(|w| w == "과일"));
    assert!(brain.recall("기어", 2).iter().any(|w| w == "격자"));
    assert!(brain.cortex.hippocampus.len() >= 2);

    for i in 0..12u64 {
        let s = fnv1a_64(&format!("noise_src_{i}").into_bytes());
        let d = fnv1a_64(&format!("noise_dst_{i}").into_bytes());
        brain.cortex.synapses.update_weight(
            LayerId::L2Concept,
            s,
            d,
            [1, 0, -1, 0, 1, 0, -1, 1, 0, 1, -1, 1],
            Gear16::from_raw(32),
            true,
        );
    }

    let sleep = brain.sleep_consolidate(32);
    assert!(sleep.all_ch24_stable);
    assert!(sleep.episodes_replayed >= 1);
    assert_eq!(sleep.hippocampus_after, 0);
    assert!(sleep.pruned_count >= 12);
    assert!(sleep.consolidated_after > sleep.consolidated_before);

    assert!(brain.recall("사과", 2).iter().any(|w| w == "과일"));
    assert!(brain.recall("고양이", 3).iter().any(|w| w == "생선"));
    assert!(brain.recall("기어", 2).iter().any(|w| w == "격자"));

    let json = brain.to_json().expect("serialize GearCortex");
    let restored = GearCortex::from_json(&json).expect("deserialize GearCortex");
    assert_eq!(brain, restored);
    assert!(restored.recall("사과", 2).iter().any(|w| w == "과일"));

    let partial = GearCortex::from_json("{}").expect("empty JSON default restore");
    assert!(partial.stats().all_ch24_stable);
}

#[test]
fn streaming_corpus_ingest_drops_prediction_error_and_compresses_synapses() {
    let temp = make_temp_dir("stream_ingest");

    let mut md = String::new();
    for i in 0..45 {
        md.push_str(
            "# 기어 토러스 인지 커널\n\
             기어 토러스 는 소수 격자 위에서 정수 위상 을 보존 한다.\n\
             예측 부호화 피질 은 역전파 없이 국소 오차 로 시냅스 를 갱신 한다.\n\
             수면 공고화 는 약한 노이즈 시냅스 를 가지치기 하고 핵심 규칙 을 영구 고정 한다.\n",
        );
        md.push_str(&format!("단발성노이즈토큰_{i} 임시잡음_{i} 휘발키_{i}\n\n"));
    }
    fs::write(temp.0.join("notes.md"), &md).expect("write notes.md");

    let mut txt = String::new();
    for i in 0..40 {
        txt.push_str(
            "태양 빛 광합성 산소 호흡 생명 순환 생태계.\n\
             구름 비 강 바다 증발 대기 순환 자연.\n\
             사과 과일 나무 숲 열매 영양 에너지.\n",
        );
        txt.push_str(&format!("일회성기록_{i} 임의표식_{i}\n"));
    }
    fs::write(temp.0.join("domain.txt"), &txt).expect("write domain.txt");

    let mut code = String::new();
    for i in 0..30 {
        code.push_str(
            "pub fn step_ring_attractor(torus: &mut MultiEpgTorus, target: &MultiEpgTorus) {\n\
                 torus.clamp_ch24();\n\
                 verify_ch24_invariants(torus);\n\
             }\n",
        );
        code.push_str(&format!("// transient_marker_{i} scratch_note_{i}\n"));
    }
    fs::write(temp.0.join("sample.rs"), &code).expect("write sample.rs");

    let mut brain = GearCortex::new(202_602);
    let report = brain
        .ingest_corpus_stream(&temp.0, 6)
        .expect("streaming corpus ingestion must succeed");

    assert_eq!(report.files_processed, 3);
    assert!(report.bytes_read > 20_000);
    assert!(report.chunks_processed >= 30);
    assert!(report.auto_sleep_runs >= 5);
    assert!(report.post_ingest_error_q8 < report.pre_ingest_error_q8);
    assert!(report.post_ingest_ppl_q8 < report.pre_ingest_ppl_q8);
    assert!(report.total_pruned > 0);
    assert!(report.consolidated_synapses > 0);
    assert!(report.compression_ratio_q8.raw() > 256);
    assert!(report.all_ch24_stable);

    let recalled = brain.recall("구름", 3);
    assert!(recalled.iter().any(|w| w == "비"));

    let post_ingest_logic = brain
        .solve_verified_str("logic: 구름->비, 비->강, 강->바다 ? 구름->바다")
        .expect("parse logic after dense ingest");
    assert!(post_ingest_logic.verified);
}

#[test]
fn multi_cortex_merge_preserves_language_reasoning_and_lemmas() {
    let mut lang_brain = GearCortex::new(101);
    for _ in 0..3 {
        lang_brain.process_text("사과는 과일이다");
        lang_brain.process_text("고양이 좋아 생선");
        lang_brain.process_text("기어 는 격자");
    }
    let conflict_src = fnv1a_64(b"shared_conflict_src");
    let conflict_dst = fnv1a_64(b"shared_conflict_dst");
    {
        let e = lang_brain.cortex.synapses.get_or_insert_mut(
            LayerId::L3Relation,
            conflict_src,
            conflict_dst,
            [1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        );
        e.weight = Gear16::from_raw(600);
        e.hits = 10;
        e.consolidated = true;
    }
    lang_brain.sleep_consolidate(24);

    let mut stem_brain = GearCortex::new(202);
    for _ in 0..3 {
        stem_brain.process_text("기어 는 격자");
    }
    let maze = GridMaze::default_benchmark();
    assert!(stem_brain.solve_maze(&maze, 60).solved);
    assert!(stem_brain.solve_math_str("diff 3*x^2 + 2*x").unwrap().verified);
    assert!(stem_brain.solve_physics_str("E == m*c^2").unwrap().verified);
    {
        let e = stem_brain.cortex.synapses.get_or_insert_mut(
            LayerId::L3Relation,
            conflict_src,
            conflict_dst,
            [-1, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        );
        e.weight = Gear16::from_raw(-300);
        e.hits = 2;
        e.consolidated = true;
    }
    stem_brain.sleep_consolidate(24);

    let merge = lang_brain.merge_cortex(&stem_brain);
    assert!(merge.all_ch24_stable);
    assert!(merge.added_synapses > 0);
    assert!(merge.merged_synapses > 0);
    assert!(merge.conflicts_resolved >= 1);

    // Language memory, Maze L3 memory, AND consolidated Math/Physics lemmas are all preserved together!
    assert!(lang_brain.recall("사과", 2).iter().any(|w| w == "과일"));
    let merged_maze = lang_brain.solve_maze(&maze, 5);
    assert!(merged_maze.solved);
    assert_eq!(merged_maze.attempts_used, 1);
    assert!(merged_maze.memory_guided_steps >= 4);
    assert!(lang_brain.stats().lemma_count >= 2);
}

#[test]
fn verified_rollout_and_sensory_motor_ports_end_to_end() {
    let mut brain = GearCortex::new(2026);

    let eq = brain.solve_verified_str("3 * x + 5 == 26").unwrap();
    assert!(eq.verified);
    assert_eq!(eq.answer.as_deref(), Some("x = 7"));

    let bad = brain.solve_verified_str("x * 0 + 5 == 9").unwrap();
    assert!(!bad.verified);
    assert_eq!(bad.answer, None);

    let mut cli = TextCliPort::new();
    cli.push_input("별빛 은 밤하늘");
    assert!(brain.interact_port(&mut cli).unwrap().accepted);

    let mut calc = IntegerCalcPort::new();
    calc.enqueue_expr("(12 + 8) * 3 - 5");
    assert!(brain.interact_port(&mut calc).unwrap().accepted);
    assert_eq!(calc.last_result, Some(Ok(55)));

    let mut pet_env = FlyPetEnvPort::new();
    pet_env.queue_stimulus(1);
    assert!(brain.interact_port(&mut pet_env).unwrap().accepted);
    assert!(brain.stats().all_ch24_stable);
}

#[test]
fn strict_zero_floating_point_and_zero_unsafe_source_audit() {
    let src_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut checked_files = 0usize;
    for entry in fs::read_dir(&src_dir).expect("read src dir") {
        let path = entry.expect("dir entry").path();
        if path.extension().and_then(|s| s.to_str()) != Some("rs") {
            continue;
        }
        checked_files += 1;
        let content = fs::read_to_string(&path).expect("read rust source");
        for (line_no, line) in content.lines().enumerate() {
            let code = line.split("//").next().unwrap_or("");
            assert!(
                !code.contains("f32") && !code.contains("f64"),
                "Floating-point type found in {}:{} -> {}",
                path.display(),
                line_no + 1,
                code
            );
            let stripped = code.replace("forbid(unsafe_code)", "");
            assert!(
                !stripped.contains("unsafe"),
                "Unsafe keyword found in {}:{} -> {}",
                path.display(),
                line_no + 1,
                code
            );
        }
    }
    assert!(
        checked_files >= 11,
        "expected at least 11 src/*.rs files (including math_port.rs & physics_port.rs), checked {checked_files}"
    );
}
