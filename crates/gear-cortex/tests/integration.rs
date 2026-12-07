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

use gear_cortex::advanced_math::{
    analyze_linalg, compute_homology, evaluate_groebner, parse_int_matrix, parse_multipoly,
    parse_rat_matrix, smith_normal_form, AdvancedMathPort,
};
use gear_cortex::advanced_physics::{analyze_lagrangian, verify_tensor_expr, AdvancedPhysicsPort};
use gear_cortex::basal_ganglia::{
    compute_state_bucket, BasalGanglia, CognitiveStrategy, BG_MAX_FATIGUE_Q8, BG_MAX_WEIGHT_Q8,
};
use gear_cortex::cerebellum::{
    CerebellumCompiler, CEREBELLUM_CONF_THRESHOLD_Q8, DOMAIN_MATH, DOMAIN_PHYSICS,
};
use gear_cortex::cortex::{
    GoalHypothesis, LayerId, MAX_L4_BRANCHES, MAX_L4_DEPTH, TRACE_CAPACITY,
};
use gear_cortex::gear::{
    bind_role_filler, fnv1a_64, torus_lcm, unbind, BoundTree, Gear16, MultiEpgTorus, RoleTag,
    SplitMix64, SvoTriple, SyntaxTree, TorusCoord, CH24_CELL_MAX, CH24_RING_ENERGY_CAP,
    CH24_TORUS_L1_CAP, NUM_PRIMES, PRIMES, TORUS_DIM,
};
use gear_cortex::hippocampus::HippocampusCa3;
use gear_cortex::lang::{attach_korean_particle, CausalLink, CompositionalDecoder, LanguageChannel};
use gear_cortex::math_port::{parse_poly, Rational, SymbolicMathPort};
use gear_cortex::pet_brain::{PetBehaviorAction, PetCognitiveKernel, PetEnvSensors};
use gear_cortex::physics_port::{
    eval_dim_expr, DimVec, PhysicsPort, SymplecticOscillator, SymplecticState,
};
use gear_cortex::prover_port::{Lean4ProverPort, ProverBackend};
use gear_cortex::reason::GridMaze;
use gear_cortex::thalamus::{
    CognitiveChannel, ThalamusRouter, THALAMUS_GAIN_MAX_Q8, THALAMUS_GAIN_MIN_Q8,
};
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
        checked_files >= 19,
        "expected at least 19 src/*.rs files (v0.6 including broca, advanced_math, advanced_physics, prover_port), checked {checked_files}"
    );
}

#[test]
fn thalamus_sparse_routing_and_ch24_stability() {
    let mut router = ThalamusRouter::new();
    let coord = TorusCoord::from_symbol("2*x^2 - 5*x + 2 == 0");

    // High prediction error on Math(1) & L4Rollout(5), tiny noise on other channels.
    let decision = router.route_signal(&coord, [16, 480, 12, 20, 40, 440], 64);
    assert!(decision.ch24_stable);
    assert_eq!(decision.primary_channel, CognitiveChannel::Math);
    assert!(decision.is_active(CognitiveChannel::Math));
    assert!(decision.is_active(CognitiveChannel::L4Rollout));
    // TRN Winner-Take-Top-K must suppress low-salience channels to strictly 0!
    assert!(decision.active_channels.len() <= router.top_k as usize);
    assert_eq!(decision.allocated_q8[CognitiveChannel::Physics.index()], 0);
    assert_eq!(decision.allocated_q8[CognitiveChannel::LangWernicke.index()], 0);
    assert!(decision.total_allocated_q8 <= decision.budget_cap as i32);

    // Feedback adaptation: PAM strengthens Math gain, PPL1 suppresses Physics gain.
    let math_before = router.channel_gains_q8[CognitiveChannel::Math.index()];
    let phys_before = router.channel_gains_q8[CognitiveChannel::Physics.index()];
    router.update_gain_from_feedback(CognitiveChannel::Math.index(), 256, 0);
    router.update_gain_from_feedback(CognitiveChannel::Physics.index(), 0, 256);
    assert!(router.channel_gains_q8[CognitiveChannel::Math.index()] > math_before);
    assert!(router.channel_gains_q8[CognitiveChannel::Physics.index()] < phys_before);

    // 10,000 consecutive adversarial routing + feedback ticks: 0 Ch24 divergences!
    let mut rng = SplitMix64::new(0x7468_616c_0005);
    for tick in 0..10_000u64 {
        let c = TorusCoord::from_hash(rng.next_u64());
        let mut errs = [0i32; 6];
        for e in &mut errs {
            *e = ((rng.next_u64() % 20000) as i32) - 10000;
        }
        let novelty = (rng.next_u64() % 4096) as i32;
        let dec = router.route_signal(&c, errs, novelty);
        assert!(dec.ch24_stable, "Thalamus Ch24 instability at tick {tick}");
        assert!(dec.total_allocated_q8 <= dec.budget_cap as i32);
        assert!(dec.active_channels.len() <= router.top_k as usize);

        let ch = (tick as usize) % 6;
        if tick % 2 == 0 {
            router.update_gain_from_feedback(ch, 2048, 0);
        } else {
            router.update_gain_from_feedback(ch, 0, 2048);
        }
    }

    assert_eq!(router.divergence_count, 0);
    assert!(router.verify_ch24());
    for &g in &router.channel_gains_q8 {
        assert!((THALAMUS_GAIN_MIN_Q8..=THALAMUS_GAIN_MAX_Q8).contains(&g));
    }
}

#[test]
fn hippocampus_oneshot_recall_without_catastrophic_forgetting() {
    let mut brain = GearCortex::new(505_001);

    // 1. Train baseline cortical long-term memories.
    for _ in 0..3 {
        brain.process_text("사과는 과일이다");
        brain.process_text("기어 는 격자");
    }
    assert!(brain.recall("사과", 2).iter().any(|w| w == "과일"));
    assert!(brain.recall("기어", 2).iter().any(|w| w == "격자"));

    // Snapshot cortical synapses before one-shot CA3 encoding.
    let synapses_snapshot = brain.cortex.synapses.edges.clone();

    // 2. Encode a brand-new complex fact in ONE shot + 20 distractor engrams into Hippocampus CA3.
    let fact_coord = TorusCoord::from_symbol("달의 인력은 조수간만을 일으킨다");
    let fact_id = brain.hippocampus_ca3.encode_oneshot(
        &fact_coord,
        "달의 인력은 조수간만을 일으킨다".to_string(),
        320,
        true,
        brain.cortex.tick,
    );
    for i in 0..20u64 {
        let d_coord = TorusCoord::from_symbol(&format!("배경문맥_교란항목_{i}"));
        brain.hippocampus_ca3.encode_oneshot(
            &d_coord,
            format!("배경문맥 교란항목 {i}"),
            120,
            false,
            brain.cortex.tick + i,
        );
    }

    // Zero cortical overwrite: existing cortical synapses are bit-for-bit untouched!
    assert_eq!(brain.cortex.synapses.edges, synapses_snapshot);
    assert!(brain.recall("사과", 2).iter().any(|w| w == "과일"));
    assert!(brain.recall("기어", 2).iter().any(|w| w == "격자"));

    // 3. Exact cue 1-shot recall succeeds immediately with full 256/256 cosine similarity.
    let exact_hits = brain.hippocampus_ca3.recall_pattern_complete(&fact_coord, 3);
    assert!(!exact_hits.is_empty());
    assert_eq!(exact_hits[0].0.id, fact_id);
    assert_eq!(exact_hits[0].1, 256);

    // 4. Partial/corrupted cue (3 of 12 prime rings perturbed) still completes the exact engram!
    let mut partial_cue = fact_coord;
    for r in [0usize, 3, 7] {
        partial_cue.phases[r] = ((partial_cue.phases[r] as usize + 3) % PRIMES[r]) as u8;
    }
    let partial_hits = brain.hippocampus_ca3.recall_pattern_complete(&partial_cue, 3);
    assert!(!partial_hits.is_empty());
    assert_eq!(
        partial_hits[0].0.id, fact_id,
        "CA3 pattern completion must recover engram from 9/12 partial rings: {partial_hits:?}"
    );
    assert!(partial_hits[0].1 >= 180);

    // 5. Sharp-Wave Ripple sampling prioritizes verified high-salience engrams & Sleep consolidates them.
    let mut ca3_standalone = HippocampusCa3::default();
    ca3_standalone.encode_oneshot(&TorusCoord::from_integer(1), "low_noise".to_string(), 64, false, 1);
    let vip_id = ca3_standalone.encode_oneshot(
        &TorusCoord::from_integer(2),
        "[Math] 1+1 => 2".to_string(),
        400,
        true,
        2,
    );
    let ripples = ca3_standalone.sample_sharp_wave_ripples(1);
    assert_eq!(ripples.len(), 1);
    assert_eq!(ripples[0].id, vip_id);
    assert_eq!(ca3_standalone.engrams.iter().find(|e| e.id == vip_id).unwrap().replay_count, 1);

    let sleep = brain.sleep_consolidate(16);
    assert!(sleep.all_ch24_stable);
    assert!(sleep.ca3_ripples_replayed >= 1);
    assert!(sleep.cerebellum_macros_compiled >= 1);
    assert!(sleep.bg_fatigue_reset);
    assert!(brain.recall("사과", 2).iter().any(|w| w == "과일"));
}

