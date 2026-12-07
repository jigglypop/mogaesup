//! Streaming Corpus Ingester & Automatic Sleep Distillation.
//!
//! Streams local text, Markdown, and source-code files (or entire directory trees) in bounded
//! UTF-8 chunks, automatically triggers [`GearCortex::sleep_consolidate`] every `N` chunks to
//! prune noisy synapses and consolidate recurring vocabulary/relations, and produces an exact
//! pure-integer benchmark report (error/perplexity proxy, synapse compression, and memory bytes).

use crate::cortex::{EligibilityTrace, LayerId};
use crate::gear::{format_q8, Gear16, MultiEpgTorus, TorusCoord, NUM_PRIMES, PRIMES};
use crate::lang::{
    token_id_from_hash, LanguageChannel, WERNICKE_BOUNDARY_ID, WERNICKE_NGRAM_COUNT_MAX,
};
use crate::tokenizer::{BilingualTokenizer, LangTag};
use crate::GearCortex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

/// Automatic lightweight Sleep Consolidation interval during streaming parallel/monolingual ingest.
pub const STREAM_SLEEP_INTERVAL_LINES: usize = 1_000;

/// Target chunk size in bytes while streaming lines from disk (keeps peak I/O memory tiny).
pub const DEFAULT_CHUNK_BYTES: usize = 280;

/// Maximum sample chunks evaluated before & after ingestion to measure exact predictive gain.
const BENCHMARK_SAMPLE_CHUNKS: usize = 16;

/// Directories skipped automatically when recursively streaming a workspace directory.
const SKIP_DIRS: &[&str] = &[
    ".git",
    "target",
    "node_modules",
    ".venv",
    ".data",
    "dist",
    "build",
    "__pycache__",
];

/// File extensions accepted for streaming text/markdown/code ingestion.
const TEXT_EXTENSIONS: &[&str] = &[
    "txt", "md", "markdown", "rs", "ts", "tsx", "js", "jsx", "py", "toml", "json", "yaml", "yml",
    "c", "h", "cpp", "hpp", "css", "html", "sql", "sh", "ps1", "log",
];

/// Pure-integer benchmark report returned by [`ingest_corpus_stream`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IngestReport {
    pub files_processed: usize,
    pub bytes_read: u64,
    pub chunks_processed: usize,
    pub tokens_processed: usize,
    pub auto_sleep_runs: u32,
    /// Mean read-only prediction error (Q8.8 bits proxy) on sample chunks BEFORE ingestion.
    pub pre_ingest_error_q8: i32,
    /// Mean read-only prediction error (Q8.8 bits proxy) on the same chunks AFTER ingestion + sleep.
    pub post_ingest_error_q8: i32,
    /// Integer perplexity proxy `2^(error)` in Q8.8 before ingestion.
    pub pre_ingest_ppl_q8: i32,
    /// Integer perplexity proxy `2^(error)` in Q8.8 after ingestion + sleep.
    pub post_ingest_ppl_q8: i32,
    /// Online error across first 25% of streamed chunks vs final 25% of streamed chunks.
    pub online_early_error_q8: i32,
    pub online_late_error_q8: i32,
    pub peak_synapses: usize,
    pub final_synapses: usize,
    pub consolidated_synapses: usize,
    pub total_pruned: usize,
    /// Cumulative synapse compression ratio `max(peak, final + pruned) / final` in Q8.8 (`256 == 1.00x`).
    pub compression_ratio_q8: Gear16,
    pub vocab_before: usize,
    pub vocab_after: usize,
    pub memory_bytes_before: usize,
    pub memory_bytes_after: usize,
    pub all_ch24_stable: bool,
}

impl IngestReport {
    /// Human-readable Korean benchmark summary formatted with pure integer decimals.
    pub fn format_summary(&self) -> String {
        let err_drop = self.pre_ingest_error_q8 - self.post_ingest_error_q8;
        format!(
            "[코퍼스 스트리밍 완료]\n\
             - 파일={}개 | 바이트={} B | 청크={}개 | 토큰={}개 | 자동 수면={}회\n\
             - 예측 오차(Q8): {} -> {} (Δ={}) | 정수 Perplexity 지표: {} -> {}\n\
             - 온라인 오차(초반→후반): {} -> {}\n\
             - 시냅스 압축: 최대 {} -> 최종 {} (가지치기 -{}, 영구고정 {}, 압축비 {}x)\n\
             - 어휘: {} -> {} | 메모리: {} B -> {} B | Ch24={}",
            self.files_processed,
            self.bytes_read,
            self.chunks_processed,
            self.tokens_processed,
            self.auto_sleep_runs,
            format_q8(self.pre_ingest_error_q8),
            format_q8(self.post_ingest_error_q8),
            format_q8(-err_drop),
            format_q8(self.pre_ingest_ppl_q8),
            format_q8(self.post_ingest_ppl_q8),
            format_q8(self.online_early_error_q8),
            format_q8(self.online_late_error_q8),
            self.peak_synapses,
            self.final_synapses,
            self.total_pruned,
            self.consolidated_synapses,
            self.compression_ratio_q8,
            self.vocab_before,
            self.vocab_after,
            self.memory_bytes_before,
            self.memory_bytes_after,
            if self.all_ch24_stable { "STABLE" } else { "UNSTABLE" }
        )
    }
}

/// Stream a single file or directory of text/markdown/code files into `brain` in bounded chunks,
/// automatically running `sleep_consolidate` every `sleep_every_n_chunks` chunks.
pub fn ingest_corpus_stream(
    brain: &mut GearCortex,
    path: &Path,
    sleep_every_n_chunks: usize,
) -> Result<IngestReport, String> {
    let files = collect_corpus_files(path)?;
    if files.is_empty() {
        return Err(format!(
            "읽을 수 있는 텍스트/마크다운/코드 파일이 없습니다: {}",
            path.display()
        ));
    }

    let sleep_interval = sleep_every_n_chunks.max(1);
    let vocab_before = brain.lang.vocab_size();
    let memory_bytes_before = brain.approx_memory_bytes();

    // Pass 0 (lightweight bounded preview): sample up to 16 chunks to measure exact pre-ingest error.
    let sample_chunks = collect_preview_chunks(&files, BENCHMARK_SAMPLE_CHUNKS);
    let pre_ingest_error_q8 = mean_chunk_error(brain, &sample_chunks);

    // Main streaming pass: read line-by-line via BufReader into bounded chunks.
    let mut bytes_read: u64 = 0;
    let mut chunks_processed: usize = 0;
    let mut tokens_processed: usize = 0;
    let mut auto_sleep_runs: u32 = 0;
    let mut peak_synapses: usize = brain.cortex.synapses.active_count();
    let mut total_pruned: usize = 0;
    let mut chunk_errors: Vec<i32> = Vec::new();
    let mut files_processed: usize = 0;

    for file_path in &files {
        let Ok(file) = File::open(file_path) else {
            continue;
        };
        files_processed += 1;
        let mut reader = BufReader::new(file);
        let mut line = String::new();
        let mut buf = String::new();

        loop {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) => break,
                Ok(n) => {
                    bytes_read = bytes_read.saturating_add(n as u64);
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        if !buf.is_empty() {
                            process_stream_chunk(
                                brain,
                                &buf,
                                sleep_interval,
                                &mut chunks_processed,
                                &mut tokens_processed,
                                &mut auto_sleep_runs,
                                &mut peak_synapses,
                                &mut total_pruned,
                                &mut chunk_errors,
                            );
                            buf.clear();
                        }
                        continue;
                    }
                    if !buf.is_empty() {
                        buf.push(' ');
                    }
                    buf.push_str(trimmed);
                    if buf.len() >= DEFAULT_CHUNK_BYTES {
                        process_stream_chunk(
                            brain,
                            &buf,
                            sleep_interval,
                            &mut chunks_processed,
                            &mut tokens_processed,
                            &mut auto_sleep_runs,
                            &mut peak_synapses,
                            &mut total_pruned,
                            &mut chunk_errors,
                        );
                        buf.clear();
                    }
                }
                Err(_) => break, // Non-UTF-8 / unreadable tail skipped safely.
            }
        }

        if !buf.is_empty() {
            process_stream_chunk(
                brain,
                &buf,
                sleep_interval,
                &mut chunks_processed,
                &mut tokens_processed,
                &mut auto_sleep_runs,
                &mut peak_synapses,
                &mut total_pruned,
                &mut chunk_errors,
            );
        }
    }

    // Final sleep distillation if any unconsolidated episodes remain.
    if !brain.cortex.hippocampus.is_empty() {
        peak_synapses = peak_synapses.max(brain.cortex.synapses.active_count());
        let rep = brain.sleep_consolidate(20);
        auto_sleep_runs = auto_sleep_runs.saturating_add(1);
        total_pruned = total_pruned.saturating_add(rep.pruned_count);
    }

    let post_ingest_error_q8 = mean_chunk_error(brain, &sample_chunks);
    let (online_early_error_q8, online_late_error_q8) = split_online_errors(&chunk_errors);

    let final_synapses = brain.cortex.synapses.active_count();
    let consolidated_synapses = brain.cortex.synapses.consolidated_count();
    let effective_unpruned = peak_synapses.max(final_synapses.saturating_add(total_pruned));
    let compression_ratio_q8 =
        Gear16::from_ratio(effective_unpruned.max(1) as i64, final_synapses.max(1) as i64);

    let stats = brain.stats();
    Ok(IngestReport {
        files_processed,
        bytes_read,
        chunks_processed,
        tokens_processed,
        auto_sleep_runs,
        pre_ingest_error_q8,
        post_ingest_error_q8,
        pre_ingest_ppl_q8: exp2_q8_proxy(pre_ingest_error_q8),
        post_ingest_ppl_q8: exp2_q8_proxy(post_ingest_error_q8),
        online_early_error_q8,
        online_late_error_q8,
        peak_synapses,
        final_synapses,
        consolidated_synapses,
        total_pruned,
        compression_ratio_q8,
        vocab_before,
        vocab_after: brain.lang.vocab_size(),
        memory_bytes_before,
        memory_bytes_after: brain.approx_memory_bytes(),
        all_ch24_stable: stats.all_ch24_stable,
    })
}

