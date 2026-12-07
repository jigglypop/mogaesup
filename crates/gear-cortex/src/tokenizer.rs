//! Pure-Integer Lightweight Korean/English Tokenizer & Vocabulary Explosion Guard (`v0.8`).
//!
//! Zero floating-point arithmetic, zero `unsafe`, zero external morphological analyzer crates.
//!
//! Capabilities:
//! - Integer script-ratio language detection (`LangTag::Ko | LangTag::En | LangTag::Mixed`)
//!   comparing Unicode Hangul syllables (`0xAC00..=0xD7A3`) against ASCII alphabetic letters.
//! - Lightweight Korean agglutinative eojeol splitter separating frequent particles
//!   (`은/는/이/가/을/를/의/에/에서/으로/로/와/과/도/만/부터/까지`, compound case markers)
//!   and unambiguous verbal/clause endings from stems while strictly guarding against
//!   1-syllable over-splitting.
//! - Lightweight English normalizer: ASCII lowercasing, punctuation splitting, common
//!   contraction expansion, and frequency-aware suffix normalization (`-ing`, `-ed`, `-s`/`-es`/`-ies`).
//! - Hard vocabulary cap (`MAX_VOCAB = 32_768`) with frequency-based noise pruning & hash fallback
//!   so memory footprint and `Ch24` stability stay bounded across tens of thousands of sentences.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Hard upper bound on distinct lexeme entries retained in [`crate::lang::LanguageChannel::lexicon`].
pub const MAX_VOCAB: usize = 32_768;

/// Maximum stem-frequency entries cached inside [`BilingualTokenizer`] (Ch24 memory bound).
pub const TOKENIZER_MAX_FREQ_ENTRIES: usize = 32_768;

/// Ch24 saturation cap for per-token frequency counters inside [`BilingualTokenizer`].
pub const TOKENIZER_MAX_COUNT: u32 = 65_535;

/// Language tag for bilingual Wernicke transition tables, cross-lingual alignment, and Broca speech.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum LangTag {
    /// Korean (`default` so all v0.1–v0.7 JSON snapshots remain 100% backward-compatible).
    #[default]
    Ko = 0,
    /// English.
    En = 1,
    /// Code-switched / mixed Korean + English or language-neutral symbols.
    Mixed = 2,
}

impl LangTag {
    #[inline]
    pub const fn code(self) -> u8 {
        match self {
            Self::Ko => 0,
            Self::En => 1,
            Self::Mixed => 2,
        }
    }

    #[inline]
    pub const fn label(self) -> &'static str {
        match self {
            Self::Ko => "KO",
            Self::En => "EN",
            Self::Mixed => "MIXED",
        }
    }

    pub fn parse_str(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "ko" | "kr" | "kor" | "korean" | "한국어" | "한글" => Some(Self::Ko),
            "en" | "eng" | "english" | "영어" => Some(Self::En),
            "mixed" | "both" | "bi" | "koen" => Some(Self::Mixed),
            _ => None,
        }
    }
}

/// Korean 3-character particles / compound postpositions (checked longest-first).
const KO_PARTICLES_3: &[&str] = &[
    "에서는", "으로는", "에서도", "에게서", "로부터", "보다는", "이라는", "까지도", "부터는",
];

/// Korean 2-character particles / postpositions.
const KO_PARTICLES_2: &[&str] = &[
    "에서", "으로", "부터", "까지", "에게", "한테", "처럼", "보다", "마저", "조차", "밖에",
    "에는", "에도", "와는", "과는", "로도", "이나", "하고",
];

/// Korean 1-character particles (strictly requires `stem_chars >= 2` to prevent 1-syllable over-splitting).
const KO_PARTICLES_1: &[&str] = &[
    "은", "는", "이", "가", "을", "를", "의", "에", "로", "와", "과", "도", "만",
];

/// Korean multi-character verbal/connective endings (strictly requires `stem_chars >= 2`).
const KO_ENDINGS_3: &[&str] = &[
    "습니다", "입니다", "합니다", "됩니다", "였어요", "았어요", "었어요", "했어요", "겠어요",
    "하면서", "이지만", "으니까", "거든요", "잖아요", "하세요", "주세요",
];