#[test]
fn cerebellum_compile_fastpath_and_climbing_fiber_prune() {
    let mut brain = GearCortex::new(505_002);

    // 1. First pass on a novel quadratic equation -> Basal Ganglia selects DeepL4Rollout,
    //    verifies exact roots via SymbolicMathPort, and auto-compiles a Cerebellum macro!
    let run1 = brain.cognitive_cycle("2*x^2 - 5*x + 2 == 0");
    assert!(run1.all_ch24_stable);
    assert!(run1.verified);
    assert_eq!(run1.strategy.selected, CognitiveStrategy::DeepL4Rollout);
    assert!(!run1.fast_path_hit);
    assert!(run1.cerebellum_compiled);
    assert_eq!(run1.answer, "x = 1/2, 2");
    assert_eq!(brain.cerebellum.macros.len(), 1);

    // 2. Second pass on identical/whitespace-variant problem -> Cerebellum 1-tick fast intuition hit!
    let run2 = brain.cognitive_cycle("2*x^2  -  5*x  +  2  ==  0");
    assert!(run2.all_ch24_stable);
    assert!(run2.verified);
    assert!(run2.cerebellum_matched);
    assert_eq!(run2.strategy.selected, CognitiveStrategy::FastCerebellum);
    assert!(run2.fast_path_hit);
    assert_eq!(run2.answer, "x = 1/2, 2");
    assert!(brain.cerebellum.total_hits >= 1);

    // 3. Same fast-path compilation for SI dimensional Physics verification (`E == m*v^2/2`),
    //    while invalid formula (`E == m*v`) is REJECTED and NEVER compiled into Cerebellum!
    let phys1 = brain.cognitive_cycle("E == m*v^2/2");
    assert!(phys1.verified);
    assert_eq!(phys1.strategy.selected, CognitiveStrategy::DeepL4Rollout);
    assert!(phys1.cerebellum_compiled);

    let phys2 = brain.cognitive_cycle("E == m*v^2/2");
    assert!(phys2.verified);
    assert_eq!(phys2.strategy.selected, CognitiveStrategy::FastCerebellum);
    assert!(phys2.fast_path_hit);

    let macros_before_bad = brain.cerebellum.macros.len();
    let bad_phys = brain.cognitive_cycle("E == m*v");
    assert!(!bad_phys.verified);
    assert!(!bad_phys.cerebellum_compiled);
    assert!(bad_phys.ppl1_q8 > 0);
    assert_eq!(brain.cerebellum.macros.len(), macros_before_bad);

    // 4. Climbing Fiber Error (`PPL1`) immediately suppresses and prunes a wrong cerebellar macro!
    let mut cer = CerebellumCompiler::new();
    let bad_cue = TorusCoord::from_symbol("hallucinated_rule");
    cer.compile_from_verified(&bad_cue, DOMAIN_PHYSICS, "WRONG_ANSWER".to_string(), 192);
    assert!(cer.predict_fast(&bad_cue, DOMAIN_PHYSICS).is_some());
    assert!(cer.macros[0].confidence_q8 >= CEREBELLUM_CONF_THRESHOLD_Q8);

    // Inject Climbing Fiber Error (PPL1 = 256 -> decay 384 -> confidence drops to 0 < 64 -> auto-pruned!).
    let pruned = cer.climbing_fiber_error(0, 256);
    assert!(pruned, "Climbing Fiber Error must prune hallucinated macro");
    assert!(cer.macros.is_empty());
    assert!(cer.predict_fast(&bad_cue, DOMAIN_PHYSICS).is_none());
    assert_eq!(cer.total_pruned, 1);

    // Also verify domain isolation: Math macro does not fire under Physics tag.
    let math_cue = TorusCoord::from_symbol("diff x^2");
    cer.compile_from_verified(&math_cue, DOMAIN_MATH, "2*x".to_string(), 256);
    assert!(cer.predict_fast(&math_cue, DOMAIN_MATH).is_some());
    assert!(cer.predict_fast(&math_cue, DOMAIN_PHYSICS).is_none());
}

#[test]
fn basal_ganglia_go_nogo_adaptation_and_serde_compat() {
    let mut bg = BasalGanglia::new();
    let err = 300;
    let hippo = 220;
    let cereb = 0;
    let bucket = compute_state_bucket(err, hippo, cereb);

    // Initially high epistemic error favors DeepL4Rollout over RecallHippocampus.
    let initial = bg.select_strategy(bucket, cereb, hippo, err);
    assert!(initial.ch24_stable);
    assert_eq!(initial.selected, CognitiveStrategy::DeepL4Rollout);

    // Repeated PPL1 on DeepL4Rollout + PAM on RecallHippocampus flips D1/D2 competition!
    for _ in 0..6 {
        bg.reinforce_decision(bucket, CognitiveStrategy::DeepL4Rollout, 0, 256);
        bg.reinforce_decision(bucket, CognitiveStrategy::RecallHippocampus, 256, 0);
    }
    let adapted = bg.select_strategy(bucket, cereb, hippo, err);
    assert!(adapted.ch24_stable);
    assert_eq!(
        adapted.selected,
        CognitiveStrategy::RecallHippocampus,
        "Basal Ganglia Go/No-Go must adapt strategy from PAM/PPL1: {adapted:?}"
    );

    // High cumulative fatigue triggers autonomous TriggerSleep strategy.
    bg.stamina_fatigue_q8 = 820;
    let fatigued = bg.select_strategy(bucket, cereb, hippo, err);
    assert_eq!(fatigued.selected, CognitiveStrategy::TriggerSleep);
    bg.reinforce_decision(bucket, CognitiveStrategy::TriggerSleep, 256, 0);
    assert_eq!(bg.stamina_fatigue_q8, 0);

    // 10,000 reinforcement ticks remain strictly Ch24-bounded!
    for tick in 0..10_000u64 {
        let b = (tick as usize) % 8;
        let s = CognitiveStrategy::from_index((tick as usize) % 5);
        if tick % 2 == 0 {
            bg.reinforce_decision(b, s, 1024, 0);
        } else {
            bg.reinforce_decision(b, s, 0, 1024);
        }
    }
    assert!(bg.verify_ch24());
    assert!(bg.stamina_fatigue_q8 <= BG_MAX_FATIGUE_Q8);
    for row in &bg.go_weights_q8 {
        for &w in row {
            assert!((0..=BG_MAX_WEIGHT_Q8).contains(&w));
        }
    }

    // Legacy v0.3/v0.4 JSON snapshot (missing thalamus, hippocampus_ca3, cerebellum, basal_ganglia)
    // must deserialize cleanly via #[serde(default)]!
    let legacy_v04_json = r#"{
        "cortex": { "tick": 777 },
        "lang": {},
        "sleep_sessions": 3
    }"#;
    let restored = GearCortex::from_json(legacy_v04_json).expect("legacy v0.1-v0.4 JSON compat");
    assert_eq!(restored.cortex.tick, 777);
    assert_eq!(restored.sleep_sessions, 3);
    assert!(restored.thalamus.verify_ch24());
    assert!(restored.hippocampus_ca3.verify_ch24());
    assert!(restored.cerebellum.verify_ch24());
    assert!(restored.basal_ganglia.verify_ch24());
    assert!(restored.stats().all_ch24_stable);

    // Full v0.5 JSON round-trip preserves all 4 circuits accurately.
    let mut brain = GearCortex::new(505_005);
    brain.cognitive_cycle("2*x^2 - 5*x + 2 == 0");
    brain.cognitive_cycle("2*x^2 - 5*x + 2 == 0");
    let v05_json = brain.to_json().expect("serialize v0.5 GearCortex");
    let v05_restored = GearCortex::from_json(&v05_json).expect("deserialize v0.5 GearCortex");
    assert_eq!(brain, v05_restored);
    assert_eq!(v05_restored.cerebellum.macros.len(), 1);
    assert!(!v05_restored.hippocampus_ca3.engrams.is_empty());
    assert!(v05_restored.thalamus.total_routes >= 2);
}

#[test]
fn broca_self_listening_convergence_and_basal_ganglia_hook() {
    let mut brain = GearCortex::new(606_001);

    // 1. Arcuate Fasciculus self-listening babble training raises fidelity_q8 cleanly!
    let rep = brain.babble_train(48);
    assert!(rep.all_ch24_stable);
    assert!(
        rep.late_avg_fidelity_q8 > rep.early_avg_fidelity_q8,
        "expected late fidelity > early fidelity: {rep:?}"
    );
    assert!(rep.pass_count > 0);
    assert!(!brain.broca.motor_syntax_synapses.is_empty());

    // 2. BasalGanglia organically routes "발화" to CognitiveStrategy::BrocaSpeak, executing BrocaArea!
    let cycle = brain.cognitive_cycle("발화");
    assert!(cycle.all_ch24_stable);
    assert_eq!(cycle.strategy.selected, CognitiveStrategy::BrocaSpeak);
    assert!(cycle.broca_utterance.as_deref().is_some_and(|s| !s.is_empty()));
    assert!(
        brain.basal_ganglia.strategy_counts[CognitiveStrategy::BrocaSpeak.index()] > 0,
        "BasalGanglia BrocaSpeak counter must increment"
    );
    assert_ne!(
        brain.thalamus.channel_gains_q8[CognitiveChannel::Broca.index()],
        256,
        "Thalamus Broca channel gain must receive PAM/PPL1 feedback"
    );

    // 3. Sleep Replay consolidates high-fidelity Broca syntax synapses & survives JSON roundtrip!
    let sleep = brain.sleep_consolidate(16);
    assert!(sleep.all_ch24_stable);
    assert!(sleep.broca_consolidated > 0);
    assert!(brain.broca.consolidated_count() > 0);

    let json = brain.to_json().expect("serialize v0.6 brain");
    let restored = GearCortex::from_json(&json).expect("deserialize v0.6 brain");
    assert_eq!(brain, restored);
    assert_eq!(
        restored.broca.consolidated_count(),
        brain.broca.consolidated_count()
    );

    // Backward compatibility: v0.5 JSON lacking `broca` restores cleanly with Ch24 defaults.
    let v05_only_json = r#"{"cortex":{"tick":555},"sleep_sessions":2}"#;
    let legacy = GearCortex::from_json(v05_only_json).expect("v0.5 JSON backward compat");
    assert_eq!(legacy.cortex.tick, 555);
    assert!(legacy.broca.verify_ch24());
    assert!(legacy.stats().all_ch24_stable);
}

#[test]
fn broca_referential_game_two_cortex_convergence() {
    let mut speaker = GearCortex::new(606_002);
    let mut listener = GearCortex::new(606_003);

    // Ground speaker with a verified math theorem & physics law before playing the referential game.
    assert!(speaker.solve_math_str("diff 3*x^2 + 2*x").unwrap().verified);
    assert!(speaker.solve_physics_str("E == m*c^2").unwrap().verified);
    speaker.sleep_consolidate(12);

    let rep = speaker.run_referential_game(&mut listener, 48);
    assert!(rep.all_ch24_stable);
    assert!(rep.num_targets >= 4);
    assert!(
        rep.late_success_pct > rep.early_success_pct || rep.late_success_pct >= 80,
        "2-cortex referential game must converge to high late communication accuracy: {rep:?}"
    );
    assert!(
        rep.late_success_pct >= 75,
        "late success rate must reach >= 75%: {rep:?}"
    );
    assert!(rep.total_successes > 0);
    assert!(!rep.sample_exchanges.is_empty());
}

