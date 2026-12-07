//! Pure-Integer Embodied Pet Cognitive Kernel (`Gear16`/`Ch24` + `GearCortex` v0.7).
//!
//! Connects 3D island environmental affordances (rolling ball, stick/cushion/log props, shallow
//! water cove, lush grass/bush patches, unexplored curiosity sectors, and peer dog social
//! interactions) directly to `gear-cortex` v0.7's core circuits:
//! - **Thalamus / TRN:** O(N) sparse salience routing across sensory channels.
//! - **Basal Ganglia Go/No-Go:** `PAM`/`PPL1`-driven autonomous action selection across
//!   `RoamExplore`, `BallPlay`, `PropPlay`, `WaterPlay`, `GrassSniff`, `SocialBond`, `Rest`,
//!   and `BrocaSpeak` (zero hardcoded behavior schedules).
//! - **Hippocampus CA3 + Cerebellum:** One-shot experiential memory encoding + per-peer
//!   social bonding (`PeerBondRecord`) consolidated into Cerebellum intuitive habits during rest.
//! - **Emergent Broca Area:** Zero-template 2-tier Korean verbalization grounded on a lightweight
//!   pet-life syntax corpus + budgeted babble warm-up + Dual-Reward self-listening & Self-Repair.
//!
//! Strictly pure-integer Q8.8 arithmetic (`f32`/`f64` 0, `unsafe` 0, `Ch24` bounded, `#[serde(default)]`).

use crate::basal_ganglia::CognitiveStrategy;
use crate::broca::{
    BrocaArea, ClausePlan, BROCA_EOS_TOKEN_ID, BROCA_SELF_REPAIR_ANCHOR_Q8,
    BROCA_SELF_REPAIR_FIDELITY_Q8, BROCA_SELF_REPAIR_FLUENCY_Q8, BROCA_TARGET_LEN_MAX,
    BROCA_TARGET_LEN_MIN,
};
use crate::cortex::LayerId;
use crate::gear::{fnv1a_64, Gear16, SplitMix64, TorusCoord, NUM_PRIMES};
use crate::lang::{token_id_from_hash, LanguageChannel, WERNICKE_BOUNDARY_ID};
use crate::thalamus::{CognitiveChannel, THALAMUS_CHANNELS};
use crate::tokenizer::LangTag;
use crate::GearCortex;
use serde::{Deserialize, Serialize};

/// Maximum distinct peer dogs tracked in per-peer social bonding memory.
pub const PET_MAX_PEERS: usize = 16;

/// Ch24 saturation cap for internal drives (`play`, `explore`, `social`, `rest`) in Q8.8 (`1.00`).
pub const PET_DRIVE_MAX_Q8: i32 = 256;

/// Ch24 saturation cap for per-peer social bond depth in Q8.8 (`1.00`).
pub const PET_BOND_MAX_Q8: i32 = 256;

/// Ch24 saturation cap for Basal Ganglia pet action Go/No-Go weights in Q8.8 (`2.00`).
pub const PET_BG_WEIGHT_MAX_Q8: i32 = 512;

/// Number of autonomous embodied pet action channels competing in Basal Ganglia.
pub const PET_NUM_ACTIONS: usize = 8;

/// Autonomous embodied actions selected by Basal Ganglia Go/No-Go competition.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum PetBehaviorAction {
    #[default]
    RoamExplore = 0,
    BallPlay = 1,
    PropPlay = 2,
    WaterPlay = 3,
    GrassSniff = 4,
    SocialBond = 5,
    Rest = 6,
    BrocaSpeak = 7,
}

impl PetBehaviorAction {
    pub const ALL: [Self; PET_NUM_ACTIONS] = [
        Self::RoamExplore,
        Self::BallPlay,
        Self::PropPlay,
        Self::WaterPlay,
        Self::GrassSniff,
        Self::SocialBond,
        Self::Rest,
        Self::BrocaSpeak,
    ];

    #[inline]
    pub const fn index(self) -> usize {
        self as usize
    }

    #[inline]
    pub const fn code(self) -> u8 {
        self as u8
    }

    #[inline]
    pub const fn from_code(code: u8) -> Self {
        match code {
            1 => Self::BallPlay,
            2 => Self::PropPlay,
            3 => Self::WaterPlay,
            4 => Self::GrassSniff,
            5 => Self::SocialBond,
            6 => Self::Rest,
            7 => Self::BrocaSpeak,
            _ => Self::RoamExplore,
        }
    }

    #[inline]
    pub const fn label_ko(self) -> &'static str {
        match self {
            Self::RoamExplore => "자유산책",
            Self::BallPlay => "공놀이",
            Self::PropPlay => "기물놀이",
            Self::WaterPlay => "물놀이",
            Self::GrassSniff => "풀숲탐색",
            Self::SocialBond => "친구와놀기",
            Self::Rest => "휴식",
            Self::BrocaSpeak => "브로카발화",
        }
    }
}

/// Pure-integer Q8.8 sensory snapshot streaming from the 3D island environment into the pet cortex.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct PetEnvSensors {
    /// Internal hunger (`0..=256`).
    pub hunger_q8: i32,
    /// Internal fatigue / sleep pressure (`0..=256`).
    pub fatigue_q8: i32,
    /// Distance to the interactive rolling island ball (`256 = 1.0m`, `>= 4096` if absent/far).
    pub ball_dist_q8: i32,
    /// Current rolling speed of the ball (`256 = 1.0 m/s`).
    pub ball_speed_q8: i32,
    /// True when the pet just nudged, chased, or caught the ball this tick.
    pub ball_interaction: bool,
    /// Distance to the nearest island prop (`256 = 1.0m`).
    pub prop_dist_q8: i32,
    /// Nearest prop kind (`0=none, 1=stick, 2=cushion, 3=log`).
    pub prop_kind: u8,
    /// True when the pet interacted with the prop this tick.
    pub prop_interaction: bool,
    /// True when standing/wading inside the shallow water zone.
    pub in_water: bool,
    /// Distance to the shallow water zone (`256 = 1.0m`).
    pub water_dist_q8: i32,
    /// True when standing/sniffing inside a grass/bush zone.
    pub in_grass: bool,
    /// Distance to the nearest grass/bush patch (`256 = 1.0m`).
    pub grass_dist_q8: i32,
    /// Epistemic novelty of the current/nearby unexplored island sector (`0..=256`).
    pub novelty_q8: i32,
    /// Nearest peer dog's deterministic ID hash (`0` if no peer dog is on the island).
    pub peer_id_hash: u32,
    /// Distance to the nearest peer dog (`256 = 1.0m`, `>= 4096` if none).
    pub peer_dist_q8: i32,
    /// Peer dog's current activity code (`0..=7`, matching [`PetBehaviorAction`]).
    pub peer_activity: u8,
    /// True when actively sniffing, co-running, co-chasing the ball, or resting beside the peer.
    pub peer_interaction: bool,
    /// Distance to the owner (`256 = 1.0m`).
    pub owner_dist_q8: i32,
    /// Recent user speech/call salience (`0..=256`).
    pub user_talk_salience_q8: i32,
}

