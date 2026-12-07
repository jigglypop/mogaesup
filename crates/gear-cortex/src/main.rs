//! Interactive CLI shell for `gear-cortex` v0.8 (`cargo run -p gear-cortex`).

#![forbid(unsafe_code)]

use gear_cortex::basal_ganglia::CognitiveStrategy;
use gear_cortex::broca::{TalkReport, BROCA_MAX_SYNAPSES};
use gear_cortex::cerebellum::domain_tag_label;
use gear_cortex::cortex::{LayerId, MAX_L4_BRANCHES, MAX_L4_DEPTH};
use gear_cortex::gear::{format_q8, torus_lcm, NUM_PRIMES, TORUS_DIM};
use gear_cortex::reason::GridMaze;
use gear_cortex::thalamus::CognitiveChannel;
use gear_cortex::tokenizer::LangTag;
use gear_cortex::tool::IntegerCalcPort;
use gear_cortex::GearCortex;
use std::fs;
use std::io::{self, BufRead, Write};
use std::path::Path;

fn main() {
    let mut brain = GearCortex::default();
    let stdin = io::stdin();
    let mut stdout = io::stdout();

    println!(
        "=== gear-cortex v0.8.1 (Gear16 / Ch24 통합 인지 커널: 정수 IDF 감쇠·브로카 핵심어 앵커 고정·주인 말투 학습·한·영 교차 토러스 정렬 | {}소수 {}빈, LCM={}) ===",
        NUM_PRIMES,
        TORUS_DIM,
        torus_lcm()
    );
    println!("명령: 일반 대화 | /ingest-dialogue <ko|en> <tsv> [N] | /export-distilled <json> [max_vocab] [max_syn] | /ingest-parallel <tsv> [N] | /ingest-corpus <ko|en> <txt> [N] | /talk-ko <문장> | /talk-en <sentence> | /translate <ko|en> <문장> | /ground | /talk <문장> | /babble [N] [ko|en|both] | /referential [N] | /speak | /cycle <입력> | /brain | /advmath | /advphys | /conjecture | /math | /physics | /explain | /ingest | /verify | /merge | /puzzle | /sleep | /stats | /calc | /save | /load | /help | /quit");

    let mut line = String::new();
    loop {
        print!("gear> ");
        let _ = stdout.flush();
        line.clear();
        match stdin.lock().read_line(&mut line) {
            Ok(0) => break, // EOF
            Ok(_) => {}
            Err(err) => {
                eprintln!("입력 읽기 오류: {err}");
                break;
            }
        }

        let trimmed = line.trim().trim_start_matches('\u{feff}').trim();
        if trimmed.is_empty() {
            continue;
        }

        if matches!(trimmed, "/quit" | "/exit" | ":q") {
            println!("세션을 종료합니다.");
            break;
        }

        if trimmed == "/help" {
            print_help();
            continue;
        }

        if trimmed == "/stats" {
            print_stats(&brain);
            continue;
        }

        if trimmed == "/brain" {
            print_brain_circuits(&brain);
            continue;
        }

        if trimmed == "/ground" {
            let rep = brain.ground_korean_syntax();
            println!("{}", rep.format_summary());
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("/talk-ko") {
            let prompt = rest.trim();
            if prompt.is_empty() {
                println!("사용법: /talk-ko <문장>");
                println!("  예: /talk-ko 달의 인력으로 파도가 왜 발생해?");
                println!("  예: /talk-ko water is important for life");
                continue;
            }
            let rep = brain.talk_in_lang(prompt, LangTag::Ko);
            print_talk_report("이중언어 브로카 (/talk-ko)", &rep);
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("/talk-en") {
            let prompt = rest.trim();
            if prompt.is_empty() {
                println!("사용법: /talk-en <sentence or 문장>");
                println!("  예: /talk-en why does rain fall from clouds?");
                println!("  예: /talk-en 사과는 달콤한 과일이다");
                continue;
            }
            let rep = brain.talk_in_lang(prompt, LangTag::En);
            print_talk_report("이중언어 브로카 (/talk-en)", &rep);
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("/translate") {
            let rest = rest.trim();
            let Some((lang_tok, text_part)) = rest.split_once(char::is_whitespace) else {
                println!("사용법: /translate <ko|en> <문장>");
                println!("  예: /translate en 물은 생명에 중요하다");
                println!("  예: /translate ko the apple is sweet");
                continue;
            };
            let Some(target_lang) = LangTag::parse_str(lang_tok) else {
                println!("[번역 오류] 대상 언어는 ko 또는 en 이어야 합니다: {lang_tok}");
                continue;
            };
            let text_part = text_part.trim();
            if text_part.is_empty() {
                println!("사용법: /translate <ko|en> <문장>");
                continue;
            }
            let rep = brain.translate_via_torus(text_part, target_lang);
            print_talk_report(
                &format!("12소수 토러스 교차 발화 (/translate -> {})", target_lang.label()),
                &rep,
            );
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("/talk") {
            let prompt = rest.trim();
            if prompt.is_empty() {
                println!("사용법: /talk <문장>");
                println!("  예: /talk 달의 인력으로 파도가 왜 발생해?");
                println!("  예: /talk 외력이 없으면 운동량은 어떻게 돼?");
                println!("  예: /talk HOMOLOGY: torus");
                continue;
            }
            let rep = brain.talk(prompt);
            print_talk_report("대화형 브로카 폐루프 (/talk)", &rep);
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("/babble") {
            let mut rounds = 64u32;
            let mut mode: Option<LangTag> = None;
            for part in rest.split_whitespace() {
                if let Ok(r) = part.parse::<u32>() {
                    if r > 0 {
                        rounds = r;
                    }
                } else if let Some(l) = LangTag::parse_str(part) {
                    mode = Some(l);
                }
            }
            match mode {
                Some(LangTag::En) => {
                    let rep = brain.babble_train_for_lang(rounds, LangTag::En);
                    println!("[EN] {}", rep.format_summary());
                }
                Some(LangTag::Ko) => {
                    let rep = brain.babble_train_for_lang(rounds, LangTag::Ko);
                    println!("[KO] {}", rep.format_summary());
                }
                Some(LangTag::Mixed) => {
                    let half = (rounds / 2).max(8);
                    let rep_ko = brain.babble_train_for_lang(half, LangTag::Ko);
                    let rep_en = brain.babble_train_for_lang(half, LangTag::En);
                    println!("[KO] {}", rep_ko.format_summary());
                    println!("[EN] {}", rep_en.format_summary());
                }
                None => {
                    if brain.lang.en_syntax_sentences_seen > 0 {
                        let half = (rounds / 2).max(8);
                        let rep_ko = brain.babble_train_for_lang(half, LangTag::Ko);
                        let rep_en = brain.babble_train_for_lang(half, LangTag::En);
                        println!("[KO] {}", rep_ko.format_summary());
                        println!("[EN] {}", rep_en.format_summary());
                    } else {
                        let rep = brain.babble_train(rounds);
                        println!("{}", rep.format_summary());
                    }
                }
            }
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("/referential") {
            let rounds = rest
                .trim()
                .parse::<u32>()
                .ok()
                .filter(|&r| r > 0)
                .unwrap_or(40);
            let mut listener = GearCortex::new(brain.rng.next_u64() ^ 0x5157_E2E2);
            let rep = brain.run_referential_game(&mut listener, rounds);
            println!("{}", rep.format_summary());
            for ex in &rep.sample_exchanges {
                println!("  └ {ex}");
            }
            continue;
        }

        if trimmed == "/speak" {
            let rep = brain.cognitive_cycle("발화");
            println!(
                "=== [브로카 창발 발화 (/speak -> BasalGanglia::BrocaSpeak)] ==="
            );
            println!("  ① [Thalamus 라우팅]    {}", rep.routing.format_summary());
            println!("  ② [BasalGanglia 전략]  {}", rep.strategy.format_summary());
            println!(
                "  ③ [Broca 자가청취]     발화=\"{}\" | 복원도={}/256 | 유창성={}/256 | PAM={} | PPL1={} | Ch24={}",
                rep.broca_utterance.as_deref().unwrap_or(&rep.answer),
                rep.broca_fidelity_q8.unwrap_or(0),
                brain.broca.last_fluency_q8,
                format_q8(rep.pam_q8),
                format_q8(rep.ppl1_q8),
                if rep.all_ch24_stable { "STABLE" } else { "UNSTABLE" }
            );
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("/advmath") {
            let rest = rest.trim();
            if rest.is_empty() {
                println!("사용법: /advmath <HOMOLOGY: ... | SNF: ... | LINALG: ... | GROEBNER: ...>");
                println!("  예: /advmath HOMOLOGY: klein");
                println!("  예: /advmath LINALG: [[2, 1], [1, 2]]");
                println!("  예: /advmath GROEBNER: ideal(x^2 - y, x*y - 1) member(x^3 - 1)");
                continue;
            }
            match brain.solve_advanced_math(rest) {
                Ok(res) => {
                    println!(
                        "[박사급 수학 검증: {}] 상태={} | PAM={} | PPL1={}",
                        res.category,
                        if res.accepted { "VERIFIED(PASS)" } else { "REJECTED(PPL1)" },
                        format_q8(res.pam_q8),
                        format_q8(res.ppl1_q8)
                    );
                    println!("  └ 결과: {}", res.answer);
                }
                Err(err) => println!("[박사급 수학 파싱 오류] {err}"),
            }
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("/advphys") {
            let rest = rest.trim();
            if rest.is_empty() {
                println!("사용법: /advphys <LAGRANGIAN: ... | TENSOR: ...>");
                println!("  예: /advphys LAGRANGIAN: 1/2*m*dq^2 - 1/2*k*q^2");
                println!("  예: /advphys LAGRANGIAN: 1/2*m*dq^2");
                println!("  예: /advphys TENSOR: S^{{mu,nu}} * A_{{mu,nu}} == 0");
                continue;
            }
            match brain.solve_advanced_physics(rest) {
                Ok(res) => {
                    println!(
                        "[박사급 물리 검증: {}] 상태={} | PAM={} | PPL1={}",
                        res.category,
                        if res.accepted { "VERIFIED(PASS)" } else { "REJECTED(PPL1)" },
                        format_q8(res.pam_q8),
                        format_q8(res.ppl1_q8)
                    );
                    println!("  └ 결과: {}", res.answer);
                }
                Err(err) => println!("[박사급 물리 파싱 오류] {err}"),
            }
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("/conjecture") {
            let rounds = rest
                .trim()
                .parse::<u32>()
                .ok()
                .filter(|&r| r > 0)
                .unwrap_or(6);
            let rep = brain.sleep_conjecture(rounds);
            println!("{}", rep.format_summary());
            for lem in &rep.new_lemmas {
                println!(
                    "  └ [신규 정리 | {}] {} => {}",
                    lem.backend, lem.statement, lem.conclusion
                );
            }
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("/cycle") {
            let rest = rest.trim();
            if rest.is_empty() {
                println!("사용법: /cycle <입력>");
                println!("  예: /cycle 2*x^2 - 5*x + 2 == 0   (1회차 DeepL4Rollout 숙고 -> 2회차 FastCerebellum 1틱 직관!)");
                println!("  예: /cycle E == m*v^2/2");
                println!("  예: /cycle 파도는 달의 인력으로 발생한다");
                continue;
            }
            let rep = brain.cognitive_cycle(rest);
            println!(
                "=== [통합 인지 사이클 v0.7] 입력=\"{}\" (도메인={}) ===",
                rep.input,
                domain_tag_label(rep.domain_tag)
            );
            println!("  ① [Thalamus 라우팅]    {}", rep.routing.format_summary());
            if rep.hippocampus_recalls.is_empty() {
                println!(
                    "  ② [Hippocampus 회상]   일치 기억 없음 -> 원샷 엔그램 #{} 신규 인코딩",
                    rep.encoded_engram_id
                );
            } else {
                let top = &rep.hippocampus_recalls[0];
                println!(
                    "  ② [Hippocampus 회상]   {}건 복원 | Top=#{} (유사도={}/256, verified={}) \"{}\" | 기록=#{}",
                    rep.hippocampus_recalls.len(),
                    top.engram_id,
                    top.similarity_q8,
                    top.verified,
                    top.summary,
                    rep.encoded_engram_id
                );
            }
            println!(
                "  ③ [Cerebellum 직관]    매칭={} (유사도={}/256, 신뢰도={}) | 1틱적중={} | 신규컴파일={} | CF폐기={}",
                rep.cerebellum_matched,
                rep.cerebellum_similarity_q8,
                format_q8(rep.cerebellum_confidence_q8),
                rep.fast_path_hit,
                rep.cerebellum_compiled,
                rep.cerebellum_pruned
            );
            println!("  ④ [BasalGanglia 전략]  {}", rep.strategy.format_summary());
            if let Some(sr) = &rep.sleep_triggered {
                println!(
                    "  ⑤ [자율 수면 압축]     CA3 리플={} | 소뇌 승격=+{} | 피로 초기화={}",
                    sr.ca3_ripples_replayed, sr.cerebellum_macros_compiled, sr.bg_fatigue_reset
                );
            }
            println!(
                "  ⑥ [결과/검증]          상태={} | PAM={} | PPL1={} | Ch24={}",
                if rep.verified {
                    if rep.fast_path_hit {
                        "FAST-INTUITION(VERIFIED)"
                    } else {
                        "VERIFIED(PASS)"
                    }
                } else {
                    "REJECTED(PPL1)"
                },
                format_q8(rep.pam_q8),
                format_q8(rep.ppl1_q8),
                if rep.all_ch24_stable { "STABLE" } else { "UNSTABLE" }
            );
            println!("     답변: {}", rep.answer);
            if let Some(bu) = &rep.broca_utterance {
                println!(
                    "     브로카 발화: \"{}\" (복원도={}/256)",
                    bu,
                    rep.broca_fidelity_q8.unwrap_or(0)
                );
            }
            if let Some(exp) = &rep.explanation {
                println!("     설명: {exp}");
            }
            continue;
        }

        if trimmed == "/puzzle" {
            run_puzzles(&mut brain);
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("/math") {
            let rest = rest.trim();
            if rest.is_empty() {
                println!("사용법: /math <문제>");
                println!("  예: /math diff 3*x^3 - 2*x^2 + 5*x - 7");
                println!("  예: /math 2*x^2 - 5*x + 2 == 0");
                println!("  예: /math prove (x + 2)^2 == x^2 + 4*x + 4");
                println!("  예: /math prime 97");
                println!("  예: /math inv 7 mod 26");
                continue;
            }
            match brain.solve_math_str(rest) {
                Ok(res) => {
                    println!(
                        "[기호 수학 검증 트리] 상태={} | 답={} | 탐색={}분기 (PPL1 가지치기 {}건, 깊이 {})",
                        if res.verified { "VERIFIED(PASS)" } else { "REJECTED(ZERO-HALLUCINATION)" },
                        res.answer.as_deref().unwrap_or("없음(검증 실패)"),
                        res.branches_explored,
                        res.branches_pruned,
                        res.depth_reached
                    );
                    for s in &res.reasoning_tree.steps {
                        println!(
                            "  [깊이 {}|{}] {} => {} ({} | {})",
                            s.depth,
                            if s.verified { "PASS" } else { "PRUNED" },
                            s.from_state,
                            s.to_state,
                            s.rule_applied,
                            s.law_or_port
                        );
                    }
                    println!(
                        "  └ PAM 갱신={}건(Δw={:+}) | PPL1 억제 Δw={:+} | 정리재사용={:?}",
                        res.pam_trace_report.entries_updated,
                        res.pam_trace_report.total_weight_delta,
                        res.ppl1_pruned_delta,
                        res.lemma_reused
                    );
                    let exp = brain.explain_tree(&res.reasoning_tree);
                    println!("  [자연어 설명] {}", exp.paragraph);
                }
                Err(err) => println!("[수학 파싱 오류] {err}"),
            }
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("/physics") {
            let rest = rest.trim();
            if rest.is_empty() {
                println!("사용법: /physics <공식 또는 시나리오>");
                println!("  예: /physics F == m*a");
                println!("  예: /physics E == m*v^2/2");
                println!("  예: /physics E == m*v");
                println!("  예: /physics collision m1=2 v1=6 m2=4 v2=0");
                println!("  예: /physics oscillator m=1 k=1 q0=1000 p0=0 steps=64");
                continue;
            }
            match brain.solve_physics_str(rest) {
                Ok(res) => {
                    println!(
                        "[물리 법칙 검증] 상태={} | 결과={} | 탐색={}분기 (PPL1 기각 {}건)",
                        if res.verified { "VERIFIED(PASS)" } else { "REJECTED(LAW-VIOLATION)" },
                        res.answer.as_deref().unwrap_or("없음(법칙 위반 기각)"),
                        res.branches_explored,
                        res.branches_pruned
                    );
                    for s in &res.reasoning_tree.steps {
                        println!(
                            "  [깊이 {}|{}] {} => {} ({})",
                            s.depth,
                            if s.verified { "PASS" } else { "PRUNED" },
                            s.from_state,
                            s.to_state,
                            s.feedback
                        );
                    }
                    println!(
                        "  └ PAM 갱신={}건(Δw={:+}) | PPL1 억제 Δw={:+}",
                        res.pam_trace_report.entries_updated,
                        res.pam_trace_report.total_weight_delta,
                        res.ppl1_pruned_delta
                    );
                    let exp = brain.explain_tree(&res.reasoning_tree);
                    println!("  [자연어 설명] {}", exp.paragraph);
                }
                Err(err) => println!("[물리 파싱 오류] {err}"),
            }
            continue;
        }

        if trimmed == "/explain" {
            match brain.explain_last() {
                Some(exp) => {
                    println!("=== 직전 추론 트리 자연어 설명 ({}문장) ===", exp.sentences.len());
                    for (idx, sent) in exp.sentences.iter().enumerate() {
                        println!("  {}. {sent}", idx + 1);
                    }
                    println!("  [요약 문단] {}", exp.paragraph);
                }
                None => println!("설명할 직전 추론 트리가 없습니다. 먼저 /math, /physics, 또는 /verify를 실행하세요."),
            }
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("/ingest-dialogue") {
            let rest = rest.trim();
            let Some((lang_tok, file_rest)) = rest.split_once(char::is_whitespace) else {
                println!("사용법: /ingest-dialogue <ko|en> <tsv_파일경로> [최대줄수]");
                println!("  예: /ingest-dialogue ko crates/gear-cortex/data/ko_dialogue_pairs.tsv 12000");
                continue;
            };
            let Some(lang) = LangTag::parse_str(lang_tok) else {
                println!("[대화 인제스트 오류] 언어는 ko 또는 en 이어야 합니다: {lang_tok}");
                continue;
            };
            let (path_str, max_lines) = parse_optional_limit_args(file_rest.trim());
            if path_str.is_empty() {
                println!("사용법: /ingest-dialogue <ko|en> <tsv_파일경로> [최대줄수]");
                continue;
            }
            match brain.ingest_dialogue_pairs_file(path_str, lang, max_lines) {
                Ok(report) => println!("{}", report.format_summary()),
                Err(err) => println!("[대화 인제스트 실패] {err}"),
            }
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("/export-distilled") {
            let rest = rest.trim();
            if rest.is_empty() {
                println!("사용법: /export-distilled <출력_json_경로> [max_vocab(기본 800)] [max_synapses(기본 1200)]");
                println!("  예: /export-distilled crates/flypet-wasm/assets/colloquial_distilled.json 700 900");
                continue;
            }
            let (path_str, max_vocab, max_synapses) = parse_distill_args(rest);
            if path_str.is_empty() {
                println!("사용법: /export-distilled <출력_json_경로> [max_vocab] [max_synapses]");
                continue;
            }
            match brain.export_distilled_snapshot_file(path_str, max_vocab, max_synapses) {
                Ok(report) => {
                    println!("{}", report.format_summary());
                    println!("  └ 저장 경로: {path_str}");
                }
                Err(err) => println!("[증류 스냅샷 저장 실패] {err}"),
            }
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("/ingest-parallel") {
            let rest = rest.trim();
            if rest.is_empty() {
                println!("사용법: /ingest-parallel <tsv_파일경로> [최대줄수]");
                println!("  예: /ingest-parallel crates/gear-cortex/data/kor_eng.tsv 10000");
                continue;
            }
            let (path_str, max_lines) = parse_optional_limit_args(rest);
            match brain.ingest_parallel_file(path_str, max_lines) {
                Ok(report) => println!("{}", report.format_summary()),
                Err(err) => println!("[병렬 인제스트 실패] {err}"),
            }
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("/ingest-corpus") {
            let rest = rest.trim();
            let Some((lang_tok, file_rest)) = rest.split_once(char::is_whitespace) else {
                println!("사용법: /ingest-corpus <ko|en> <파일경로> [최대줄수]");
                continue;
            };
            let Some(lang) = LangTag::parse_str(lang_tok) else {
                println!("[코퍼스 인제스트 오류] 언어는 ko 또는 en 이어야 합니다: {lang_tok}");
                continue;
            };
            let (path_str, max_lines) = parse_optional_limit_args(file_rest.trim());
            if path_str.is_empty() {
                println!("사용법: /ingest-corpus <ko|en> <파일경로> [최대줄수]");
                continue;
            }
            match brain.ingest_corpus_file(path_str, lang, max_lines) {
                Ok(report) => println!("{}", report.format_summary()),
                Err(err) => println!("[코퍼스 인제스트 실패] {err}"),
            }
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("/ingest") {
            let rest = rest.trim();
            if rest.is_empty() {
                println!("사용법: /ingest <파일_또는_디렉터리_경로> [자동수면_청크간격(기본 8)]");
                continue;
            }
            let (path_str, sleep_every) = parse_ingest_args(rest);
            match brain.ingest_corpus_stream(path_str, sleep_every) {
                Ok(report) => println!("{}", report.format_summary()),
                Err(err) => println!("[인제스트 실패] {err}"),
            }
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("/verify") {
            let rest = rest.trim();
            if rest.is_empty() {
                println!("사용법: /verify <문제>");
                println!("  예: /verify 3 * x + 5 == 26");
                println!("  예: /verify (12 + 8) * 3");
                println!("  예: /verify seq: 1, 1, 2, 3, 5");
                println!("  예: /verify logic: 구름->비, 비->강, 강->바다 ? 구름->바다");
                println!("  예: /verify maze");
                continue;
            }
            match brain.solve_verified_str(rest) {
                Ok(sol) => {
                    println!(
                        "[자기검증 추론] 상태={} | 답={} | 가설={}개 생성 / {}개 PPL1 가지치기 | 포트={}",
                        if sol.verified { "VERIFIED(PASS)" } else { "REJECTED(ZERO-HALLUCINATION)" },
                        sol.answer.as_deref().unwrap_or("없음(검증 실패)"),
                        sol.candidates_generated,
                        sol.candidates_pruned,
                        sol.verifier_port
                    );
                    println!(
                        "  └ 피드백: {} | PAM 갱신={}건(Δw={:+}) | PPL1 억제 Δw={:+}",
                        sol.verifier_feedback,
                        sol.pam_trace_report.entries_updated,
                        sol.pam_trace_report.total_weight_delta,
                        sol.ppl1_pruned_delta
                    );
                }
                Err(err) => println!("[검증 파싱 오류] {err}"),
            }
            continue;
        }

        if let Some(path) = trimmed.strip_prefix("/merge") {
            let path = strip_quotes(path.trim());
            if path.is_empty() {
                println!("사용법: /merge <병합할_brain.json_경로>");
                continue;
            }
            match fs::read_to_string(path) {
                Ok(raw) => match GearCortex::from_json(&raw) {
                    Ok(other) => {
                        let rep = brain.merge_cortex(&other);
                        println!(
                            "[다중 피질 병합 완료] 원본고정={} | 신규추가=+{} | 합병={} | 충돌해결={} | 어휘=+{} (합병 {}) | 전체시냅스={} (고정 {}) | Ch24={}",
                            rep.donor_consolidated_seen,
                            rep.added_synapses,
                            rep.merged_synapses,
                            rep.conflicts_resolved,
                            rep.added_vocab,
                            rep.merged_vocab,
                            rep.total_synapses_after,
                            rep.consolidated_after,
                            if rep.all_ch24_stable { "STABLE" } else { "UNSTABLE" }
                        );
                    }
                    Err(err) => println!("[병합 JSON 파싱 실패] {err}"),
                },
                Err(err) => println!("[병합 파일 읽기 실패] {err}"),
            }
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("/sleep") {
            let cycles = rest
                .trim()
                .parse::<u32>()
                .ok()
                .filter(|&c| c > 0)
                .unwrap_or(24);
            let report = brain.sleep_consolidate(cycles);
            println!(
                "[수면 압축 완료] cycles={} | 재생 에피소드={} | 해마 {} -> {} | CA3 리플={} (소뇌승격 +{}) | 피로초기화={} | 브로카고정={} (가지치기 -{}) | 활성 시냅스 {} -> {} (가지치기 -{}) | 영구 고정 시냅스 {} -> {} | 고정 어휘={} | 고정 정리=+{} | Ch24={}",
                report.cycles,
                report.episodes_replayed,
                report.hippocampus_before,
                report.hippocampus_after,
                report.ca3_ripples_replayed,
                report.cerebellum_macros_compiled,
                report.bg_fatigue_reset,
                report.broca_consolidated,
                report.broca_pruned,
                report.synapses_before,
                report.synapses_after,
                report.pruned_count,
                report.consolidated_before,
                report.consolidated_after,
                report.vocab_consolidated,
                report.lemmas_consolidated,
                if report.all_ch24_stable { "STABLE" } else { "UNSTABLE" }
            );
            continue;
        }

        if let Some(expr) = trimmed.strip_prefix("/calc") {
            let expr = expr.trim();
            if expr.is_empty() {
                println!("사용법: /calc 12 + 34 * 2");
                continue;
            }
            let mut calc = IntegerCalcPort::new();
            calc.enqueue_expr(expr);
            if let Some(outcome) = brain.interact_port(&mut calc) {
                println!(
                    "[도구·정수계산] {} (accepted={}, PAM={}, PPL1={})",
                    outcome.feedback_text, outcome.accepted, outcome.reward_pam, outcome.penalty_ppl1
                );
            }
            continue;
        }

        if let Some(path) = trimmed.strip_prefix("/save") {
            let path = path.trim();
            if path.is_empty() {
                println!("사용법: /save brain.json");
                continue;
            }
            match brain.to_json().and_then(|json| {
                fs::write(path, json).map_err(serde_json::Error::io)
            }) {
                Ok(()) => println!("[저장 완료] {path}"),
                Err(err) => println!("[저장 실패] {err}"),
            }
            continue;
        }

        if let Some(path) = trimmed.strip_prefix("/load") {
            let path = path.trim();
            if path.is_empty() {
                println!("사용법: /load brain.json");
                continue;
            }
            match fs::read_to_string(path) {
                Ok(raw) => match GearCortex::from_json(&raw) {
                    Ok(loaded) => {
                        brain = loaded;
                        println!("[복원 완료] {path} (tick={}, 어휘={})", brain.cortex.tick, brain.lang.vocab_size());
                    }
                    Err(err) => println!("[JSON 파싱 실패] {err}"),
                },
                Err(err) => println!("[파일 읽기 실패] {err}"),
            }
            continue;
        }

        // Standard natural-language interaction
        let resp = brain.process_text(trimmed);
        println!("{}", resp.reply);
        println!(
            "  └ 토큰={:?} | 신규={:?} | 옹알이={} | 예측오차={} | 갈증={} | Trace 갱신={}건(Δw={:+})",
            resp.discovered_tokens,
            resp.novel_tokens,
            resp.babbled,
            resp.avg_prediction_error,
            resp.epistemic_hunger,
            resp.trace_report.entries_updated,
            resp.trace_report.total_weight_delta
        );
    }
}

fn strip_quotes(s: &str) -> &str {
    s.strip_prefix('"')
        .and_then(|inner| inner.strip_suffix('"'))
        .or_else(|| s.strip_prefix('\'').and_then(|inner| inner.strip_suffix('\'')))
        .unwrap_or(s)
}

fn parse_optional_limit_args(rest: &str) -> (&str, Option<usize>) {
    let trimmed = rest.trim();
    if let Some(after_quote) = trimmed.strip_prefix('"') {
        if let Some((path, tail)) = after_quote.split_once('"') {
            let limit = tail.trim().parse::<usize>().ok().filter(|&n| n > 0);
            return (path, limit);
        }
    }
    if Path::new(trimmed).exists() {
        return (trimmed, None);
    }
    if let Some((head, tail)) = trimmed.rsplit_once(char::is_whitespace) {
        if let Ok(n) = tail.trim().parse::<usize>() {
            if n > 0 {
                return (strip_quotes(head.trim()), Some(n));
            }
        }
    }
    (strip_quotes(trimmed), None)
}

fn print_talk_report(header: &str, rep: &TalkReport) {
    println!(
        "=== [{header}] 입력=\"{}\" (언어={}, 도메인={}, 전략={}, 절={}) ===",
        rep.user_input,
        rep.target_lang.label(),
        domain_tag_label(rep.cycle.domain_tag),
        rep.cycle.strategy.selected.label(),
        rep.clauses_planned
    );
    println!(
        "  ① [브로카 응답]        \"{}\" (복원도={}/256, 앵커={}/256, 유창성={}/256, 보상={})",
        rep.utterance,
        rep.fidelity_q8,
        rep.anchor_coverage_q8,
        rep.fluency_q8,
        format_q8(rep.net_reward_q8)
    );
    if rep.self_repaired {
        println!(
            "  ② [자기수정(Repair)]   발동=true | 초안=\"{}\" (복원도={}, 유창성={}) -> 수정=\"{}\" (복원도={}, 유창성={})",
            rep.initial_utterance,
            rep.initial_fidelity_q8,
            rep.initial_fluency_q8,
            rep.utterance,
            rep.fidelity_q8,
            rep.fluency_q8
        );
        println!(
            "  ③ [인지/안정성]        통과={} | PAM={} | PPL1={} | Ch24={}",
            rep.passed,
            format_q8(rep.pam_q8),
            format_q8(rep.ppl1_q8),
            if rep.all_ch24_stable { "STABLE" } else { "UNSTABLE" }
        );
    } else {
        println!(
            "  ② [자가청취 검증]      자기수정=false | 통과={} | PAM={} | PPL1={} | Ch24={}",
            rep.passed,
            format_q8(rep.pam_q8),
            format_q8(rep.ppl1_q8),
            if rep.all_ch24_stable { "STABLE" } else { "UNSTABLE" }
        );
    }
    if !rep.cycle.answer.is_empty() && rep.cycle.verified {
        println!("  └ [인지 검증 근거]     {}", rep.cycle.answer);
    }
}

fn parse_distill_args(rest: &str) -> (&str, usize, usize) {
    let trimmed = rest.trim();
    if let Some(after_quote) = trimmed.strip_prefix('"') {
        if let Some((path, tail)) = after_quote.split_once('"') {
            let mut nums = tail
                .split_whitespace()
                .filter_map(|t| t.parse::<usize>().ok());
            let max_vocab = nums.next().unwrap_or(800);
            let max_synapses = nums.next().unwrap_or(1200);
            return (path, max_vocab, max_synapses);
        }
    }
    let parts: Vec<&str> = trimmed.split_whitespace().collect();
    if parts.len() >= 3 {
        if let (Ok(mv), Ok(ms)) = (
            parts[parts.len() - 2].parse::<usize>(),
            parts[parts.len() - 1].parse::<usize>(),
        ) {
            let tail_len = parts[parts.len() - 2].len() + parts[parts.len() - 1].len() + 2;
            if trimmed.len() > tail_len {
                return (strip_quotes(trimmed[..trimmed.len() - tail_len].trim()), mv, ms);
            }
        }
    }
    if parts.len() >= 2 {
        if let Ok(mv) = parts[parts.len() - 1].parse::<usize>() {
            let tail_len = parts[parts.len() - 1].len() + 1;
            if trimmed.len() > tail_len {
                return (strip_quotes(trimmed[..trimmed.len() - tail_len].trim()), mv, 1200);
            }
        }
    }
    (strip_quotes(trimmed), 800, 1200)
}

fn parse_ingest_args(rest: &str) -> (&str, usize) {
    let trimmed = rest.trim();
    if let Some(after_quote) = trimmed.strip_prefix('"') {
        if let Some((path, tail)) = after_quote.split_once('"') {
            let sleep_every = tail
                .trim()
                .parse::<usize>()
                .ok()
                .filter(|&n| n > 0)
                .unwrap_or(8);
            return (path, sleep_every);
        }
    }
    if Path::new(trimmed).exists() {
        return (trimmed, 8);
    }
    if let Some((head, tail)) = trimmed.rsplit_once(char::is_whitespace) {
        if let Ok(n) = tail.trim().parse::<usize>() {
            if n > 0 {
                return (strip_quotes(head.trim()), n);
            }
        }
    }
    (strip_quotes(trimmed), 8)
}

fn print_help() {
    println!("사용 가능한 명령:");
    println!("  <문장>                           : 실시간 어휘·관계 학습, 토러스 회상 및 Epistemic Hunger 옹알이");
    println!("  /ingest-dialogue <ko|en> <tsv> [N]        : 구어체 대화 턴(Q<TAB>A) 학습 + L3 Q→A 연상 + CA3 + 자동 수면 압축");
    println!("  /export-distilled <json> [vocab] [syn]    : 고빈도·고신뢰 구어체 시냅스·전이·어휘만 증류해 경량 스냅샷 JSON 추출");
    println!("  /ingest-parallel <파일> [최대줄] : 한·영 병렬 TSV(ko<TAB>en) 스트리밍 인제스트 + 교차 토러스 정렬 + 주기적 수면 압축");
    println!("  /ingest-corpus <ko|en> <파일> [N]: 단일 언어 대량 코퍼스 스트리밍 인제스트 + 자동 수면 압축");
    println!("  /talk-ko <문장>                  : 이중언어 브로카로 한국어 응답 (자가청취 + 자기수정)");
    println!("  /talk-en <sentence>              : 이중언어 브로카로 영어 응답 (자가청취 + 자기수정)");
    println!("  /translate <ko|en> <문장>        : 12소수 공유 토러스 경유 한↔영 브로카 발화");
    println!("  /ground                          : 50문장 한국어 구문 접지 코퍼스 학습 + CA3 인코딩 + 자동 수면 압축");
    println!("  /talk <문장>                     : 인지 사이클 + 2계층 순수 브로카 응답 + 자가청취·자기수정(Self-Repair) 대화 폐루프");
    println!("  /cycle <입력>                    : v0.8 통합 인지 사이클 (Thalamus -> Hippocampus CA3 -> Cerebellum -> BasalGanglia -> Broca/Ports)");
    println!("  /brain                           : v0.8 5대 회로(시상, 해마 CA3, 소뇌, 기저핵 Go/No-Go, 이중언어 브로카/토크나이저) 요약 출력");
    println!("  /babble [rounds] [ko|en|both]    : 브로카 이중 보상(복원도+유창성) 자가 청취 옹알이 훈련 및 전/후 발화 비교");
    println!("  /referential [rounds]     : 2-피질 의사소통 게임 (화자 Broca 1D 발화 -> 청자 Wernicke 목표 식별)");
    println!("  /speak                    : BasalGanglia::BrocaSpeak 직결로 현재 L4 생각/정리를 브로카 1D 토큰 열로 발화");
    println!("  /advmath <식>             : 박사급 수학 포트 (HOMOLOGY:/SNF:, LINALG:, GROEBNER:)");
    println!("  /advphys <식>             : 박사급 물리 포트 (LAGRANGIAN: 오일러-라그랑주·뇌터, TENSOR: 아인슈타인 인덱스·대칭성)");
    println!("  /conjecture [rounds]      : 자율 추측 생성 + Lean 4 / BuiltinExact 검증 -> 정리·소뇌·해마 CA3 영구 편입");
    println!("  + / -                     : 최근 128스텝 Eligibility Trace에 PAM 보상(+) 또는 PPL1 억제(-) 소급 적용");
    println!("  /math <문제>              : 기호 미분(diff), 다항식 방정식, 유리수 대수 증명(prove), 소수/합동 추론");
    println!("  /physics <공식/시나리오>  : SI 차원 정합 검사(F==m*a, E==m*v^2/2), 탄성충돌(collision), 심플렉틱 진동자(oscillator)");
    println!("  /explain                  : 직전 추론(/math, /physics, /verify)의 검증 트리를 자연어 다문장으로 설명");
    println!("  /ingest <경로> [N]        : 로컬 파일/디렉터리 스트리밍 학습 + N청크마다 자동 수면 압축 및 벤치마크 출력");
    println!("  /verify <문제>            : Zero-Hallucination 자기검증 추론 (방정식/수식/seq:/logic:/maze)");
    println!("  /merge <json_경로>        : 다른 도메인 학습 피질 JSON의 영구고정 시냅스 및 정리를 충돌 없이 병합");
    println!("  /puzzle                   : 수열 패턴 · 5x5 미로 Mental Rollout · 논리 연쇄 추론 테스트");
    println!("  /sleep [cycles]           : 수면 재생·가지치기·CA3 리플·소뇌 승격·브로카 고정·피로 초기화 실행");
    println!("  /stats                    : 4계층 예측 오차, 12소수 토러스 엔트로피, 활성/고정 시냅스, L4 트리, 정리, 메모리 출력");
    println!("  /calc <수식>              : SensoryMotorPort 정수 계산기 도구 실행 (예: /calc (17 + 23) * 3)");
    println!("  /save <경로>              : 전체 인지 커널 상태를 JSON으로 저장");
    println!("  /load <경로>              : JSON에서 인지 커널 상태 복원 (v0.1~v0.5 하위 호환)");
    println!("  /quit                     : CLI 종료");
}

fn print_brain_circuits(brain: &GearCortex) {
    println!("=== gear-cortex v0.8 통합 인지 회로 상태 (/brain) ===");
    let th = &brain.thalamus;
    let gains: Vec<String> = CognitiveChannel::ALL
        .iter()
        .map(|&ch| format!("{}={}", ch.label(), format_q8(th.channel_gains_q8[ch.index()])))
        .collect();
    println!(
        "  [1. Thalamus/TRN]   라우팅={}회 | TRN억제={} | 대역상한={} (Top-{}) | Ch24={}",
        th.total_routes,
        format_q8(th.trn_inhibition_q8),
        format_q8(th.budget_cap as i32),
        th.top_k,
        if th.verify_ch24() { "STABLE" } else { "UNSTABLE" }
    );
    println!("    └ 채널 게이트 이득: {}", gains.join(" | "));

    let hip = &brain.hippocampus_ca3;
    println!(
        "  [2. Hippocampus CA3] 엔그램={}/512 (검증={}건) | 누적인코딩={} | 수면리플={} | DG염=0x{:08X} | 부하={}",
        hip.engrams.len(),
        hip.verified_count(),
        hip.total_encoded,
        hip.total_ripples,
        hip.dg_salt,
        format_q8(hip.load_q8())
    );

    let cer = &brain.cerebellum;
    let hit_pct = ((cer.hit_rate_q8() as i64) * 100) / 256;
    println!(
        "  [3. Cerebellum]     컴파일 매크로={}/256 | 적중={} / 오류={} (적중률 {}%, CF폐기={}) | Ch24={}",
        cer.macros.len(),
        cer.total_hits,
        cer.total_misses,
        hit_pct,
        cer.total_pruned,
        if cer.verify_ch24() { "STABLE" } else { "UNSTABLE" }
    );
    for (idx, m) in cer.macros.iter().take(5).enumerate() {
        println!(
            "    └ #{idx} [{}] conf={} (hit={}, miss={}) => {}",
            domain_tag_label(m.domain_tag),
            format_q8(m.confidence_q8),
            m.hit_count,
            m.miss_count,
            m.compiled_action
        );
    }

    let bg = &brain.basal_ganglia;
    let means = bg.mean_strategy_weights_q8();
    let weights_str: Vec<String> = CognitiveStrategy::ALL
        .iter()
        .map(|&s| {
            let (g, n) = means[s.index()];
            format!(
                "{}(Go={},NoGo={},실행={})",
                s.label(),
                format_q8(g),
                format_q8(n),
                bg.strategy_counts[s.index()]
            )
        })
        .collect();
    println!(
        "  [4. Basal Ganglia]  누적중재={}회 | 인지피로={} | Ch24={}",
        bg.total_decisions,
        format_q8(bg.stamina_fatigue_q8),
        if bg.verify_ch24() { "STABLE" } else { "UNSTABLE" }
    );
    println!("    └ 전략 평균 Go/No-Go: {}", weights_str.join(" | "));

    let br = &brain.broca;
    println!(
        "  [5. Broca Area]     2차구문시냅스={}/{} (영구고정={}) | 발화={}회 | 자가청취통과={}/{} | 자기수정={}회 | 복원도={}/256 | 유창성={}/256 | Ch24={}",
        br.motor_syntax_synapses.len(),
        BROCA_MAX_SYNAPSES,
        br.consolidated_count(),
        br.total_utterances,
        br.passed_self_listens,
        br.total_self_listens,
        br.total_self_repairs,
        br.last_fidelity_q8,
        br.last_fluency_q8,
        if br.verify_ch24() { "STABLE" } else { "UNSTABLE" }
    );
    println!(
        "    └ 베르니케 구문 전이: KO(문장={}, 바이그램={}, 트라이그램={}) | EN(문장={}, 바이그램={}, 트라이그램={}) | 병렬쌍={} | 교차단어={} | Ch24={}",
        brain.lang.syntax_sentences_seen,
        brain.lang.word_bigrams.len(),
        brain.lang.word_trigrams.len(),
        brain.lang.en_syntax_sentences_seen,
        brain.lang.en_word_bigrams.len(),
        brain.lang.en_word_trigrams.len(),
        brain.lang.parallel_pairs_seen,
        brain.lang.cross_lingual_links.len(),
        if brain.lang.verify_ch24() { "STABLE" } else { "UNSTABLE" }
    );
    println!(
        "    └ 이중언어 토크나이저: 어휘={}/{} | KO분리={} | EN정규화={} | 해시폴백={} | 어휘가지치기={}",
        brain.lang.vocab_size(),
        brain.lang.tokenizer.max_vocab,
        brain.lang.tokenizer.ko_splits_performed,
        brain.lang.tokenizer.en_norms_performed,
        brain.lang.tokenizer.hash_fallback_count,
        brain.lang.tokenizer.pruned_vocab_count
    );
    if !br.last_utterance.is_empty() {
        println!("    └ 최근 창발 발화: \"{}\"", br.last_utterance);
    }
}

fn print_stats(brain: &GearCortex) {
    let s = brain.stats();
    println!(
        "=== Cortex Stats (tick={}, sleep_sessions={}, {}소수/{}빈, Ch24={}) ===",
        s.tick,
        brain.sleep_sessions,
        NUM_PRIMES,
        TORUS_DIM,
        if s.all_ch24_stable { "STABLE" } else { "UNSTABLE" }
    );
    for (i, id) in LayerId::ALL.iter().enumerate() {
        println!(
            "  {:14} | err={:<5} (EMA={}) | entropy={} | energy={} | max_cell={}",
            id.label(),
            s.layer_errors[i],
            s.layer_ema_errors[i],
            s.layer_entropies[i],
            s.layer_energies[i],
            s.ch24_reports[i].max_cell_abs
        );
    }
    println!(
        "  시냅스: 활성={} / 영구고정={} | 해마 버퍼={} | Trace={}/{} | L4 트리={}/{}분기(깊이≤{}) | 고정정리={} | 어휘={} | 메모리={} B",
        s.active_synapses,
        s.consolidated_synapses,
        s.hippocampus_episodes,
        s.trace_len,
        s.trace_capacity,
        s.l4_hypothesis_count,
        MAX_L4_BRANCHES,
        MAX_L4_DEPTH,
        s.lemma_count,
        s.vocab_size,
        s.memory_bytes
    );
    println!(
        "  신경조절: PAM={} | PPL1={} | Epistemic Hunger={}",
        format_q8(s.pam.raw() as i32),
        format_q8(s.ppl1.raw() as i32),
        format_q8(s.epistemic_hunger.raw() as i32)
    );
}

fn run_puzzles(brain: &mut GearCortex) {
    println!("=== 1. 수열 패턴 추론 (L2-L4 Mental Rollout) ===");
    let sequences: &[&[i64]] = &[
        &[2, 5, 8, 11],
        &[3, 6, 12, 24],
        &[1, 1, 2, 3, 5],
        &[1, 4, 9, 16],
    ];
    for seq in sequences {
        let sol = brain.solve_sequence(seq);
        println!(
            "  입력={seq:?} -> {} | 다음 3항={:?} | 오차={} | Trace Δw={:+}",
            sol.rule_name, sol.next_three, sol.prefix_error, sol.trace_report.total_weight_delta
        );
    }

    println!("=== 2. 5x5 미로 탐색 (Mental Rollout + 64스텝 Eligibility Trace) ===");
    let maze = GridMaze::default_benchmark();
    let run1 = brain.solve_maze(&maze, 40);
    println!(
        "  [1차 탐색] 해결={} | 시도={}회 | 롤아웃={}스텝 | 경로길이={} | Trace 갱신={}건(Δw={:+})",
        run1.solved,
        run1.attempts_used,
        run1.total_rollout_steps,
        run1.path.len().saturating_sub(1),
        run1.trace_report.entries_updated,
        run1.trace_report.total_weight_delta
    );
    let run2 = brain.solve_maze(&maze, 10);
    println!(
        "  [2차 회상] 해결={} | 시도={}회 | 기억유도={}스텝 | 경로={:?}",
        run2.solved, run2.attempts_used, run2.memory_guided_steps, run2.path
    );

    println!("=== 3. 다단계 논리 연쇄 추론 ===");
    let facts = [("태양", "빛"), ("빛", "광합성"), ("광합성", "산소")];
    let logic = brain.solve_logic(&facts, "태양", "산소");
    println!(
        "  태양 -> ? -> 산소 : 해결={} | 경로={} | Trace Δw={:+}",
        logic.solved,
        logic.chain.join(" → "),
        logic.trace_report.total_weight_delta
    );
}