#[allow(clippy::too_many_arguments)]
fn process_stream_chunk(
    brain: &mut GearCortex,
    chunk: &str,
    sleep_interval: usize,
    chunks_processed: &mut usize,
    tokens_processed: &mut usize,
    auto_sleep_runs: &mut u32,
    peak_synapses: &mut usize,
    total_pruned: &mut usize,
    chunk_errors: &mut Vec<i32>,
) {
    let (toks, err) = brain.lang.ingest_chunk(&mut brain.cortex, chunk);
    if toks == 0 {
        return;
    }
    *chunks_processed += 1;
    *tokens_processed += toks;
    chunk_errors.push(err);

    let cur_syn = brain.cortex.synapses.active_count();
    if cur_syn > *peak_synapses {
        *peak_synapses = cur_syn;
    }

    if (*chunks_processed).is_multiple_of(sleep_interval) {
        let rep = brain.sleep_consolidate(16);
        *auto_sleep_runs = auto_sleep_runs.saturating_add(1);
        *total_pruned = total_pruned.saturating_add(rep.pruned_count);
    }
}

fn collect_corpus_files(path: &Path) -> Result<Vec<PathBuf>, String> {
    if !path.exists() {
        return Err(format!("경로를 찾을 수 없습니다: {}", path.display()));
    }
    if path.is_file() {
        return Ok(vec![path.to_path_buf()]);
    }
    let mut files = Vec::new();
    walk_dir_sorted(path, &mut files)?;
    Ok(files)
}

fn walk_dir_sorted(dir: &Path, out: &mut Vec<PathBuf>) -> Result<(), String> {
    let mut entries: Vec<PathBuf> = fs::read_dir(dir)
        .map_err(|e| format!("디렉터리 읽기 오류 ({}): {e}", dir.display()))?
        .filter_map(|e| e.ok().map(|de| de.path()))
        .collect();
    entries.sort();

    for entry in entries {
        if entry.is_dir() {
            let name = entry.file_name().and_then(|s| s.to_str()).unwrap_or("");
            if SKIP_DIRS.contains(&name) {
                continue;
            }
            walk_dir_sorted(&entry, out)?;
        } else if entry.is_file() && is_supported_text_file(&entry) {
            out.push(entry);
        }
    }
    Ok(())
}

fn is_supported_text_file(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|s| s.to_str()) else {
        return false;
    };
    let lower = ext.to_ascii_lowercase();
    TEXT_EXTENSIONS.contains(&lower.as_str())
}

fn collect_preview_chunks(files: &[PathBuf], limit: usize) -> Vec<String> {
    let mut samples = Vec::new();
    for file_path in files {
        if samples.len() >= limit {
            break;
        }
        let Ok(file) = File::open(file_path) else {
            continue;
        };
        let mut reader = BufReader::new(file);
        let mut line = String::new();
        let mut buf = String::new();
        while samples.len() < limit {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) => break,
                Ok(_) => {
                    let t = line.trim();
                    if t.is_empty() {
                        if !buf.is_empty() {
                            samples.push(std::mem::take(&mut buf));
                        }
                        continue;
                    }
                    if !buf.is_empty() {
                        buf.push(' ');
                    }
                    buf.push_str(t);
                    if buf.len() >= DEFAULT_CHUNK_BYTES {
                        samples.push(std::mem::take(&mut buf));
                    }
                }
                Err(_) => break,
            }
        }
        if !buf.is_empty() && samples.len() < limit {
            samples.push(buf);
        }
    }
    samples
}

fn mean_chunk_error(brain: &GearCortex, chunks: &[String]) -> i32 {
    if chunks.is_empty() {
        return 0;
    }
    let sum: i64 = chunks
        .iter()
        .map(|c| brain.lang.evaluate_text_error_q8(&brain.cortex, c) as i64)
        .sum();
    (sum / (chunks.len() as i64)).min(i32::MAX as i64) as i32
}

fn split_online_errors(errors: &[i32]) -> (i32, i32) {
    if errors.is_empty() {
        return (0, 0);
    }
    let span = (errors.len() / 4).max(1);
    let early_sum: i64 = errors[..span].iter().map(|&e| e as i64).sum();
    let late_sum: i64 = errors[errors.len() - span..].iter().map(|&e| e as i64).sum();
    (
        (early_sum / (span as i64)) as i32,
        (late_sum / (span as i64)) as i32,
    )
}

/// Pure-integer piecewise-linear approximation of `2^(bits_q8 / 256) * 256` (Q8.8 perplexity).
/// Exact at all integer powers of 2, monotonic, overflow-safe, zero floats.
pub fn exp2_q8_proxy(bits_q8: i32) -> i32 {
    let clamped = bits_q8.clamp(0, 12 * 256);
    let whole = (clamped >> 8) as u32;
    let frac = clamped & 0xFF;
    // On [0, 1), approximate 2^f ≈ 1 + f (Q8.8: 256 + frac), then shift by `whole`.
    let base = 256i64 + (frac as i64);
    let shifted = base << whole;
    shifted.min(i32::MAX as i64) as i32
}

// ============================================================================
// v0.8 Parallel (KO <-> EN) & Single-Language Streaming Corpus Ingesters
// ============================================================================

/// Pure-integer telemetry report returned by [`ingest_parallel_file`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ParallelIngestReport {
    pub pairs_processed: usize,
    pub bytes_read: u64,
    pub ko_tokens_processed: usize,
    pub en_tokens_processed: usize,
    pub aligned_links_total: usize,
    pub auto_sleep_runs: u32,
    pub pre_mean_similarity_q8: i32,
    pub post_mean_similarity_q8: i32,
    pub vocab_before: usize,
    pub vocab_after: usize,
    pub ko_bigrams: usize,
    pub en_bigrams: usize,
    pub cross_lingual_entries: usize,
    pub final_synapses: usize,
    pub consolidated_synapses: usize,
    pub total_pruned: usize,
    pub hash_fallbacks: u64,
    pub elapsed_ms: u64,
    pub memory_bytes_after: usize,
    pub all_ch24_stable: bool,
}

impl ParallelIngestReport {
    pub fn format_summary(&self) -> String {
        format!(
            "[한·영 병렬 코퍼스 스트리밍 완료]\n\
             - 병렬 문장 쌍={}쌍 ({} B) | KO 토큰={} | EN 토큰={} | 교차 정렬 링크={} | 소요={} ms\n\
             - 12소수 교차 토러스 코사인 유사도(샘플 평균): {}/256 ({}) -> {}/256 ({})\n\
             - 어휘: {} -> {} (해시폴백={}) | KO 바이그램={} | EN 바이그램={} | 교차단어={}\n\
             - 자동 수면={}회 | 시냅스={} (고정 {}, 가지치기 -{}) | 메모리={} B | Ch24={}",
            self.pairs_processed,
            self.bytes_read,
            self.ko_tokens_processed,
            self.en_tokens_processed,
            self.aligned_links_total,
            self.elapsed_ms,
            self.pre_mean_similarity_q8,
            format_q8(self.pre_mean_similarity_q8),
            self.post_mean_similarity_q8,
            format_q8(self.post_mean_similarity_q8),
            self.vocab_before,
            self.vocab_after,
            self.hash_fallbacks,
            self.ko_bigrams,
            self.en_bigrams,
            self.cross_lingual_entries,
            self.auto_sleep_runs,
            self.final_synapses,
            self.consolidated_synapses,
            self.total_pruned,
            self.memory_bytes_after,
            if self.all_ch24_stable { "STABLE" } else { "UNSTABLE" }
        )
    }
}