#[test]
fn advanced_math_snf_homology_linalg_groebner_exact() {
    // 1. Exact integer Smith Normal Form (`diag(2, 6, 12)` classic benchmark).
    let m_snf = parse_int_matrix("[[2, 4, 4], [-6, 6, 12], [10, -4, -16]]").unwrap();
    let snf = smith_normal_form(&m_snf).unwrap();
    assert_eq!(snf.invariant_factors, vec![2, 6, 12]);
    assert_eq!(snf.rank, 3);
    assert_eq!(snf.nullity, 0);

    // 2. Chain complex Homology: Torus T^2 (beta_1=2), Sphere S^2 (beta_1=0), Klein bottle (beta_1=1, Z/2Z)!
    let d1_torus = parse_int_matrix("[[0, 0]]").unwrap();
    let d2_torus = parse_int_matrix("[[0], [0]]").unwrap();
    let h_torus = compute_homology(&d1_torus, &d2_torus).unwrap();
    assert_eq!(h_torus.betti_number, 2);
    assert!(h_torus.torsion_factors.is_empty());

    let d1_sphere = parse_int_matrix("[[1, -1], [-1, 1]]").unwrap();
    let d2_sphere = parse_int_matrix("[[1], [1]]").unwrap();
    let h_sphere = compute_homology(&d1_sphere, &d2_sphere).unwrap();
    assert_eq!(h_sphere.betti_number, 0);
    assert!(h_sphere.torsion_factors.is_empty());

    let d1_klein = parse_int_matrix("[[0, 0]]").unwrap();
    let d2_klein = parse_int_matrix("[[0], [2]]").unwrap();
    let h_klein = compute_homology(&d1_klein, &d2_klein).unwrap();
    assert_eq!(h_klein.betti_number, 1);
    assert_eq!(h_klein.torsion_factors, vec![2]);

    // Chain complex violation (`d1 * d2 != 0`) MUST be rejected via PPL1 (0% hallucination)!
    let mut math_port = AdvancedMathPort::new();
    let bad_chain = math_port.act(&MotorCommand {
        kind: MotorKind::MathVerify,
        text: Some("HOMOLOGY: d1=[[1, 0]] d2=[[1], [0]]".to_string()),
        action_id: 0,
        target_coord: None,
        confidence: Gear16::ONE,
    });
    assert!(!bad_chain.accepted);
    assert!(bad_chain.penalty_ppl1.raw() > 0);

    // 3. Exact Rational Linear Algebra: Determinant, Rank, Nullspace, Characteristic Polynomial!
    let upper3 = parse_rat_matrix("[[2, 1, 0], [0, 3, 1], [0, 0, 5]]").unwrap();
    let la3 = analyze_linalg(&upper3).unwrap();
    assert_eq!(la3.rank, 3);
    assert_eq!(la3.determinant, Some(Rational::from_int(30)));
    assert!(la3.nullspace.is_empty());
    assert_eq!(la3.char_poly.as_deref(), Some("x^3 - 10*x^2 + 31*x - 30"));

    let singular = parse_rat_matrix("[[1, 2, 3], [2, 4, 6], [0, 0, 0]]").unwrap();
    let la_sing = analyze_linalg(&singular).unwrap();
    assert_eq!(la_sing.rank, 1);
    assert_eq!(la_sing.determinant, Some(Rational::ZERO));
    assert_eq!(la_sing.nullspace.len(), 2);
    // Verify A * v == 0 exactly for every nullspace basis vector!
    for v in &la_sing.nullspace {
        for row in &singular.data {
            let mut dot = Rational::ZERO;
            for (&a, &x) in row.iter().zip(v.iter()) {
                dot = dot.checked_add(a.checked_mul(x).unwrap()).unwrap();
            }
            assert!(dot.is_zero());
        }
    }

    // 4. Multivariate Groebner Basis over Q[x, y, z] & exact ideal membership!
    let gens = vec![
        parse_multipoly("x^2 - y").unwrap(),
        parse_multipoly("x*y - 1").unwrap(),
    ];
    let in_q = parse_multipoly("x^3 - 1").unwrap();
    let g_in = evaluate_groebner(&gens, Some(&in_q)).unwrap();
    assert_eq!(g_in.in_ideal, Some(true));
    assert_eq!(g_in.remainder.as_deref(), Some("0"));

    let out_q = parse_multipoly("x + y").unwrap();
    let g_out = evaluate_groebner(&gens, Some(&out_q)).unwrap();
    assert_eq!(g_out.in_ideal, Some(false));
    assert_ne!(g_out.remainder.as_deref(), Some("0"));

    // 5. Integrated into cognitive_cycle -> Run 1 DeepL4Rollout compiles to Cerebellum -> Run 2 FastCerebellum!
    let mut brain = GearCortex::new(606_004);
    let c1 = brain.cognitive_cycle("HOMOLOGY: klein");
    assert!(c1.verified);
    assert_eq!(c1.strategy.selected, CognitiveStrategy::DeepL4Rollout);
    assert!(c1.cerebellum_compiled);
    assert!(c1.answer.contains("Z/2Z"));

    let c2 = brain.cognitive_cycle("HOMOLOGY: klein");
    assert!(c2.verified);
    assert_eq!(c2.strategy.selected, CognitiveStrategy::FastCerebellum);
    assert!(c2.fast_path_hit);
}

#[test]
fn advanced_physics_lagrangian_noether_and_tensor_guard() {
    // 1. Harmonic oscillator Lagrangian: `1/2*m*dq^2 - 1/2*k*q^2` => `m*ddq + k*q == 0`.
    let sho = analyze_lagrangian("1/2*m*dq^2 - 1/2*k*q^2", Some("m*ddq + k*q == 0")).unwrap();
    assert!(sho.verified);
    assert!(!sho.cyclic_coordinate);
    assert!(sho.noether_conserved_momentum.is_none());
    assert!(sho.euler_lagrange_eq.contains("ddq"));
    assert!(sho.euler_lagrange_eq.contains("k*q"));

    // 2. Free particle Lagrangian: `1/2*m*dq^2` => cyclic coordinate q -> Noether momentum `p = m*dq = const`!
    let free = analyze_lagrangian("1/2*m*dq^2", None).unwrap();
    assert!(free.verified);
    assert!(free.cyclic_coordinate);
    assert_eq!(free.conjugate_momentum, "dq*m");
    assert!(
        free.noether_conserved_momentum
            .as_deref()
            .is_some_and(|s| s.contains("뇌터")),
        "expected Noether momentum conservation: {free:?}"
    );

    // 3. Wrong claimed E-L equation MUST be rejected via PPL1!
    let bad_sho = analyze_lagrangian("1/2*m*dq^2 - 1/2*k*q^2", Some("m*ddq - k*q == 0")).unwrap();
    assert!(!bad_sho.verified);

    // 4. Tensor algebra: Symmetric x Antisymmetric contraction vanishes identically (`== 0`)!
    let t_zero = verify_tensor_expr("S^{mu,nu} * A_{mu,nu} == 0");
    assert!(t_zero.valid);
    assert!(t_zero.vanishes_by_symmetry);

    let t_em = verify_tensor_expr("g_{a,b} * F^{a,b} == 0");
    assert!(t_em.valid);
    assert!(t_em.vanishes_by_symmetry);

    let t_cov = verify_tensor_expr("T^{a}_{b} * V^{b} == W^{a}");
    assert!(t_cov.valid);

    // Illegal tensor expressions MUST be 100% rejected via PPL1!
    let mut phys_port = AdvancedPhysicsPort::new();
    for illegal in [
        "TENSOR: S^{mu,nu} * A_{mu,nu} == 1",
        "TENSOR: T^{a,a} * V_{a}",
        "TENSOR: T^{a,b} * V^{b}",
        "TENSOR: T^{a} == W^{b}",
    ] {
        let out = phys_port.act(&MotorCommand {
            kind: MotorKind::PhysicsVerify,
            text: Some(illegal.to_string()),
            action_id: 0,
            target_coord: None,
            confidence: Gear16::ONE,
        });
        assert!(!out.accepted, "illegal tensor expression must be rejected: {illegal}");
        assert!(out.penalty_ppl1.raw() > 0);
    }

    // 5. Integrated into cognitive_cycle -> 1st pass DeepL4Rollout, 2nd pass FastCerebellum!
    let mut brain = GearCortex::new(606_005);
    let p1 = brain.cognitive_cycle("TENSOR: S^{mu,nu} * A_{mu,nu} == 0");
    assert!(p1.verified);
    assert_eq!(p1.strategy.selected, CognitiveStrategy::DeepL4Rollout);
    assert!(p1.cerebellum_compiled);

    let p2 = brain.cognitive_cycle("TENSOR: S^{mu,nu} * A_{mu,nu} == 0");
    assert!(p2.verified);
    assert_eq!(p2.strategy.selected, CognitiveStrategy::FastCerebellum);
    assert!(p2.fast_path_hit);
}

#[test]
fn autonomous_conjecture_prover_to_cerebellum_and_broca() {
    // 1. Verify BuiltinExact fallback backend directly (valid pass vs false PPL1 reject).
    let mut offline_prover = Lean4ProverPort::builtin_only();
    assert_eq!(offline_prover.backend, ProverBackend::BuiltinExact);
    let ok_id = offline_prover.verify_statement("PROVE: (x + 4)^2 == x^2 + 8*x + 16");
    assert!(ok_id.accepted);
    assert_eq!(ok_id.backend, ProverBackend::BuiltinExact);
    let bad_id = offline_prover.verify_statement("PROVE: (x + 4)^2 == x^2 + 16");
    assert!(!bad_id.accepted);
    assert!(bad_id.ppl1_q8 > 0);

    // 2. Verify live auto-detected Lean4ProverPort (uses real Lean 4 when installed, else BuiltinExact).
    let mut live_prover = Lean4ProverPort::new();
    let live_ok = live_prover.verify_statement("MOD: 2^10 mod 17 == 4");
    assert!(live_ok.accepted);
    let live_bad = live_prover.verify_statement("MOD: 2^10 mod 17 == 5");
    assert!(!live_bad.accepted);

    // 3. Autonomous Sleep Conjecture discovery -> permanent lemmas + Cerebellum compile + CA3 verified + Broca speak!
    let mut brain = GearCortex::new(606_006);
    let conj = brain.sleep_conjecture(8);
    assert!(conj.all_ch24_stable);
    assert_eq!(conj.attempted, 8);
    assert!(
        conj.proved_count >= 5,
        "autonomous conjecture engine must verify novel theorems: {conj:?}"
    );
    assert!(
        conj.rejected_count >= 1,
        "false adversarial conjecture probe must be rejected via PPL1: {conj:?}"
    );
    assert!(!conj.new_lemmas.is_empty());
    assert!(brain.cortex.lemmas.len() >= conj.new_lemmas.len());
    assert_eq!(conj.cerebellum_compiled, conj.proved_count);
    assert_eq!(conj.ca3_verified_recorded, conj.proved_count);

    // A newly discovered & compiled conjecture hits FastCerebellum immediately in cognitive_cycle!
    let discovered_stmt = conj.new_lemmas[0].statement.clone();
    let fast_check = brain.cognitive_cycle(&discovered_stmt);
    assert!(fast_check.verified);
    assert_eq!(
        fast_check.strategy.selected,
        CognitiveStrategy::FastCerebellum,
        "conjecture compiled into Cerebellum must hit FastCerebellum: {fast_check:?}"
    );
    assert!(fast_check.fast_path_hit);

    // Train Broca briefly & speak the newly discovered lemma via BasalGanglia::BrocaSpeak!
    let btrain = brain.babble_train(16);
    assert!(btrain.all_ch24_stable);
    let spoken = brain.cognitive_cycle("발화");
    assert!(spoken.all_ch24_stable);
    assert_eq!(spoken.strategy.selected, CognitiveStrategy::BrocaSpeak);
    assert!(spoken.broca_utterance.as_deref().is_some_and(|s| !s.is_empty()));
}

