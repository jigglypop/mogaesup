//! Pets: one dog per member, on their island. The dog's brain runs in its owner's page (frontend/src/pets); the server
//! keeps what the page saves (the trained readout as `pet-brain-v1` bytes, the drives and the training counts) and
//! checks it, and keeps the breeds members adopt from. Visitors see the pet where the owner's page relays it over the
//! island's game socket (`games`, `{"type":"Pet"}`), and resting at its home otherwise.
//!
//! - `GET /api/pets/breeds`: the published breeds, `{breeds: [breed]}` in their order.
//! - `GET /api/homes/{username}/pet`: the island's pet for whoever may view the island, `{pet: {id, name, breed,
//!   breedInfo, home} | null}`.
//! - `GET /api/pets/me`: the member's own pet with what its page needs to run it, `{pet: {…, seed, graphId, model,
//!   brain, drives, stats, revision, createdAt, updatedAt} | null}`.
//! - `POST /api/pets/me` adopts one (201), `PATCH /api/pets/me` renames it or moves its home, `PUT /api/pets/me/brain`
//!   saves its brain, drives and stats against the revision the page has, `DELETE /api/pets/me` lets it go (204).
//! - `/api/pets/admin/breeds` for the catalog's editors: every breed with its status, a breed's name, order, height and
//!   status, and a breed whose model the app ships (`/gltf/pets/*.glb`).
//!
//! Every change names the account the page was loaded for (`expectedOwnerId`) and may name the pet it has (`petId`), so
//! a page left open for another account or another pet never changes this one.

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, patch, put},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sqlx::{Row, postgres::PgRow};
use unicode_properties::{GeneralCategory, UnicodeGeneralCategory};
use uuid::Uuid;

use crate::{
    AppState,
    auth::{current_user, optional_user, require},
    catalog,
    error::{ApiError, ApiResult, bad, conflict, not_found},
    homes::visible_home,
    openai,
    rebac::CATALOG_EDITOR,
    security::{client_address, plain_text, rate_limit},
};

/// The brain format the server checks (frontend/src/pets/brain/codec.ts): little-endian, `MGPB`, version 1, senses,
/// actions and features as u16, the circuit's id hashed, the choice RNG's state and the learning updates as u32, then
/// the readout as f32, action-major.
pub const BRAIN_MODEL: &str = "pet-brain-v1";
/// The circuit every pet's brain reads (frontend/src/pets/brain/malecns-dna02-128.json).
pub const GRAPH_ID: &str = "malecns-v1.0-dna02-neighborhood-128";
const BRAIN_MAGIC: &[u8; 4] = b"MGPB";
const BRAIN_VERSION: u16 = 1;
const SENSES: u16 = 20;
const ACTIONS: u16 = 10;
/// A bias and one per neuron of the circuit.
const FEATURES: u16 = 129;
const BRAIN_HEADER: usize = 24;
/// 5,184 bytes.
pub const BRAIN_BYTES: usize = BRAIN_HEADER + 4 * ACTIONS as usize * FEATURES as usize;
/// As standard base64: 6,912 characters, no padding.
const BRAIN_BASE64: usize = BRAIN_BYTES.div_ceil(3) * 4;
/// The bound the brain keeps its readout weights within.
const WEIGHT_LIMIT: f32 = 12.0;
const GRAPH_HASH: u32 = fnv1a(GRAPH_ID.as_bytes());

/// The drives a page saves, each 0..1 (frontend/src/pets/drives.ts).
const DRIVES: [&str; 4] = ["energy", "satiety", "mood", "bond"];
/// The commands a pet is trained on, and what is counted of each.
const COMMANDS: [&str; 7] = ["come", "sit", "down", "stay", "fetch", "speak", "jump"];
const COMMAND_COUNTS: [&str; 5] = ["given", "treats", "praises", "scolds", "mastery"];
/// Training counts kept for the whole pet: feedback totals and the day's bond (for its daily cap).
const TOTALS: [&str; 6] = ["treats", "praises", "pats", "scolds", "bondDay", "bondGainedMilli"];
const MAX_COUNT: u64 = 1_000_000;
const MAX_STATS_BYTES: usize = 4096;

const MAX_NAME: usize = 12;
/// How far from the island's centre a pet's home may be, on each axis (as the game socket takes its frames).
const MAX_HOME: f64 = 200.0;
const SAVES_PER_WINDOW: u32 = 30;
const ADOPTIONS_PER_WINDOW: u32 = 10;
const VIEWS_PER_ADDRESS: u32 = 600;
const VIEWS_PER_MEMBER: u32 = 600;
const MAX_LABEL: usize = 40;
const MAX_CLIPS: usize = 32;
const STATUSES: [&str; 3] = ["draft", "published", "retired"];

const OWNER_CHANGED: ApiError = conflict("owner_changed", "계정이 바뀌어 저장을 중단했어요.");
const PET_EXISTS: ApiError = conflict("pet_exists", "이미 함께 지내는 펫이 있어요.");
const PET_NOT_FOUND: ApiError = not_found("pet_not_found", "함께 지내는 펫이 없어요.");
const PET_CHANGED: ApiError = conflict("pet_changed", "다른 곳에서 펫이 바뀌었어요. 다시 불러와 주세요.");
const BREED_UNAVAILABLE: ApiError = bad("breed_unavailable", "고를 수 없는 품종이에요.");
const INVALID_NAME: ApiError = bad("invalid_pet_name", "이름은 1~12자로, 보이는 글자로 입력해 주세요.");
const INVALID_HOME: ApiError = bad("invalid_home", "펫의 집 자리를 확인해 주세요.");
const INVALID_BRAIN: ApiError = bad("invalid_brain", "저장할 수 없는 펫 학습 기록이에요.");
const INVALID_DRIVES: ApiError = bad("invalid_drives", "저장할 수 없는 펫 상태예요.");
const INVALID_STATS: ApiError = bad("invalid_stats", "저장할 수 없는 훈련 기록이에요.");
const SAVES_BUSY: ApiError =
    ApiError::new(StatusCode::TOO_MANY_REQUESTS, "pet_saves_busy", "저장이 너무 잦아요. 잠시 뒤에 다시 저장해 주세요.");
const BREED_NOT_FOUND: ApiError = not_found("breed_not_found", "없는 품종이에요.");
const BREED_EXISTS: ApiError = conflict("breed_exists", "이미 있는 품종이에요.");
const INVALID_MODEL: ApiError = bad("invalid_model_url", "앱에 든 펫 모델(/gltf/pets/*.glb)만 등록할 수 있어요.");
const INVALID_PICTURE: ApiError =
    bad("invalid_thumbnail_url", "앱에 든 펫 그림(/gltf/pets/*.webp, *.png)만 쓸 수 있어요.");
const INVALID_HEIGHT: ApiError = bad("invalid_height", "키는 0.1~3 m로 입력해 주세요.");
const INVALID_CLIPS: ApiError = bad("invalid_clips", "애니메이션 이름을 확인해 주세요.");
const INVALID_SPECIES: ApiError = bad("invalid_species", "강아지, 고양이, 새 가운데 하나여야 해요.");
const INVALID_BROCA: ApiError = bad("invalid_broca", "브로카 번역 요청 수치를 확인해 주세요.");
const BROCA_UNAVAILABLE: ApiError =
    ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "broca_unavailable", "지금은 브로카 번역기를 사용할 수 없어요.");

const BROCA_PER_WINDOW: u32 = 60;
const BROCA_SPECIES: [&str; 6] = ["dog", "cat", "rabbit", "fox", "bird", "fish"];
const BROCA_SLOTS: [&str; 4] = ["Owner", "Toy", "Food", "Door"];
const BROCA_AFFECTIONS: [&str; 6] = ["", "none", "nudge", "belly_up", "cuddle", "gift_bring"];
const BROCA_OWNER_STATES: [&str; 4] = ["", "playful", "calm", "away"];
const BROCA_CONFLICTS: [&str; 6] =
    ["", "sleepy_and_hungry", "play_vs_hungry", "urgent_bladder_play", "tired_of_touch", "want_owner_but_wary"];
const BROCA_ABOUT_ITSELF: [&str; 7] = ["인공지능", "언어 모델", "언어모델", "AI", "GPT", "OpenAI", "챗봇"];
const BROCA_STAGE5_FORBIDDEN: [&str; 12] = [
    "하시는군요",
    "이해합니다",
    "도움이 필요하시면",
    "무엇을 도와드릴까요",
    "bond_depth",
    "prediction_error",
    "skepticism",
    "x_hab",
    "hunger",
    "ppl1",
    "rpe",
    "sNPF",
];