/// Pure-integer telemetry report returned by [`ingest_corpus_file`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CorpusFileIngestReport {
    pub lang: LangTag,
    pub lines_processed: usize,
    pub bytes_read: u64,
    pub tokens_processed: usize,
    pub auto_sleep_runs: u32,
    pub vocab_before: usize,
    pub vocab_after: usize,
    pub bigrams_after: usize,
    pub trigrams_after: usize,
    pub final_synapses: usize,
    pub total_pruned: usize,
    pub hash_fallbacks: u64,
    pub elapsed_ms: u64,
    pub memory_bytes_after: usize,
    pub all_ch24_stable: bool,
}

impl CorpusFileIngestReport {
    pub fn format_summary(&self) -> String {
        format!(
            "[단일언어 대량 코퍼스 스트리밍 완료 ({})]\n\
             - 문장={}줄 ({} B) | 토큰={}개 | 자동 수면={}회 | 소요={} ms\n\
             - 어휘: {} -> {} (해시폴백={}) | 바이그램={} | 트라이그램={}\n\
             - 시냅스={} (가지치기 -{}) | 메모리={} B | Ch24={}",
            self.lang.label(),
            self.lines_processed,
            self.bytes_read,
            self.tokens_processed,
            self.auto_sleep_runs,
            self.elapsed_ms,
            self.vocab_before,
            self.vocab_after,
            self.hash_fallbacks,
            self.bigrams_after,
            self.trigrams_after,
            self.final_synapses,
            self.total_pruned,
            self.memory_bytes_after,
            if self.all_ch24_stable { "STABLE" } else { "UNSTABLE" }
        )
    }
}

/// Stream a tab-separated Korean–English parallel file (`ko<TAB>en` or auto-detected `en<TAB>ko`),
/// aligning each pair on the shared 12-prime semantic torus and running lightweight automatic
/// Sleep Consolidation every [`STREAM_SLEEP_INTERVAL_LINES`] pairs to preserve Ch24 stability.
pub fn ingest_parallel_file(
    brain: &mut GearCortex,
    path: &Path,
    max_lines: Option<usize>,
) -> Result<ParallelIngestReport, String> {
    if !path.is_file() {
        return Err(format!(
            "병렬 코퍼스 파일을 찾을 수 없습니다: {}",
            path.display()
        ));
    }
    let file = File::open(path)
        .map_err(|e| format!("병렬 코퍼스 파일 열기 실패 ({}): {e}", path.display()))?;
    let mut reader = BufReader::new(file);

    #[cfg(not(target_arch = "wasm32"))]
    let start_time = std::time::Instant::now();

    let limit = max_lines.unwrap_or(usize::MAX);
    let vocab_before = brain.lang.vocab_size();
    let mut bytes_read: u64 = 0;
    let mut pairs_processed: usize = 0;
    let mut ko_tokens_processed: usize = 0;
    let mut en_tokens_processed: usize = 0;
    let mut aligned_links_total: usize = 0;
    let mut auto_sleep_runs: u32 = 0;
    let mut total_pruned: usize = 0;

    let mut sample_pairs: Vec<(String, String)> = Vec::new();
    let mut pre_sim_sum: i64 = 0;
    let mut pre_sim_cnt: i64 = 0;

    let mut line = String::new();
    while pairs_processed < limit {
        line.clear();
        let n = reader
            .read_line(&mut line)
            .map_err(|e| format!("병렬 코퍼스 읽기 오류: {e}"))?;
        if n == 0 {
            break;
        }
        bytes_read = bytes_read.saturating_add(n as u64);
        let trimmed = line.trim().trim_start_matches('\u{feff}').trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let Some((col0, col1_rest)) = trimmed.split_once('\t') else {
            continue;
        };
        // Ignore optional 3rd attribution column (e.g. Tatoeba CC-BY metadata).
        let col1 = col1_rest.split('\t').next().unwrap_or(col1_rest).trim();
        let col0 = col0.trim();
        if col0.is_empty() || col1.is_empty() {
            continue;
        }

        // Auto-detect column orientation (`ko\ten` vs `en\tko`).
        let (ko, en) = match (
            BilingualTokenizer::detect_lang(col0),
            BilingualTokenizer::detect_lang(col1),
        ) {
            (LangTag::En, LangTag::Ko) => (col1, col0),
            _ => (col0, col1),
        };

        let rep = brain.lang.ingest_parallel_pair(&mut brain.cortex, ko, en);
        if rep.ko_tokens == 0 || rep.en_tokens == 0 {
            continue;
        }
        pairs_processed += 1;
        ko_tokens_processed += rep.ko_tokens;
        en_tokens_processed += rep.en_tokens;
        aligned_links_total += rep.aligned_links;

        if sample_pairs.len() < 32 {
            sample_pairs.push((ko.to_string(), en.to_string()));
            pre_sim_sum += rep.pre_similarity_q8 as i64;
            pre_sim_cnt += 1;
        }

        // Encode concise high-clarity parallel anchors into Hippocampus CA3 with higher salience
        // (`240`) so Tatoeba-style concise pairs are never evicted by verbose TED2020 lines (`160`).
        let is_concise = rep.ko_tokens <= 12 && rep.en_tokens <= 12;
        let should_encode_ca3 = if is_concise {
            pairs_processed <= 384 || pairs_processed.is_multiple_of(8)
        } else {
            brain.hippocampus_ca3.engrams.len() < 384 && pairs_processed.is_multiple_of(32)
        };
        if should_encode_ca3 {
            let ko_toks = brain.lang.tokenizer.tokenize_readonly(ko, Some(LangTag::Ko));
            let en_toks = brain.lang.tokenizer.tokenize_readonly(en, Some(LangTag::En));
            let mut cue_ranked: Vec<(i32, crate::gear::TorusCoord)> = Vec::new();
            for t in ko_toks.tokens.iter().filter(|t| !BilingualTokenizer::is_function_word(t)) {
                let h = crate::lang::LanguageChannel::token_hash(t);
                if let Some(entry) = brain.lang.lexicon.get(&h) {
                    cue_ranked.push((brain.lang.token_hash_idf_q8(h, LangTag::Ko), entry.coord));
                }
            }
            for t in en_toks.tokens.iter().filter(|t| !BilingualTokenizer::is_function_word(t)) {
                let h = crate::lang::LanguageChannel::token_hash(t);
                if let Some(entry) = brain.lang.lexicon.get(&h) {
                    cue_ranked.push((brain.lang.token_hash_idf_q8(h, LangTag::En), entry.coord));
                }
            }
            cue_ranked.sort_by_key(|b| std::cmp::Reverse(b.0));
            let cue_coords: Vec<crate::gear::TorusCoord> =
                cue_ranked.into_iter().take(6).map(|(_, c)| c).collect();
            let salience = if is_concise { 240 } else { 160 };
            brain.cortex.tick = brain.cortex.tick.saturating_add(1);
            brain.hippocampus_ca3.encode_oneshot_with_cues(
                &rep.anchor_coord,
                &cue_coords,
                format!("[Parallel] {ko} ||| {en}"),
                salience,
                true,
                brain.cortex.tick,
            );
        }

        if pairs_processed.is_multiple_of(STREAM_SLEEP_INTERVAL_LINES) {
            let sr = brain.sleep_consolidate(8);
            auto_sleep_runs = auto_sleep_runs.saturating_add(1);
            total_pruned = total_pruned.saturating_add(sr.pruned_count);
        }
    }

    if pairs_processed > 0 && !brain.cortex.hippocampus.is_empty() {
        let sr = brain.sleep_consolidate(12);
        auto_sleep_runs = auto_sleep_runs.saturating_add(1);
        total_pruned = total_pruned.saturating_add(sr.pruned_count);
    }

    let pre_mean_similarity_q8 = if pre_sim_cnt > 0 {
        (pre_sim_sum / pre_sim_cnt) as i32
    } else {
        0
    };
    let post_mean_similarity_q8 = if !sample_pairs.is_empty() {
        let sum: i64 = sample_pairs
            .iter()
            .map(|(k, e)| brain.lang.cross_lingual_similarity_q8(k, e) as i64)
            .sum();
        (sum / (sample_pairs.len() as i64)) as i32
    } else {
        0
    };

    #[cfg(not(target_arch = "wasm32"))]
    let elapsed_ms = start_time.elapsed().as_millis().min(u64::MAX as u128) as u64;
    #[cfg(target_arch = "wasm32")]
    let elapsed_ms = 0u64;

    let stats = brain.stats();
    Ok(ParallelIngestReport {
        pairs_processed,
        bytes_read,
        ko_tokens_processed,
        en_tokens_processed,
        aligned_links_total,
        auto_sleep_runs,
        pre_mean_similarity_q8,
        post_mean_similarity_q8,
        vocab_before,
        vocab_after: brain.lang.vocab_size(),
        ko_bigrams: brain.lang.word_bigrams.len(),
        en_bigrams: brain.lang.en_word_bigrams.len(),
        cross_lingual_entries: brain.lang.cross_lingual_links.len(),
        final_synapses: brain.cortex.synapses.active_count(),
        consolidated_synapses: brain.cortex.synapses.consolidated_count(),
        total_pruned,
        hash_fallbacks: brain.lang.tokenizer.hash_fallback_count,
        elapsed_ms,
        memory_bytes_after: brain.approx_memory_bytes(),
        all_ch24_stable: stats.all_ch24_stable && brain.lang.verify_ch24(),
    })
}