#[test]
fn broca_dual_reward_fluency_and_grammar_emergence() {
    let mut brain = GearCortex::new(707_001);

    // 1. Ground Wernicke on the 50-sentence Korean syntax corpus + automatic sleep consolidation.
    let ground = brain.ground_korean_syntax();
    assert!(ground.all_ch24_stable);
    assert!(ground.sentences_ingested >= 40);
    assert!(ground.bigrams_learned > 50);
    assert!(ground.trigrams_learned > 50);
    assert!(ground.engrams_encoded >= 40);

    // 2. Direct Wernicke syntactic fluency audit (`score_syntactic_fluency_q8(&[u32])`):
    //    natural particle+predicate Korean >> telegraphic noun list >> consecutive repetition!
    let ids_of = |s: &str| -> Vec<u32> {
        s.split_whitespace()
            .map(LanguageChannel::token_u32_id)
            .collect()
    };
    let fluent_score = brain
        .lang
        .score_syntactic_fluency_q8(&ids_of("달 의 인력 으로 파도 가 발생한다"));
    let compound_score = brain
        .lang
        .score_syntactic_fluency_q8(&ids_of("외력 이 없기 때문에 운동량 은 보존된다"));
    let telegraphic_score = brain
        .lang
        .score_syntactic_fluency_q8(&ids_of("달 인력 파도 발생"));
    let dup_score = brain.lang.score_syntactic_fluency_q8(&ids_of("달 달"));

    assert!(
        fluent_score >= 190,
        "fluent Korean must score high on Wernicke fluency: {fluent_score}"
    );
    assert!(
        compound_score >= 190,
        "compound causal Korean must score high on Wernicke fluency: {compound_score}"
    );
    assert!(
        fluent_score > telegraphic_score + 100,
        "fluent ({fluent_score}) must dramatically beat telegraphic ({telegraphic_score})"
    );
    assert!(
        dup_score <= 32,
        "consecutive repetition '달 달' must score very low: {dup_score}"
    );

    // 3. Dual-Reward babbling (`/babble 64`) raises BOTH fidelity_q8 AND fluency_q8,
    //    increases particle+predicate grammar ratio, and populates 2nd-order trigram synapses!
    let rep = brain.babble_train(64);
    assert!(rep.all_ch24_stable);
    assert!(
        rep.late_avg_fidelity_q8 > rep.early_avg_fidelity_q8,
        "fidelity must climb from early to late: {rep:?}"
    );
    assert!(
        rep.late_avg_fluency_q8 > rep.early_avg_fluency_q8,
        "Wernicke syntactic fluency must climb from early to late: {rep:?}"
    );
    assert!(
        rep.late_grammar_ratio_pct > rep.early_grammar_ratio_pct,
        "particle+predicate grammatical ratio must increase significantly: {rep:?}"
    );
    assert!(
        rep.late_grammar_ratio_pct >= 75,
        "late particle+predicate ratio should reach >= 75%: {rep:?}"
    );
    assert!(
        brain
            .broca
            .motor_syntax_synapses
            .iter()
            .any(|s| s.prev2_token_id != 0 && s.weight_q8 > 0),
        "2nd-order trigram Broca motor-syntax synapses must emerge during Dual-Reward babbling"
    );
    assert!(!rep.early_sample_utterance.is_empty());
    assert!(!rep.sample_utterance.is_empty());
}

#[test]
fn broca_self_repair_and_talk_loop() {
    // 1. Verify Self-Repair triggers cleanly when an untrained Broca cortex first attempts `/talk`.
    let mut fresh = GearCortex::new(707_002);
    assert!(fresh.ground_korean_syntax().all_ch24_stable);
    let repaired_turn = fresh.talk("외력이 없으면 운동량은 어떻게 돼?");
    assert!(repaired_turn.all_ch24_stable);
    assert!(!repaired_turn.utterance.is_empty());
    assert!(
        repaired_turn.self_repaired || repaired_turn.passed,
        "untrained Broca /talk must either pass or engage Self-Repair: {repaired_turn:?}"
    );
    if repaired_turn.self_repaired {
        assert!(fresh.broca.total_self_repairs >= 1);
    }

    // 2. Train Broca via Dual-Reward babbling & verify 3 conversational `/talk` turns end-to-end.
    let mut brain = GearCortex::new(707_003);
    assert!(brain.ground_korean_syntax().all_ch24_stable);
    let b = brain.babble_train(64);
    assert!(b.all_ch24_stable);
    assert!(brain.sleep_consolidate(16).all_ch24_stable);

    let t1 = brain.talk("달의 인력으로 파도가 왜 발생해?");
    assert!(t1.all_ch24_stable);
    assert!(!t1.utterance.is_empty());
    assert!(t1.fidelity_q8 >= 128, "t1 fidelity too low: {t1:?}");
    assert!(t1.fluency_q8 >= 128, "t1 fluency too low: {t1:?}");
    assert!(t1.passed, "t1 should pass Dual-Reward self-listening: {t1:?}");

    let t2 = brain.talk("외력이 없으면 운동량은 어떻게 돼?");
    assert!(t2.all_ch24_stable);
    assert!(!t2.utterance.is_empty());
    assert!(t2.clauses_planned >= 2, "compound causal thought should plan 2 clauses: {t2:?}");
    assert!(t2.fidelity_q8 >= 128, "t2 fidelity too low: {t2:?}");
    assert!(t2.fluency_q8 >= 128, "t2 fluency too low: {t2:?}");

    let t3 = brain.talk("HOMOLOGY: torus");
    assert!(t3.all_ch24_stable);
    assert!(t3.cycle.verified, "PhD homology verification must pass inside /talk: {t3:?}");
    assert!(!t3.utterance.is_empty());
    assert!(t3.fluency_q8 >= 100, "t3 Broca fluency must be grounded: {t3:?}");
    assert!(brain.basal_ganglia.strategy_counts[CognitiveStrategy::BrocaSpeak.index()] >= 3);
}

#[test]
fn v07_serde_backward_compat() {
    // 1. Legacy v0.1 JSON (6-prime TorusCoord, no v0.2–v0.7 fields) restores cleanly.
    let v01_json = r#"{
        "cortex": {"tick": 12},
        "lang": {
            "lexicon": {
                "1": {
                    "hash": 1,
                    "text": "사과",
                    "coord": {"phases": [1, 2, 3, 4, 5, 6]},
                    "count": 3,
                    "familiarity": 128,
                    "consolidated": true
                }
            }
        }
    }"#;
    let from_v01 = GearCortex::from_json(v01_json).expect("v0.1 JSON compat");
    assert_eq!(from_v01.cortex.tick, 12);
    assert_eq!(from_v01.lang.vocab_size(), 1);
    assert!(from_v01.broca.verify_ch24());
    assert!(from_v01.lang.verify_ch24());
    assert!(from_v01.stats().all_ch24_stable);

    // 2. Legacy v0.2 JSON (8-prime TorusCoord, no v0.5–v0.7 fields) restores cleanly.
    let v02_json = r#"{
        "cortex": {"tick": 202},
        "lang": {
            "lexicon": {
                "2": {
                    "hash": 2,
                    "text": "파도",
                    "coord": {"phases": [1, 2, 3, 4, 5, 6, 7, 8]},
                    "count": 2,
                    "familiarity": 200,
                    "consolidated": false
                }
            }
        }
    }"#;
    let from_v02 = GearCortex::from_json(v02_json).expect("v0.2 JSON compat");
    assert_eq!(from_v02.cortex.tick, 202);
    assert!(from_v02.broca.verify_ch24());
    assert!(from_v02.lang.verify_ch24());
    assert!(from_v02.stats().all_ch24_stable);

    // 3. Legacy v0.6 JSON (has `broca.motor_syntax_synapses` WITHOUT `prev2_token_id`,
    //    `total_self_repairs`, `last_fluency_q8`, and `lang` WITHOUT `word_bigrams`/`word_trigrams`).
    let v06_json = r#"{
        "cortex": {"tick": 606},
        "lang": {"utterances_seen": 9},
        "broca": {
            "motor_syntax_synapses": [
                {
                    "residual_hash": 12345,
                    "prev_token_id": 111,
                    "next_token_id": 222,
                    "weight_q8": 200,
                    "hits": 4,
                    "consolidated": true
                }
            ],
            "total_utterances": 7,
            "total_self_listens": 7,
            "passed_self_listens": 6,
            "last_fidelity_q8": 210,
            "last_utterance": "사과 과일"
        }
    }"#;
    let from_v06 = GearCortex::from_json(v06_json).expect("v0.6 JSON compat");
    assert_eq!(from_v06.cortex.tick, 606);
    assert_eq!(from_v06.broca.motor_syntax_synapses.len(), 1);
    assert_eq!(from_v06.broca.motor_syntax_synapses[0].prev2_token_id, 0);
    assert_eq!(from_v06.broca.motor_syntax_synapses[0].weight_q8, 200);
    assert_eq!(from_v06.broca.total_self_repairs, 0);
    assert_eq!(from_v06.broca.last_fluency_q8, 0);
    assert!(from_v06.lang.word_bigrams.is_empty());
    assert!(from_v06.broca.verify_ch24());
    assert!(from_v06.lang.verify_ch24());
    assert!(from_v06.stats().all_ch24_stable);

    // 3. Full v0.7 round-trip preserves 2nd-order Broca synapses & Wernicke fluency n-grams identically!
    let mut brain = GearCortex::new(707_004);
    brain.ground_korean_syntax();
    brain.babble_train(24);
    brain.sleep_consolidate(8);
    let json = brain.to_json().expect("serialize v0.7 GearCortex");
    let restored = GearCortex::from_json(&json).expect("deserialize v0.7 GearCortex");
    assert_eq!(brain, restored);
    assert_eq!(restored.lang.word_bigrams.len(), brain.lang.word_bigrams.len());
    assert_eq!(restored.lang.word_trigrams.len(), brain.lang.word_trigrams.len());
    assert!(restored.broca.verify_ch24());
    assert!(restored.lang.verify_ch24());
}