/// Per-peer social bonding record stored in cortical/hippocampal social memory.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct PeerBondRecord {
    pub peer_id_hash: u32,
    /// Cumulative social bond strength (`0..=256` in Q8.8).
    pub bond_q8: i32,
    pub sniff_count: u32,
    pub shared_play_count: u32,
    pub shared_rest_count: u32,
    pub last_tick: u64,
}

/// Autonomous decision and telemetry returned by [`PetCognitiveKernel::step_pet_cognition`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PetCognitionDecision {
    pub action: PetBehaviorAction,
    pub action_code: u8,
    pub action_label: String,
    pub thalamus_primary: String,
    pub salience_q8: i32,
    /// `[play, explore, social, rest]` internal drive levels (`0..=256`).
    pub drives_q8: [i32; 4],
    /// Social bond (`0..=256`) with the currently sensed peer dog (`0` if none).
    pub peer_bond_q8: i32,
    /// Emergent social sub-behavior (`"none" | "sniff" | "follow" | "co_play" | "co_rest"`).
    pub social_sub_mode: String,
    pub pam_q8: i32,
    pub ppl1_q8: i32,
    pub broca_utterance: Option<String>,
    pub broca_fidelity_q8: i32,
    pub broca_fluency_q8: i32,
    pub broca_repaired: bool,
    pub ca3_engrams: usize,
    pub cerebellum_macros: usize,
    pub broca_synapses: usize,
    pub all_ch24_stable: bool,
}

/// Output from conversational [`PetCognitiveKernel::talk_to_pet`] (`GearCortex::talk` closed loop).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PetTalkOutcome {
    pub utterance: String,
    pub initial_utterance: String,
    pub fidelity_q8: i32,
    pub fluency_q8: i32,
    pub net_reward_q8: i32,
    pub self_repaired: bool,
    pub passed: bool,
    pub clauses_planned: usize,
    pub active_action: PetBehaviorAction,
    pub action_label: String,
    pub peer_bond_q8: i32,
    pub ca3_engrams: usize,
    pub broca_synapses: usize,
    pub all_ch24_stable: bool,
}

/// Compact read-only telemetry summary for the left island pet panel.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PetCortexSummary {
    pub active_action: u8,
    pub action_label: String,
    pub drives_q8: [i32; 4],
    pub max_peer_bond_q8: i32,
    pub peer_count: usize,
    pub ca3_engrams: usize,
    pub cerebellum_macros: usize,
    pub broca_synapses: usize,
    pub broca_consolidated: usize,
    pub last_utterance: String,
    pub last_fidelity_q8: i32,
    pub last_fluency_q8: i32,
    pub total_experiences: u64,
    pub total_broca_emissions: u64,
    pub all_ch24_stable: bool,
}

/// Lightweight 32-sentence Korean syntax grounding corpus tailored to an embodied island dog:
/// solo ball & prop play, shallow water splashing, grass sniffing & rolling, curious roaming,
/// social bonding with peer dogs, rest/sleep, and joyful owner interaction.
/// Particles and predicates are space-separated tokens so Wernicke & Broca learn Korean syntax
/// purely from statistical exposure + Dual-Reward self-listening (zero hardcoded templates/받침).
pub const PET_KOREAN_SYNTAX_CORPUS: &[&str] = &[
    // --- Ball & Props (8) ---
    "공 을 굴려서 정말 즐겁다",
    "공 이 데굴 굴러가서 바로 쫓아갔다",
    "공 을 밀며 신나게 놀았다",
    "장난감 공 을 물고 뛰어다녔다",
    "나뭇가지 를 물고 신나게 뛰었다",
    "방석 위 에서 포근하게 쉬었다",
    "통나무 주변 을 빙글 돌며 놀았다",
    "혼자 서도 공 을 굴리며 놀았다",
    // --- Water, Grass & Curious Roam (8) ---
    "물가 가 시원해서 첨벙 첨벙 놀았다",
    "얕은 물 에서 발 을 첨벙 거렸다",
    "시원한 물보라 가 튀어서 신난다",
    "풀숲 에서 풀 냄새 를 킁킁 맡았다",
    "잔디 위 에서 데굴 데굴 뒹굴었다",
    "새로운 길 을 천천히 산책 했다",
    "섬 곳곳 을 호기심 으로 탐색 했다",
    "바람 이 시원해서 산책 이 즐겁다",
    // --- Social Bonding with Peer Dogs (8) ---
    "친구 강아지 와 같이 뛰어서 즐겁다",
    "친구 와 냄새 를 맡으며 인사 했다",
    "친해진 강아지 를 반갑게 따라갔다",
    "친구 강아지 와 나란히 쉬어서 포근하다",
    "친구 와 공 을 같이 쫓아갔다",
    "옆 강아지 와 함께 놀아서 기쁘다",
    "친구 와 물가 에서 같이 놀았다",
    "친한 친구 가 보여서 꼬리 가 흔들린다",
    // --- Owner Care, Rest & Emotions (8) ---
    "주인 이 불러서 반갑게 달려왔다",
    "밥그릇 에 맘마 가 가득해서 맛있다",
    "주인 이 쓰다듬어 줘서 기분 이 좋다",
    "기분 이 좋아서 꼬리 가 흔들린다",
    "많이 놀았기 때문에 잠깐 쉬어야겠다",
    "포근한 휴식 으로 기운 이 돌아온다",
    "오늘 도 섬 에서 신나게 놀았다",
    "주인 과 함께 있어서 정말 행복하다",
];

/// Representative 8-sentence warm-up subset trained with budgeted babbling at boot (fast in WASM).
const PET_BOOT_BABBLE_TARGETS: &[&str] = &[
    "공 을 굴려서 정말 즐겁다",
    "나뭇가지 를 물고 신나게 뛰었다",
    "물가 가 시원해서 첨벙 첨벙 놀았다",
    "풀숲 에서 풀 냄새 를 킁킁 맡았다",
    "새로운 길 을 천천히 산책 했다",
    "친구 강아지 와 같이 뛰어서 즐겁다",
    "방석 위 에서 포근하게 쉬었다",
    "주인 이 불러서 반갑게 달려왔다",
];

/// Embodied `gear-cortex` v0.7 pet brain wrapping `GearCortex` (Thalamus, Basal Ganglia,
/// Hippocampus CA3, Cerebellum, 2-tier BrocaArea) with per-peer bonding and drive homeostasis.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct PetCognitiveKernel {
    pub cortex: GearCortex,
    pub peer_bonds: Vec<PeerBondRecord>,
    /// Internal drives `[play, explore, social, rest]` in Q8.8 (`0..=256`).
    pub drives_q8: [i32; 4],
    /// Learned Basal Ganglia Go weights per [`PetBehaviorAction`] (`0..=512`).
    pub action_go_q8: [i32; PET_NUM_ACTIONS],
    /// Learned Basal Ganglia No-Go weights per [`PetBehaviorAction`] (`0..=512`).
    pub action_nogo_q8: [i32; PET_NUM_ACTIONS],
    pub active_action: PetBehaviorAction,
    pub action_ticks: u32,
    pub speak_cooldown_ticks: u32,
    pub step_count: u64,
    pub total_experiences: u64,
    pub total_broca_emissions: u64,
    pub last_broca_utterance: String,
    pub last_broca_fidelity_q8: i32,
    pub last_broca_fluency_q8: i32,
    pub last_broca_repaired: bool,
    pub grounded: bool,
    /// True when booted from a real distilled colloquial dialogue snapshot (`Chatbot_data` + `DailyDialog`),
    /// driving autonomous environmental speech strictly from raw sensory concept cues + learned
    /// colloquial Wernicke/Broca transitions (never hardcoded literary `~다` sentences).
    pub colloquial_base: bool,
}