/// Korean 2-character unambiguous verbal/connective endings (strictly requires `stem_chars >= 2`).
const KO_ENDINGS_2: &[&str] = &[
    "한다", "된다", "이다", "였다", "았다", "었다", "했다", "해요", "어요", "아요", "세요",
    "네요", "군요", "줘요", "지만", "면서", "니까", "어서", "아서", "해서", "으면", "다면",
    "도록", "려고", "이야", "거야", "하자", "놀자", "먹자", "가자", "할래", "갈래", "볼래",
    "줄래", "잖아", "거든", "했어", "았어", "었어", "였어", "겠어", "할게", "갈게", "해줘",
    "볼까", "할까",
];

/// Korean 1-character sentence-final style endings (`요`/`야`, strictly requires `stem_chars >= 2`).
const KO_ENDINGS_1: &[&str] = &["요", "야"];

/// Standalone Korean function / connective words that must NEVER be split further.
const KO_ATOMIC_FUNCTION_WORDS: &[&str] = &[
    "은", "는", "이", "가", "을", "를", "의", "에", "에서", "에서는", "으로", "로는", "로", "와",
    "과", "도", "만", "부터", "까지", "에게", "한테", "처럼", "보다", "때문에", "따라서", "이므로",
    "이면", "그리고", "하지만", "그러나", "그래서", "또는", "아니", "아니라", "매우", "너무",
    "정말", "진짜", "아주", "항상", "계속", "바로", "모두", "함께", "같이", "다시", "여기",
    "거기", "어디", "누구", "무엇", "언제", "어떻게", "우리", "우리는", "저희", "저", "저는",
    "제가", "나", "나는", "내가", "너", "너는", "네가", "그", "그는", "그가", "그녀", "그녀는",
    "그들", "그들은", "이것", "그것", "저것", "하나", "지금", "오늘", "내일", "어제",
];

/// English closed-class / irregular words protected from suffix stripping (`-s`, `-ed`, `-ing`).
const EN_PROTECTED_WORDS: &[&str] = &[
    "is", "was", "has", "his", "this", "yes", "as", "us", "thus", "plus", "bus", "gas", "less",
    "more", "glass", "class", "grass", "pass", "mass", "dress", "press", "stress", "across",
    "always", "sometimes", "perhaps", "towards", "news", "series", "species", "physics", "maths",
    "ethics", "politics", "chaos", "focus", "status", "campus", "virus", "minus", "bonus",
    "thing", "bring", "sing", "ring", "king", "wing", "spring", "string", "swing", "sting",
    "being", "during", "morning", "evening", "ceiling", "feeling", "meaning", "building",
    "nothing", "something", "everything", "anything", "wedding", "bed", "red", "fed", "led",
    "need", "seed", "feed", "speed", "bleed", "breed", "weed", "shed", "sled", "hundred",
    "indeed", "instead", "tired", "bored", "sacred", "wicked", "naked", "united", "does", "goes",
    "shoes", "toes", "yes", "eyes", "dies", "lies", "ties", "pies", "fries",
];

/// English common function/stop words excluded from content-word cross-lingual coordinate pulling.
const EN_FUNCTION_WORDS: &[&str] = &[
    "a", "an", "the", "is", "are", "was", "were", "be", "been", "am", "do", "does", "did",
    "have", "has", "had", "will", "would", "can", "could", "should", "may", "might", "must",
    "to", "of", "in", "on", "at", "for", "with", "by", "from", "about", "into", "through",
    "and", "or", "but", "so", "if", "then", "that", "this", "these", "those", "it", "its",
    "i", "you", "he", "she", "we", "they", "me", "him", "her", "us", "them", "my", "your",
    "his", "our", "their", "not", "no", "yes", "as", "than", "very", "just", "too", "also",
    "here", "there", "when", "where", "why", "how", "what", "who", "which", "up", "out",
];

/// Result of tokenizing one utterance with [`BilingualTokenizer`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TokenizedUtterance {
    pub lang: LangTag,
    pub tokens: Vec<String>,
    pub raw_word_count: usize,
}