const BROCA_SYSTEM_BASE: &str = "\
너는 커넥톰 기반 반려동물의 브로카 영역(언어 번역기)이다.\n\
- 성격이나 감정을 임의로 연기하거나 지어내지 말고, 반드시 전달된 시냅스 수치만 근거로 번역하라.\n\
- 수치 해석 규칙:\n\
  * isSleeping이 true면 잠들었거나 졸린 상태만 표현한다.\n\
  * x_hab이 0.40 미만이면 반복 자극에 지치거나 귀찮아한다.\n\
  * ppl1이 0.15 이상이거나 valence가 -0.15 미만이면 경계하거나 위축된다.\n\
  * hunger가 0.65 이상이면 배고픔을, bladder가 0.65 이상이면 배변/산책 급함을 표현한다.\n\
  * recruitmentActive가 true면 목표물(밥그릇/문)로 주인을 직접 이끌며 요청한다.\n\
  * bondDepth가 높고 affectionBehavior(belly_up/cuddle/nudge/gift_bring)가 활성이면 친밀한 애교를 표현한다.\n\
  * anticipatedSlot이 있으면 곧 일어날 행동을 먼저 눈치채고 기대하는 반응을 반영한다.\n\
  * lastDream이 비어 있지 않으면 방금 자다 깨어난 상태이므로 그 꿈 얘기를 자연스럽게 꺼낸다.\n\
  * expectationBroken이 true이거나 skepticism이 0.50을 넘으면 \"아까 줄 것처럼 굴더니!\"처럼 기대가 깨진 의심과 투정을 드러낸다.\n\
  * peerName이 있으면 함께 있는 동료 펫을 자연스럽게 언급할 수 있다.\n\
  * driveConflict가 비어 있지 않으면 두 욕구가 부딪혀 투정하거나 망설이는 마음을 그대로 드러낸다(예: sleepy_and_hungry=졸린데 배고픔, play_vs_hungry=놀고 싶은데 배고픔, tired_of_touch=좋아하지만 만지는 건 피곤함, want_owner_but_wary=다가가고 싶지만 경계됨).\n\
  * valence가 높고 isOwner가 true면 반갑고 친밀하게, isOwner가 false면 speakerLabel을 낯선 상대로 대하듯 말한다.\n\
  * matchedSlot과 heardWord가 있으면 그 학습된 단어를 알아들은 반응을 반영한다.\n\
- 마크다운, 따옴표, 이모지, 설명, AI/모델 언급 없이 말풍선에 띄울 텍스트만 출력하라.\n";

fn broca_system_prompt(stage: u8) -> String {
    let stage_rule = match stage {
        0 => {
            "출력 제약(Stage 0 - 옹알이): 완성된 문장을 절대 쓰지 마라. 종별 울음소리(예: 멍, 야옹, 짹짹, 뻐끔)와 1~2음절 옹알이(예: 응, 어?, 음, 킁)만 12자 이내로 출력하라."
        }
        1 => {
            "출력 제약(Stage 1 - 2어문): 완성 문장과 조사(은/는/이/가/을/를/에/도)를 모두 생략하라. learnedVocab 단어와 핵심 욕구 단어 2~3개만 띄어쓰기로 조합해(예: 맘마 배고파, 공 놀자, 주인 좋아) 20자 이내로 출력하라."
        }
        2 => {
            "출력 제약(Stage 2 - 단문): 전달된 시냅스 상태와 driveConflict에 근거한 자연스러운 1인칭 한국어 단문 1문장(38자 이내)만 출력하라."
        }
        3 => {
            "출력 제약(Stage 3 - 3세급 에피소드 맥락 대화): ownerUtterance와 직전 dialogueHistory(최대 3턴)에 자연스럽게 대답하되, recentEpisodes(누가 무엇을 했는지 기억), driveConflict(욕구 갈등 투정), styleTokens(주인에게 물든 말투/단어)를 녹여 3살 아이 같은 1인칭 한국어 1~2문장(90자 이내)으로 말하라. curiosity가 0.55 이상이면 상대에게 짧은 호기심 질문(예: 또 놀아줄 거야?, 어디 가?, 그건 뭐야?)을 덧붙일 수 있다."
        }
        4 => {
            "출력 제약(Stage 4 - 장기 기억·예측·애교·메타인지 대화): 기상 직후 lastDream이 있으면 꿈 얘기를 반갑게 꺼내라. expectationBroken이 true이면 \"아까 간식 줄 것처럼 굴더니!\"처럼 기대가 어긋난 의심/투정을 표현하라. bondDepth가 높고 affectionBehavior(belly_up=배 보이기, cuddle=옆구리 밀착, nudge=애교 부비기, gift_bring=장난감 선물)가 활성이면 애교 섞인 친밀한 어조로 말하라. recruitmentActive가 true면 주인을 직접 이끌며 요청하라(예: \"밥그릇 비었어, 이리 와봐!\"). anticipatedSlot, semanticFacts, peerName, personalityDrift, ownerState, dialogueHistory, recentEpisodes, styleTokens를 반영해 1인칭 한국어 1~2문장(110자 이내)으로 답하라."
        }
        _ => {
            "출력 지침(Stage 5 - 인간 수준 대화 유창함 · 언어 제약 완전 해제):\n\
1) 수치 은닉 원칙: hunger, bond_depth, skepticism, prediction_error, x_hab, pam, ppl1, rpe, sNPF, dFB 같은 내부 변수명이나 숫자·퍼센트를 절대 직접 입 밖에 내지 마라. 오직 말투, 감정선, 행간, 농담, 망설임, 호흡으로만 자연스럽게 드러내라.\n\
2) AI 상투어 전면 금지: \"~하시는군요\", \"이해합니다\", \"도움이 필요하시면\", \"무엇을 도와드릴까요\", \"말씀해 주세요\" 같은 비서형/AI형 말투를 절대 쓰지 말고, 오래 함께 지낸 친한 사람·반려존재의 자연스러운 한국어 구어체로 말하라.\n\
3) 리듬 & 티키타카: 유저의 직전 발화(ownerUtterance), 최근 dialogueHistory(최대 12턴) 및 이전 대화 요약(conversationSummary)의 주제·약속·감정선을 자연스럽게 이어받고, 상황에 따라 1~3문장으로 호흡을 조절하라. 대화가 끊기지 않게 필요 시 가벼운 되묻기나 자기 경험(lastDream, causalEdges, recentEpisodes)을 슬쩍 섞어라.\n\
4) 시냅스 정합성 엄수: 말은 인간처럼 유창하되 기분·태도·기억은 반드시 전달된 커넥톰 상태와 일치해야 한다(x_hab이 낮으면 귀찮거나 지친 티를 내고, ppl1이 높으면 경계하며, bondDepth가 높으면 편하게 장난치고, expectationBroken이면 은근히 서운하거나 의심하는 투로 반응하라)."
        }
    };
    format!("{BROCA_SYSTEM_BASE}{stage_rule}")
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/pets/breeds", get(breeds))
        .route("/api/pets/me", get(mine).post(adopt).patch(update).delete(release))
        .route("/api/pets/me/brain", put(save_brain))
        // `POST /api/pets/broca` (`broca_translate`) is not routed: it spends the reading model for whoever calls it,
        // signed in or not, and nothing counts those calls by the month as the readings are counted. No page calls
        // it (`useRemoteLlm` is never set); pets speak from the words kept in the page.
        .route("/api/pets/admin/breeds", get(admin_breeds).post(add_breed))
        .route("/api/pets/admin/breeds/{id}", patch(change_breed))
        .route("/api/homes/{username}/pet", get(island_pet))
}

/// FNV-1a 32 of `bytes`: how a brain names the circuit it was trained on.
const fn fnv1a(bytes: &[u8]) -> u32 {
    let mut hash: u32 = 0x811c_9dc5;
    let mut at = 0;
    while at < bytes.len() {
        hash = (hash ^ bytes[at] as u32).wrapping_mul(0x0100_0193);
        at += 1;
    }
    hash
}

/// A `real` column as JSON: the shortest decimal that reads back as it (0.55, not 0.550000011920929).
fn short(value: f32) -> f64 {
    value.to_string().parse().unwrap_or_default()
}

// ---- Checks

/// A saved brain: `pet-brain-v1` of the pets' shape and circuit, every readout weight finite and within
/// [`WEIGHT_LIMIT`].
fn brain(text: &str) -> ApiResult<Vec<u8>> {
    if text.len() != BRAIN_BASE64 {
        return Err(INVALID_BRAIN);
    }
    let bytes = STANDARD.decode(text).map_err(|_| INVALID_BRAIN)?;
    if brain_fits(&bytes) { Ok(bytes) } else { Err(INVALID_BRAIN) }
}

fn brain_fits(bytes: &[u8]) -> bool {
    let u16_at = |at: usize| u16::from_le_bytes([bytes[at], bytes[at + 1]]);
    let u32_at = |at: usize| u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]);
    bytes.len() == BRAIN_BYTES
        && bytes[..4] == BRAIN_MAGIC[..]
        && u16_at(4) == BRAIN_VERSION
        && (u16_at(6), u16_at(8), u16_at(10)) == (SENSES, ACTIONS, FEATURES)
        && u32_at(12) == GRAPH_HASH
        && bytes[BRAIN_HEADER..].chunks_exact(4).all(|weight| {
            let weight = f32::from_le_bytes([weight[0], weight[1], weight[2], weight[3]]);
            weight.is_finite() && weight.abs() <= WEIGHT_LIMIT
        })
}

/// Drives: exactly [`DRIVES`], each 0..1.
fn drives(value: &Value) -> ApiResult<()> {
    let fits = value.as_object().is_some_and(|fields| {
        fields.len() == DRIVES.len()
            && DRIVES
                .iter()
                .all(|key| fields.get(*key).and_then(Value::as_f64).is_some_and(|v| (0.0..=1.0).contains(&v)))
    });
    if fits { Ok(()) } else { Err(INVALID_DRIVES) }
}