#[test]
fn pet_brain_affordances_social_bonding_and_broca_emergence() {
    let mut pet = PetCognitiveKernel::new_grounded(808_001);
    assert!(pet.grounded);
    assert!(pet.verify_ch24());
    let base_engrams = pet.cortex.hippocampus_ca3.engrams.len();
    assert!(base_engrams >= 32, "pet syntax grounding must populate CA3 engrams");
    assert!(!pet.cortex.broca.motor_syntax_synapses.is_empty());

    // 1. Ball play affordance -> Basal Ganglia selects BallPlay, encodes CA3 memory & speaks via Broca!
    let ball_sensors = PetEnvSensors {
        ball_dist_q8: 128,   // 0.5m
        ball_speed_q8: 384,  // rolling briskly
        ball_interaction: true,
        prop_dist_q8: 2048,
        water_dist_q8: 2560,
        grass_dist_q8: 2560,
        peer_dist_q8: 4096,
        owner_dist_q8: 1280,
        novelty_q8: 96,
        ..PetEnvSensors::default()
    };
    let d_ball = pet.step_pet_cognition(&ball_sensors, true);
    assert!(d_ball.all_ch24_stable);
    assert_eq!(d_ball.action, PetBehaviorAction::BallPlay);
    assert!(d_ball.pam_q8 > 0);
    assert!(
        d_ball.broca_utterance.as_deref().is_some_and(|s| !s.is_empty()),
        "ball play must emit emergent Broca speech: {d_ball:?}"
    );
    assert!(d_ball.broca_fluency_q8 >= 100);

    // 2. Water & Grass exploration -> sensory attraction triggers WaterPlay / GrassSniff & CA3 encoding!
    pet.speak_cooldown_ticks = 0;
    let water_sensors = PetEnvSensors {
        ball_dist_q8: 4096,
        prop_dist_q8: 4096,
        in_water: true,
        water_dist_q8: 0,
        grass_dist_q8: 3000,
        peer_dist_q8: 4096,
        owner_dist_q8: 2000,
        novelty_q8: 160,
        ..PetEnvSensors::default()
    };
    let d_water = pet.step_pet_cognition(&water_sensors, true);
    assert!(d_water.all_ch24_stable);
    assert_eq!(d_water.action, PetBehaviorAction::WaterPlay);
    assert!(d_water.broca_utterance.as_deref().is_some_and(|s| !s.is_empty()));

    pet.speak_cooldown_ticks = 0;
    let grass_sensors = PetEnvSensors {
        ball_dist_q8: 4096,
        prop_dist_q8: 4096,
        water_dist_q8: 3000,
        in_grass: true,
        grass_dist_q8: 0,
        peer_dist_q8: 4096,
        owner_dist_q8: 2000,
        novelty_q8: 210,
        ..PetEnvSensors::default()
    };
    let d_grass = pet.step_pet_cognition(&grass_sensors, true);
    assert!(d_grass.all_ch24_stable);
    assert_eq!(d_grass.action, PetBehaviorAction::GrassSniff);
    assert!(d_grass.broca_utterance.as_deref().is_some_and(|s| !s.is_empty()));

    // 3. Peer dog social bonding accumulates per-peer bond_q8 & transitions sniff -> follow!
    let peer_id = 0xCAFE_1234u32;
    let mut last_bond = 0;
    let mut saw_follow = false;
    for step in 0..10 {
        if step == 8 {
            pet.speak_cooldown_ticks = 0;
        }
        let social_sensors = PetEnvSensors {
            ball_dist_q8: 3600,
            prop_dist_q8: 3600,
            water_dist_q8: 3600,
            grass_dist_q8: 3600,
            peer_id_hash: peer_id,
            peer_dist_q8: 256, // 1.0m apart
            peer_activity: PetBehaviorAction::RoamExplore.code(),
            peer_interaction: true,
            owner_dist_q8: 2000,
            novelty_q8: 80,
            ..PetEnvSensors::default()
        };
        let d_soc = pet.step_pet_cognition(&social_sensors, step == 8);
        assert!(d_soc.all_ch24_stable);
        last_bond = d_soc.peer_bond_q8;
        if d_soc.social_sub_mode == "follow" {
            saw_follow = true;
        }
    }
    assert!(last_bond >= 96, "repeated peer interaction must grow bond_q8 >= 96: {last_bond}");
    assert!(saw_follow, "bonded dog must transition into emergent follow behavior");

    // 4. Rest consolidates CA3 experiences into Cerebellum habits; /talk closed loop updates Broca & CA3!
    for _ in 0..4 {
        let rest_sensors = PetEnvSensors {
            fatigue_q8: 230,
            ball_dist_q8: 4096,
            prop_dist_q8: 4096,
            water_dist_q8: 4096,
            grass_dist_q8: 4096,
            peer_dist_q8: 4096,
            owner_dist_q8: 1600,
            ..PetEnvSensors::default()
        };
        let d_rest = pet.step_pet_cognition(&rest_sensors, false);
        assert!(d_rest.all_ch24_stable);
    }
    assert!(!pet.cortex.cerebellum.macros.is_empty());

    let talk_res = pet.talk_to_pet("공놀이랑 물놀이 재밌었어?", None);
    assert!(talk_res.all_ch24_stable);
    assert!(!talk_res.utterance.is_empty());
    assert!(talk_res.fidelity_q8 >= 100);
    assert!(talk_res.fluency_q8 >= 100);

    // 5. Full JSON round-trip preserves peer bonds, drives, CA3 engrams, and Broca synapses.
    let json = serde_json::to_string(&pet).expect("serialize PetCognitiveKernel");
    let restored: PetCognitiveKernel =
        serde_json::from_str(&json).expect("deserialize PetCognitiveKernel");
    assert_eq!(pet, restored);
    assert!(restored.verify_ch24());
    assert_eq!(restored.peer_bond_of(peer_id), last_bond);
}

#[test]
fn bilingual_tokenizer_korean_particle_split_and_en_norm() {
    use gear_cortex::tokenizer::{split_korean_eojeol, BilingualTokenizer, LangTag};
    use std::collections::BTreeSet;

    // 1. Pure-integer script-ratio language detection (`Ko` / `En` / `Mixed`).
    assert_eq!(
        BilingualTokenizer::detect_lang("외력이 없기 때문에 운동량은 보존된다"),
        LangTag::Ko
    );
    assert_eq!(
        BilingualTokenizer::detect_lang("Momentum is conserved in a closed system."),
        LangTag::En
    );
    assert_eq!(
        BilingualTokenizer::detect_lang("원환면 torus homology 증명"),
        LangTag::Mixed
    );

    // 2. Korean agglutinative particle & ending splitting + 1-syllable over-splitting guard.
    let forms = [
        "운동량은",
        "운동량이",
        "운동량을",
        "운동량의",
        "운동량에서",
        "운동량으로",
        "운동량까지",
        "운동량부터",
        "운동량만",
        "운동량도",
    ];
    let mut split_vocab = BTreeSet::new();
    for f in forms {
        let parts = split_korean_eojeol(f);
        assert_eq!(parts[0], "운동량", "stem must collapse for {f}: {parts:?}");
        assert_eq!(parts.len(), 2, "particle must split cleanly for {f}: {parts:?}");
        for p in parts {
            split_vocab.insert(p);
        }
    }
    assert_eq!(split_korean_eojeol("보존된다"), vec!["보존", "된다"]);
    assert_eq!(split_korean_eojeol("발생합니다"), vec!["발생", "합니다"]);
    // 1-syllable stems must NOT be over-split on 2-char Korean words!
    for protected in ["아이", "우리", "바로", "소리", "고기", "도로"] {
        assert_eq!(
            split_korean_eojeol(protected),
            vec![protected],
            "1-syllable guard must protect '{protected}'"
        );
    }

    // 3. Vocabulary explosion suppression across agglutinative KO + inflected EN corpus.
    let mut tok = BilingualTokenizer::new();
    let sample_sentences = [
        "운동량은 보존된다 운동량이 커진다 운동량을 계산한다 운동량에서 시작한다 운동량으로 변환된다 운동량의 크기",
        "에너지는 보존된다 에너지가 커진다 에너지를 계산한다 에너지에서 시작한다 에너지로 변환된다 에너지의 크기",
        "강아지는 달린다 강아지가 웃는다 강아지를 부른다 강아지에서 시작한다 강아지로 향한다 강아지의 꼬리",
        "바다에서 파도가 일어난다 바다는 넓다 바다를 본다 바다의 물결 바다로 흐른다",
        "Apples are sweet! I'm eating apples, walking, walked, playing, played, running, and studies stories.",
        "She plays with dogs, walks by the river, studies books, and runs every morning.",
    ];
    let mut raw_unique = BTreeSet::new();
    let mut norm_unique = BTreeSet::new();
    for s in sample_sentences {
        for w in s.split_whitespace() {
            raw_unique.insert(w.to_lowercase());
        }
        let out = tok.tokenize(s, None);
        for t in out.tokens {
            norm_unique.insert(t);
        }
    }
    assert!(tok.ko_splits_performed >= 20);
    assert!(tok.en_norms_performed >= 8);
    assert!(
        norm_unique.contains("운동량")
            && norm_unique.contains("에너지")
            && norm_unique.contains("강아지")
            && norm_unique.contains("apple")
            && norm_unique.contains("walk")
            && norm_unique.contains("play")
            && norm_unique.contains("study"),
        "normalized stems must be present: {norm_unique:?}"
    );
    // Repeated agglutinative variants across multiple nouns & inflected verbs compress vocabulary sharply!
    assert!(
        norm_unique.len() < raw_unique.len(),
        "bilingual tokenizer must prevent vocab explosion (norm={} vs raw={})",
        norm_unique.len(),
        raw_unique.len()
    );

    // 4. Hard vocabulary cap (`max_vocab`) + frequency pruning + hash fallback keeps memory bounded.
    let mut brain = GearCortex::new(808_001);
    brain.lang.tokenizer = BilingualTokenizer::with_max_vocab(32);
    for i in 0..80u32 {
        let sent = format!("novelword{i} alpha beta");
        brain
            .lang
            .ingest_bilingual_sentence(&mut brain.cortex, &sent, LangTag::En);
    }
    assert!(
        brain.lang.vocab_size() <= 32,
        "lexicon must never exceed max_vocab=32 (got {})",
        brain.lang.vocab_size()
    );
    assert!(
        brain.lang.tokenizer.pruned_vocab_count > 0 || brain.lang.tokenizer.hash_fallback_count > 0,
        "pruning or hash fallback must activate under small cap"
    );
    assert!(brain.lang.verify_ch24());
}