/// Pure-integer bilingual Korean/English tokenizer with vocabulary cap & frequency pruning telemetry.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct BilingualTokenizer {
    /// Hard lexicon capacity cap (default `32_768`).
    pub max_vocab: usize,
    /// Minimum observed count for a base stem to trigger frequency-based English suffix normalization.
    pub en_stem_freq_min: u32,
    /// Total tokens emitted across lifetime calls.
    pub total_tokens_emitted: u64,
    /// Total Korean eojeol splits performed (`stem + particle/ending`).
    pub ko_splits_performed: u64,
    /// Total English inflected words normalized (`-ing`/`-ed`/`-s` -> stem).
    pub en_norms_performed: u64,
    /// Number of unseen tokens routed through hash fallback when `lexicon.len() >= max_vocab`.
    pub hash_fallback_count: u64,
    /// Cumulative number of low-frequency noise tokens pruned to respect `max_vocab`.
    pub pruned_vocab_count: u64,
    /// Compact stem frequency table used for frequency-guided English suffix normalization.
    /// Capped at [`TOKENIZER_MAX_FREQ_ENTRIES`] and `TOKENIZER_MAX_COUNT` (Ch24-bounded).
    #[serde(skip)]
    stem_freqs: BTreeMap<String, u32>,
}

impl PartialEq for BilingualTokenizer {
    fn eq(&self, other: &Self) -> bool {
        self.max_vocab == other.max_vocab
            && self.en_stem_freq_min == other.en_stem_freq_min
            && self.total_tokens_emitted == other.total_tokens_emitted
            && self.ko_splits_performed == other.ko_splits_performed
            && self.en_norms_performed == other.en_norms_performed
            && self.hash_fallback_count == other.hash_fallback_count
            && self.pruned_vocab_count == other.pruned_vocab_count
    }
}
impl Eq for BilingualTokenizer {}

impl Default for BilingualTokenizer {
    fn default() -> Self {
        Self::new()
    }
}

impl BilingualTokenizer {
    pub fn new() -> Self {
        Self {
            max_vocab: MAX_VOCAB,
            en_stem_freq_min: 1,
            total_tokens_emitted: 0,
            ko_splits_performed: 0,
            en_norms_performed: 0,
            hash_fallback_count: 0,
            pruned_vocab_count: 0,
            stem_freqs: BTreeMap::new(),
        }
    }

    pub fn with_max_vocab(max_vocab: usize) -> Self {
        let mut t = Self::new();
        t.max_vocab = max_vocab.max(16);
        t
    }

    /// Pure-integer Unicode Hangul syllable (`0xAC00..=0xD7A3`) vs ASCII alphabetic ratio detector.
    pub fn detect_lang(text: &str) -> LangTag {
        let mut ko_count: u32 = 0;
        let mut en_count: u32 = 0;
        for ch in text.chars() {
            if is_hangul_syllable(ch) || is_hangul_jamo(ch) {
                ko_count = ko_count.saturating_add(1);
            } else if ch.is_ascii_alphabetic() {
                en_count = en_count.saturating_add(1);
            }
        }
        if ko_count == 0 && en_count == 0 {
            return LangTag::Ko;
        }
        if en_count == 0 {
            return LangTag::Ko;
        }
        if ko_count == 0 {
            return LangTag::En;
        }
        // Dominant threshold 4:1 keeps occasional loanwords cleanly under the main language,
        // while genuine code-switching returns `LangTag::Mixed`.
        if ko_count >= en_count.saturating_mul(4) {
            LangTag::Ko
        } else if en_count >= ko_count.saturating_mul(4) {
            LangTag::En
        } else {
            LangTag::Mixed
        }
    }

    /// Detect the language tag of an individual token.
    pub fn detect_token_lang(tok: &str) -> LangTag {
        let mut has_ko = false;
        let mut has_en = false;
        for ch in tok.chars() {
            if is_hangul_syllable(ch) || is_hangul_jamo(ch) {
                has_ko = true;
            } else if ch.is_ascii_alphabetic() {
                has_en = true;
            }
        }
        match (has_ko, has_en) {
            (true, false) => LangTag::Ko,
            (false, true) => LangTag::En,
            (true, true) => LangTag::Mixed,
            (false, false) => LangTag::Mixed,
        }
    }