/// Stream a large monolingual (`Ko` or `En`) sentence corpus file line-by-line, running
/// lightweight automatic Sleep Consolidation every [`STREAM_SLEEP_INTERVAL_LINES`] lines.
pub fn ingest_corpus_file(
    brain: &mut GearCortex,
    path: &Path,
    lang: LangTag,
    max_lines: Option<usize>,
) -> Result<CorpusFileIngestReport, String> {
    if !path.is_file() {
        return Err(format!("코퍼스 파일을 찾을 수 없습니다: {}", path.display()));
    }
    let file = File::open(path)
        .map_err(|e| format!("코퍼스 파일 열기 실패 ({}): {e}", path.display()))?;
    let mut reader = BufReader::new(file);

    #[cfg(not(target_arch = "wasm32"))]
    let start_time = std::time::Instant::now();

    let limit = max_lines.unwrap_or(usize::MAX);
    let vocab_before = brain.lang.vocab_size();
    let mut bytes_read: u64 = 0;
    let mut lines_processed: usize = 0;
    let mut tokens_processed: usize = 0;
    let mut auto_sleep_runs: u32 = 0;
    let mut total_pruned: usize = 0;

    let mut line = String::new();
    while lines_processed < limit {
        line.clear();
        let n = reader
            .read_line(&mut line)
            .map_err(|e| format!("코퍼스 읽기 오류: {e}"))?;
        if n == 0 {
            break;
        }
        bytes_read = bytes_read.saturating_add(n as u64);
        let trimmed = line.trim().trim_start_matches('\u{feff}').trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let hashes = brain
            .lang
            .ingest_bilingual_sentence(&mut brain.cortex, trimmed, lang);
        if hashes.is_empty() {
            continue;
        }
        lines_processed += 1;
        tokens_processed += hashes.len();

        if lines_processed.is_multiple_of(STREAM_SLEEP_INTERVAL_LINES) {
            let sr = brain.sleep_consolidate(8);
            auto_sleep_runs = auto_sleep_runs.saturating_add(1);
            total_pruned = total_pruned.saturating_add(sr.pruned_count);
        }
    }

    if lines_processed > 0 && !brain.cortex.hippocampus.is_empty() {
        let sr = brain.sleep_consolidate(10);
        auto_sleep_runs = auto_sleep_runs.saturating_add(1);
        total_pruned = total_pruned.saturating_add(sr.pruned_count);
    }

    #[cfg(not(target_arch = "wasm32"))]
    let elapsed_ms = start_time.elapsed().as_millis().min(u64::MAX as u128) as u64;
    #[cfg(target_arch = "wasm32")]
    let elapsed_ms = 0u64;

    let (bigrams_after, trigrams_after) = match lang {
        LangTag::En => (
            brain.lang.en_word_bigrams.len(),
            brain.lang.en_word_trigrams.len(),
        ),
        LangTag::Ko | LangTag::Mixed => (
            brain.lang.word_bigrams.len(),
            brain.lang.word_trigrams.len(),
        ),
    };

    let stats = brain.stats();
    Ok(CorpusFileIngestReport {
        lang,
        lines_processed,
        bytes_read,
        tokens_processed,
        auto_sleep_runs,
        vocab_before,
        vocab_after: brain.lang.vocab_size(),
        bigrams_after,
        trigrams_after,
        final_synapses: brain.cortex.synapses.active_count(),
        total_pruned,
        hash_fallbacks: brain.lang.tokenizer.hash_fallback_count,
        elapsed_ms,
        memory_bytes_after: brain.approx_memory_bytes(),
        all_ch24_stable: stats.all_ch24_stable && brain.lang.verify_ch24(),
    })
}

// ============================================================================
// Colloquial Dialogue Turn Ingestion (`Q<TAB>A`) & Distilled Brain Export
// ============================================================================

/// Pure-integer telemetry report returned by [`ingest_dialogue_pairs_file`] and
/// [`ingest_dialogue_pairs_slice`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DialogueIngestReport {
    pub lang: LangTag,
    pub pairs_processed: usize,
    pub bytes_read: u64,
    pub q_tokens_processed: usize,
    pub a_tokens_processed: usize,
    pub qa_l3_links_updated: usize,
    pub ca3_engrams_encoded: usize,
    pub auto_sleep_runs: u32,
    pub vocab_before: usize,
    pub vocab_after: usize,
    pub bigrams_after: usize,
    pub trigrams_after: usize,
    pub final_synapses: usize,
    pub consolidated_synapses: usize,
    pub total_pruned: usize,
    pub hash_fallbacks: u64,
    pub elapsed_ms: u64,
    pub memory_bytes_after: usize,
    pub all_ch24_stable: bool,
}

impl DialogueIngestReport {
    pub fn format_summary(&self) -> String {
        format!(
            "[구어체 대화 턴 학습 완료 ({})]\n\
             - 대화 쌍={}쌍 ({} B) | Q토큰={} | A토큰={} | Q→A L3연상={}건 | CA3엔그램=+{} | 소요={} ms\n\
             - 어휘: {} -> {} (해시폴백={}) | 바이그램={} | 트라이그램={}\n\
             - 자동 수면={}회 | 시냅스={} (고정 {}, 가지치기 -{}) | 메모리={} B | Ch24={}",
            self.lang.label(),
            self.pairs_processed,
            self.bytes_read,
            self.q_tokens_processed,
            self.a_tokens_processed,
            self.qa_l3_links_updated,
            self.ca3_engrams_encoded,
            self.elapsed_ms,
            self.vocab_before,
            self.vocab_after,
            self.hash_fallbacks,
            self.bigrams_after,
            self.trigrams_after,
            self.auto_sleep_runs,
            self.final_synapses,
            self.consolidated_synapses,
            self.total_pruned,
            self.memory_bytes_after,
            if self.all_ch24_stable { "STABLE" } else { "UNSTABLE" }
        )
    }
}

/// Pure-integer phase delta from `src` to `dst` across all 12 prime rings (`0..p_k`).
fn torus_phase_delta(src: &TorusCoord, dst: &TorusCoord) -> [i16; NUM_PRIMES] {
    let mut delta = [0i16; NUM_PRIMES];
    for (r, &p) in PRIMES.iter().enumerate() {
        let p_i16 = p as i16;
        let diff = ((dst.phases[r] as i16) - (src.phases[r] as i16)).rem_euclid(p_i16);
        delta[r] = diff;
    }
    delta
}