impl Default for PetCognitiveKernel {
    fn default() -> Self {
        Self::new_ungrounded(707_000)
    }
}

impl PetCognitiveKernel {
    /// Create a bare ungrounded pet kernel (useful for serde defaults or custom grounding).
    pub fn new_ungrounded(seed: u64) -> Self {
        Self {
            cortex: GearCortex::new(seed),
            peer_bonds: Vec::new(),
            drives_q8: [128, 136, 112, 48],
            action_go_q8: [160, 168, 152, 156, 156, 160, 136, 144],
            action_nogo_q8: [48; PET_NUM_ACTIONS],
            active_action: PetBehaviorAction::RoamExplore,
            action_ticks: 0,
            speak_cooldown_ticks: 0,
            step_count: 0,
            total_experiences: 0,
            total_broca_emissions: 0,
            last_broca_utterance: String::new(),
            last_broca_fidelity_q8: 0,
            last_broca_fluency_q8: 0,
            last_broca_repaired: false,
            grounded: false,
            colloquial_base: false,
        }
    }

    /// Boot an embodied pet cognitive kernel directly from a pre-trained distilled colloquial
    /// [`GearCortex`] snapshot (trained on real public KO/EN colloquial dialogue corpora).
    /// Registers only bare 3D island sensory concept nouns on the torus if absent (zero bookish
    /// seed sentences), so all autonomous & conversational utterances emerge purely from learned
    /// colloquial transitions + live 3D affordances + real-time `OwnerStyleProfile` adaptation.
    pub fn from_distilled_cortex(mut cortex: GearCortex, seed: u64) -> Self {
        cortex.rng = SplitMix64::new(seed);
        // Ensure bare 3D island sensory concepts have torus entries without injecting any prose template.
        for concept in [
            "공",
            "물",
            "풀",
            "친구",
            "산책",
            "나뭇가지",
            "방석",
            "통나무",
            "맘마",
            "밥",
            "주인",
            "냄새",
            "시원",
            "기분",
            "같이",
            "놀자",
            "쉬",
        ] {
            let h = LanguageChannel::token_hash(concept);
            cortex
                .lang
                .lexicon
                .entry(h)
                .or_insert_with(|| crate::lang::LexemeEntry {
                    hash: h,
                    text: concept.to_string(),
                    coord: TorusCoord::from_hash(h),
                    count: 2,
                    familiarity: Gear16::HALF,
                    consolidated: true,
                    lang_tag: LangTag::Ko,
                });
        }
        cortex.lang.rebuild_u32_index();
        cortex.cortex.synapses.rebuild_index();
        cortex.broca.rebuild_index();
        let mut kernel = Self {
            cortex,
            peer_bonds: Vec::new(),
            drives_q8: [128, 136, 112, 48],
            action_go_q8: [160, 168, 152, 156, 156, 160, 136, 144],
            action_nogo_q8: [48; PET_NUM_ACTIONS],
            active_action: PetBehaviorAction::RoamExplore,
            action_ticks: 0,
            speak_cooldown_ticks: 0,
            step_count: 0,
            total_experiences: 0,
            total_broca_emissions: 0,
            last_broca_utterance: String::new(),
            last_broca_fidelity_q8: 0,
            last_broca_fluency_q8: 0,
            last_broca_repaired: false,
            grounded: true,
            colloquial_base: true,
        };
        kernel.clamp_ch24();
        kernel
    }

    /// Deserialize a distilled colloquial [`GearCortex`] JSON snapshot and boot a pet kernel on it.
    pub fn from_distilled_json(json: &str, seed: u64) -> Result<Self, String> {
        let cortex = GearCortex::from_json(json)
            .map_err(|e| format!("failed to parse distilled colloquial cortex json: {e}"))?;
        Ok(Self::from_distilled_cortex(cortex, seed))
    }

    /// Compose an emergent colloquial [`ClausePlan`] from bare 3D sensory concept cues by
    /// following learned L3 colloquial associates + Wernicke colloquial transitions/endings +
    /// real-time `OwnerStyleProfile` (zero literary `~다` sentences!).
    fn build_colloquial_env_plan(&self, concept_cues: &[&str]) -> ClausePlan {
        let mut words: Vec<String> = Vec::with_capacity(7);
        for &cue in concept_cues {
            if !cue.is_empty() && !words.iter().any(|w| w == cue) {
                words.push(cue.to_string());
            }
        }

        // Pull 1–2 resonant L3 colloquial associates and Wernicke continuations in Korean.
        for &cue in concept_cues.iter().take(2) {
            let ch = LanguageChannel::token_hash(cue);
            let p1 = token_id_from_hash(ch);
            for (nh, _) in self
                .cortex
                .lang
                .predicted_continuations_for_lang(WERNICKE_BOUNDARY_ID, p1, LangTag::Ko)
                .into_iter()
                .take(2)
            {
                if nh != BROCA_EOS_TOKEN_ID {
                    if let Some(nt) = self.cortex.lang.text_of(nh) {
                        if !words.iter().any(|w| w == nt) && words.len() < 6 {
                            words.push(nt.to_string());
                            break;
                        }
                    }
                }
            }
            for edge in self
                .cortex
                .cortex
                .synapses
                .outgoing_sorted(LayerId::L3Relation, ch)
                .into_iter()
                .take(2)
            {
                if let Some(entry) = self.cortex.lang.lexicon.get(&edge.dst_key) {
                    if entry.lang_tag == LangTag::Ko
                        && !words.iter().any(|w| w == &entry.text)
                        && words.len() < 6
                    {
                        words.push(entry.text.clone());
                        break;
                    }
                }
            }
        }

        // Attach a statistically learned colloquial EOS ending (preferring owner's learned style
        // once OwnerStyleProfile activates, otherwise the strongest colloquial corpus EOS ending).
        if words.len() < 7 {
            let ending_opt: Option<String> = if self.cortex.lang.owner_style.adaptation_gain_q8() > 0
            {
                self.cortex
                    .lang
                    .owner_style
                    .top_owner_eos_tokens(3)
                    .into_iter()
                    .find_map(|(id32, _)| {
                        let h = self.cortex.lang.hash_for_u32(id32)?;
                        let txt = self.cortex.lang.text_of(h)?;
                        if !words.iter().any(|w| w == txt) {
                            Some(txt.to_string())
                        } else {
                            None
                        }
                    })
            } else {
                None
            }
            .or_else(|| {
                let last_u32 = words
                    .last()
                    .map(|w| token_id_from_hash(LanguageChannel::token_hash(w)))
                    .unwrap_or(WERNICKE_BOUNDARY_ID);
                self.cortex
                    .lang
                    .predicted_continuations_for_lang(WERNICKE_BOUNDARY_ID, last_u32, LangTag::Ko)
                    .into_iter()
                    .find_map(|(h, _)| {
                        if h != BROCA_EOS_TOKEN_ID
                            && self
                                .cortex
                                .lang
                                .is_corpus_eos_token_for_lang(h, LangTag::Ko)
                        {
                            let txt = self.cortex.lang.text_of(h)?;
                            if !words.iter().any(|w| w == txt) {
                                return Some(txt.to_string());
                            }
                        }
                        None
                    })
            });
            if let Some(end_tok) = ending_opt {
                words.push(end_tok);
            }
        }

        let refs: Vec<&str> = words.iter().map(|s| s.as_str()).collect();
        BrocaArea::plan_clauses_from_words_for_lang(&refs, &self.cortex.lang, LangTag::Ko)
    }