    /// Check whether a token is a Korean particle/connective or English function word.
    pub fn is_function_word(tok: &str) -> bool {
        if KO_ATOMIC_FUNCTION_WORDS.contains(&tok)
            || KO_PARTICLES_1.contains(&tok)
            || KO_PARTICLES_2.contains(&tok)
            || KO_PARTICLES_3.contains(&tok)
            || KO_ENDINGS_1.contains(&tok)
            || KO_ENDINGS_2.contains(&tok)
            || KO_ENDINGS_3.contains(&tok)
        {
            return true;
        }
        let lower = tok.to_ascii_lowercase();
        EN_FUNCTION_WORDS.contains(&lower.as_str())
    }

    /// Record an observed English/Korean base stem frequency (bounded by `TOKENIZER_MAX_FREQ_ENTRIES`).
    fn observe_stem(&mut self, stem: &str) {
        if stem.is_empty() || stem.len() > 32 {
            return;
        }
        if let Some(c) = self.stem_freqs.get_mut(stem) {
            *c = c.saturating_add(1).min(TOKENIZER_MAX_COUNT);
            return;
        }
        if self.stem_freqs.len() < TOKENIZER_MAX_FREQ_ENTRIES {
            self.stem_freqs.insert(stem.to_string(), 1);
        }
    }

    /// Read-only bilingual tokenization (auto-detecting language, splitting Korean particles/endings,
    /// normalizing English punctuation/contractions/suffixes).
    pub fn tokenize_readonly(&self, text: &str, lang_hint: Option<LangTag>) -> TokenizedUtterance {
        let lang = lang_hint.unwrap_or_else(|| Self::detect_lang(text));
        let mut tokens = Vec::new();
        let mut raw_word_count = 0usize;

        for raw in split_raw_chunks(text) {
            raw_word_count += 1;
            let tok_lang = match lang {
                LangTag::Mixed => Self::detect_token_lang(raw),
                other => {
                    let dl = Self::detect_token_lang(raw);
                    if dl == LangTag::Mixed {
                        other
                    } else {
                        dl
                    }
                }
            };
            match tok_lang {
                LangTag::Ko => {
                    let parts = split_korean_eojeol(raw);
                    tokens.extend(parts);
                }
                LangTag::En => {
                    let parts = normalize_english_token(raw, &self.stem_freqs, self.en_stem_freq_min);
                    tokens.extend(parts);
                }
                LangTag::Mixed => {
                    for piece in split_script_runs(raw) {
                        if Self::detect_token_lang(&piece) == LangTag::Ko {
                            tokens.extend(split_korean_eojeol(&piece));
                        } else if Self::detect_token_lang(&piece) == LangTag::En {
                            tokens.extend(normalize_english_token(
                                &piece,
                                &self.stem_freqs,
                                self.en_stem_freq_min,
                            ));
                        } else if !piece.is_empty() {
                            tokens.push(piece.to_ascii_lowercase());
                        }
                    }
                }
            }
        }

        TokenizedUtterance {
            lang,
            tokens,
            raw_word_count,
        }
    }