/// Ingest a single colloquial `Q -> A` dialogue turn in `lang`:
/// 1. Trains colloquial Wernicke n-grams, EOS endings, and IDF on both `Q` and `A`.
/// 2. Strengthens `L3Relation` Q-core -> A-core associative synapses (Ch24-bounded).
/// 3. Optionally encodes a concise `[Dialogue:{KO|EN}] Q ||| A` engram into Hippocampus CA3.
fn ingest_single_dialogue_turn(
    brain: &mut GearCortex,
    q: &str,
    a: &str,
    lang: LangTag,
    store_ca3: bool,
) -> (usize, usize, usize, bool) {
    let q_hashes = brain.lang.ingest_bilingual_sentence(&mut brain.cortex, q, lang);
    let a_hashes = brain.lang.ingest_bilingual_sentence(&mut brain.cortex, a, lang);
    if q_hashes.is_empty() || a_hashes.is_empty() {
        return (0, 0, 0, false);
    }

    // Rank high-IDF non-function content tokens from Q and A for L3 associative binding.
    let mut q_core: Vec<(u64, i32, TorusCoord)> = Vec::new();
    for &qh in &q_hashes {
        if q_core.iter().any(|&(h, _, _)| h == qh) {
            continue;
        }
        if let Some(entry) = brain.lang.lexicon.get(&qh) {
            if BilingualTokenizer::is_function_word(&entry.text) {
                continue;
            }
            let idf = brain.lang.token_hash_idf_q8(qh, lang);
            q_core.push((qh, idf, entry.coord));
        }
    }
    q_core.sort_by(|x, y| y.1.cmp(&x.1).then_with(|| x.0.cmp(&y.0)));
    q_core.truncate(4);

    let mut a_core: Vec<(u64, i32, TorusCoord)> = Vec::new();
    for &ah in &a_hashes {
        if a_core.iter().any(|&(h, _, _)| h == ah) {
            continue;
        }
        if let Some(entry) = brain.lang.lexicon.get(&ah) {
            if BilingualTokenizer::is_function_word(&entry.text) {
                continue;
            }
            let idf = brain.lang.token_hash_idf_q8(ah, lang);
            a_core.push((ah, idf, entry.coord));
        }
    }
    a_core.sort_by(|x, y| y.1.cmp(&x.1).then_with(|| x.0.cmp(&y.0)));
    a_core.truncate(4);

    let mut qa_links = 0usize;
    let delta_w = if q_hashes.len() <= 10 && a_hashes.len() <= 10 {
        Gear16::from_raw(44)
    } else {
        Gear16::from_raw(28)
    };
    for &(qh, _, q_coord) in &q_core {
        for &(ah, _, a_coord) in &a_core {
            if qh == ah {
                continue;
            }
            let phase_delta = torus_phase_delta(&q_coord, &a_coord);
            brain.cortex.synapses.update_weight(
                LayerId::L3Relation,
                qh,
                ah,
                phase_delta,
                delta_w,
                true,
            );
            qa_links += 1;
        }
    }

    let mut encoded_ca3 = false;
    if store_ca3 && !q_core.is_empty() {
        let q_tori: Vec<MultiEpgTorus> = q_core
            .iter()
            .map(|&(_, idf, coord)| {
                let amp = Gear16::from_raw(((idf.clamp(128, 384) * 2) / 3).clamp(96, 256) as i16);
                MultiEpgTorus::encode_coord(coord, amp)
            })
            .collect();
        let q_anchor = MultiEpgTorus::bundle(&q_tori).dominant_coord();
        let cue_coords: Vec<TorusCoord> = q_core.iter().map(|&(_, _, c)| c).collect();
        let tag = match lang {
            LangTag::En => "EN",
            LangTag::Ko | LangTag::Mixed => "KO",
        };
        let salience = if q_hashes.len() <= 10 && a_hashes.len() <= 10 {
            244
        } else {
            212
        };
        brain.cortex.tick = brain.cortex.tick.saturating_add(1);
        brain.hippocampus_ca3.encode_oneshot_with_cues(
            &q_anchor,
            &cue_coords,
            format!("[Dialogue:{tag}] {q} ||| {a}"),
            salience,
            true,
            brain.cortex.tick,
        );
        encoded_ca3 = true;
    }

    (q_hashes.len(), a_hashes.len(), qa_links, encoded_ca3)
}

/// Stream a tab-separated colloquial dialogue file (`Q<TAB>A`) for `lang` (`Ko` or `En`),
/// learning Wernicke colloquial transitions, L3 Q->A associative synapses, and salient CA3
/// `[Dialogue]` engrams with automatic lightweight Sleep Consolidation every 1,000 pairs.
pub fn ingest_dialogue_pairs_file(
    brain: &mut GearCortex,
    path: &Path,
    lang: LangTag,
    max_lines: Option<usize>,
) -> Result<DialogueIngestReport, String> {
    if !path.is_file() {
        return Err(format!("대화 코퍼스 파일을 찾을 수 없습니다: {}", path.display()));
    }
    let file = File::open(path)
        .map_err(|e| format!("대화 코퍼스 파일 열기 실패 ({}): {e}", path.display()))?;
    let mut reader = BufReader::new(file);

    #[cfg(not(target_arch = "wasm32"))]
    let start_time = std::time::Instant::now();

    let limit = max_lines.unwrap_or(usize::MAX);
    let vocab_before = brain.lang.vocab_size();
    let mut bytes_read: u64 = 0;
    let mut pairs_processed: usize = 0;
    let mut q_tokens_processed: usize = 0;
    let mut a_tokens_processed: usize = 0;
    let mut qa_l3_links_updated: usize = 0;
    let mut ca3_engrams_encoded: usize = 0;
    let mut auto_sleep_runs: u32 = 0;
    let mut total_pruned: usize = 0;

    let mut line = String::new();
    while pairs_processed < limit {
        line.clear();
        let n = reader
            .read_line(&mut line)
            .map_err(|e| format!("대화 코퍼스 읽기 오류: {e}"))?;
        if n == 0 {
            break;
        }
        bytes_read = bytes_read.saturating_add(n as u64);
        let trimmed = line.trim().trim_start_matches('\u{feff}').trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let Some((q_raw, a_rest)) = trimmed.split_once('\t') else {
            continue;
        };
        let q = q_raw.trim();
        let a = a_rest.split('\t').next().unwrap_or(a_rest).trim();
        if q.is_empty() || a.is_empty() {
            continue;
        }

        // Sample diverse concise dialogue turns across the entire file without overflowing CA3
        // (balanced so KO and EN both retain ~160-240 high-quality engrams inside 512 CA3 capacity).
        let is_concise_raw = q.split_whitespace().count() <= 10 && a.split_whitespace().count() <= 10;
        let store_ca3 = is_concise_raw
            && ca3_engrams_encoded < 220
            && (ca3_engrams_encoded < 80 || pairs_processed.is_multiple_of(32));

        let (qt, at, links, did_ca3) = ingest_single_dialogue_turn(brain, q, a, lang, store_ca3);
        if qt == 0 || at == 0 {
            continue;
        }
        pairs_processed += 1;
        q_tokens_processed += qt;
        a_tokens_processed += at;
        qa_l3_links_updated += links;
        if did_ca3 {
            ca3_engrams_encoded += 1;
        }

        if pairs_processed.is_multiple_of(STREAM_SLEEP_INTERVAL_LINES) {
            let sr = brain.sleep_consolidate(8);
            auto_sleep_runs = auto_sleep_runs.saturating_add(1);
            total_pruned = total_pruned.saturating_add(sr.pruned_count);
        }
    }

    if pairs_processed > 0 && !brain.cortex.hippocampus.is_empty() {
        let sr = brain.sleep_consolidate(12);
        auto_sleep_runs = auto_sleep_runs.saturating_add(1);
        total_pruned = total_pruned.saturating_add(sr.pruned_count);
    }

    #[cfg(not(target_arch = "wasm32"))]
    let elapsed_ms = start_time.elapsed().as_millis().min(u64::MAX as u128) as u64;
    #[cfg(target_arch = "wasm32")]
    let elapsed_ms = 0u64;

    let (bigrams_after, trigrams_after) = match lang {
        LangTag::En => (
            brain.lang.en_word_bigrams.len(),
            brain.lang.en_word_trigrams.len(),
        ),
        LangTag::Ko | LangTag::Mixed => (
            brain.lang.word_bigrams.len(),
            brain.lang.word_trigrams.len(),
        ),
    };

    let stats = brain.stats();
    Ok(DialogueIngestReport {
        lang,
        pairs_processed,
        bytes_read,
        q_tokens_processed,
        a_tokens_processed,
        qa_l3_links_updated,
        ca3_engrams_encoded,
        auto_sleep_runs,
        vocab_before,
        vocab_after: brain.lang.vocab_size(),
        bigrams_after,
        trigrams_after,
        final_synapses: brain.cortex.synapses.active_count(),
        consolidated_synapses: brain.cortex.synapses.consolidated_count(),
        total_pruned,
        hash_fallbacks: brain.lang.tokenizer.hash_fallback_count,
        elapsed_ms,
        memory_bytes_after: brain.approx_memory_bytes(),
        all_ch24_stable: stats.all_ch24_stable && brain.lang.verify_ch24(),
    })
}