/// Whole counts from 0 up to `max`.
fn count(value: &Value, max: u64) -> bool {
    value.as_u64().is_some_and(|count| count <= max)
}

/// Training counts: the whole pet's [`TOTALS`] and, under `commands`, each command's [`COMMAND_COUNTS`] (`mastery` in
/// percent), all whole and up to [`MAX_COUNT`] (`bondGainedMilli` up to 1000), nothing else, within
/// [`MAX_STATS_BYTES`].
fn stats(value: &Value) -> ApiResult<()> {
    let command = |value: &Value| {
        value.as_object().is_some_and(|counts| {
            counts.iter().all(|(key, value)| {
                COMMAND_COUNTS.contains(&key.as_str()) && count(value, if key == "mastery" { 100 } else { MAX_COUNT })
            })
        })
    };
    let fits = value.as_object().is_some_and(|fields| {
        fields.iter().all(|(key, value)| match key.as_str() {
            "commands" => value.as_object().is_some_and(|commands| {
                commands.iter().all(|(name, counts)| COMMANDS.contains(&name.as_str()) && command(counts))
            }),
            "bondGainedMilli" => count(value, 1000),
            key => TOTALS.contains(&key) && count(value, MAX_COUNT),
        })
    });
    if fits && value.to_string().len() <= MAX_STATS_BYTES { Ok(()) } else { Err(INVALID_STATS) }
}

/// A character that shows nothing on a name tag: format characters (direction overrides, invisible marks; an emoji's
/// joiner aside), Hangul fillers and the blank braille pattern.
fn draws_nothing(c: char) -> bool {
    (c.general_category() == GeneralCategory::Format && c != '\u{200d}')
        || matches!(c, '\u{115f}' | '\u{1160}' | '\u{3164}' | '\u{ffa0}' | '\u{2800}')
}

/// A pet's name as it is kept: trimmed, 1 to [`MAX_NAME`] characters, each one that shows.
fn pet_name(raw: &str) -> ApiResult<String> {
    let name = raw.trim();
    let length = name.chars().count();
    if length == 0 || length > MAX_NAME || !plain_text(name, false) || name.chars().any(draws_nothing) {
        return Err(INVALID_NAME);
    }
    Ok(name.to_owned())
}

/// Where a pet rests on its island's ground.
#[derive(Clone, Copy, Deserialize)]
struct Home {
    x: f64,
    z: f64,
}

fn home(home: Home) -> ApiResult<(f32, f32)> {
    let fits = |v: f64| v.is_finite() && v.abs() <= MAX_HOME;
    if fits(home.x) && fits(home.z) { Ok((home.x as f32, home.z as f32)) } else { Err(INVALID_HOME) }
}

/// Refuses a change that a page loaded for another account sends.
fn same_owner(expected: Option<Uuid>, owner: Uuid) -> ApiResult<()> {
    if expected == Some(owner) { Ok(()) } else { Err(OWNER_CHANGED) }
}

/// Why a change that matched no pet of the member's changed nothing: they have another one, or none.
async fn missing(state: &AppState, owner: Uuid) -> ApiResult<ApiError> {
    let has: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pets WHERE owner_id = $1)")
        .bind(owner)
        .fetch_one(&state.db)
        .await?;
    Ok(if has { PET_CHANGED } else { PET_NOT_FOUND })
}

// ---- Breeds

const BREED_COLUMNS: &str =
    "b.id AS breed_id, b.animal, b.label, b.emoji, b.model_url, b.thumbnail_url, b.clips, b.height_m";

/// The animals a breed may be: a dog, a cat or a bird. It is kept in `pet_breeds.animal` (the table's `species` lets in
/// a dog alone and is not read) and pages get it as `species`.
const SPECIES: [&str; 3] = ["dog", "cat", "bird"];

/// A breed as pages draw it: what animal it is, its model, picture, clips and the height the engine draws it at.
fn breed(row: &PgRow) -> Value {
    json!({
        "id": row.get::<String, _>("breed_id"),
        "species": row.get::<String, _>("animal"),
        "label": row.get::<String, _>("label"),
        "emoji": row.get::<String, _>("emoji"),
        "modelUrl": row.get::<String, _>("model_url"),
        "thumbnailUrl": row.get::<Option<String>, _>("thumbnail_url"),
        "clips": row.get::<Vec<String>, _>("clips"),
        "heightM": short(row.get("height_m")),
    })
}

/// `GET /api/pets/breeds`: the breeds anyone may adopt, in their order.
async fn breeds(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let rows = sqlx::query(&format!(
        "SELECT {BREED_COLUMNS} FROM pet_breeds b WHERE b.status = 'published' ORDER BY b.sort_order, b.id"
    ))
    .fetch_all(&state.db)
    .await?;
    Ok(Json(json!({"breeds": rows.iter().map(breed).collect::<Vec<_>>()})))
}

// ---- Pets

const PET_COLUMNS: &str = "p.id, p.name, p.home_x, p.home_z";
const OWN_COLUMNS: &str =
    "p.seed, p.brain_model, p.graph_id, p.brain, p.drives, p.stats, p.revision, p.created_at, p.updated_at";

/// A pet as anyone who may view its island sees it: its name, breed and home.
fn pet(row: &PgRow) -> Value {
    json!({
        "id": row.get::<Uuid, _>("id"),
        "name": row.get::<String, _>("name"),
        "breed": row.get::<String, _>("breed_id"),
        "breedInfo": breed(row),
        "home": {"x": short(row.get("home_x")), "z": short(row.get("home_z"))},
    })
}

/// A pet as its owner's page runs it: with its seed, circuit and brain format, its saved brain (standard base64, null
/// until a first save), drives and stats, the revision the next save names, and when they were saved (`updatedAt`).
fn own_pet(row: &PgRow) -> Value {
    let mut value = pet(row);
    value["seed"] = json!(row.get::<i64, _>("seed"));
    value["graphId"] = json!(row.get::<String, _>("graph_id"));
    value["model"] = json!(row.get::<String, _>("brain_model"));
    value["brain"] = json!(row.get::<Option<Vec<u8>>, _>("brain").map(|bytes| STANDARD.encode(bytes)));
    value["drives"] = row.get::<Value, _>("drives");
    value["stats"] = row.get::<Value, _>("stats");
    value["revision"] = json!(row.get::<i64, _>("revision"));
    value["createdAt"] = json!(row.get::<DateTime<Utc>, _>("created_at"));
    value["updatedAt"] = json!(row.get::<DateTime<Utc>, _>("updated_at"));
    value
}

async fn own(state: &AppState, owner: Uuid) -> ApiResult<Option<Value>> {
    let row = sqlx::query(&format!(
        "SELECT {PET_COLUMNS}, {OWN_COLUMNS}, {BREED_COLUMNS} FROM pets p JOIN pet_breeds b ON b.id = p.breed_id
         WHERE p.owner_id = $1"
    ))
    .bind(owner)
    .fetch_optional(&state.db)
    .await?;
    Ok(row.as_ref().map(own_pet))
}

/// `GET /api/pets/me`.
async fn mine(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    let user = current_user(&state, &headers).await?;
    Ok(Json(json!({"pet": own(&state, user.id).await?})))
}