    /// Stateful bilingual tokenization updating stem frequencies and split/normalization counters.
    pub fn tokenize(&mut self, text: &str, lang_hint: Option<LangTag>) -> TokenizedUtterance {
        let lang = lang_hint.unwrap_or_else(|| Self::detect_lang(text));
        let mut tokens = Vec::new();
        let mut raw_word_count = 0usize;

        for raw in split_raw_chunks(text) {
            raw_word_count += 1;
            let tok_lang = match lang {
                LangTag::Mixed => Self::detect_token_lang(raw),
                other => {
                    let dl = Self::detect_token_lang(raw);
                    if dl == LangTag::Mixed {
                        other
                    } else {
                        dl
                    }
                }
            };
            match tok_lang {
                LangTag::Ko => {
                    let parts = split_korean_eojeol(raw);
                    if parts.len() > 1 {
                        self.ko_splits_performed = self.ko_splits_performed.saturating_add(1);
                    }
                    if let Some(stem) = parts.first() {
                        self.observe_stem(stem);
                    }
                    tokens.extend(parts);
                }
                LangTag::En => {
                    let lower_raw = raw.to_ascii_lowercase();
                    let parts =
                        normalize_english_token(raw, &self.stem_freqs, self.en_stem_freq_min);
                    if parts.len() > 1 || (parts.len() == 1 && parts[0] != lower_raw) {
                        self.en_norms_performed = self.en_norms_performed.saturating_add(1);
                    }
                    for p in &parts {
                        self.observe_stem(p);
                    }
                    tokens.extend(parts);
                }
                LangTag::Mixed => {
                    for piece in split_script_runs(raw) {
                        let pl = Self::detect_token_lang(&piece);
                        if pl == LangTag::Ko {
                            let parts = split_korean_eojeol(&piece);
                            if parts.len() > 1 {
                                self.ko_splits_performed =
                                    self.ko_splits_performed.saturating_add(1);
                            }
                            tokens.extend(parts);
                        } else if pl == LangTag::En {
                            let lower_p = piece.to_ascii_lowercase();
                            let parts = normalize_english_token(
                                &piece,
                                &self.stem_freqs,
                                self.en_stem_freq_min,
                            );
                            if parts.first().is_some_and(|p| p != &lower_p) {
                                self.en_norms_performed = self.en_norms_performed.saturating_add(1);
                            }
                            for p in &parts {
                                self.observe_stem(p);
                            }
                            tokens.extend(parts);
                        } else if !piece.is_empty() {
                            tokens.push(piece.to_ascii_lowercase());
                        }
                    }
                }
            }
        }

        self.total_tokens_emitted = self
            .total_tokens_emitted
            .saturating_add(tokens.len() as u64);

        TokenizedUtterance {
            lang,
            tokens,
            raw_word_count,
        }
    }

    /// Prune low-frequency entries from the tokenizer's internal stem frequency cache.
    pub fn prune_freq_cache(&mut self) {
        if self.stem_freqs.len() > (TOKENIZER_MAX_FREQ_ENTRIES * 3) / 4 {
            self.stem_freqs.retain(|_, &mut cnt| cnt >= 2);
        }
    }

    /// Verify all tokenizer counters and caches respect Ch24 bounds.
    pub fn verify_ch24(&self) -> bool {
        self.max_vocab <= MAX_VOCAB
            && self.stem_freqs.len() <= TOKENIZER_MAX_FREQ_ENTRIES
            && self.stem_freqs.values().all(|&c| c <= TOKENIZER_MAX_COUNT)
    }

    /// Approximate memory footprint of the tokenizer in bytes.
    pub fn approx_memory_bytes(&self) -> usize {
        let freq_bytes: usize = self
            .stem_freqs
            .keys()
            .map(|k| k.capacity() + 36)
            .sum();
        std::mem::size_of::<Self>() + freq_bytes
    }
}

/// Split raw text on whitespace & delimiters while preserving internal apostrophes (`don't`, `it's`)
/// and stripping surrounding punctuation cleanly.
fn split_raw_chunks(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    for part in text.split(|c: char| {
        c.is_whitespace()
            || matches!(
                c,
                ',' | '.' | '!' | '?' | ';' | ':' | '"' | '“' | '”' | '(' | ')' | '[' | ']'
                    | '{' | '}' | '<' | '>' | '/' | '\\' | '|' | '~' | '·' | '…' | '—' | '–'
                    | '\t' | '\r' | '\n'
            )
    }) {
        let trimmed = part.trim_matches(|c: char| {
            matches!(c, '\'' | '`' | '‘' | '’' | '-' | '_' | '*' | '#')
        });
        if !trimmed.is_empty() {
            out.push(trimmed);
        }
    }
    out
}