    /// Create a pet cognitive kernel with lightweight Korean pet-syntax grounding + budgeted
    /// 16-round Broca babble warm-up (fast enough for real-time WASM boot with zero frame drops).
    pub fn new_grounded(seed: u64) -> Self {
        let mut kernel = Self::new_ungrounded(seed);
        kernel.ground_and_warmup(16);
        kernel
    }

    /// Ground Wernicke syntax transitions & Hippocampus CA3 on `PET_KOREAN_SYNTAX_CORPUS`,
    /// run `babble_rounds` of budgeted Dual-Reward Broca warm-up, and consolidate via brief sleep.
    pub fn ground_and_warmup(&mut self, babble_rounds: u32) {
        if !self.grounded {
            for &sent in PET_KOREAN_SYNTAX_CORPUS {
                self.cortex.lang.ingest_syntax_sentence(&mut self.cortex.cortex, sent);
                let words: Vec<&str> = sent.split_whitespace().collect();
                let plan = BrocaArea::plan_clauses_from_words(&words);
                let cue_coords: Vec<TorusCoord> = words
                    .iter()
                    .map(|w| TorusCoord::from_hash(LanguageChannel::token_hash(w)))
                    .collect();
                self.cortex.cortex.tick = self.cortex.cortex.tick.saturating_add(1);
                let tick = self.cortex.cortex.tick;
                self.cortex.hippocampus_ca3.encode_oneshot_with_cues(
                    &plan.combined_torus.dominant_coord(),
                    &cue_coords,
                    format!("[Syntax] {sent}"),
                    220,
                    true,
                    tick,
                );
            }
            self.grounded = true;
        }

        let rounds = babble_rounds.min(48);
        let plans: Vec<ClausePlan> = PET_BOOT_BABBLE_TARGETS
            .iter()
            .map(|s| {
                let words: Vec<&str> = s.split_whitespace().collect();
                BrocaArea::plan_clauses_from_words(&words)
            })
            .collect();

        for r in 0..rounds {
            let plan = &plans[(r as usize) % plans.len()];
            let rem = (rounds.saturating_sub(1).saturating_sub(r)) as i64;
            let den = rounds.saturating_sub(1).max(1) as i64;
            let babble_q8 = (12 + (180 * rem) / den) as i32;
            self.cortex.cortex.tick = self.cortex.cortex.tick.saturating_add(1);
            let tick = self.cortex.cortex.tick;
            let max_len = plan
                .target_complexity
                .clamp(BROCA_TARGET_LEN_MIN, BROCA_TARGET_LEN_MAX);
            let utt = self.cortex.broca.emit_clause_plan(
                plan,
                &self.cortex.lang,
                Some(&self.cortex.cortex.synapses),
                &mut self.cortex.rng,
                &mut self.cortex.cortex.trace,
                tick,
                babble_q8,
                max_len,
            );
            let _ = self.cortex.broca.self_listen_step_with_complexity(
                &plan.combined_torus,
                utt,
                &self.cortex.lang,
                &mut self.cortex.cortex,
                plan.target_complexity,
            );
        }

        self.cortex.sleep_consolidate(6);
        self.clamp_ch24();
    }

    /// Enforce strict Ch24 saturation ceilings on all pet drives, peer bonds, and Basal Ganglia weights.
    pub fn clamp_ch24(&mut self) {
        for d in &mut self.drives_q8 {
            *d = (*d).clamp(0, PET_DRIVE_MAX_Q8);
        }
        for g in &mut self.action_go_q8 {
            *g = (*g).clamp(0, PET_BG_WEIGHT_MAX_Q8);
        }
        for n in &mut self.action_nogo_q8 {
            *n = (*n).clamp(0, PET_BG_WEIGHT_MAX_Q8);
        }
        for pb in &mut self.peer_bonds {
            pb.bond_q8 = pb.bond_q8.clamp(0, PET_BOND_MAX_Q8);
        }
        self.cortex.broca.clamp_ch24();
        self.cortex.thalamus.clamp_ch24();
        self.cortex.basal_ganglia.clamp_ch24();
    }

    /// Verify all Ch24 stability bounds across pet state and embedded `GearCortex` v0.7.
    pub fn verify_ch24(&self) -> bool {
        self.drives_q8.iter().all(|&d| (0..=PET_DRIVE_MAX_Q8).contains(&d))
            && self
                .action_go_q8
                .iter()
                .all(|&g| (0..=PET_BG_WEIGHT_MAX_Q8).contains(&g))
            && self
                .action_nogo_q8
                .iter()
                .all(|&n| (0..=PET_BG_WEIGHT_MAX_Q8).contains(&n))
            && self
                .peer_bonds
                .iter()
                .all(|pb| (0..=PET_BOND_MAX_Q8).contains(&pb.bond_q8))
            && self.peer_bonds.len() <= PET_MAX_PEERS
            && self.cortex.broca.verify_ch24()
            && self.cortex.lang.verify_ch24()
            && self.cortex.thalamus.verify_ch24()
            && self.cortex.hippocampus_ca3.verify_ch24()
            && self.cortex.cerebellum.verify_ch24()
            && self.cortex.basal_ganglia.verify_ch24()
            && self.cortex.stats().all_ch24_stable
    }

    /// Read current Q8.8 social bond with a specific peer dog (`0..=256`).
    pub fn peer_bond_of(&self, peer_id_hash: u32) -> i32 {
        if peer_id_hash == 0 {
            return 0;
        }
        self.peer_bonds
            .iter()
            .find(|p| p.peer_id_hash == peer_id_hash)
            .map(|p| p.bond_q8)
            .unwrap_or(0)
    }

    /// Maximum Q8.8 social bond across all known peer dogs.
    pub fn max_peer_bond_q8(&self) -> i32 {
        self.peer_bonds
            .iter()
            .map(|p| p.bond_q8)
            .max()
            .unwrap_or(0)
    }