#[test]
fn cross_lingual_torus_alignment_and_bilingual_broca() {
    use gear_cortex::tokenizer::{BilingualTokenizer, LangTag};

    let fixture_path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("fixtures")
        .join("kor_eng_sample_200.tsv");
    assert!(
        fixture_path.is_file(),
        "offline 200-pair CI fixture must exist: {}",
        fixture_path.display()
    );

    let mut brain = GearCortex::new(808_002);

    // Measure unaligned baseline cosine similarity on target KO-EN pairs BEFORE ingestion.
    let probe_pairs = [
        (
            "사과는 나무에서 자라는 달콤한 과일이다",
            "an apple is a sweet fruit that grows on a tree",
        ),
        (
            "달의 인력 때문에 바다에서 파도가 발생한다",
            "the gravity of the moon creates waves in the ocean",
        ),
        (
            "외력이 없기 때문에 운동량은 보존된다",
            "momentum is conserved when no external force acts",
        ),
    ];
    let pre_avg: i32 = probe_pairs
        .iter()
        .map(|(k, e)| brain.lang.cross_lingual_similarity_q8(k, e))
        .sum::<i32>()
        / (probe_pairs.len() as i32);

    // 1. Ingest the 200-pair offline parallel TSV twice so cross-lingual Shared Semantic Anchors lock in.
    let rep1 = brain
        .ingest_parallel_file(&fixture_path, None)
        .expect("ingest 200-pair parallel fixture");
    assert_eq!(rep1.pairs_processed, 200);
    assert!(rep1.all_ch24_stable);
    assert!(rep1.ko_bigrams > 50);
    assert!(rep1.en_bigrams > 50);
    assert!(rep1.cross_lingual_entries > 40);

    let rep2 = brain
        .ingest_parallel_file(&fixture_path, None)
        .expect("second pass reinforcement");
    assert!(rep2.all_ch24_stable);

    let post_avg: i32 = probe_pairs
        .iter()
        .map(|(k, e)| brain.lang.cross_lingual_similarity_q8(k, e))
        .sum::<i32>()
        / (probe_pairs.len() as i32);
    let unrelated_sim = brain.lang.cross_lingual_similarity_q8(
        "사과는 나무에서 자라는 달콤한 과일이다",
        "a train crosses the bridge at high speed",
    );
    assert!(
        post_avg > pre_avg + 40,
        "cross-lingual torus cosine similarity must rise significantly: pre={pre_avg}, post={post_avg}"
    );
    assert!(
        post_avg > unrelated_sim + 30,
        "aligned KO-EN pair sim ({post_avg}) must exceed unrelated pair sim ({unrelated_sim})"
    );

    // 2. Bilingual Dual-Reward Broca babbling: BOTH Korean and English rise in fidelity & fluency!
    let babble_ko = brain.babble_train_for_lang(48, LangTag::Ko);
    assert!(babble_ko.all_ch24_stable);
    assert!(
        babble_ko.late_avg_fidelity_q8 > babble_ko.early_avg_fidelity_q8,
        "KO Broca fidelity must rise: {babble_ko:?}"
    );
    assert!(
        babble_ko.late_avg_fluency_q8 > babble_ko.early_avg_fluency_q8,
        "KO Broca fluency must rise: {babble_ko:?}"
    );

    let babble_en = brain.babble_train_for_lang(48, LangTag::En);
    assert!(babble_en.all_ch24_stable);
    assert!(
        babble_en.late_avg_fidelity_q8 > babble_en.early_avg_fidelity_q8,
        "EN Broca fidelity must rise: {babble_en:?}"
    );
    assert!(
        babble_en.late_avg_fluency_q8 > babble_en.early_avg_fluency_q8,
        "EN Broca fluency must rise: {babble_en:?}"
    );

    // 3. Direct coordinate-to-language speech (`speak_in_lang`) for BOTH Ko and En.
    let anchor_coord = brain
        .lang
        .encode_text_torus(probe_pairs[0].0, Some(LangTag::Ko))
        .dominant_coord();
    let spk_ko = brain.speak_in_lang(&anchor_coord, LangTag::Ko);
    let spk_en = brain.speak_in_lang(&anchor_coord, LangTag::En);
    assert!(!spk_ko.utterance.text.is_empty());
    assert!(!spk_en.utterance.text.is_empty());
    assert_eq!(
        BilingualTokenizer::detect_lang(&spk_ko.utterance.text),
        LangTag::Ko,
        "speak_in_lang(Ko) must emit Korean: {}",
        spk_ko.utterance.text
    );
    assert_eq!(
        BilingualTokenizer::detect_lang(&spk_en.utterance.text),
        LangTag::En,
        "speak_in_lang(En) must emit English: {}",
        spk_en.utterance.text
    );

    // 4. Cross-lingual 12-prime torus translation (`translate_via_torus` KO->EN and EN->KO).
    let tr_en = brain.translate_via_torus("사과는 나무에서 자라는 달콤한 과일이다", LangTag::En);
    assert!(tr_en.all_ch24_stable);
    assert_eq!(tr_en.target_lang, LangTag::En);
    assert!(!tr_en.utterance.is_empty());
    assert_eq!(
        BilingualTokenizer::detect_lang(&tr_en.utterance),
        LangTag::En,
        "translate KO->EN must emit English: {}",
        tr_en.utterance
    );
    assert!(tr_en.fidelity_q8 >= 120, "KO->EN fidelity too low: {tr_en:?}");
    assert!(tr_en.fluency_q8 >= 110, "KO->EN fluency too low: {tr_en:?}");

    let tr_ko = brain.translate_via_torus(
        "the gravity of the moon creates waves in the ocean",
        LangTag::Ko,
    );
    assert!(tr_ko.all_ch24_stable);
    assert_eq!(tr_ko.target_lang, LangTag::Ko);
    assert!(!tr_ko.utterance.is_empty());
    assert_eq!(
        BilingualTokenizer::detect_lang(&tr_ko.utterance),
        LangTag::Ko,
        "translate EN->KO must emit Korean: {}",
        tr_ko.utterance
    );
    assert!(tr_ko.fidelity_q8 >= 120, "EN->KO fidelity too low: {tr_ko:?}");
    assert!(tr_ko.fluency_q8 >= 110, "EN->KO fluency too low: {tr_ko:?}");
}