/// Split a mixed-script token (e.g. `"torus의"` or `"3회"`) along Hangul / ASCII / Digit script runs.
fn split_script_runs(word: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut prev_cls: Option<u8> = None;

    for ch in word.chars() {
        let cls = if is_hangul_syllable(ch) || is_hangul_jamo(ch) {
            1
        } else if ch.is_ascii_alphabetic() || ch == '\'' {
            2
        } else if ch.is_ascii_digit() {
            3
        } else {
            0
        };
        if cls == 0 {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
            prev_cls = None;
            continue;
        }
        if let Some(p) = prev_cls {
            if p != cls && !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
        }
        cur.push(ch);
        prev_cls = Some(cls);
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// Lightweight pure-integer Korean eojeol splitter separating particles and unambiguous
/// verbal/connective endings from stems while enforcing 1-syllable over-splitting prevention.
pub fn split_korean_eojeol(word: &str) -> Vec<String> {
    let trimmed = word.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    if KO_ATOMIC_FUNCTION_WORDS.contains(&trimmed) {
        return vec![trimmed.to_string()];
    }
    let char_len = trimmed.chars().count();
    if char_len <= 1 {
        return vec![trimmed.to_string()];
    }

    // 1. Check 3-char compound particles (`에서는`, `으로는`, `에게서`, ...): safe whenever stem >= 1 char.
    for &suf in KO_PARTICLES_3 {
        if let Some(stem) = trimmed.strip_suffix(suf) {
            if stem.chars().count() >= 1 && is_all_hangul(stem) {
                return vec![stem.to_string(), suf.to_string()];
            }
        }
    }

    // 2. Check 3-char verbal/connective endings (`습니다`, `합니다`, `됩니다`, ...): requires stem >= 2 chars.
    for &suf in KO_ENDINGS_3 {
        if let Some(stem) = trimmed.strip_suffix(suf) {
            if stem.chars().count() >= 2 && is_all_hangul(stem) {
                return vec![stem.to_string(), suf.to_string()];
            }
        }
    }

    // 3. Check 2-char particles (`에서`, `으로`, `부터`, `까지`, `에게`, ...): safe whenever stem >= 1 char
    //    (word has >= 3 chars total, e.g. "달에서" -> ["달", "에서"], "학교까지" -> ["학교", "까지"]).
    for &suf in KO_PARTICLES_2 {
        if let Some(stem) = trimmed.strip_suffix(suf) {
            if stem.chars().count() >= 1 && is_all_hangul(stem) {
                return vec![stem.to_string(), suf.to_string()];
            }
        }
    }

    // 4. Check 2-char unambiguous verbal/connective endings (`한다`, `된다`, `았다`, `었다`, `지만`, ...):
    //    strictly requires stem >= 2 chars to prevent 1-syllable over-splitting.
    for &suf in KO_ENDINGS_2 {
        if let Some(stem) = trimmed.strip_suffix(suf) {
            if stem.chars().count() >= 2 && is_all_hangul(stem) {
                return vec![stem.to_string(), suf.to_string()];
            }
        }
    }

    // 5. Check 1-char particles (`은/는/이/가/을/를/의/에/로/와/과/도/만`) & 1-char style endings (`요/야`):
    //    STRICTLY requires stem >= 2 chars (1-syllable over-splitting guard:
    //    "운동량은" -> ["운동량", "은"], "좋아요" -> ["좋아", "요"], "최고야" -> ["최고", "야"],
    //    while "아이"/"우리"/"바로"/"소리"/"필요"/"심야" stay intact!).
    for &suf in KO_PARTICLES_1 {
        if let Some(stem) = trimmed.strip_suffix(suf) {
            if stem.chars().count() >= 2 && is_all_hangul(stem) {
                return vec![stem.to_string(), suf.to_string()];
            }
        }
    }
    for &suf in KO_ENDINGS_1 {
        if let Some(stem) = trimmed.strip_suffix(suf) {
            if stem.chars().count() >= 2 && is_all_hangul(stem) {
                return vec![stem.to_string(), suf.to_string()];
            }
        }
    }

    vec![trimmed.to_string()]
}

/// Lightweight English normalizer:
/// - ASCII lowercasing + apostrophe/contraction expansion (`don't` -> `["do", "not"]`, `it's` -> `["it", "is"]`)
/// - Safe & frequency-guided suffix normalization (`-ies`, `-ing`, `-ed`, `-es`, `-s`)
///   avoiding over-stripping short or closed-class words (`is`, `was`, `glass`, `thing`, `morning`).
pub fn normalize_english_token(
    raw: &str,
    stem_freqs: &BTreeMap<String, u32>,
    stem_freq_min: u32,
) -> Vec<String> {
    let lower = raw
        .trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '\'')
        .to_ascii_lowercase();
    if lower.is_empty() {
        return Vec::new();
    }

    // Expand frequent English contractions into clean base tokens.
    if let Some(expanded) = expand_en_contraction(&lower) {
        return expanded.iter().map(|s| (*s).to_string()).collect();
    }

    // Handle possessive `'s` cleanly (e.g. "dog's" -> ["dog"]).
    let clean = if let Some(stem) = lower.strip_suffix("'s") {
        if stem.len() >= 2 {
            stem
        } else {
            lower.as_str()
        }
    } else {
        lower.trim_matches('\'')
    };

    if clean.is_empty() {
        return Vec::new();
    }
    if clean.len() <= 3 || EN_PROTECTED_WORDS.contains(&clean) || !clean.is_ascii() {
        return vec![clean.to_string()];
    }

    // 1. `-ies` -> `-y` (`studies` -> `study`, `stories` -> `story`, `flies` -> `fly`).
    if clean.len() >= 5 {
        if let Some(prefix) = clean.strip_suffix("ies") {
            let cand = format!("{prefix}y");
            return vec![cand];
        }
    }

    // 2. `-ing` normalization (`playing` -> `play`, `running` -> `run`, `making` -> `make` if known).
    if clean.len() >= 6 {
        if let Some(stem) = clean.strip_suffix("ing") {
            let bytes = stem.as_bytes();
            let base = if bytes.len() >= 3
                && bytes[bytes.len() - 1] == bytes[bytes.len() - 2]
                && !matches!(bytes[bytes.len() - 1], b'l' | b's' | b'z')
            {
                stem[..stem.len() - 1].to_string()
            } else {
                let with_e = format!("{stem}e");
                if stem_freqs.get(&with_e).copied().unwrap_or(0) >= stem_freq_min {
                    with_e
                } else {
                    stem.to_string()
                }
            };
            if base.len() >= 3 {
                return vec![base];
            }
        }
    }

    // 3. `-ed` normalization (`walked` -> `walk`, `studied` -> `study`, `stopped` -> `stop`).
    if clean.len() >= 5 {
        if let Some(prefix) = clean.strip_suffix("ied") {
            if prefix.len() >= 2 {
                return vec![format!("{prefix}y")];
            }
        }
        if let Some(stem) = clean.strip_suffix("ed") {
            let bytes = stem.as_bytes();
            let base = if bytes.len() >= 3
                && bytes[bytes.len() - 1] == bytes[bytes.len() - 2]
                && !matches!(bytes[bytes.len() - 1], b'l' | b's' | b'z')
            {
                stem[..stem.len() - 1].to_string()
            } else {
                let with_e = format!("{stem}e");
                if stem_freqs.get(&with_e).copied().unwrap_or(0) >= stem_freq_min {
                    with_e
                } else {
                    stem.to_string()
                }
            };
            if base.len() >= 3 && has_ascii_vowel(&base) {
                return vec![base];
            }
        }
    }

    // 4. `-es` / `-s` plural & 3rd-person singular normalization (`apples` -> `apple`, `boxes` -> `box`).
    if clean.len() >= 4 && clean.ends_with('s') && !clean.ends_with("ss") && !clean.ends_with("us")
    {
        if clean.ends_with("ches")
            || clean.ends_with("shes")
            || clean.ends_with("xes")
            || clean.ends_with("zes")
            || clean.ends_with("oes")
        {
            let stem = &clean[..clean.len() - 2];
            if stem.len() >= 3 {
                return vec![stem.to_string()];
            }
        }
        let stem = &clean[..clean.len() - 1];
        // Normalize regular `-s` if stem is at least 3 chars and either already seen in corpus
        // or not ending in ambiguous `-is`/`-os`.
        let stem_seen = stem_freqs.get(stem).copied().unwrap_or(0) >= stem_freq_min;
        let safe_regular =
            stem.len() >= 3 && !clean.ends_with("is") && !clean.ends_with("os") && has_ascii_vowel(stem);
        if stem_seen || safe_regular {
            return vec![stem.to_string()];
        }
    }

    vec![clean.to_string()]
}

fn expand_en_contraction(lower: &str) -> Option<&'static [&'static str]> {
    match lower {
        "i'm" => Some(&["i", "am"]),
        "i've" => Some(&["i", "have"]),
        "i'll" => Some(&["i", "will"]),
        "i'd" => Some(&["i", "would"]),
        "you're" => Some(&["you", "are"]),
        "you've" => Some(&["you", "have"]),
        "you'll" => Some(&["you", "will"]),
        "he's" => Some(&["he", "is"]),
        "she's" => Some(&["she", "is"]),
        "it's" => Some(&["it", "is"]),
        "we're" => Some(&["we", "are"]),
        "we've" => Some(&["we", "have"]),
        "we'll" => Some(&["we", "will"]),
        "they're" => Some(&["they", "are"]),
        "they've" => Some(&["they", "have"]),
        "they'll" => Some(&["they", "will"]),
        "that's" => Some(&["that", "is"]),
        "there's" => Some(&["there", "is"]),
        "what's" => Some(&["what", "is"]),
        "who's" => Some(&["who", "is"]),
        "where's" => Some(&["where", "is"]),
        "let's" => Some(&["let", "us"]),
        "don't" => Some(&["do", "not"]),
        "doesn't" => Some(&["does", "not"]),
        "didn't" => Some(&["did", "not"]),
        "can't" | "cannot" => Some(&["can", "not"]),
        "won't" => Some(&["will", "not"]),
        "wouldn't" => Some(&["would", "not"]),
        "couldn't" => Some(&["could", "not"]),
        "shouldn't" => Some(&["should", "not"]),
        "isn't" => Some(&["is", "not"]),
        "aren't" => Some(&["are", "not"]),
        "wasn't" => Some(&["was", "not"]),
        "weren't" => Some(&["were", "not"]),
        "haven't" => Some(&["have", "not"]),
        "hasn't" => Some(&["has", "not"]),
        "hadn't" => Some(&["had", "not"]),
        _ => None,
    }
}