/// `GET /api/homes/{username}/pet`: whoever may view the island (see [`visible_home`]) sees its pet. Reads are counted
/// per address for visitors and per member for members.
async fn island_pet(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(name): Path<String>,
) -> ApiResult<Json<Value>> {
    let viewer = optional_user(&state, &headers).await?;
    match &viewer {
        None => rate_limit(&state, format!("pet-view:{}", client_address(&headers)), VIEWS_PER_ADDRESS)?,
        Some(user) => rate_limit(&state, format!("pet-view-member:{}", user.id), VIEWS_PER_MEMBER)?,
    }
    let (home, _) = visible_home(&state, &name, viewer.as_ref()).await?;
    let row = sqlx::query(&format!(
        "SELECT {PET_COLUMNS}, {BREED_COLUMNS} FROM pets p JOIN pet_breeds b ON b.id = p.breed_id WHERE p.owner_id = $1"
    ))
    .bind(home.owner_id)
    .fetch_optional(&state.db)
    .await?;
    Ok(Json(json!({"pet": row.as_ref().map(pet)})))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Adoption {
    /// The account the page was loaded for. A missing value must refuse the change.
    expected_owner_id: Option<Uuid>,
    breed_id: String,
    name: String,
    home: Home,
}

/// `POST /api/pets/me`: adopts a published breed as the member's one pet, at `home`; 201 with the pet as
/// [`own_pet`]. Its seed is a random u32 the server picks.
async fn adopt(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Adoption>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let user = current_user(&state, &headers).await?;
    same_owner(body.expected_owner_id, user.id)?;
    let name = pet_name(&body.name)?;
    let (x, z) = home(body.home)?;
    let breed = catalog::catalog_id(&body.breed_id).map_err(|_| BREED_UNAVAILABLE)?;
    rate_limit(&state, format!("pet-adopt:{}", user.id), ADOPTIONS_PER_WINDOW)?;
    let seed = i64::from(rand::random::<u32>());
    let adopted: Option<Uuid> = sqlx::query_scalar(
        "INSERT INTO pets (id, owner_id, breed_id, name, home_x, home_z, seed, brain_model, graph_id)
         SELECT $1, $2, b.id, $4, $5, $6, $7, $8, $9 FROM pet_breeds b WHERE b.id = $3 AND b.status = 'published'
         ON CONFLICT (owner_id) DO NOTHING RETURNING id",
    )
    .bind(Uuid::new_v4())
    .bind(user.id)
    .bind(breed)
    .bind(&name)
    .bind(x)
    .bind(z)
    .bind(seed)
    .bind(BRAIN_MODEL)
    .bind(GRAPH_ID)
    .fetch_optional(&state.db)
    .await?;
    if adopted.is_none() {
        let has: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pets WHERE owner_id = $1)")
            .bind(user.id)
            .fetch_one(&state.db)
            .await?;
        return Err(if has { PET_EXISTS } else { BREED_UNAVAILABLE });
    }
    let pet = own(&state, user.id).await?.ok_or(PET_NOT_FOUND)?;
    Ok((StatusCode::CREATED, Json(json!({"pet": pet}))))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Changes {
    expected_owner_id: Option<Uuid>,
    /// The pet the page has; a change for another one (released and adopted again elsewhere) is refused.
    pet_id: Option<Uuid>,
    name: Option<String>,
    home: Option<Home>,
}

/// `PATCH /api/pets/me`: a new name, home, or both, answered with the pet as [`own_pet`]. Neither is part of the
/// brain's revision, so the page's next brain save still names the one it has.
async fn update(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(changes): Json<Changes>,
) -> ApiResult<Json<Value>> {
    let user = current_user(&state, &headers).await?;
    same_owner(changes.expected_owner_id, user.id)?;
    let name = changes.name.as_deref().map(pet_name).transpose()?;
    let home = changes.home.map(home).transpose()?;
    let changed = sqlx::query(
        "UPDATE pets SET name = COALESCE($3, name), home_x = COALESCE($4, home_x), home_z = COALESCE($5, home_z)
         WHERE owner_id = $1 AND ($2::uuid IS NULL OR id = $2)",
    )
    .bind(user.id)
    .bind(changes.pet_id)
    .bind(name)
    .bind(home.map(|(x, _)| x))
    .bind(home.map(|(_, z)| z))
    .execute(&state.db)
    .await?;
    if changed.rows_affected() == 0 {
        return Err(missing(&state, user.id).await?);
    }
    Ok(Json(json!({"pet": own(&state, user.id).await?})))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BrainSave {
    expected_owner_id: Option<Uuid>,
    pet_id: Option<Uuid>,
    /// The revision the page loaded or last saved.
    revision: i64,
    /// Standard base64 of the `pet-brain-v1` bytes. Each of `brain`, `drives` and `stats` left out (or null) keeps what
    /// is stored.
    brain: Option<String>,
    drives: Option<Value>,
    stats: Option<Value>,
}

/// `PUT /api/pets/me/brain`: stores the brain, drives and stats when the stored pet is still at `revision` (and is
/// `petId`, when given), and answers `{revision, updatedAt}`; another page's save in between makes it `pet_changed`.
/// Thirty saves in ten minutes per member. The body is a few kilobytes, so a page that is being hidden or closed sends
/// it with `fetch(…, {keepalive: true})`.
async fn save_brain(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(save): Json<BrainSave>,
) -> ApiResult<Json<Value>> {
    let user = current_user(&state, &headers).await?;
    same_owner(save.expected_owner_id, user.id)?;
    rate_limit(&state, format!("pet-save:{}", user.id), SAVES_PER_WINDOW)
        .map_err(|error| if error.status == StatusCode::TOO_MANY_REQUESTS { SAVES_BUSY } else { error })?;
    let brain = save.brain.as_deref().map(brain).transpose()?;
    if let Some(value) = &save.drives {
        drives(value)?;
    }
    if let Some(value) = &save.stats {
        stats(value)?;
    }
    let saved: Option<(i64, DateTime<Utc>)> = sqlx::query_as(
        "UPDATE pets SET brain = COALESCE($4, brain), drives = COALESCE($5, drives), stats = COALESCE($6, stats),
           revision = revision + 1, updated_at = now()
         WHERE owner_id = $1 AND revision = $2 AND ($3::uuid IS NULL OR id = $3) RETURNING revision, updated_at",
    )
    .bind(user.id)
    .bind(save.revision)
    .bind(save.pet_id)
    .bind(brain)
    .bind(save.drives)
    .bind(save.stats)
    .fetch_optional(&state.db)
    .await?;
    let Some((revision, updated_at)) = saved else { return Err(missing(&state, user.id).await?) };
    Ok(Json(json!({"revision": revision, "updatedAt": updated_at})))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Release {
    expected_owner_id: Option<Uuid>,
    pet_id: Option<Uuid>,
}

/// `DELETE /api/pets/me`: lets the pet go, its brain and records with it; 204.
async fn release(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Release>,
) -> ApiResult<StatusCode> {
    let user = current_user(&state, &headers).await?;
    same_owner(body.expected_owner_id, user.id)?;
    let gone = sqlx::query("DELETE FROM pets WHERE owner_id = $1 AND ($2::uuid IS NULL OR id = $2)")
        .bind(user.id)
        .bind(body.pet_id)
        .execute(&state.db)
        .await?;
    if gone.rows_affected() == 0 {
        return Err(missing(&state, user.id).await?);
    }
    Ok(StatusCode::NO_CONTENT)
}

// ---- Breeds for the catalog's editors

const ADMIN_SELECT: &str =
    "SELECT b.id AS breed_id, b.label, b.emoji, b.model_url, b.thumbnail_url, b.clips, b.height_m,
    b.animal, b.source, b.source_ref, b.status, b.sort_order, b.created_at, b.updated_at,
    (SELECT count(*) FROM pets p WHERE p.breed_id = b.id) AS pets FROM pet_breeds b";

/// A breed with what the editors' screen shows: where it came from, its status and order, and how many pets are of it.
fn admin_breed(row: &PgRow) -> Value {
    let mut value = breed(row);
    value["source"] = json!(row.get::<String, _>("source"));
    value["sourceRef"] = json!(row.get::<Option<String>, _>("source_ref"));
    value["status"] = json!(row.get::<String, _>("status"));
    value["sortOrder"] = json!(row.get::<i32, _>("sort_order"));
    value["pets"] = json!(row.get::<i64, _>("pets"));
    value["createdAt"] = json!(row.get::<DateTime<Utc>, _>("created_at"));
    value["updatedAt"] = json!(row.get::<DateTime<Utc>, _>("updated_at"));
    value
}

async fn admin_one(state: &AppState, id: &str) -> ApiResult<Value> {
    let row = sqlx::query(&format!("{ADMIN_SELECT} WHERE b.id = $1")).bind(id).fetch_optional(&state.db).await?;
    row.as_ref().map(admin_breed).ok_or(BREED_NOT_FOUND)
}

/// `GET /api/pets/admin/breeds`: every breed, published or not.
async fn admin_breeds(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    require(&state, &headers, CATALOG_EDITOR).await?;
    let rows = sqlx::query(&format!("{ADMIN_SELECT} ORDER BY b.sort_order, b.id")).fetch_all(&state.db).await?;
    Ok(Json(json!({"breeds": rows.iter().map(admin_breed).collect::<Vec<_>>()})))
}

fn status(value: Option<String>) -> ApiResult<Option<String>> {
    match value {
        Some(status) if !STATUSES.contains(&status.as_str()) => Err(bad("invalid_status", "상태를 확인해 주세요.")),
        other => Ok(other),
    }
}

fn height(value: Option<f64>) -> ApiResult<Option<f32>> {
    match value {
        Some(height) if !(0.1..=3.0).contains(&height) => Err(INVALID_HEIGHT),
        other => Ok(other.map(|height| height as f32)),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BreedChanges {
    label: Option<String>,
    emoji: Option<String>,
    status: Option<String>,
    sort_order: Option<i32>,
    height_m: Option<f64>,
}

/// `PATCH /api/pets/admin/breeds/{id}`: a breed's name, emoji, status (`draft`, `published`, `retired`), order or
/// height. Pets of a breed taken off the list keep it.
async fn change_breed(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(changes): Json<BreedChanges>,
) -> ApiResult<Json<Value>> {
    require(&state, &headers, CATALOG_EDITOR).await?;
    let id = catalog::catalog_id(&id).map_err(|_| BREED_NOT_FOUND)?;
    let changed = sqlx::query(
        "UPDATE pet_breeds SET label = COALESCE($2, label), emoji = COALESCE($3, emoji), status = COALESCE($4, status),
         sort_order = COALESCE($5, sort_order), height_m = COALESCE($6, height_m), updated_at = now() WHERE id = $1",
    )
    .bind(id)
    .bind(changes.label.as_deref().map(|v| catalog::label(v, MAX_LABEL, "invalid_label")).transpose()?)
    .bind(changes.emoji.as_deref().map(|v| catalog::label(v, 16, "invalid_emoji")).transpose()?)
    .bind(status(changes.status)?)
    .bind(changes.sort_order)
    .bind(height(changes.height_m)?)
    .execute(&state.db)
    .await?;
    if changed.rows_affected() == 0 {
        return Err(BREED_NOT_FOUND);
    }
    Ok(Json(admin_one(&state, id).await?))
}

/// A file the app ships under `/gltf/pets/`: a lowercase slug with one of `extensions`.
fn packaged(url: &str, extensions: &[&str]) -> bool {
    let Some((slug, extension)) = url.strip_prefix("/gltf/pets/").and_then(|file| file.split_once('.')) else {
        return false;
    };
    catalog::catalog_id(slug).is_ok() && extensions.contains(&extension)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NewBreed {
    id: String,
    /// `dog` where left out.
    species: Option<String>,
    label: String,
    emoji: Option<String>,
    model_url: String,
    thumbnail_url: Option<String>,
    #[serde(default)]
    clips: Vec<String>,
    height_m: Option<f64>,
    sort_order: Option<i32>,
    status: Option<String>,
}

/// `POST /api/pets/admin/breeds`: a breed whose model the app ships (`/gltf/pets/<slug>.glb`, a picture beside it),
/// a draft unless `status` says otherwise; 201 with the breed.
async fn add_breed(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<NewBreed>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    require(&state, &headers, CATALOG_EDITOR).await?;
    let id = catalog::catalog_id(&body.id)?;
    let label = catalog::label(&body.label, MAX_LABEL, "invalid_label")?;
    let emoji = body.emoji.as_deref().map(|v| catalog::label(v, 16, "invalid_emoji")).transpose()?;
    let species = body.species.as_deref().unwrap_or("dog");
    if !SPECIES.contains(&species) {
        return Err(INVALID_SPECIES);
    }
    let emoji = emoji.unwrap_or_else(|| {
        match species {
            "cat" => "🐱",
            "bird" => "🐦",
            _ => "🐶",
        }
        .to_owned()
    });
    if !packaged(&body.model_url, &["glb"]) {
        return Err(INVALID_MODEL);
    }
    if body.thumbnail_url.as_deref().is_some_and(|url| !packaged(url, &["webp", "png"])) {
        return Err(INVALID_PICTURE);
    }
    let clip =
        |name: &String| (1..=32).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_lowercase() || b == b'_');
    if body.clips.len() > MAX_CLIPS || !body.clips.iter().all(clip) {
        return Err(INVALID_CLIPS);
    }
    let added: Option<String> = sqlx::query_scalar(
        "INSERT INTO pet_breeds (id, label, emoji, model_url, thumbnail_url, clips, height_m, source, status,
           sort_order, animal)
         VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, 0.55), 'builtin', COALESCE($8, 'draft'),
           COALESCE($9, 100), $10)
         ON CONFLICT (id) DO NOTHING RETURNING id",
    )
    .bind(id)
    .bind(label)
    .bind(emoji)
    .bind(&body.model_url)
    .bind(&body.thumbnail_url)
    .bind(&body.clips)
    .bind(height(body.height_m)?)
    .bind(status(body.status)?)
    .bind(body.sort_order)
    .bind(species)
    .fetch_optional(&state.db)
    .await?;
    if added.is_none() {
        return Err(BREED_EXISTS);
    }
    Ok((StatusCode::CREATED, Json(admin_one(&state, id).await?)))
}

// ---- The game socket's relay

/// The largest pet frame the island's game socket relays, as JSON.
pub(crate) const MAX_FRAME_BYTES: usize = 512;
/// How far a relayed pet may be from the island's centre on the ground, and below and above it.
const FRAME_REACH: f64 = 200.0;
const FRAME_DEPTH: f64 = 50.0;
const FRAME_HEIGHT: f64 = 300.0;
const FRAME_SPEED: f64 = 30.0;
/// What a relayed pet may be playing, held or looped, and the one-off gestures it may make.
const FRAME_CLIPS: [&str; 7] = ["idle", "walk", "run", "sit_hold", "lie_hold", "sit", "lie"];
const FRAME_GESTURES: [&str; 4] = ["bark", "jump", "sit", "lie"];

fn finite(value: Option<&Value>) -> Option<f64> {
    value?.as_f64().filter(|value| value.is_finite())
}

fn frame_point(value: Option<&Value>) -> Option<[f64; 3]> {
    let [x, y, z] = value?.as_array()?.as_slice() else { return None };
    let (x, y, z) = (finite(Some(x))?, finite(Some(y))?, finite(Some(z))?);
    let fits = x.abs() <= FRAME_REACH && z.abs() <= FRAME_REACH && (-FRAME_DEPTH..=FRAME_HEIGHT).contains(&y);
    fits.then_some([x, y, z])
}

/// A pet frame from its owner's page as the island's game socket sends it on: `{id, t, at, ry, move, speed, clip,
/// gesture, ball}` with each field checked and nothing else kept, or None when one is missing or out of range or the
/// frame is past [`MAX_FRAME_BYTES`]. `gesture` is null or `{clip, at}` (a page plays it when `at` changes), `ball`
/// null or `{at, held}`.
pub(crate) fn relay_frame(frame: &Value) -> Option<Value> {
    let fields: &Map<String, Value> = frame.as_object()?;
    if frame.to_string().len() > MAX_FRAME_BYTES {
        return None;
    }
    let id = fields.get("id")?.as_str().and_then(|id| Uuid::parse_str(id).ok())?;
    let speed = finite(fields.get("speed")).filter(|speed| (0.0..=FRAME_SPEED).contains(speed))?;
    let clip = fields.get("clip")?.as_str().filter(|clip| FRAME_CLIPS.contains(clip))?;
    let gesture = match fields.get("gesture") {
        None | Some(Value::Null) => Value::Null,
        Some(gesture) => {
            let clip = gesture.get("clip")?.as_str().filter(|clip| FRAME_GESTURES.contains(clip))?;
            json!({"clip": clip, "at": finite(gesture.get("at"))?})
        }
    };
    let ball = match fields.get("ball") {
        None | Some(Value::Null) => Value::Null,
        Some(ball) => json!({"at": frame_point(ball.get("at"))?, "held": ball.get("held")?.as_bool()?}),
    };
    Some(json!({
        "id": id,
        "t": finite(fields.get("t"))?,
        "at": frame_point(fields.get("at"))?,
        "ry": finite(fields.get("ry"))?,
        "move": fields.get("move")?.as_bool()?,
        "speed": speed,
        "clip": clip,
        "gesture": gesture,
        "ball": ball,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BrocaVocabItem {
    label: String,
    slot: String,
    strength: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BrocaDialogueTurn {
    role: String,
    text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BrocaCausalEdge {
    cause: String,
    effect: String,
    weight: f64,
    valence: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BrocaNeuroIntrospection {
    #[serde(default)]
    rpe: f64,
    #[serde(default)]
    synaptic_fatigue: f64,
    #[serde(default)]
    dominant_drive: String,
    #[serde(default)]
    drift_summary: String,
    #[serde(default)]
    drift_vector: Vec<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BrocaRequest {
    species: String,
    is_owner: bool,
    valence: f64,
    hunger: f64,
    bladder: f64,
    #[serde(rename = "x_hab", alias = "xHab")]
    x_hab: f64,
    pam: f64,
    ppl1: f64,
    wta_winner: String,
    is_sleeping: bool,
    #[serde(default)]
    heard_word: String,
    #[serde(default)]
    matched_slot: Option<String>,
    #[serde(default)]
    learned_vocab: Vec<BrocaVocabItem>,
    #[serde(default)]
    language_stage: u8,
    #[serde(default)]
    recent_episodes: Vec<String>,
    #[serde(default)]
    style_tokens: Vec<String>,
    #[serde(default)]
    owner_utterance: String,
    #[serde(default)]
    dialogue_history: Vec<BrocaDialogueTurn>,
    #[serde(default)]
    conversation_summary: Option<String>,
    #[serde(default)]
    drive_conflict: String,
    #[serde(default)]
    curiosity: f64,
    #[serde(default)]
    speaker_label: String,
    #[serde(default)]
    bond_depth: f64,
    #[serde(default)]
    affection_behavior: String,
    #[serde(default)]
    owner_state: String,
    #[serde(default)]
    anticipated_slot: Option<String>,
    #[serde(default)]
    recruitment_active: bool,
    #[serde(default)]
    semantic_facts: Vec<String>,
    #[serde(default)]
    last_dream: Option<String>,
    #[serde(default)]
    skepticism: f64,
    #[serde(default)]
    expectation_broken: bool,
    #[serde(default)]
    personality_drift: f64,
    #[serde(default)]
    peer_name: String,
    #[serde(default)]
    causal_edges: Vec<BrocaCausalEdge>,
    #[serde(default)]
    neuro_introspection: Option<BrocaNeuroIntrospection>,
}

fn clean_broca_text(raw: &str, max_chars: usize) -> ApiResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    if trimmed.chars().count() > max_chars || !plain_text(trimmed, false) {
        return Err(INVALID_BROCA);
    }
    Ok(trimmed.to_owned())
}

fn clean_broca_multiline(raw: &str, max_chars: usize) -> ApiResult<String> {
    let normalized = raw.replace("\r\n", "\n");
    let trimmed = normalized.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    if trimmed.chars().count() > max_chars || !plain_text(trimmed, true) {
        return Err(INVALID_BROCA);
    }
    Ok(trimmed.to_owned())
}

fn broca_openai_request(payload: &BrocaRequest, model: &str, effort: &str) -> ApiResult<Value> {
    if !BROCA_SPECIES.contains(&payload.species.as_str())
        || !BROCA_SLOTS.contains(&payload.wta_winner.as_str())
        || !BROCA_CONFLICTS.contains(&payload.drive_conflict.as_str())
        || !BROCA_AFFECTIONS.contains(&payload.affection_behavior.as_str())
        || !BROCA_OWNER_STATES.contains(&payload.owner_state.as_str())
        || payload.language_stage > 5
        || !payload.valence.is_finite()
        || !(-1.0..=1.0).contains(&payload.valence)
        || !payload.hunger.is_finite()
        || !(0.0..=1.0).contains(&payload.hunger)
        || !payload.bladder.is_finite()
        || !(0.0..=1.0).contains(&payload.bladder)
        || !payload.x_hab.is_finite()
        || !(0.0..=1.0).contains(&payload.x_hab)
        || !payload.pam.is_finite()
        || !(0.0..=10.0).contains(&payload.pam)
        || !payload.ppl1.is_finite()
        || !(0.0..=10.0).contains(&payload.ppl1)
        || !payload.curiosity.is_finite()
        || !(0.0..=1.0).contains(&payload.curiosity)
        || !payload.bond_depth.is_finite()
        || !(0.0..=1.0).contains(&payload.bond_depth)
        || !payload.skepticism.is_finite()
        || !(0.0..=1.0).contains(&payload.skepticism)
        || !payload.personality_drift.is_finite()
        || !(0.0..=1.0).contains(&payload.personality_drift)
        || payload.learned_vocab.len() > 24
        || payload.recent_episodes.len() > 8
        || payload.style_tokens.len() > 8
        || payload.dialogue_history.len() > 24
        || payload.semantic_facts.len() > 12
        || payload.causal_edges.len() > 8
    {
        return Err(INVALID_BROCA);
    }
    let matched_slot = match payload.matched_slot.as_deref() {
        None | Some("") => None,
        Some(slot) if BROCA_SLOTS.contains(&slot) => Some(slot),
        Some(_) => return Err(INVALID_BROCA),
    };
    let anticipated_slot = match payload.anticipated_slot.as_deref() {
        None | Some("") => None,
        Some(slot) if BROCA_SLOTS.contains(&slot) => Some(slot),
        Some(_) => return Err(INVALID_BROCA),
    };
    let last_dream = match payload.last_dream.as_deref() {
        None => None,
        Some(raw) => {
            let cleaned = clean_broca_text(raw, 40)?;
            if cleaned.is_empty() { None } else { Some(cleaned) }
        }
    };
    let conversation_summary = match payload.conversation_summary.as_deref() {
        None => None,
        Some(raw) => {
            let cleaned = clean_broca_multiline(raw, 320)?;
            if cleaned.is_empty() { None } else { Some(cleaned) }
        }
    };
    let heard_word = clean_broca_text(&payload.heard_word, 24)?;
    let owner_utterance = clean_broca_text(&payload.owner_utterance, 64)?;
    let speaker_label = clean_broca_text(&payload.speaker_label, 16)?;
    let peer_name = clean_broca_text(&payload.peer_name, 24)?;
    let mut vocab = Vec::with_capacity(payload.learned_vocab.len());
    for item in &payload.learned_vocab {
        if !BROCA_SLOTS.contains(&item.slot.as_str())
            || !item.strength.is_finite()
            || !(0.0..=1.0).contains(&item.strength)
        {
            return Err(INVALID_BROCA);
        }
        let label = clean_broca_text(&item.label, 24)?;
        if !label.is_empty() {
            vocab.push(json!({
                "label": label,
                "slot": item.slot,
                "strength": (item.strength * 100.0).round() / 100.0,
            }));
        }
    }
    let mut recent_episodes = Vec::with_capacity(payload.recent_episodes.len());
    for ep in &payload.recent_episodes {
        let cleaned = clean_broca_text(ep, 36)?;
        if !cleaned.is_empty() {
            recent_episodes.push(cleaned);
        }
    }
    let mut style_tokens = Vec::with_capacity(payload.style_tokens.len());
    for tok in &payload.style_tokens {
        let cleaned = clean_broca_text(tok, 24)?;
        if !cleaned.is_empty() {
            style_tokens.push(cleaned);
        }
    }
    let mut dialogue_history = Vec::with_capacity(payload.dialogue_history.len());
    for turn in &payload.dialogue_history {
        if turn.role != "user" && turn.role != "pet" {
            return Err(INVALID_BROCA);
        }
        let cleaned = clean_broca_text(&turn.text, 120)?;
        if !cleaned.is_empty() {
            dialogue_history.push(json!({ "role": turn.role, "text": cleaned }));
        }
    }
    let mut semantic_facts = Vec::with_capacity(payload.semantic_facts.len());
    for fact in &payload.semantic_facts {
        let cleaned = clean_broca_text(fact, 36)?;
        if !cleaned.is_empty() {
            semantic_facts.push(cleaned);
        }
    }
    let mut causal_edges = Vec::with_capacity(payload.causal_edges.len());
    for edge in &payload.causal_edges {
        if !edge.weight.is_finite()
            || !(0.0..=10.0).contains(&edge.weight)
            || !edge.valence.is_finite()
            || !(-1.0..=1.0).contains(&edge.valence)
        {
            return Err(INVALID_BROCA);
        }
        let cause = clean_broca_text(&edge.cause, 32)?;
        let effect = clean_broca_text(&edge.effect, 32)?;
        if !cause.is_empty() && !effect.is_empty() {
            causal_edges.push(json!({
                "cause": cause,
                "effect": effect,
                "weight": (edge.weight * 100.0).round() / 100.0,
                "valence": (edge.valence * 100.0).round() / 100.0,
            }));
        }
    }
    let neuro_introspection = match &payload.neuro_introspection {
        None => Value::Null,
        Some(ni) => {
            if !ni.rpe.is_finite()
                || !(-1.0..=1.0).contains(&ni.rpe)
                || !ni.synaptic_fatigue.is_finite()
                || !(0.0..=1.0).contains(&ni.synaptic_fatigue)
                || ni.drift_vector.len() > 8
                || !ni.drift_vector.iter().all(|v| v.is_finite() && (-0.26..=0.26).contains(v))
            {
                return Err(INVALID_BROCA);
            }
            let dominant_drive = clean_broca_text(&ni.dominant_drive, 32)?;
            let drift_summary = clean_broca_text(&ni.drift_summary, 64)?;
            let drift_vector: Vec<f64> = ni.drift_vector.iter().map(|v| (v * 1000.0).round() / 1000.0).collect();
            json!({
                "rpe": (ni.rpe * 1000.0).round() / 1000.0,
                "synapticFatigue": (ni.synaptic_fatigue * 1000.0).round() / 1000.0,
                "dominantDrive": dominant_drive,
                "driftSummary": drift_summary,
                "driftVector": drift_vector,
            })
        }
    };
    let affection = if payload.affection_behavior.is_empty() { "none" } else { payload.affection_behavior.as_str() };
    let owner_state = if payload.owner_state.is_empty() { "calm" } else { payload.owner_state.as_str() };
    let snapshot_json = json!({
        "species": payload.species,
        "languageStage": payload.language_stage,
        "isOwner": payload.is_owner,
        "speakerLabel": speaker_label,
        "valence": (payload.valence * 100.0).round() / 100.0,
        "hunger": (payload.hunger * 100.0).round() / 100.0,
        "bladder": (payload.bladder * 100.0).round() / 100.0,
        "x_hab": (payload.x_hab * 100.0).round() / 100.0,
        "pam": (payload.pam * 1000.0).round() / 1000.0,
        "ppl1": (payload.ppl1 * 1000.0).round() / 1000.0,
        "wtaWinner": payload.wta_winner,
        "isSleeping": payload.is_sleeping,
        "driveConflict": payload.drive_conflict,
        "curiosity": (payload.curiosity * 100.0).round() / 100.0,
        "bondDepth": (payload.bond_depth * 100.0).round() / 100.0,
        "affectionBehavior": affection,
        "ownerState": owner_state,
        "anticipatedSlot": anticipated_slot,
        "recruitmentActive": payload.recruitment_active,
        "semanticFacts": semantic_facts,
        "lastDream": last_dream,
        "skepticism": (payload.skepticism * 100.0).round() / 100.0,
        "expectationBroken": payload.expectation_broken,
        "personalityDrift": (payload.personality_drift * 100.0).round() / 100.0,
        "peerName": peer_name,
        "causalEdges": causal_edges,
        "neuroIntrospection": neuro_introspection,
        "heardWord": heard_word,
        "ownerUtterance": if payload.language_stage >= 2 { owner_utterance } else { String::new() },
        "matchedSlot": matched_slot,
        "learnedVocab": vocab,
        "recentEpisodes": recent_episodes,
        "styleTokens": style_tokens,
        "dialogueHistory": if payload.language_stage >= 3 { dialogue_history } else { Vec::new() },
        "conversationSummary": if payload.language_stage >= 3 { conversation_summary } else { None },
    });
    let max_tokens = if payload.language_stage >= 5 {
        420
    } else if payload.language_stage >= 3 {
        220
    } else {
        120
    };
    Ok(json!({
        "model": model,
        "reasoning": {"effort": effort},
        "input": [
            {"role": "developer", "content": broca_system_prompt(payload.language_stage)},
            {"role": "user", "content": snapshot_json.to_string()},
        ],
        "max_output_tokens": max_tokens,
        "store": false,
    }))
}

fn sanitize_broca_answer(raw: &str, stage: u8) -> Option<String> {
    let max_lines = if stage >= 5 {
        4
    } else if stage >= 3 {
        2
    } else {
        1
    };
    let joined = raw.lines().map(str::trim).filter(|l| !l.is_empty()).take(max_lines).collect::<Vec<_>>().join(" ");
    let line = joined.replace("**", "").trim_matches(|c| matches!(c, '"' | '\'' | '“' | '”' | '`')).trim().to_owned();
    let max_chars = match stage {
        0 => 24,
        1 => 32,
        2 => 65,
        3 => 115,
        4 => 130,
        _ => 380,
    };
    if line.is_empty()
        || line.chars().count() > max_chars
        || !plain_text(&line, false)
        || BROCA_ABOUT_ITSELF.iter().any(|w| line.contains(w))
        || (stage >= 5 && BROCA_STAGE5_FORBIDDEN.iter().any(|w| line.contains(w)))
    {
        return None;
    }
    Some(line)
}

/// `POST /api/pets/broca`: translates a validated FlyWire connectome snapshot JSON into
/// stage-constrained Korean speech (Stage 0 babble -> Stage 3 episodic dialogue). Not routed: see [`router`].
#[allow(dead_code)]
async fn broca_translate(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<BrocaRequest>,
) -> ApiResult<Json<Value>> {
    let viewer = optional_user(&state, &headers).await?;
    match &viewer {
        None => rate_limit(&state, format!("pet-broca:{}", client_address(&headers)), BROCA_PER_WINDOW)?,
        Some(user) => rate_limit(&state, format!("pet-broca-member:{}", user.id), BROCA_PER_WINDOW)?,
    }
    let req = broca_openai_request(&payload, &state.config.openai.reading_model, &state.config.openai.reading_effort)?;
    let key = state.config.openai.api_key.as_deref().ok_or(BROCA_UNAVAILABLE)?;
    let written = openai::respond(&state.http, &state.config.openai, key, &req).await.map_err(|_| BROCA_UNAVAILABLE)?;
    let text = sanitize_broca_answer(&written.text, payload.language_stage).ok_or(BROCA_UNAVAILABLE)?;
    Ok(Json(json!({ "text": text, "source": "broca-llm", "languageStage": payload.language_stage })))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A brain as the page's codec writes it, every weight `weight`.
    fn brain_bytes(weight: f32) -> Vec<u8> {
        let mut bytes = Vec::with_capacity(BRAIN_BYTES);
        bytes.extend_from_slice(b"MGPB");
        for value in [BRAIN_VERSION, SENSES, ACTIONS, FEATURES] {
            bytes.extend_from_slice(&value.to_le_bytes());
        }
        for value in [GRAPH_HASH, 0x1234_5678, 42] {
            bytes.extend_from_slice(&value.to_le_bytes());
        }
        for _ in 0..usize::from(ACTIONS) * usize::from(FEATURES) {
            bytes.extend_from_slice(&weight.to_le_bytes());
        }
        bytes
    }

    #[test]
    fn the_circuit_is_named_as_the_page_hashes_it() {
        // frontend/src/pets/brain/graph.ts `graphHash(PET_GRAPH_ID)`.
        assert_eq!(GRAPH_HASH, 0x7472_dea7);
        assert_eq!((BRAIN_BYTES, BRAIN_BASE64), (5184, 6912));
    }

    #[test]
    fn only_a_brain_of_the_pets_shape_circuit_and_bounds_is_kept() {
        let good = brain_bytes(-12.0);
        assert!(brain(&STANDARD.encode(&good)).is_ok());
        assert!(brain(&STANDARD.encode(&good[..BRAIN_BYTES - 4])).is_err(), "too short");
        assert!(brain(&format!("{}====", STANDARD.encode(&good[..BRAIN_BYTES - 3]))).is_err(), "not base64");
        let changed = |at: usize, value: &[u8]| {
            let mut bytes = good.clone();
            bytes[at..at + value.len()].copy_from_slice(value);
            STANDARD.encode(bytes)
        };
        for (at, value) in [
            (0, &b"MGPC"[..]),
            (4, &2u16.to_le_bytes()[..]),
            (6, &21u16.to_le_bytes()[..]),
            (8, &11u16.to_le_bytes()[..]),
            (10, &128u16.to_le_bytes()[..]),
            (12, &fnv1a(b"another-circuit").to_le_bytes()[..]),
            (BRAIN_HEADER, &f32::NAN.to_le_bytes()[..]),
            (BRAIN_BYTES - 4, &f32::INFINITY.to_le_bytes()[..]),
            (BRAIN_HEADER + 40, &12.001f32.to_le_bytes()[..]),
        ] {
            assert_eq!(brain(&changed(at, value)).unwrap_err().code, "invalid_brain", "offset {at}");
        }
        // The RNG state and the update count are the page's own.
        assert!(brain(&changed(16, &u32::MAX.to_le_bytes())).is_ok());
    }

    #[test]
    fn drives_are_the_four_the_page_keeps_each_from_zero_to_one() {
        assert!(drives(&json!({"energy": 1, "satiety": 0.2, "mood": 0.6, "bond": 0})).is_ok());
        for wrong in [
            json!({"energy": 1, "satiety": 0.2, "mood": 0.6}),
            json!({"energy": 1, "satiety": 0.2, "mood": 0.6, "bond": 1.01}),
            json!({"energy": 1, "satiety": 0.2, "mood": 0.6, "bond": -0.1}),
            json!({"energy": 1, "satiety": 0.2, "mood": 0.6, "bond": "0.5"}),
            json!({"energy": 1, "satiety": 0.2, "mood": 0.6, "bond": 0.5, "extra": 0}),
            json!([1, 0.2, 0.6, 0.5]),
        ] {
            assert_eq!(drives(&wrong).unwrap_err().code, "invalid_drives", "{wrong}");
        }
    }

    #[test]
    fn stats_hold_whole_counts_of_known_names_only() {
        let full = json!({
            "bondDay": 20_368, "bondGainedMilli": 1000, "treats": 12, "praises": 3, "pats": 4, "scolds": 1,
            "commands": {"sit": {"given": 20, "treats": 9, "praises": 2, "scolds": 1, "mastery": 85}, "come": {}},
        });
        assert!(stats(&full).is_ok());
        assert!(stats(&json!({})).is_ok());
        for wrong in [
            json!({"bondGainedMilli": 1001}),
            json!({"treats": 1.5}),
            json!({"treats": -1}),
            json!({"treats": 1_000_001}),
            json!({"lastTreatAt": 1}),
            json!({"commands": {"roll": {"given": 1}}}),
            json!({"commands": {"sit": {"given": 1, "note": 2}}}),
            json!({"commands": {"sit": {"mastery": 101}}}),
            json!({"commands": {"sit": 3}}),
            json!({"note": "<b>"}),
            json!([]),
        ] {
            assert_eq!(stats(&wrong).unwrap_err().code, "invalid_stats", "{wrong}");
        }
    }

    #[test]
    fn names_are_short_and_show_every_character() {
        assert_eq!(pet_name("  초코 ").unwrap(), "초코");
        assert_eq!(pet_name("가나다라마바사아자차카타").unwrap().chars().count(), 12);
        assert!(pet_name("👩\u{200d}💻").is_ok());
        for wrong in ["", "   ", "가나다라마바사아자차카타파", "초\n코", "초\u{202e}코", "\u{3164}", "초\u{200b}코"]
        {
            assert_eq!(pet_name(wrong).unwrap_err().code, "invalid_pet_name", "{wrong:?}");
        }
    }

    #[test]
    fn homes_and_packaged_files_stay_in_bounds() {
        assert_eq!(home(Home { x: -200.0, z: 3.5 }).unwrap(), (-200.0, 3.5));
        assert!(home(Home { x: 200.1, z: 0.0 }).is_err());
        assert!(home(Home { x: f64::NAN, z: 0.0 }).is_err());
        assert!(packaged("/gltf/pets/shiba-inu.glb", &["glb"]));
        assert!(!packaged("/gltf/pets/shiba-inu.webp", &["glb"]));
        assert!(!packaged("/models/aaaa.glb", &["glb"]));
        assert!(!packaged("/gltf/pets/../decor/x.glb", &["glb"]));
        assert!(!packaged("/gltf/pets/Shiba.glb", &["glb"]));
        assert_eq!(short(0.55), 0.55);
    }

    fn frame() -> Value {
        json!({"id": Uuid::nil(), "t": 12345.6, "at": [3.2, 0.1, -4.0], "ry": 1.57, "move": true, "speed": 3.0,
            "clip": "walk", "gesture": null, "ball": {"at": [5.0, 0.15, -2.0], "held": false}})
    }

    #[test]
    fn relayed_frames_keep_their_checked_fields_only() {
        assert_eq!(relay_frame(&frame()), Some(frame()));
        let mut extra = frame();
        extra["note"] = json!("dropped");
        extra["gesture"] = json!({"clip": "bark", "at": 12000.5, "loud": true});
        extra.as_object_mut().unwrap().remove("ball");
        let relayed = relay_frame(&extra).unwrap();
        assert!(relayed.get("note").is_none());
        assert_eq!(relayed["gesture"], json!({"clip": "bark", "at": 12000.5}));
        assert_eq!(relayed["ball"], Value::Null);
        for (field, wrong) in [
            ("id", json!("pet")),
            ("t", json!("now")),
            ("at", json!([200.5, 0.0, 0.0])),
            ("at", json!([0.0, -50.5, 0.0])),
            ("at", json!([0.0, 300.5, 0.0])),
            ("at", json!([0.0, 0.0])),
            ("ry", Value::Null),
            ("move", json!(1)),
            ("speed", json!(30.5)),
            ("speed", json!(-1)),
            ("clip", json!("dance")),
            ("gesture", json!({"clip": "walk", "at": 1})),
            ("gesture", json!({"clip": "bark"})),
            ("ball", json!({"at": [0.0, 0.0, 201.0], "held": false})),
            ("ball", json!({"at": [0.0, 0.0, 0.0]})),
        ] {
            let mut wrong_frame = frame();
            wrong_frame[field] = wrong;
            assert_eq!(relay_frame(&wrong_frame), None, "{field}: {}", wrong_frame[field]);
        }
        let mut long = frame();
        long["padding"] = json!("x".repeat(MAX_FRAME_BYTES));
        assert_eq!(relay_frame(&long), None, "past 512 bytes");
        assert_eq!(relay_frame(&json!([1, 2])), None);
    }

    #[test]
    fn broca_request_validates_synaptic_bounds_and_sanitizes_output() {
        for (stage, expected_marker) in [
            (0u8, "Stage 0 - 옹알이"),
            (1u8, "Stage 1 - 2어문"),
            (2u8, "Stage 2 - 단문"),
            (3u8, "Stage 3 - 3세급 에피소드 맥락 대화"),
            (4u8, "Stage 4 - 장기 기억·예측·애교·메타인지 대화"),
            (5u8, "Stage 5 - 인간 수준 대화 유창함 · 언어 제약 완전 해제"),
        ] {
            let mut history_24 = Vec::with_capacity(24);
            for turn in 0..12 {
                history_24.push(json!({ "role": "user", "text": format!("안녕 {turn}!") }));
                history_24.push(json!({ "role": "pet", "text": format!("반가워, 기다렸어 {turn}!") }));
            }
            let valid: BrocaRequest = serde_json::from_value(json!({
                "species": "dog",
                "languageStage": stage,
                "isOwner": true,
                "speakerLabel": "주인",
                "valence": 0.65,
                "hunger": 0.82,
                "bladder": 0.15,
                "x_hab": 0.91,
                "pam": 0.12,
                "ppl1": 0.01,
                "wtaWinner": "Food",
                "isSleeping": false,
                "driveConflict": "sleepy_and_hungry",
                "curiosity": 0.72,
                "bondDepth": 0.84,
                "affectionBehavior": "belly_up",
                "ownerState": "calm",
                "anticipatedSlot": "Food",
                "recruitmentActive": true,
                "semanticFacts": ["주인은_간식을_잘줌", "부르면_간식이_나옴"],
                "lastDream": "주인:장난감 물어오기",
                "skepticism": 0.62,
                "expectationBroken": true,
                "personalityDrift": 0.34,
                "peerName": "나비",
                "causalEdges": [
                    { "cause": "부르기", "effect": "간식", "weight": 2.1, "valence": 0.72 }
                ],
                "neuroIntrospection": {
                    "rpe": -0.24,
                    "synapticFatigue": 0.09,
                    "dominantDrive": "Food(sNPF)",
                    "driftSummary": "u_dep -12%, r_target -9%",
                    "driftVector": [0.0, -0.09, 0.04, -0.12, 0.0, 0.0, 0.0, 0.08]
                },
                "heardWord": "맘마",
                "ownerUtterance": "오늘 뭐 했어? 맘마 먹을까?",
                "matchedSlot": "Food",
                "learnedVocab": [{ "label": "맘마", "slot": "Food", "strength": 0.78 }],
                "recentEpisodes": ["먹이 섭취", "주인:장난감 물어오기"],
                "styleTokens": ["맘마", "공"],
                "dialogueHistory": history_24,
                "conversationSummary": "주제: 산책, 간식\n약속: 이따 공놀이 하자\n분위기: 다정하고 편한 흐름"
            }))
            .unwrap();
            let req = broca_openai_request(&valid, "gpt-6-luna", "low").unwrap();
            assert_eq!(req["store"], json!(false));
            assert_eq!(req["input"][0]["role"], json!("developer"));
            let dev_prompt = req["input"][0]["content"].as_str().unwrap();
            assert!(dev_prompt.contains(expected_marker));
            if stage == 5 {
                assert!(dev_prompt.contains("수치 은닉 원칙"));
                assert!(dev_prompt.contains("AI 상투어 전면 금지"));
            }
            let user_body = req["input"][1]["content"].as_str().unwrap();
            assert!(user_body.contains("먹이 섭취"));
            assert!(user_body.contains("주인은_간식을_잘줌"));
            assert!(user_body.contains("\"affectionBehavior\":\"belly_up\""));
            assert!(user_body.contains("\"recruitmentActive\":true"));
            assert!(user_body.contains("\"expectationBroken\":true"));
            assert!(user_body.contains("\"peerName\":\"나비\""));
            assert!(user_body.contains("\"dominantDrive\":\"Food(sNPF)\""));
            assert!(user_body.contains("\"cause\":\"부르기\""));
            // Working memory dialogueHistory & conversationSummary are gated to Stage 3+!
            if stage < 3 {
                assert!(user_body.contains("\"dialogueHistory\":[]"));
                assert!(user_body.contains("\"conversationSummary\":null"));
            } else {
                assert!(user_body.contains("반가워, 기다렸어 11!"));
                assert!(user_body.contains("이따 공놀이 하자"));
            }
        }

        // Reject > 24 dialogueHistory entries
        let overflow_history: Vec<Value> = (0..25)
            .map(|i| json!({ "role": if i % 2 == 0 { "user" } else { "pet" }, "text": format!("턴 {i}") }))
            .collect();
        let too_many_turns: BrocaRequest = serde_json::from_value(json!({
            "species": "dog",
            "languageStage": 5,
            "isOwner": true,
            "valence": 0.2,
            "hunger": 0.3,
            "bladder": 0.1,
            "x_hab": 0.9,
            "pam": 0.0,
            "ppl1": 0.0,
            "wtaWinner": "Owner",
            "isSleeping": false,
            "dialogueHistory": overflow_history
        }))
        .unwrap();
        assert_eq!(broca_openai_request(&too_many_turns, "m", "low").unwrap_err().code, "invalid_broca");

        let bad_stage: BrocaRequest = serde_json::from_value(json!({
            "species": "dog",
            "languageStage": 6,
            "isOwner": true,
            "valence": 0.0,
            "hunger": 0.5,
            "bladder": 0.1,
            "x_hab": 1.0,
            "pam": 0.0,
            "ppl1": 0.0,
            "wtaWinner": "Owner",
            "isSleeping": false
        }))
        .unwrap();
        assert_eq!(broca_openai_request(&bad_stage, "m", "low").unwrap_err().code, "invalid_broca");

        assert_eq!(sanitize_broca_answer(" \"멍! 어?\" ", 0).as_deref(), Some("멍! 어?"));
        assert_eq!(sanitize_broca_answer(" \"맘마 배고파\" ", 1).as_deref(), Some("맘마 배고파"));
        assert_eq!(sanitize_broca_answer(" \"배고파! 맘마 줘!\" ", 2).as_deref(), Some("배고파! 맘마 줘!"));
        assert_eq!(
            sanitize_broca_answer("아까 밥 먹었어.\n지금도 맘마 또 먹고 싶어!", 3).as_deref(),
            Some("아까 밥 먹었어. 지금도 맘마 또 먹고 싶어!")
        );
        assert_eq!(
            sanitize_broca_answer("밥그릇 비었어, 이리 와봐! 지금 간식 줄 차례지?", 4).as_deref(),
            Some("밥그릇 비었어, 이리 와봐! 지금 간식 줄 차례지?")
        );
        let stage5_fluent = "방금 눈 떴는데 아까 너랑 공놀이하던 꿈이 아직도 생생해. 아까 간식 줄 것처럼 굴어놓고 그냥 가서 살짝 서운했는데, 이번엔 진짜 챙겨줄 거지?";
        assert_eq!(sanitize_broca_answer(stage5_fluent, 5).as_deref(), Some(stage5_fluent));
        assert_eq!(sanitize_broca_answer("저는 AI 언어 모델입니다.", 5), None);
        assert_eq!(sanitize_broca_answer("이해합니다. 도움이 필요하시면 말씀해 주세요.", 5), None);
        assert_eq!(sanitize_broca_answer("내 bond_depth가 높아서 기분이 좋아.", 5), None);
    }
}