    /// Strengthen social bond with `peer_id_hash` and record a social memory in CA3 & L3 synapses.
    fn record_peer_bond_event(
        &mut self,
        peer_id_hash: u32,
        delta_q8: i32,
        kind: u8, // 0=sniff, 1=play, 2=rest
    ) -> i32 {
        if peer_id_hash == 0 {
            return 0;
        }
        let tick = self.cortex.cortex.tick;
        let idx = if let Some(pos) = self
            .peer_bonds
            .iter()
            .position(|p| p.peer_id_hash == peer_id_hash)
        {
            pos
        } else {
            if self.peer_bonds.len() >= PET_MAX_PEERS {
                if let Some((evict, _)) = self
                    .peer_bonds
                    .iter()
                    .enumerate()
                    .min_by_key(|(_, p)| (p.bond_q8, p.last_tick))
                {
                    self.peer_bonds.remove(evict);
                }
            }
            self.peer_bonds.push(PeerBondRecord {
                peer_id_hash,
                bond_q8: 0,
                sniff_count: 0,
                shared_play_count: 0,
                shared_rest_count: 0,
                last_tick: tick,
            });
            self.peer_bonds.len() - 1
        };

        let rec = &mut self.peer_bonds[idx];
        rec.bond_q8 = (rec.bond_q8 + delta_q8).clamp(0, PET_BOND_MAX_Q8);
        rec.last_tick = tick;
        match kind {
            0 => rec.sniff_count = rec.sniff_count.saturating_add(1),
            1 => rec.shared_play_count = rec.shared_play_count.saturating_add(1),
            _ => rec.shared_rest_count = rec.shared_rest_count.saturating_add(1),
        }
        let updated_bond = rec.bond_q8;

        // Reinforce L3 social synapse linking `peer_id_hash` -> `"친구"` concept cleanly.
        let peer_key = fnv1a_64(&peer_id_hash.to_le_bytes());
        let friend_key = LanguageChannel::token_hash("친구");
        self.cortex.cortex.synapses.update_weight(
            LayerId::L3Relation,
            peer_key,
            friend_key,
            [0i16; NUM_PRIMES],
            Gear16::from_raw((delta_q8 * 2).clamp(8, 96) as i16),
            true,
        );
        updated_bond
    }

    /// Advance one embodied cognitive arbitration tick:
    /// Thalamus sparse routing -> Drive dynamics -> Basal Ganglia Go/No-Go competition ->
    /// Hippocampus CA3 one-shot experience & Peer Bonding -> Optional emergent Broca utterance.
    pub fn step_pet_cognition(
        &mut self,
        sensors: &PetEnvSensors,
        allow_speak: bool,
    ) -> PetCognitionDecision {
        if !self.grounded {
            self.ground_and_warmup(12);
        }

        self.step_count = self.step_count.saturating_add(1);
        self.cortex.cortex.tick = self.cortex.cortex.tick.saturating_add(1);
        if self.speak_cooldown_ticks > 0 {
            self.speak_cooldown_ticks -= 1;
        }

        // 1. Update internal drives `[play, explore, social, rest]` purely via integer homeostasis.
        let ball_near_q8 = distance_closeness_q8(sensors.ball_dist_q8, 2560); // within 10m
        let prop_near_q8 = distance_closeness_q8(sensors.prop_dist_q8, 2048); // within 8m
        let water_near_q8 = if sensors.in_water {
            256
        } else {
            distance_closeness_q8(sensors.water_dist_q8, 2560)
        };
        let grass_near_q8 = if sensors.in_grass {
            256
        } else {
            distance_closeness_q8(sensors.grass_dist_q8, 2304)
        };
        let peer_present = sensors.peer_id_hash != 0 && sensors.peer_dist_q8 < 4096;
        let peer_near_q8 = if peer_present {
            distance_closeness_q8(sensors.peer_dist_q8, 3072) // within 12m
        } else {
            0
        };

        // Play drive rises gradually & on moving ball; drops after active play.
        self.drives_q8[0] = (self.drives_q8[0]
            + 5
            + (sensors.ball_speed_q8 / 32).min(24)
            - if sensors.ball_interaction || sensors.prop_interaction { 22 } else { 0 })
        .clamp(24, PET_DRIVE_MAX_Q8);

        // Explore drive rises with epistemic novelty; relaxes slightly in familiar spots.
        self.drives_q8[1] = (self.drives_q8[1]
            + 4
            + (sensors.novelty_q8 / 16)
            - if sensors.in_grass || sensors.in_water { 14 } else { 0 })
        .clamp(24, PET_DRIVE_MAX_Q8);

        // Social drive rises when a peer dog is present and scales up with accumulated bond!
        let existing_bond = self.peer_bond_of(sensors.peer_id_hash);
        self.drives_q8[2] = if peer_present {
            (self.drives_q8[2]
                + 6
                + (existing_bond / 16)
                + (peer_near_q8 / 24)
                - if sensors.peer_interaction { 14 } else { 0 })
            .clamp(32, PET_DRIVE_MAX_Q8)
        } else {
            (self.drives_q8[2] - 4).clamp(24, 160)
        };

        // Rest drive tracks sensory fatigue closely.
        self.drives_q8[3] = ((self.drives_q8[3] * 3 + sensors.fatigue_q8.clamp(0, 256)) / 4
            + if self.active_action == PetBehaviorAction::Rest { -16 } else { 3 })
        .clamp(0, PET_DRIVE_MAX_Q8);

        // 2. Thalamus O(N) sparse salience routing across the 6 cognitive channels.
        let mut ch_salience = [0i32; THALAMUS_CHANNELS];
        ch_salience[CognitiveChannel::LangWernicke.index()] =
            (sensors.user_talk_salience_q8.clamp(0, 256) + 48).min(256);
        // Math/Physics channels carry spatial/environmental affordance salience cleanly in pet mode.
        ch_salience[CognitiveChannel::Math.index()] =
            (ball_near_q8.max(prop_near_q8) + (sensors.ball_speed_q8 / 8)).clamp(0, 256);
        ch_salience[CognitiveChannel::Physics.index()] =
            (water_near_q8.max(grass_near_q8) + (sensors.novelty_q8 / 3)).clamp(0, 256);
        ch_salience[CognitiveChannel::Broca.index()] =
            if allow_speak && self.speak_cooldown_ticks == 0 {
                (96 + (sensors.user_talk_salience_q8 / 2)
                    + if sensors.ball_interaction || sensors.peer_interaction || sensors.in_water || sensors.in_grass {
                        96
                    } else {
                        0
                    })
                .clamp(0, 256)
            } else {
                32
            };
        ch_salience[CognitiveChannel::Hippocampus.index()] =
            (peer_near_q8 + (existing_bond / 2) + (sensors.novelty_q8 / 3)).clamp(0, 256);
        ch_salience[CognitiveChannel::L4Rollout.index()] =
            (self.drives_q8[0].max(self.drives_q8[1]).max(self.drives_q8[2])).clamp(0, 256);

        let sensor_sig = ((sensors.ball_dist_q8 as u64) << 16)
            ^ ((sensors.peer_id_hash as u64) << 32)
            ^ (sensors.prop_kind as u64)
            ^ ((sensors.in_water as u64) << 8)
            ^ ((sensors.in_grass as u64) << 9)
            ^ self.step_count;
        let sensor_coord = TorusCoord::from_hash(sensor_sig);
        let routing = self.cortex.thalamus.route_signal(
            &sensor_coord,
            ch_salience,
            sensors.novelty_q8.clamp(0, 256),
        );
        let top_salience = ch_salience[routing.primary_channel.index()];

        // 3. Basal Ganglia Go/No-Go competition across all 8 embodied actions (zero fixed script!).
        let mut scores = [0i32; PET_NUM_ACTIONS];
        for action in PetBehaviorAction::ALL {
            let idx = action.index();
            let base_bg = (self.action_go_q8[idx] - self.action_nogo_q8[idx]) / 2;
            let hysteresis = if action == self.active_action && self.action_ticks < 10 {
                44
            } else if action == self.active_action && self.action_ticks >= 22 {
                // Natural sensory satiation encourages fluid exploration across affordances!
                -64
            } else {
                0
            };
            let jitter = ((self.cortex.rng.next_u64() % 37) as i32) - 18;
            let affordance = match action {
                PetBehaviorAction::RoamExplore => {
                    self.drives_q8[1] + (sensors.novelty_q8 * 3) / 4
                }
                PetBehaviorAction::BallPlay => {
                    if sensors.ball_dist_q8 >= 4096 {
                        -256
                    } else {
                        self.drives_q8[0]
                            + (ball_near_q8 * 3) / 4
                            + (sensors.ball_speed_q8 / 3).min(120)
                            + if sensors.ball_interaction { 48 } else { 0 }
                    }
                }
                PetBehaviorAction::PropPlay => {
                    if sensors.prop_kind == 0 || sensors.prop_dist_q8 >= 4096 {
                        -256
                    } else {
                        (self.drives_q8[0] * 3) / 4
                            + (prop_near_q8 * 2) / 3
                            + if sensors.prop_kind == 2 && self.drives_q8[3] > 140 {
                                48
                            } else {
                                0
                            }
                    }
                }
                PetBehaviorAction::WaterPlay => {
                    if sensors.water_dist_q8 >= 4096 {
                        -256
                    } else {
                        (self.drives_q8[1] * 2) / 3
                            + (self.drives_q8[0] / 3)
                            + (water_near_q8 * 4) / 5
                            + if sensors.in_water { 56 } else { 0 }
                    }
                }
                PetBehaviorAction::GrassSniff => {
                    if sensors.grass_dist_q8 >= 4096 {
                        -256
                    } else {
                        (self.drives_q8[1] * 3) / 4
                            + (grass_near_q8 * 4) / 5
                            + (sensors.novelty_q8 / 3)
                            + if sensors.in_grass { 52 } else { 0 }
                    }
                }
                PetBehaviorAction::SocialBond => {
                    if !peer_present {
                        -320
                    } else {
                        self.drives_q8[2]
                            + (peer_near_q8 * 3) / 4
                            + (existing_bond * 3) / 4
                            + if sensors.peer_interaction { 44 } else { 0 }
                    }
                }
                PetBehaviorAction::Rest => {
                    (self.drives_q8[3] * 5) / 4
                        + if sensors.fatigue_q8 >= 176 { 96 } else { -48 }
                }
                PetBehaviorAction::BrocaSpeak => {
                    if allow_speak && self.speak_cooldown_ticks == 0 && sensors.user_talk_salience_q8 >= 120 {
                        160 + (sensors.user_talk_salience_q8 / 2)
                    } else {
                        -120
                    }
                }
            };
            scores[idx] = base_bg + affordance + hysteresis + jitter;
        }

        let mut selected = PetBehaviorAction::RoamExplore;
        let mut best_score = i32::MIN;
        for action in PetBehaviorAction::ALL {
            let sc = scores[action.index()];
            if sc > best_score {
                best_score = sc;
                selected = action;
            }
        }

        let action_changed = selected != self.active_action;
        if action_changed {
            self.active_action = selected;
            self.action_ticks = 0;
        } else {
            self.action_ticks = self.action_ticks.saturating_add(1);
        }

        // 4. Hippocampus CA3 one-shot experience encoding, per-peer social bonding & PAM reward!
        let mut pam_q8 = 0i32;
        let ppl1_q8 = 0i32;
        let mut experience_cue: Option<&'static str> = None;
        let mut colloquial_cues: Option<&'static [&'static str]> = None;