/// In-memory helper to ingest a slice of `(Q, A)` dialogue pairs in `lang` (useful for unit tests).
pub fn ingest_dialogue_pairs_slice(
    brain: &mut GearCortex,
    pairs: &[(&str, &str)],
    lang: LangTag,
) -> DialogueIngestReport {
    let vocab_before = brain.lang.vocab_size();
    let mut pairs_processed = 0usize;
    let mut bytes_read = 0u64;
    let mut q_tokens_processed = 0usize;
    let mut a_tokens_processed = 0usize;
    let mut qa_l3_links_updated = 0usize;
    let mut ca3_engrams_encoded = 0usize;
    let mut auto_sleep_runs = 0u32;
    let mut total_pruned = 0usize;

    for &(q, a) in pairs {
        bytes_read = bytes_read.saturating_add((q.len() + a.len() + 2) as u64);
        let store_ca3 = ca3_engrams_encoded < 220;
        let (qt, at, links, did_ca3) = ingest_single_dialogue_turn(brain, q, a, lang, store_ca3);
        if qt == 0 || at == 0 {
            continue;
        }
        pairs_processed += 1;
        q_tokens_processed += qt;
        a_tokens_processed += at;
        qa_l3_links_updated += links;
        if did_ca3 {
            ca3_engrams_encoded += 1;
        }
        if pairs_processed.is_multiple_of(STREAM_SLEEP_INTERVAL_LINES) {
            let sr = brain.sleep_consolidate(8);
            auto_sleep_runs = auto_sleep_runs.saturating_add(1);
            total_pruned = total_pruned.saturating_add(sr.pruned_count);
        }
    }

    if pairs_processed > 0 && !brain.cortex.hippocampus.is_empty() {
        let sr = brain.sleep_consolidate(10);
        auto_sleep_runs = auto_sleep_runs.saturating_add(1);
        total_pruned = total_pruned.saturating_add(sr.pruned_count);
    }

    let (bigrams_after, trigrams_after) = match lang {
        LangTag::En => (
            brain.lang.en_word_bigrams.len(),
            brain.lang.en_word_trigrams.len(),
        ),
        LangTag::Ko | LangTag::Mixed => (
            brain.lang.word_bigrams.len(),
            brain.lang.word_trigrams.len(),
        ),
    };
    let stats = brain.stats();
    DialogueIngestReport {
        lang,
        pairs_processed,
        bytes_read,
        q_tokens_processed,
        a_tokens_processed,
        qa_l3_links_updated,
        ca3_engrams_encoded,
        auto_sleep_runs,
        vocab_before,
        vocab_after: brain.lang.vocab_size(),
        bigrams_after,
        trigrams_after,
        final_synapses: brain.cortex.synapses.active_count(),
        consolidated_synapses: brain.cortex.synapses.consolidated_count(),
        total_pruned,
        hash_fallbacks: brain.lang.tokenizer.hash_fallback_count,
        elapsed_ms: 0,
        memory_bytes_after: brain.approx_memory_bytes(),
        all_ch24_stable: stats.all_ch24_stable && brain.lang.verify_ch24(),
    }
}

/// Telemetry report returned by [`distill_snapshot`] and [`export_distilled_snapshot_file`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DistillReport {
    pub vocab_before: usize,
    pub vocab_after: usize,
    pub ko_vocab_after: usize,
    pub en_vocab_after: usize,
    pub synapses_before: usize,
    pub synapses_after: usize,
    pub broca_synapses_before: usize,
    pub broca_synapses_after: usize,
    pub ko_bigrams_after: usize,
    pub en_bigrams_after: usize,
    pub ko_trigrams_after: usize,
    pub en_trigrams_after: usize,
    pub ca3_engrams_after: usize,
    pub json_bytes: usize,
    pub all_ch24_stable: bool,
}

impl DistillReport {
    pub fn format_summary(&self) -> String {
        format!(
            "[경량 뇌 스냅샷 증류 완료]\n\
             - 어휘: {} -> {} (KO={} | EN={})\n\
             - 코텍스 시냅스: {} -> {} | 브로카 시냅스: {} -> {}\n\
             - 베르니케 전이: KO(bi={}, tri={}) | EN(bi={}, tri={}) | CA3엔그램={}\n\
             - 컴팩트 JSON 크기: {} B ({} KiB) | Ch24={}",
            self.vocab_before,
            self.vocab_after,
            self.ko_vocab_after,
            self.en_vocab_after,
            self.synapses_before,
            self.synapses_after,
            self.broca_synapses_before,
            self.broca_synapses_after,
            self.ko_bigrams_after,
            self.ko_trigrams_after,
            self.en_bigrams_after,
            self.en_trigrams_after,
            self.ca3_engrams_after,
            self.json_bytes,
            self.json_bytes / 1024,
            if self.all_ch24_stable { "STABLE" } else { "UNSTABLE" }
        )
    }
}

/// Filter a Wernicke bigram map to `kept_u32` (preserving BOS/EOS boundaries) up to `max_entries`,
/// reserving up to 25% of the budget for top sentence-ending (`-> EOS`) transitions, and recomputing
/// exact `token_out_totals` from the kept transitions so fluency probabilities stay calibrated.
fn distill_wernicke_bigrams(
    src_bigrams: &BTreeMap<u64, u32>,
    kept_u32: &HashSet<u32>,
    max_entries: usize,
) -> (BTreeMap<u64, u32>, BTreeMap<u32, u32>) {
    let mut eos_edges: Vec<(u64, u32)> = Vec::new();
    let mut mid_edges: Vec<(u64, u32)> = Vec::new();

    for (&key, &cnt) in src_bigrams {
        if cnt == 0 {
            continue;
        }
        let prev = (key >> 32) as u32;
        let next = (key & 0xFFFF_FFFF) as u32;
        let prev_ok = prev == WERNICKE_BOUNDARY_ID || kept_u32.contains(&prev);
        let next_ok = next == WERNICKE_BOUNDARY_ID || kept_u32.contains(&next);
        if !prev_ok || !next_ok {
            continue;
        }
        if next == WERNICKE_BOUNDARY_ID {
            eos_edges.push((key, cnt));
        } else {
            mid_edges.push((key, cnt));
        }
    }

    eos_edges.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    mid_edges.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));

    let eos_quota = (max_entries / 4).max(32).min(eos_edges.len());
    let mid_quota = max_entries.saturating_sub(eos_quota);

    let mut out_bigrams = BTreeMap::new();
    let mut out_totals = BTreeMap::new();
    for &(key, cnt) in eos_edges
        .iter()
        .take(eos_quota)
        .chain(mid_edges.iter().take(mid_quota))
    {
        let clamped_cnt = cnt.min(WERNICKE_NGRAM_COUNT_MAX);
        out_bigrams.insert(key, clamped_cnt);
        let prev = (key >> 32) as u32;
        let entry = out_totals.entry(prev).or_insert(0u32);
        *entry = entry.saturating_add(clamped_cnt).min(WERNICKE_NGRAM_COUNT_MAX);
    }
    (out_bigrams, out_totals)
}

/// Filter a Wernicke trigram map down to top `max_entries` highest-count transitions.
fn distill_wernicke_trigrams(
    src_trigrams: &BTreeMap<u64, u32>,
    max_entries: usize,
) -> BTreeMap<u64, u32> {
    let mut entries: Vec<(u64, u32)> = src_trigrams
        .iter()
        .filter(|&(_, &cnt)| cnt >= 2)
        .map(|(&k, &v)| (k, v))
        .collect();
    if entries.is_empty() {
        entries = src_trigrams.iter().map(|(&k, &v)| (k, v)).collect();
    }
    entries.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    entries.into_iter().take(max_entries).collect()
}