#[test]
fn streaming_ingest_ch24_stability_and_v08_serde_compat() {
    use gear_cortex::tokenizer::{LangTag, MAX_VOCAB};

    let fixture_path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("fixtures")
        .join("kor_eng_sample_200.tsv");
    let raw_fixture = fs::read_to_string(&fixture_path).expect("read 200-pair fixture");
    let base_lines: Vec<&str> = raw_fixture
        .lines()
        .filter(|l| !l.trim().is_empty())
        .collect();
    assert_eq!(base_lines.len(), 200);

    // 1. Build a 2,400-pair parallel TSV & 2,400-line EN monolingual file in temp dir
    //    to verify multi-thousand streaming ingest + periodic auto-sleep + strict Ch24 stability!
    let tmp_dir = std::env::temp_dir().join("gear_cortex_v08_stream_test");
    let _ = fs::remove_dir_all(&tmp_dir);
    fs::create_dir_all(&tmp_dir).expect("create temp test dir");
    let big_tsv = tmp_dir.join("stream_2400.tsv");
    let big_en = tmp_dir.join("stream_en_2400.txt");

    let mut tsv_buf = String::new();
    let mut en_buf = String::new();
    for cycle in 0..12usize {
        for (i, line) in base_lines.iter().enumerate() {
            let Some((ko, en)) = line.split_once('\t') else {
                continue;
            };
            tsv_buf.push_str(ko);
            tsv_buf.push('\t');
            tsv_buf.push_str(en);
            tsv_buf.push('\n');
            if cycle % 2 == 0 {
                en_buf.push_str(en);
                en_buf.push('\n');
            } else {
                en_buf.push_str(&format!("{en} note{}_{}\n", cycle, i % 17));
            }
        }
    }
    fs::write(&big_tsv, &tsv_buf).expect("write 2400-line tsv");
    fs::write(&big_en, &en_buf).expect("write 2400-line en txt");

    let mut brain = GearCortex::new(808_003);
    let par_rep = brain
        .ingest_parallel_file(&big_tsv, Some(2_400))
        .expect("stream 2400 parallel pairs");
    assert_eq!(par_rep.pairs_processed, 2_400);
    assert!(par_rep.auto_sleep_runs >= 2, "auto sleep must run every 1,000 pairs: {par_rep:?}");
    assert!(par_rep.vocab_after <= MAX_VOCAB);
    assert!(par_rep.all_ch24_stable);

    let mono_rep = brain
        .ingest_corpus_file(&big_en, LangTag::En, Some(2_200))
        .expect("stream 2200 monolingual EN sentences");
    assert_eq!(mono_rep.lines_processed, 2_200);
    assert!(mono_rep.auto_sleep_runs >= 2);
    assert!(mono_rep.vocab_after <= MAX_VOCAB);
    assert!(mono_rep.all_ch24_stable);
    assert!(brain.stats().all_ch24_stable);

    // 2. Full v0.8 JSON round-trip preserves bilingual n-gram tables, cross-lingual links, & Broca lang tags.
    let _ = brain.babble_train_for_lang(16, LangTag::En);
    let json_v08 = brain.to_json().expect("serialize v0.8 brain");
    let restored_v08 = GearCortex::from_json(&json_v08).expect("deserialize v0.8 brain");
    assert_eq!(brain.lang.parallel_pairs_seen, restored_v08.lang.parallel_pairs_seen);
    assert_eq!(brain.lang.en_word_bigrams.len(), restored_v08.lang.en_word_bigrams.len());
    assert_eq!(
        brain.lang.cross_lingual_links.len(),
        restored_v08.lang.cross_lingual_links.len()
    );
    assert!(restored_v08.stats().all_ch24_stable);

    // 3. v0.7 legacy JSON (completely missing v0.8 fields: en_word_bigrams, tokenizer, cross_lingual_links,
    //    LexemeEntry::lang_tag, BrocaSynapse::lang) deserializes cleanly via `#[serde(default)]`!
    let legacy_v07_json = r#"{
        "cortex": { "tick": 42 },
        "lang": {
            "lexicon": {
                "12345": {
                    "hash": 12345,
                    "text": "운동량",
                    "coord": { "phases": [1,2,3,4,5,6,7,8,9,10,11,12] },
                    "count": 3,
                    "familiarity": 128,
                    "consolidated": true
                }
            },
            "syntax_sentences_seen": 5,
            "utterances_seen": 10
        },
        "broca": {
            "motor_syntax_synapses": [
                {
                    "residual_hash": 99,
                    "prev2_token_id": 0,
                    "prev_token_id": 12345,
                    "next_token_id": 0,
                    "weight_q8": 180,
                    "hits": 3,
                    "consolidated": true
                }
            ],
            "total_utterances": 4
        },
        "sleep_sessions": 2
    }"#;
    let legacy_brain = GearCortex::from_json(legacy_v07_json).expect("v0.7 legacy JSON compat");
    assert_eq!(legacy_brain.cortex.tick, 42);
    assert_eq!(legacy_brain.lang.vocab_size(), 1);
    assert_eq!(
        legacy_brain.lang.lexicon.get(&12345).map(|e| e.lang_tag),
        Some(LangTag::Ko)
    );
    assert_eq!(legacy_brain.broca.motor_syntax_synapses.len(), 1);
    assert_eq!(legacy_brain.broca.motor_syntax_synapses[0].lang, LangTag::Ko);
    assert!(legacy_brain.stats().all_ch24_stable);

    let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn broca_idf_and_semantic_anchor_prevents_filler_drift() {
    use gear_cortex::lang::{FILLER_IDF_CEILING_Q8, LanguageChannel};
    use gear_cortex::tokenizer::{BilingualTokenizer, LangTag};

    let mut brain = GearCortex::new(808_101);

    // 1. Ingest a heavily filler-polluted TED-like stream (80 filler lines) mixed with concise
    //    Tatoeba-style semantic pairs so filler tokens have huge document frequency while core
    //    content words remain rare high-IDF concepts.
    let filler_pairs = [
        (
            "여러분 그리고 나서 제가 가장 먼저 말씀드리고 싶은 것은 이것입니다",
            "this is what happen in your head some of the time when you think",
        ),
        (
            "여러분 그래서 그리고 나서 제가 정말 많이 생각했습니다",
            "this is what you see in your mind some of the people say",
        ),
        (
            "그리고 나서 여러분 제가 가장 중요하게 보는 것은 바로 이것입니다",
            "some of this is what happen in your life and you know",
        ),
        (
            "여러분 제가 그리고 나서 다시 말씀드리겠습니다",
            "what happen in your head is some of this thing you know",
        ),
    ];
    for rep in 0..20usize {
        let (ko, en) = filler_pairs[rep % filler_pairs.len()];
        brain.ingest_parallel_pair(ko, en);
    }

    let clean_pairs = [
        ("저는 학생입니다", "I am a student"),
        ("그녀도 성실한 학생입니다", "She is a diligent student"),
        ("세상은 사람들과 음악으로 가득하다", "The world is full of people and music"),
        ("음악은 세계의 사람들을 연결한다", "Music connects people across the world"),
        ("아이들은 미래의 희망입니다", "Children are the hope of the future"),
        ("미래의 아이들은 희망을 키운다", "Children of the future nurture hope"),
        ("강아지는 공원에서 공을 쫓는다", "The dog chases a ball in the park"),
        ("바다의 파도는 바람으로 일어난다", "Ocean waves rise with the wind"),
        ("숲의 나무는 맑은 공기를 만든다", "Forest trees produce clean air"),
        ("태양은 아침마다 동쪽에서 뜬다", "The sun rises in the east every morning"),
    ];
    // Reinforce clean concise Tatoeba-style pairs.
    for _ in 0..3 {
        for &(ko, en) in &clean_pairs {
            brain.ingest_parallel_pair(ko, en);
        }
    }
    assert!(brain.sleep_consolidate(12).all_ch24_stable);

    // 2. Verify pure-integer IDF (`token_idf_q8`, 0..=512): fillers damped (<= 128), core words high (>= 256)!
    let idf_filler_ko = brain
        .lang
        .token_idf_q8(LanguageChannel::token_u32_id("여러분"), LangTag::Ko);
    let idf_student_ko = brain
        .lang
        .token_idf_q8(LanguageChannel::token_u32_id("학생"), LangTag::Ko);
    let idf_hope_ko = brain
        .lang
        .token_idf_q8(LanguageChannel::token_u32_id("희망"), LangTag::Ko);

    let idf_filler_en = brain
        .lang
        .token_idf_q8(LanguageChannel::token_u32_id("what"), LangTag::En);
    let idf_student_en = brain
        .lang
        .token_idf_q8(LanguageChannel::token_u32_id("student"), LangTag::En);
    let idf_music_en = brain
        .lang
        .token_idf_q8(LanguageChannel::token_u32_id("music"), LangTag::En);

    assert!(
        idf_filler_ko <= FILLER_IDF_CEILING_Q8,
        "frequent KO filler '여러분' must be IDF-damped <= 128, got {idf_filler_ko}"
    );
    assert!(
        idf_filler_en <= FILLER_IDF_CEILING_Q8,
        "frequent EN filler 'what' must be IDF-damped <= 128, got {idf_filler_en}"
    );
    assert!(
        idf_student_ko >= 256 && idf_hope_ko >= 256,
        "core KO content words must stay high-IDF >= 256 (학생={idf_student_ko}, 희망={idf_hope_ko})"
    );
    assert!(
        idf_student_en >= 256 && idf_music_en >= 256,
        "core EN content words must stay high-IDF >= 256 (student={idf_student_en}, music={idf_music_en})"
    );
    assert!(idf_student_ko > idf_filler_ko + 150);
    assert!(idf_student_en > idf_filler_en + 150);

    // 3. Verify Broca preserves core semantic anchors across all 4 prompts without drifting to fillers!
    let r_ko = brain.talk_in_lang("저는 학생입니다", LangTag::Ko);
    assert!(r_ko.all_ch24_stable);
    assert!(
        r_ko.utterance.contains("학생"),
        "KO talk must lock core anchor '학생' without filler drift: {:?}",
        r_ko.utterance
    );
    assert!(
        !r_ko.utterance.contains("여러분"),
        "KO talk must not drift to TED filler '여러분': {:?}",
        r_ko.utterance
    );
    assert!(r_ko.anchor_coverage_q8 >= 128);

    let r_en = brain.talk_in_lang("I am a student", LangTag::En);
    assert!(r_en.all_ch24_stable);
    assert!(
        r_en.utterance.contains("student"),
        "EN talk must lock core anchor 'student' without filler drift: {:?}",
        r_en.utterance
    );
    assert!(
        !r_en.utterance.contains("this is what"),
        "EN talk must not drift to TED filler 'this is what': {:?}",
        r_en.utterance
    );
    assert!(r_en.anchor_coverage_q8 >= 128);

    let tr_ko = brain.translate_via_torus("The world is full of people and music", LangTag::Ko);
    assert!(tr_ko.all_ch24_stable);
    assert_eq!(BilingualTokenizer::detect_lang(&tr_ko.utterance), LangTag::Ko);
    assert!(
        tr_ko.utterance.contains("음악")
            || tr_ko.utterance.contains("세상")
            || tr_ko.utterance.contains("세계")
            || tr_ko.utterance.contains("사람"),
        "EN->KO translate must preserve projected core semantic anchors: {:?}",
        tr_ko.utterance
    );
    assert!(tr_ko.anchor_coverage_q8 >= 128);

    let tr_en = brain.translate_via_torus("아이들은 미래의 희망입니다", LangTag::En);
    assert!(tr_en.all_ch24_stable);
    assert_eq!(BilingualTokenizer::detect_lang(&tr_en.utterance), LangTag::En);
    assert!(
        tr_en.utterance.contains("future")
            || tr_en.utterance.contains("hope")
            || tr_en.utterance.contains("child")
            || tr_en.utterance.contains("children"),
        "KO->EN translate must preserve projected core semantic anchors: {:?}",
        tr_en.utterance
    );
    assert!(tr_en.anchor_coverage_q8 >= 128);
}