        // Per-peer social bonding update whenever near or interacting with a peer dog.
        let mut peer_bond_q8 = existing_bond;
        if peer_present && (sensors.peer_interaction || sensors.peer_dist_q8 <= 640) {
            let social_kind = if sensors.peer_activity == PetBehaviorAction::Rest.code()
                || selected == PetBehaviorAction::Rest
            {
                2
            } else if sensors.peer_activity == PetBehaviorAction::BallPlay.code()
                || selected == PetBehaviorAction::BallPlay
                || selected == PetBehaviorAction::SocialBond
            {
                1
            } else {
                0
            };
            let bond_gain = if sensors.peer_interaction { 14 } else { 6 };
            peer_bond_q8 = self.record_peer_bond_event(sensors.peer_id_hash, bond_gain, social_kind);
            pam_q8 = pam_q8.max(176);
            colloquial_cues = Some(match social_kind {
                2 => &["친구", "같이", "쉬"],
                1 if sensors.ball_dist_q8 <= 1024 => &["친구", "공", "같이"],
                1 => &["친구", "같이", "놀자"],
                _ => &["친구", "냄새", "기분"],
            });
            if !self.colloquial_base {
                experience_cue = Some(match social_kind {
                    2 => "친구 강아지 와 나란히 쉬어서 포근하다",
                    1 if sensors.ball_dist_q8 <= 1024 => "친구 와 공 을 같이 쫓아갔다",
                    1 if peer_bond_q8 >= 128 => "친해진 강아지 를 반갑게 따라갔다",
                    1 => "친구 강아지 와 같이 뛰어서 즐겁다",
                    _ => "친구 와 냄새 를 맡으며 인사 했다",
                });
            }
        }

        if sensors.ball_interaction || (selected == PetBehaviorAction::BallPlay && sensors.ball_dist_q8 <= 512) {
            pam_q8 = pam_q8.max(196);
            colloquial_cues = Some(&["공", "같이", "놀자"]);
            if !self.colloquial_base {
                experience_cue = Some(if sensors.ball_speed_q8 >= 192 {
                    "공 이 데굴 굴러가서 바로 쫓아갔다"
                } else {
                    "공 을 굴려서 정말 즐겁다"
                });
            }
        } else if sensors.prop_interaction || (selected == PetBehaviorAction::PropPlay && sensors.prop_dist_q8 <= 512) {
            pam_q8 = pam_q8.max(168);
            colloquial_cues = Some(match sensors.prop_kind {
                1 => &["나뭇가지", "같이", "놀자"],
                2 => &["방석", "쉬"],
                _ => &["통나무", "산책", "기분"],
            });
            if !self.colloquial_base {
                experience_cue = Some(match sensors.prop_kind {
                    1 => "나뭇가지 를 물고 신나게 뛰었다",
                    2 => "방석 위 에서 포근하게 쉬었다",
                    _ => "통나무 주변 을 빙글 돌며 놀았다",
                });
            }
        } else if sensors.in_water {
            pam_q8 = pam_q8.max(184);
            colloquial_cues = Some(&["물", "시원", "기분"]);
            if !self.colloquial_base {
                experience_cue = Some(if self.step_count.is_multiple_of(2) {
                    "물가 가 시원해서 첨벙 첨벙 놀았다"
                } else {
                    "얕은 물 에서 발 을 첨벙 거렸다"
                });
            }
        } else if sensors.in_grass {
            pam_q8 = pam_q8.max(172);
            colloquial_cues = Some(&["풀", "냄새", "산책"]);
            if !self.colloquial_base {
                experience_cue = Some(if self.step_count.is_multiple_of(2) {
                    "풀숲 에서 풀 냄새 를 킁킁 맡았다"
                } else {
                    "잔디 위 에서 데굴 데굴 뒹굴었다"
                });
            }
        } else if action_changed && selected == PetBehaviorAction::RoamExplore && sensors.novelty_q8 >= 128 {
            pam_q8 = pam_q8.max(128);
            colloquial_cues = Some(&["산책", "기분"]);
            if !self.colloquial_base {
                experience_cue = Some("새로운 길 을 천천히 산책 했다");
            }
        } else if selected == PetBehaviorAction::Rest && self.action_ticks == 2 {
            // Offline rest consolidation: replay CA3 episodes into Cerebellum intuitive habits!
            self.cortex.sleep_consolidate(4);
            pam_q8 = pam_q8.max(136);
            colloquial_cues = Some(&["방석", "쉬"]);
            if !self.colloquial_base {
                experience_cue = Some("방석 위 에서 포근하게 쉬었다");
            }
        }

