//! Streaming Corpus Ingester & Automatic Sleep Distillation.
//!
//! Streams local text, Markdown, and source-code files (or entire directory trees) in bounded
//! UTF-8 chunks, automatically triggers [`GearCortex::sleep_consolidate`] every `N` chunks to
//! prune noisy synapses and consolidate recurring vocabulary/relations, and produces an exact
//! pure-integer benchmark report (error/perplexity proxy, synapse compression, and memory bytes).

use crate::gear::{format_q8, Gear16};
use crate::GearCortex;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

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