#[inline]
pub const fn is_hangul_syllable(ch: char) -> bool {
    let code = ch as u32;
    code >= 0xAC00 && code <= 0xD7A3
}

#[inline]
pub const fn is_hangul_jamo(ch: char) -> bool {
    let code = ch as u32;
    (code >= 0x3131 && code <= 0x318E) || (code >= 0x1100 && code <= 0x11FF)
}

#[inline]
fn is_all_hangul(s: &str) -> bool {
    !s.is_empty() && s.chars().all(is_hangul_syllable)
}

#[inline]
fn has_ascii_vowel(s: &str) -> bool {
    s.bytes()
        .any(|b| matches!(b, b'a' | b'e' | b'i' | b'o' | b'u' | b'y'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detect_lang_ratios_are_pure_integer_and_accurate() {
        assert_eq!(BilingualTokenizer::detect_lang("운동량은 보존된다"), LangTag::Ko);
        assert_eq!(
            BilingualTokenizer::detect_lang("Momentum is conserved in a closed system."),
            LangTag::En
        );
        assert_eq!(
            BilingualTokenizer::detect_lang("원환면 torus homology 증명"),
            LangTag::Mixed
        );
    }

    #[test]
    fn korean_particle_and_ending_split_guards_one_syllable_words() {
        assert_eq!(split_korean_eojeol("운동량은"), vec!["운동량", "은"]);
        assert_eq!(split_korean_eojeol("운동량이"), vec!["운동량", "이"]);
        assert_eq!(split_korean_eojeol("운동량을"), vec!["운동량", "을"]);
        assert_eq!(split_korean_eojeol("바다에서"), vec!["바다", "에서"]);
        assert_eq!(split_korean_eojeol("학교까지"), vec!["학교", "까지"]);
        assert_eq!(split_korean_eojeol("보존된다"), vec!["보존", "된다"]);
        // 1-syllable over-splitting guard:
        assert_eq!(split_korean_eojeol("아이"), vec!["아이"]);
        assert_eq!(split_korean_eojeol("우리"), vec!["우리"]);
        assert_eq!(split_korean_eojeol("바로"), vec!["바로"]);
        assert_eq!(split_korean_eojeol("소리"), vec!["소리"]);
    }

    #[test]
    fn english_normalization_handles_contractions_and_suffixes() {
        let mut tok = BilingualTokenizer::new();
        let out = tok.tokenize("I'm walking and playing with sweet apples!", Some(LangTag::En));
        assert_eq!(
            out.tokens,
            vec!["i", "am", "walk", "and", "play", "with", "sweet", "apple"]
        );
    }
}