        if let Some(exp_text) = experience_cue {
            let words: Vec<&str> = exp_text.split_whitespace().collect();
            let plan = BrocaArea::plan_clauses_from_words(&words);
            let cue_coords: Vec<TorusCoord> = words
                .iter()
                .map(|w| TorusCoord::from_hash(LanguageChannel::token_hash(w)))
                .collect();
            let tick = self.cortex.cortex.tick;
            self.cortex.hippocampus_ca3.encode_oneshot_with_cues(
                &plan.combined_torus.dominant_coord(),
                &cue_coords,
                format!("[Syntax] {exp_text}"),
                (pam_q8 + 32).clamp(96, 256),
                true,
                tick,
            );
            self.total_experiences = self.total_experiences.saturating_add(1);
        } else if let Some(cues) = colloquial_cues {
            let cue_coords: Vec<TorusCoord> = cues
                .iter()
                .map(|w| TorusCoord::from_hash(LanguageChannel::token_hash(w)))
                .collect();
            let plan = self.build_colloquial_env_plan(cues);
            let tick = self.cortex.cortex.tick;
            self.cortex.hippocampus_ca3.encode_oneshot_with_cues(
                &plan.combined_torus.dominant_coord(),
                &cue_coords,
                format!("[Env] {}", cues.join(" ")),
                (pam_q8 + 24).clamp(96, 240),
                true,
                tick,
            );
            self.total_experiences = self.total_experiences.saturating_add(1);
        }

        // Update Basal Ganglia Go weights & Thalamus channel gains via local PAM.
        if pam_q8 > 0 {
            let s_idx = selected.index();
            self.action_go_q8[s_idx] =
                (self.action_go_q8[s_idx] + (pam_q8 / 16)).clamp(0, PET_BG_WEIGHT_MAX_Q8);
            self.cortex.thalamus.update_gain_from_feedback(
                routing.primary_channel.index(),
                pam_q8,
                ppl1_q8,
            );
            self.cortex.basal_ganglia.reinforce_decision(
                0,
                CognitiveStrategy::DeepL4Rollout,
                pam_q8,
                ppl1_q8,
            );
        }

        // Determine emergent social sub-behavior based on peer bond depth & peer activity.
        let social_sub_mode = if selected == PetBehaviorAction::SocialBond && peer_present {
            if sensors.peer_activity == PetBehaviorAction::Rest.code() && peer_bond_q8 >= 64 {
                "co_rest"
            } else if sensors.ball_dist_q8 <= 1536 && peer_bond_q8 >= 64 {
                "co_play"
            } else if peer_bond_q8 >= 96 {
                "follow"
            } else {
                "sniff"
            }
        } else {
            "none"
        };

        // 5. Emergent Broca utterance on salient experiences / BrocaSpeak (ZERO canned array!).
        let mut broca_utterance: Option<String> = None;
        let mut broca_fidelity_q8 = self.last_broca_fidelity_q8;
        let mut broca_fluency_q8 = self.last_broca_fluency_q8;
        let mut broca_repaired = false;

        let should_speak = allow_speak
            && self.speak_cooldown_ticks == 0
            && (selected == PetBehaviorAction::BrocaSpeak
                || ((experience_cue.is_some() || colloquial_cues.is_some())
                    && (action_changed || pam_q8 >= 176)));

        if should_speak {
            let plan = if self.colloquial_base {
                let default_cues: &[&str] = match selected {
                    PetBehaviorAction::BallPlay => &["공", "같이", "놀자"],
                    PetBehaviorAction::PropPlay => &["나뭇가지", "같이", "놀자"],
                    PetBehaviorAction::WaterPlay => &["물", "시원", "기분"],
                    PetBehaviorAction::GrassSniff => &["풀", "냄새", "산책"],
                    PetBehaviorAction::SocialBond => &["친구", "같이", "놀자"],
                    PetBehaviorAction::Rest => &["방석", "쉬"],
                    _ => &["산책", "기분"],
                };
                self.build_colloquial_env_plan(colloquial_cues.unwrap_or(default_cues))
            } else {
                let thought_seed = experience_cue.unwrap_or(match selected {
                    PetBehaviorAction::BallPlay => "공 을 굴려서 정말 즐겁다",
                    PetBehaviorAction::PropPlay => "나뭇가지 를 물고 신나게 뛰었다",
                    PetBehaviorAction::WaterPlay => "물가 가 시원해서 첨벙 첨벙 놀았다",
                    PetBehaviorAction::GrassSniff => "풀숲 에서 풀 냄새 를 킁킁 맡았다",
                    PetBehaviorAction::SocialBond => "친구 강아지 와 같이 뛰어서 즐겁다",
                    PetBehaviorAction::Rest => "방석 위 에서 포근하게 쉬었다",
                    _ => "새로운 길 을 천천히 산책 했다",
                });
                let words: Vec<&str> = thought_seed.split_whitespace().collect();
                BrocaArea::plan_clauses_from_words_for_lang(&words, &self.cortex.lang, LangTag::Ko)
            };
            let (utt_text, fid, flu, repaired, sl_pam, sl_ppl1) = self.emit_thought_via_broca(&plan);
            if !utt_text.is_empty() {
                broca_utterance = Some(utt_text.clone());
                broca_fidelity_q8 = fid;
                broca_fluency_q8 = flu;
                broca_repaired = repaired;
                self.last_broca_utterance = utt_text;
                self.last_broca_fidelity_q8 = fid;
                self.last_broca_fluency_q8 = flu;
                self.last_broca_repaired = repaired;
                self.total_broca_emissions = self.total_broca_emissions.saturating_add(1);
                self.speak_cooldown_ticks = 14;
                pam_q8 = pam_q8.max(sl_pam);
                self.cortex.thalamus.update_gain_from_feedback(
                    CognitiveChannel::Broca.index(),
                    sl_pam,
                    sl_ppl1,
                );
            }
        }

        self.clamp_ch24();
        let all_ch24_stable = self.verify_ch24();