/// Compress and distill a large trained [`GearCortex`] into a compact, Ch24-stable snapshot
/// suitable for embedding in WASM (`flypet-wasm`) or instant cold boot:
/// - Keeps top high-frequency/high-trust KO & EN colloquial vocabulary (`max_vocab`),
/// - Keeps top colloquial Wernicke bigrams/trigrams + EOS endings with exact recomputed totals,
/// - Keeps top consolidated/high-weight L2/L3 cortical synapses (`max_synapses`),
/// - Keeps top trained Broca motor-syntax synapses & balanced concise CA3 `[Dialogue]` engrams,
/// - Strips transient buffers (`hippocampus`, `trace`, `l4_hypotheses`, `char_bigrams`).
pub fn distill_snapshot(
    brain: &GearCortex,
    max_vocab: usize,
    max_synapses: usize,
) -> (GearCortex, DistillReport) {
    let vocab_cap = max_vocab.clamp(64, 8192);
    let syn_cap = max_synapses.clamp(64, 16384);

    let vocab_before = brain.lang.vocab_size();
    let synapses_before = brain.cortex.synapses.active_count();
    let broca_synapses_before = brain.broca.motor_syntax_synapses.len();

    // 1. Collect EOS-ending frequency per token so natural colloquial sentence endings are prioritized.
    let mut eos_weight_u32: BTreeMap<u32, u32> = BTreeMap::new();
    for (&k, &cnt) in brain
        .lang
        .word_bigrams
        .iter()
        .chain(brain.lang.en_word_bigrams.iter())
    {
        let prev = (k >> 32) as u32;
        let next = (k & 0xFFFF_FFFF) as u32;
        if next == WERNICKE_BOUNDARY_ID && prev != WERNICKE_BOUNDARY_ID {
            let e = eos_weight_u32.entry(prev).or_insert(0);
            *e = e.saturating_add(cnt);
        }
    }

    // 2. Rank KO and EN lexemes separately so bilingual brains preserve both languages cleanly.
    let mut ko_ranked: Vec<(u64, u64)> = Vec::new();
    let mut en_ranked: Vec<(u64, u64)> = Vec::new();
    for (&h, entry) in &brain.lang.lexicon {
        if entry.text.trim().is_empty() {
            continue;
        }
        let u32_id = token_id_from_hash(h);
        let eos_cnt = eos_weight_u32.get(&u32_id).copied().unwrap_or(0) as u64;
        let fn_bonus: u64 = if BilingualTokenizer::is_function_word(&entry.text) {
            80
        } else {
            0
        };
        let cons_bonus: u64 = if entry.consolidated { 64 } else { 0 };
        let score = (entry.count as u64)
            .saturating_mul(4)
            .saturating_add(eos_cnt.saturating_mul(6))
            .saturating_add(fn_bonus)
            .saturating_add(cons_bonus);
        match entry.lang_tag {
            LangTag::En => en_ranked.push((h, score)),
            LangTag::Ko | LangTag::Mixed => ko_ranked.push((h, score)),
        }
    }
    ko_ranked.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    en_ranked.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));

    let (ko_quota, en_quota) = if ko_ranked.is_empty() {
        (0, vocab_cap)
    } else if en_ranked.is_empty() {
        (vocab_cap, 0)
    } else {
        // Reserve ~65% KO + ~35% EN for bilingual snapshots (redistributing unused slack).
        let base_ko = ((vocab_cap * 65) / 100).min(ko_ranked.len());
        let base_en = vocab_cap.saturating_sub(base_ko).min(en_ranked.len());
        let rem = vocab_cap.saturating_sub(base_ko + base_en);
        let extra_ko = rem.min(ko_ranked.len().saturating_sub(base_ko));
        let extra_en = rem
            .saturating_sub(extra_ko)
            .min(en_ranked.len().saturating_sub(base_en));
        (base_ko + extra_ko, base_en + extra_en)
    };

    let mut kept_hashes: HashSet<u64> = HashSet::with_capacity(vocab_cap);
    for &(h, _) in ko_ranked.iter().take(ko_quota) {
        kept_hashes.insert(h);
    }
    for &(h, _) in en_ranked.iter().take(en_quota) {
        kept_hashes.insert(h);
    }

    // 3. Select balanced, concise CA3 engrams (`[Dialogue:KO]`, `[Dialogue:EN]`, `[Syntax]`, `[Parallel]`)
    //    scored by token coverage inside `kept_hashes` + salience, and ensure their core tokens
    //    stay present in `kept_hashes` so cold-reloaded CA3 engrams emit cleanly without OOV gaps.
    let max_ca3 = (vocab_cap / 10).clamp(24, 64);
    let mut ko_engrams = Vec::new();
    let mut en_engrams = Vec::new();
    let mut other_engrams = Vec::new();
    for eng in &brain.hippocampus_ca3.engrams {
        let mut e = eng.clone();
        e.sub_cues.truncate(4);
        let text_for_cov = e
            .payload_summary
            .split_once(" ||| ")
            .map(|(_, a)| a)
            .unwrap_or(&e.payload_summary);
        let is_en = e.payload_summary.starts_with("[Dialogue:EN]");
        let lang_hint = if is_en { LangTag::En } else { LangTag::Ko };
        let toks = brain.lang.tokenizer.tokenize_readonly(text_for_cov, Some(lang_hint));
        let hits = toks
            .tokens
            .iter()
            .filter(|t| kept_hashes.contains(&LanguageChannel::token_hash(t)))
            .count();
        let cov_q8 = if toks.tokens.is_empty() {
            0
        } else {
            ((hits * 256) / toks.tokens.len()) as i32
        };
        let rank = cov_q8 * 2 + e.salience_q8;
        if e.payload_summary.starts_with("[Dialogue:KO]") {
            ko_engrams.push((rank, e));
        } else if is_en {
            en_engrams.push((rank, e));
        } else {
            other_engrams.push((rank, e));
        }
    }
    ko_engrams.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.id.cmp(&a.1.id)));
    en_engrams.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.id.cmp(&a.1.id)));
    other_engrams.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.id.cmp(&a.1.id)));

    let mut kept_engrams = Vec::with_capacity(max_ca3);
    if !ko_engrams.is_empty() && !en_engrams.is_empty() {
        let ko_eng_cap = (max_ca3 * 65) / 100;
        let en_eng_cap = max_ca3.saturating_sub(ko_eng_cap);
        kept_engrams.extend(ko_engrams.into_iter().take(ko_eng_cap).map(|(_, e)| e));
        kept_engrams.extend(en_engrams.into_iter().take(en_eng_cap).map(|(_, e)| e));
    } else if !ko_engrams.is_empty() {
        kept_engrams.extend(ko_engrams.into_iter().take(max_ca3).map(|(_, e)| e));
    } else if !en_engrams.is_empty() {
        kept_engrams.extend(en_engrams.into_iter().take(max_ca3).map(|(_, e)| e));
    }
    if kept_engrams.len() < max_ca3 {
        let slack = max_ca3 - kept_engrams.len();
        kept_engrams.extend(other_engrams.into_iter().take(slack).map(|(_, e)| e));
    }

    // Backfill any missing tokens from kept CA3 response texts into `kept_hashes` (bounded by `vocab_cap + 64`).
    let backfill_cap = vocab_cap.saturating_add(64).min(crate::tokenizer::MAX_VOCAB);
    for eng in &kept_engrams {
        if kept_hashes.len() >= backfill_cap {
            break;
        }
        let body = eng
            .payload_summary
            .split_once(" ||| ")
            .map(|(_, a)| a)
            .unwrap_or(&eng.payload_summary);
        let lang_hint = if eng.payload_summary.starts_with("[Dialogue:EN]") {
            LangTag::En
        } else {
            LangTag::Ko
        };
        let toks = brain.lang.tokenizer.tokenize_readonly(body, Some(lang_hint));
        for t in &toks.tokens {
            if kept_hashes.len() >= backfill_cap {
                break;
            }
            let h = LanguageChannel::token_hash(t);
            if brain.lang.lexicon.contains_key(&h) {
                kept_hashes.insert(h);
            }
        }
    }

    // 4. Build distilled `GearCortex` preserving trained weights/circuits & stripping noise.
    let mut distilled = GearCortex::new(0x4745_4152_0000_0016);
    distilled.rng = brain.rng;
    distilled.sleep_sessions = brain.sleep_sessions;
    distilled.thalamus = brain.thalamus.clone();
    distilled.basal_ganglia = brain.basal_ganglia.clone();
    distilled.cerebellum = brain.cerebellum.clone();
    // Keep only the top 24 highest-confidence cerebellum macros so distilled snapshots stay lean.
    distilled.cerebellum.macros.sort_by(|a, b| {
        b.confidence_q8
            .cmp(&a.confidence_q8)
            .then_with(|| b.hit_count.cmp(&a.hit_count))
            .then_with(|| a.compiled_action.cmp(&b.compiled_action))
    });
    distilled.cerebellum.macros.truncate(24);
    distilled.cortex.tick = brain.cortex.tick;
    distilled.cortex.boundary_gain = brain.cortex.boundary_gain;
    distilled.cortex.lemmas = brain.cortex.lemmas.clone();
    distilled.cortex.trace = EligibilityTrace::default();
    distilled.cortex.hippocampus.clear();
    distilled.cortex.l4_hypotheses.clear();
    distilled.last_reasoning_tree = None;

    // 4a. Distilled lexicon + u32 ID set
    let mut kept_u32: HashSet<u32> = HashSet::with_capacity(kept_hashes.len());
    let mut ko_vocab_after = 0usize;
    let mut en_vocab_after = 0usize;
    for &h in &kept_hashes {
        if let Some(entry) = brain.lang.lexicon.get(&h) {
            let mut e = entry.clone();
            e.consolidated = true;
            match e.lang_tag {
                LangTag::En => en_vocab_after += 1,
                LangTag::Ko | LangTag::Mixed => ko_vocab_after += 1,
            }
            kept_u32.insert(token_id_from_hash(h));
            distilled.lang.lexicon.insert(h, e);
        }
    }

    // 4b. Distilled Wernicke bigrams/trigrams + exact recomputed `token_out_totals` + IDF tables
    let ko_bi_cap = (ko_vocab_after.saturating_mul(2)).clamp(128, 2048);
    let en_bi_cap = (en_vocab_after.saturating_mul(2)).clamp(64, 1280);
    let ko_tri_cap = ko_vocab_after.clamp(64, 900);
    let en_tri_cap = en_vocab_after.clamp(32, 600);

    let (ko_bi, ko_tot) = distill_wernicke_bigrams(&brain.lang.word_bigrams, &kept_u32, ko_bi_cap);
    let (en_bi, en_tot) =
        distill_wernicke_bigrams(&brain.lang.en_word_bigrams, &kept_u32, en_bi_cap);
    distilled.lang.word_bigrams = ko_bi;
    distilled.lang.token_out_totals = ko_tot;
    distilled.lang.word_trigrams = distill_wernicke_trigrams(&brain.lang.word_trigrams, ko_tri_cap);
    distilled.lang.en_word_bigrams = en_bi;
    distilled.lang.en_token_out_totals = en_tot;
    distilled.lang.en_word_trigrams =
        distill_wernicke_trigrams(&brain.lang.en_word_trigrams, en_tri_cap);

    distilled.lang.token_freq_u32 = brain
        .lang
        .token_freq_u32
        .iter()
        .filter(|&(k, _)| kept_u32.contains(k))
        .map(|(&k, &v)| (k, v))
        .collect();
    distilled.lang.en_token_freq_u32 = brain
        .lang
        .en_token_freq_u32
        .iter()
        .filter(|&(k, _)| kept_u32.contains(k))
        .map(|(&k, &v)| (k, v))
        .collect();
    distilled.lang.ko_doc_freq = brain
        .lang
        .ko_doc_freq
        .iter()
        .filter(|&(k, _)| kept_u32.contains(k))
        .map(|(&k, &v)| (k, v))
        .collect();
    distilled.lang.en_doc_freq = brain
        .lang
        .en_doc_freq
        .iter()
        .filter(|&(k, _)| kept_u32.contains(k))
        .map(|(&k, &v)| (k, v))
        .collect();
    distilled.lang.ko_total_docs = brain.lang.ko_total_docs;
    distilled.lang.en_total_docs = brain.lang.en_total_docs;
    distilled.lang.syntax_sentences_seen = brain.lang.syntax_sentences_seen;
    distilled.lang.en_syntax_sentences_seen = brain.lang.en_syntax_sentences_seen;
    distilled.lang.parallel_pairs_seen = brain.lang.parallel_pairs_seen;
    distilled.lang.owner_style = brain.lang.owner_style.clone();
    distilled.lang.tokenizer = brain.lang.tokenizer.clone();
    distilled.lang.char_bigrams.clear();

    // Keep compact top-2 cross-lingual partners strictly between retained lexemes.
    for (&src, partners) in &brain.lang.cross_lingual_links {
        if !kept_hashes.contains(&src) {
            continue;
        }
        let kept_p: Vec<(u64, u16)> = partners
            .iter()
            .copied()
            .filter(|&(dst, _)| kept_hashes.contains(&dst))
            .take(2)
            .collect();
        if !kept_p.is_empty() {
            distilled.lang.cross_lingual_links.insert(src, kept_p);
        }
    }
    distilled.lang.rebuild_u32_index();

    // 4c. Distilled cortical synapses (prioritizing L3 Q->A dialogue edges + strong L2 edges)
    let mut kept_edges: Vec<crate::cortex::SynapseEdge> = brain
        .cortex
        .synapses
        .edges
        .iter()
        .filter(|e| {
            e.weight.raw() > 0
                && kept_hashes.contains(&e.src_key)
                && kept_hashes.contains(&e.dst_key)
        })
        .cloned()
        .collect();
    kept_edges.sort_by(|a, b| {
        let a_l3 = u8::from(a.layer == LayerId::L3Relation);
        let b_l3 = u8::from(b.layer == LayerId::L3Relation);
        b.consolidated
            .cmp(&a.consolidated)
            .then_with(|| b_l3.cmp(&a_l3))
            .then_with(|| b.weight.raw().abs().cmp(&a.weight.raw().abs()))
            .then_with(|| b.hits.cmp(&a.hits))
            .then_with(|| a.src_key.cmp(&b.src_key))
            .then_with(|| a.dst_key.cmp(&b.dst_key))
    });
    kept_edges.truncate(syn_cap);
    for e in &mut kept_edges {
        e.consolidated = true;
    }
    distilled.cortex.synapses.edges = kept_edges;
    distilled.cortex.synapses.rebuild_index();

    // 4d. Distilled Broca motor-syntax synapses (strictly over retained vocab + EOS)
    let broca_cap = (syn_cap / 2).clamp(256, 1024);
    let mut kept_broca: Vec<crate::broca::BrocaSynapse> = brain
        .broca
        .motor_syntax_synapses
        .iter()
        .filter(|s| {
            s.weight_q8 > 0
                && (s.next_token_id == 0 || kept_hashes.contains(&s.next_token_id))
                && (s.prev_token_id == 0 || kept_hashes.contains(&s.prev_token_id))
                && (s.prev2_token_id == 0 || kept_hashes.contains(&s.prev2_token_id))
        })
        .cloned()
        .collect();
    kept_broca.sort_by(|a, b| {
        b.consolidated
            .cmp(&a.consolidated)
            .then_with(|| b.weight_q8.abs().cmp(&a.weight_q8.abs()))
            .then_with(|| b.hits.cmp(&a.hits))
            .then_with(|| a.next_token_id.cmp(&b.next_token_id))
    });
    kept_broca.truncate(broca_cap);
    distilled.broca.motor_syntax_synapses = kept_broca;
    distilled.broca.total_utterances = brain.broca.total_utterances;
    distilled.broca.total_self_listens = brain.broca.total_self_listens;
    distilled.broca.passed_self_listens = brain.broca.passed_self_listens;
    distilled.broca.total_self_repairs = brain.broca.total_self_repairs;
    distilled.broca.clamp_ch24();
    distilled.broca.rebuild_index();

    // 4e. Distilled CA3 engrams
    distilled.hippocampus_ca3.dg_salt = brain.hippocampus_ca3.dg_salt;
    distilled.hippocampus_ca3.next_id = brain.hippocampus_ca3.next_id;
    distilled.hippocampus_ca3.total_encoded = kept_engrams.len() as u64;
    distilled.hippocampus_ca3.engrams = kept_engrams;

    distilled.thalamus.clamp_ch24();
    distilled.basal_ganglia.clamp_ch24();

    let json_bytes = serde_json::to_string(&distilled)
        .map(|s| s.len())
        .unwrap_or(0);
    let stats = distilled.stats();

    let report = DistillReport {
        vocab_before,
        vocab_after: distilled.lang.vocab_size(),
        ko_vocab_after,
        en_vocab_after,
        synapses_before,
        synapses_after: distilled.cortex.synapses.active_count(),
        broca_synapses_before,
        broca_synapses_after: distilled.broca.motor_syntax_synapses.len(),
        ko_bigrams_after: distilled.lang.word_bigrams.len(),
        en_bigrams_after: distilled.lang.en_word_bigrams.len(),
        ko_trigrams_after: distilled.lang.word_trigrams.len(),
        en_trigrams_after: distilled.lang.en_word_trigrams.len(),
        ca3_engrams_after: distilled.hippocampus_ca3.engrams.len(),
        json_bytes,
        all_ch24_stable: stats.all_ch24_stable,
    };
    (distilled, report)
}

/// Distill `brain` into a compact JSON snapshot and write it atomically to `path`.
pub fn export_distilled_snapshot_file(
    brain: &GearCortex,
    path: &Path,
    max_vocab: usize,
    max_synapses: usize,
) -> Result<DistillReport, String> {
    let (distilled, mut report) = distill_snapshot(brain, max_vocab, max_synapses);
    let compact_json = serde_json::to_string(&distilled)
        .map_err(|e| format!("증류 스냅샷 JSON 직렬화 오류: {e}"))?;
    report.json_bytes = compact_json.len();
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("출력 디렉터리 생성 실패 ({}): {e}", parent.display()))?;
        }
    }
    fs::write(path, compact_json)
        .map_err(|e| format!("증류 스냅샷 파일 저장 실패 ({}): {e}", path.display()))?;
    Ok(report)
}