#[test]
fn pet_learns_owner_speech_style_from_dialogue() {
    use gear_cortex::lang::LanguageChannel;
    use gear_cortex::pet_brain::PetCognitiveKernel;

    // 1. Single-token interjection / typo guard: 1-word exclamation must NOT flip speech style!
    let mut guarded_pet = PetCognitiveKernel::new_grounded(909_000);
    let _ = guarded_pet.talk_to_pet("응", None);
    assert_eq!(
        guarded_pet.cortex.lang.owner_style.owner_turns_seen, 0,
        "1-token interjection must not increment substantive owner_turns_seen"
    );
    assert_eq!(
        guarded_pet.cortex.lang.owner_style.adaptation_gain_q8(),
        0
    );

    // 2. Train Dog A with a polite (`존댓말`) owner and Dog B with a casual (`반말`) owner
    //    purely via natural dialogue (ZERO hardcoded string-conversion rules!).
    let mut polite_pet = PetCognitiveKernel::new_grounded(909_001);
    let mut casual_pet = PetCognitiveKernel::new_grounded(909_001);

    let polite_turns = [
        "오늘 공놀이 같이해요",
        "물가 에서 산책해요",
        "강아지 정말 좋아요",
        "우리 같이 쉬어요",
        "밥 이 정말 맛있어요",
        "바람 이 시원해서 좋아요",
        "친구 랑 같이 놀아요",
        "기분 이 정말 좋아요",
    ];
    let casual_turns = [
        "오늘 공놀이 같이하자",
        "물가 에서 산책하자",
        "강아지 정말 최고야",
        "우리 같이 놀자",
        "간식 정말 최고야",
        "산책 정말 재밌어",
        "친구 랑 공놀이 하자",
        "우리 강아지 최고야",
    ];

    for turn in polite_turns {
        let out = polite_pet.talk_to_pet(turn, None);
        assert!(out.all_ch24_stable);
        assert!(!out.utterance.is_empty());
    }
    for turn in casual_turns {
        let out = casual_pet.talk_to_pet(turn, None);
        assert!(out.all_ch24_stable);
        assert!(!out.utterance.is_empty());
    }

    assert!(polite_pet.cortex.lang.owner_style.owner_turns_seen >= 7);
    assert!(casual_pet.cortex.lang.owner_style.owner_turns_seen >= 7);
    assert_eq!(
        polite_pet.cortex.lang.owner_style.adaptation_gain_q8(),
        256
    );
    assert_eq!(
        casual_pet.cortex.lang.owner_style.adaptation_gain_q8(),
        256
    );

    // 3. Evaluate identical neutral probes on both dogs and measure emergent ending & style divergence!
    let probes = [
        "공놀이 어때?",
        "물가 산책 어때?",
        "친구 강아지 어때?",
        "기분 어때?",
        "방석 휴식 어때?",
        "산책 어때?",
    ];
    let polite_markers = ["요", "해요", "어요", "아요", "좋아요", "놀아요", "쉬어요"];
    let casual_markers = ["야", "하자", "놀자", "재밌어", "최고야", "좋아", "어"];

    let mut polite_dog_polite_hits = 0usize;
    let mut polite_dog_casual_hits = 0usize;
    let mut casual_dog_polite_hits = 0usize;
    let mut casual_dog_casual_hits = 0usize;
    let mut polite_self_bonus_sum = 0i32;
    let mut polite_cross_bonus_sum = 0i32;
    let mut casual_self_bonus_sum = 0i32;
    let mut casual_cross_bonus_sum = 0i32;

    for probe in probes {
        let pa = polite_pet.talk_to_pet(probe, None);
        let pb = casual_pet.talk_to_pet(probe, None);
        assert!(pa.all_ch24_stable && pb.all_ch24_stable);

        let a_last = pa.utterance.split_whitespace().last().unwrap_or("");
        let b_last = pb.utterance.split_whitespace().last().unwrap_or("");
        if polite_markers.contains(&a_last) {
            polite_dog_polite_hits += 1;
        }
        if casual_markers.contains(&a_last) {
            polite_dog_casual_hits += 1;
        }
        if polite_markers.contains(&b_last) {
            casual_dog_polite_hits += 1;
        }
        if casual_markers.contains(&b_last) {
            casual_dog_casual_hits += 1;
        }

        let a_ids: Vec<u32> = pa
            .utterance
            .split_whitespace()
            .map(LanguageChannel::token_u32_id)
            .collect();
        let b_ids: Vec<u32> = pb
            .utterance
            .split_whitespace()
            .map(LanguageChannel::token_u32_id)
            .collect();

        polite_self_bonus_sum += polite_pet.cortex.lang.owner_style.owner_style_bonus_q8(&a_ids);
        polite_cross_bonus_sum += casual_pet.cortex.lang.owner_style.owner_style_bonus_q8(&a_ids);
        casual_self_bonus_sum += casual_pet.cortex.lang.owner_style.owner_style_bonus_q8(&b_ids);
        casual_cross_bonus_sum += polite_pet.cortex.lang.owner_style.owner_style_bonus_q8(&b_ids);
    }

    assert!(
        polite_dog_polite_hits > polite_dog_casual_hits
            && polite_dog_polite_hits > casual_dog_polite_hits,
        "polite owner's pet must shift toward polite endings (polite_dog: polite={polite_dog_polite_hits}, casual={polite_dog_casual_hits}; casual_dog: polite={casual_dog_polite_hits}, casual={casual_dog_casual_hits})"
    );
    assert!(
        casual_dog_casual_hits > casual_dog_polite_hits
            && casual_dog_casual_hits > polite_dog_casual_hits,
        "casual owner's pet must shift toward casual endings (casual_dog: casual={casual_dog_casual_hits}, polite={casual_dog_polite_hits}; polite_dog: polite={polite_dog_polite_hits}, casual={polite_dog_casual_hits})"
    );
    assert!(
        polite_self_bonus_sum > polite_cross_bonus_sum
            && casual_self_bonus_sum > casual_cross_bonus_sum,
        "each pet's utterances must resonate significantly more with its own owner's style profile"
    );

    // 4. Verify OwnerStyleProfile survives full JSON export/import round-trip cleanly!
    let json = serde_json::to_string(&polite_pet).expect("serialize pet with OwnerStyleProfile");
    let restored: PetCognitiveKernel =
        serde_json::from_str(&json).expect("deserialize pet with OwnerStyleProfile");
    assert_eq!(
        polite_pet.cortex.lang.owner_style,
        restored.cortex.lang.owner_style
    );
    assert!(restored.verify_ch24());
}

#[test]
fn colloquial_dialogue_ingest_and_distilled_snapshot_roundtrip() {
    use gear_cortex::pet_brain::{PetCognitiveKernel, PetEnvSensors};
    use gear_cortex::tokenizer::LangTag;
    use std::path::PathBuf;

    let mut brain = GearCortex::new(2026_0812);

    // 1. Ingest colloquial KO + EN Q/A dialogue pairs (from TSV file if downloaded, plus clean
    //    deterministic colloquial pairs so the test passes identically offline/in CI).
    let ko_pairs: &[(&str, &str)] = &[
        ("오늘 기분이 어때?", "기분이 정말 좋아요"),
        ("배고파 밥 먹자", "맛있는 밥 먹어요"),
        ("심심한데 같이 놀자", "좋아요 같이 신나게 놀아요"),
        ("여행 가고 싶다", "좋은 여행이 될 거예요"),
        ("날씨가 진짜 좋네", "산책하기 딱 좋은 날이에요"),
        ("오늘 하루 힘들었어", "고생 많았어요 푹 쉬어요"),
        ("친구랑 놀고 싶어", "친구랑 같이 놀면 재미있어요"),
        ("커피 한 잔 마실래?", "따뜻한 커피 좋아요"),
        ("주말에 뭐 할 거야?", "공원에서 산책할 거예요"),
        ("영화 볼래?", "재미있는 영화 같이 봐요"),
        ("잠이 너무 와", "얼른 푹 쉬어요"),
        ("고마워 정말 다행이야", "별말씀을요 언제든 말해요"),
    ];
    let en_pairs: &[(&str, &str)] = &[
        ("How are you doing today?", "I am doing great today thanks"),
        ("Let's go for a walk together", "Sounds good let us go now"),
        ("Are you hungry right now?", "Yes let us grab some food"),
        ("Do you like listening to music?", "Yes I love music a lot"),
        ("What are you doing this weekend?", "I plan to relax with friends"),
        ("That movie was really fun", "Glad you enjoyed it so much"),
        ("I feel pretty tired today", "You should get some good rest"),
        ("Nice weather outside today", "Great day for a nice walk"),
        ("Want to play a game?", "Sure that sounds super fun"),
        ("See you again tomorrow", "All right see you soon"),
    ];

    // Also exercise file streaming (`ingest_dialogue_pairs_file`) via a temporary TSV file.
    let tmp_dir = std::env::temp_dir();
    let ko_tsv: PathBuf = tmp_dir.join("gear_cortex_test_ko_dialogue.tsv");
    let en_tsv: PathBuf = tmp_dir.join("gear_cortex_test_en_dialogue.tsv");
    let ko_body = ko_pairs
        .iter()
        .map(|(q, a)| format!("{q}\t{a}"))
        .collect::<Vec<_>>()
        .join("\n");
    let en_body = en_pairs
        .iter()
        .map(|(q, a)| format!("{q}\t{a}"))
        .collect::<Vec<_>>()
        .join("\n");
    std::fs::write(&ko_tsv, ko_body).expect("write temp ko dialogue tsv");
    std::fs::write(&en_tsv, en_body).expect("write temp en dialogue tsv");

    let ko_rep = brain
        .ingest_dialogue_pairs_file(&ko_tsv, LangTag::Ko, None)
        .expect("ingest ko dialogue tsv");
    let en_rep = brain
        .ingest_dialogue_pairs_file(&en_tsv, LangTag::En, None)
        .expect("ingest en dialogue tsv");
    let _ = std::fs::remove_file(&ko_tsv);
    let _ = std::fs::remove_file(&en_tsv);

    assert_eq!(ko_rep.pairs_processed, ko_pairs.len());
    assert_eq!(en_rep.pairs_processed, en_pairs.len());
    assert!(ko_rep.qa_l3_links_updated > 0 && en_rep.qa_l3_links_updated > 0);
    assert!(ko_rep.ca3_engrams_encoded > 0 && en_rep.ca3_engrams_encoded > 0);
    assert!(ko_rep.all_ch24_stable && en_rep.all_ch24_stable);

    // 2. Bilingual Broca self-listening babble training on real colloquial responses
    let b_ko = brain.babble_train_for_lang(24, LangTag::Ko);
    let b_en = brain.babble_train_for_lang(24, LangTag::En);
    assert!(b_ko.all_ch24_stable && b_en.all_ch24_stable);

    // 3. Export distilled lightweight snapshot to disk & reload into a brand-new kernel!
    let snap_path: PathBuf = tmp_dir.join("gear_cortex_test_distilled.json");
    let distill_rep = brain
        .export_distilled_snapshot_file(&snap_path, 220, 260)
        .expect("export distilled snapshot");
    assert!(distill_rep.all_ch24_stable, "distilled snapshot must be Ch24 STABLE");
    assert!(distill_rep.vocab_after > 0 && distill_rep.vocab_after <= 284);
    assert!(distill_rep.ko_vocab_after > 0 && distill_rep.en_vocab_after > 0);
    assert!(distill_rep.synapses_after <= 260);
    assert!(distill_rep.json_bytes > 0 && distill_rep.json_bytes < 512_000);

    let raw_json = std::fs::read_to_string(&snap_path).expect("read distilled snapshot");
    let _ = std::fs::remove_file(&snap_path);
    let mut reloaded = GearCortex::from_json(&raw_json).expect("reload distilled snapshot");
    assert!(reloaded.stats().all_ch24_stable);

    // 4. Verify emergent KO and EN colloquial dialogue directly from the cold-reloaded snapshot!
    let ko_talk = reloaded.talk_in_lang("여행 가고 싶다", LangTag::Ko);
    assert!(ko_talk.all_ch24_stable);
    assert!(!ko_talk.utterance.trim().is_empty());
    assert!(
        ko_talk.utterance.contains("여행") || ko_talk.utterance.contains("요"),
        "expected colloquial KO response from distilled snapshot, got: '{}'",
        ko_talk.utterance
    );

    let en_talk = reloaded.talk_in_lang("Let's go for a walk together", LangTag::En);
    assert!(en_talk.all_ch24_stable);
    assert!(!en_talk.utterance.trim().is_empty());
    assert!(
        en_talk.utterance.contains("go")
            || en_talk.utterance.contains("walk")
            || en_talk.utterance.contains("good"),
        "expected colloquial EN response from distilled snapshot, got: '{}'",
        en_talk.utterance
    );

    // 5. Boot an embodied PetCognitiveKernel directly from the distilled JSON snapshot
    //    and confirm live environmental affordances + OwnerStyleProfile work cleanly!
    let mut pet =
        PetCognitiveKernel::from_distilled_json(&raw_json, 4242).expect("boot pet from distilled");
    assert!(pet.colloquial_base);
    assert!(pet.verify_ch24());
    let ball_dec = pet.step_pet_cognition(
        &PetEnvSensors {
            ball_dist_q8: 128,
            ball_speed_q8: 320,
            ball_interaction: true,
            ..PetEnvSensors::default()
        },
        true,
    );
    assert!(ball_dec.all_ch24_stable);
    assert!(ball_dec.broca_utterance.as_deref().is_some_and(|s| !s.is_empty()));
}