        PetCognitionDecision {
            action: selected,
            action_code: selected.code(),
            action_label: selected.label_ko().to_string(),
            thalamus_primary: routing.primary_channel.label().to_string(),
            salience_q8: top_salience,
            drives_q8: self.drives_q8,
            peer_bond_q8,
            social_sub_mode: social_sub_mode.to_string(),
            pam_q8,
            ppl1_q8,
            broca_utterance,
            broca_fidelity_q8,
            broca_fluency_q8,
            broca_repaired,
            ca3_engrams: self.cortex.hippocampus_ca3.engrams.len(),
            cerebellum_macros: self.cortex.cerebellum.macros.len(),
            broca_synapses: self.cortex.broca.motor_syntax_synapses.len(),
            all_ch24_stable,
        }
    }

    /// Emit a 1D Korean utterance purely via 2-tier `BrocaArea::emit_clause_plan` + Dual-Reward
    /// `self_listen_step` + 1x automatic Self-Repair if below fluency/fidelity thresholds.
    fn emit_thought_via_broca(&mut self, plan: &ClausePlan) -> (String, i32, i32, bool, i32, i32) {
        let max_len = plan
            .target_complexity
            .clamp(BROCA_TARGET_LEN_MIN, BROCA_TARGET_LEN_MAX);
        self.cortex.cortex.tick = self.cortex.cortex.tick.saturating_add(1);
        let tick1 = self.cortex.cortex.tick;
        let draft1 = self.cortex.broca.emit_clause_plan(
            plan,
            &self.cortex.lang,
            Some(&self.cortex.cortex.synapses),
            &mut self.cortex.rng,
            &mut self.cortex.cortex.trace,
            tick1,
            10,
            max_len,
        );
        let sl1 = self.cortex.broca.self_listen_step_with_complexity(
            &plan.combined_torus,
            draft1,
            &self.cortex.lang,
            &mut self.cortex.cortex,
            plan.target_complexity,
        );

        let needs_repair = !sl1.passed
            || sl1.fluency_q8 < BROCA_SELF_REPAIR_FLUENCY_Q8
            || sl1.fidelity_q8 < BROCA_SELF_REPAIR_FIDELITY_Q8
            || (!plan.anchors.is_empty() && sl1.anchor_coverage_q8 < BROCA_SELF_REPAIR_ANCHOR_Q8);

        let (final_sl, repaired) = if needs_repair {
            self.cortex.broca.total_self_repairs =
                self.cortex.broca.total_self_repairs.saturating_add(1);
            self.cortex.cortex.tick = self.cortex.cortex.tick.saturating_add(1);
            let tick2 = self.cortex.cortex.tick;
            let draft2 = self.cortex.broca.emit_clause_plan(
                plan,
                &self.cortex.lang,
                Some(&self.cortex.cortex.synapses),
                &mut self.cortex.rng,
                &mut self.cortex.cortex.trace,
                tick2,
                4,
                max_len,
            );
            let sl2 = self.cortex.broca.self_listen_step_with_complexity(
                &plan.combined_torus,
                draft2,
                &self.cortex.lang,
                &mut self.cortex.cortex,
                plan.target_complexity,
            );
            if sl2.net_reward_q8 >= sl1.net_reward_q8 {
                (sl2, true)
            } else {
                (sl1, true)
            }
        } else {
            (sl1, false)
        };

        let bg_idx = CognitiveStrategy::BrocaSpeak.index();
        self.cortex.basal_ganglia.strategy_counts[bg_idx] =
            self.cortex.basal_ganglia.strategy_counts[bg_idx].saturating_add(1);

        (
            final_sl.utterance.text,
            final_sl.fidelity_q8,
            final_sl.fluency_q8,
            repaired,
            final_sl.pam_q8,
            final_sl.ppl1_q8,
        )
    }

    /// Conversational `/talk` closed loop for user chat from the island pet panel:
    /// runs `GearCortex::talk(user_input)` grounded on the pet's live experiences,
    /// reflects the conversation into Hippocampus CA3 & Broca synapses in real time,
    /// and returns the emergent Korean response + telemetry.
    pub fn talk_to_pet(
        &mut self,
        user_input: &str,
        sensors: Option<&PetEnvSensors>,
    ) -> PetTalkOutcome {
        if !self.grounded {
            self.ground_and_warmup(16);
        }
        let report = self.cortex.talk(user_input);
        self.last_broca_utterance = report.utterance.clone();
        self.last_broca_fidelity_q8 = report.fidelity_q8;
        self.last_broca_fluency_q8 = report.fluency_q8;
        self.last_broca_repaired = report.self_repaired;
        self.total_broca_emissions = self.total_broca_emissions.saturating_add(1);
        self.total_experiences = self.total_experiences.saturating_add(1);

        // Reflect user interaction into Basal Ganglia BrocaSpeak Go weight & Hippocampus CA3.
        if report.pam_q8 > 0 {
            let b_idx = PetBehaviorAction::BrocaSpeak.index();
            self.action_go_q8[b_idx] =
                (self.action_go_q8[b_idx] + (report.pam_q8 / 16)).clamp(0, PET_BG_WEIGHT_MAX_Q8);
        }
        self.clamp_ch24();

        let peer_bond_q8 = sensors
            .map(|s| self.peer_bond_of(s.peer_id_hash))
            .unwrap_or_else(|| self.max_peer_bond_q8());

        PetTalkOutcome {
            utterance: report.utterance,
            initial_utterance: report.initial_utterance,
            fidelity_q8: report.fidelity_q8,
            fluency_q8: report.fluency_q8,
            net_reward_q8: report.net_reward_q8,
            self_repaired: report.self_repaired,
            passed: report.passed,
            clauses_planned: report.clauses_planned,
            active_action: self.active_action,
            action_label: self.active_action.label_ko().to_string(),
            peer_bond_q8,
            ca3_engrams: self.cortex.hippocampus_ca3.engrams.len(),
            broca_synapses: self.cortex.broca.motor_syntax_synapses.len(),
            all_ch24_stable: self.verify_ch24() && report.all_ch24_stable,
        }
    }

    /// Compact live telemetry summary for UI rendering.
    pub fn summary(&self) -> PetCortexSummary {
        PetCortexSummary {
            active_action: self.active_action.code(),
            action_label: self.active_action.label_ko().to_string(),
            drives_q8: self.drives_q8,
            max_peer_bond_q8: self.max_peer_bond_q8(),
            peer_count: self.peer_bonds.len(),
            ca3_engrams: self.cortex.hippocampus_ca3.engrams.len(),
            cerebellum_macros: self.cortex.cerebellum.macros.len(),
            broca_synapses: self.cortex.broca.motor_syntax_synapses.len(),
            broca_consolidated: self.cortex.broca.consolidated_count(),
            last_utterance: self.last_broca_utterance.clone(),
            last_fidelity_q8: self.last_broca_fidelity_q8,
            last_fluency_q8: self.last_broca_fluency_q8,
            total_experiences: self.total_experiences,
            total_broca_emissions: self.total_broca_emissions,
            all_ch24_stable: self.verify_ch24(),
        }
    }
}

/// Pure-integer linear proximity conversion: returns `256` at `dist == 0`, `0` at `dist >= max_dist_q8`.
#[inline]
fn distance_closeness_q8(dist_q8: i32, max_dist_q8: i32) -> i32 {
    if dist_q8 <= 0 {
        return 256;
    }
    if dist_q8 >= max_dist_q8 || max_dist_q8 <= 0 {
        return 0;
    }
    (((max_dist_q8 - dist_q8) as i64 * 256) / (max_dist_q8 as i64)) as i32
}
