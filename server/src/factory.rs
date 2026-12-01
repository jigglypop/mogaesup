use axum::{
    Json, Router,
    body::{Body, Bytes, HttpBody},
    extract::{OriginalUri, RawQuery, State},
    http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode, header},
    response::Response,
    routing::any,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use futures_util::StreamExt;
use serde_json::{Value, json};
use sqlx::{PgConnection, PgExecutor};
use std::{
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};
use tokio::{
    sync::{OwnedSemaphorePermit, Semaphore},
    time::Instant,
};

use crate::{
    AppState,
    auth::{User, current_user, require},
    config::{Factory, FactoryAccess, FactoryToken},
    error::{ApiError, ApiResult, forbidden, internal, not_found},
    rebac::{ADMIN, Checker, OPERATOR, PAID_OPERATOR, STUDIO_VIEWER, Subject},
    security::{KeyedSlot, KeyedSlots, client_address, epoch_seconds, hmac_sha256, rate_limit},
};

const OPERATOR_TOKEN_SECONDS: u64 = 300;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// How long the character server may stay silent: before it answers, or between two pieces of what it sends. Uploads
/// and downloads of 256 MB take minutes, so this catches a stalled connection and does not limit a transfer.
const READ_TIMEOUT: Duration = Duration::from_secs(600);
const FILE_TIMEOUT: Duration = Duration::from_secs(60);
/// A cold job listing can take the character server twelve seconds.
const JSON_TIMEOUT: Duration = Duration::from_secs(30);
/// How long a member's wardrobe read or part download may take in all, slow phone networks included.
const MEMBER_TIMEOUT: Duration = Duration::from_secs(300);
/// How long a change may take in all before this server answers `factory_timeout` itself: under the minute CloudFront
/// waits for this server (frontend/infra/aws-static.yaml), so the screen reads this server's answer, not CloudFront's
/// page. A change that sends a file has no such limit (see [`time_limit`]).
const CHANGE_TIMEOUT: Duration = Duration::from_secs(57);
/// A member's wardrobe reads and part downloads counted in the rate window (ten minutes): per member, and per address.
/// A wardrobe opened asks for a picture of every part (kept by the browser afterwards: the character server marks a
/// sealed version's files, previews and masks immutable, and their answers pass here as they came), so these are far
/// above a member's own use; the address's is room for a class or a café behind one address opening it for the first
/// time together.
const MEMBER_READS_PER_WINDOW: u32 = 1500;
const MEMBER_READS_PER_ADDRESS: u32 = 6000;
/// Members' wardrobe reads and part downloads waiting for the character server to answer, at once: per member, and
/// site-wide. Past either a read waits its turn, both places together within [`MEMBER_WAIT`]; it holds them until its
/// answer starts (the character server's work is done then), and its body streams on without them.
const MEMBER_READS_AT_ONCE: usize = 6;
const MEMBER_READS_SITE: usize = 64;
/// The waits of a member's read, which no deadline of the API covers (the studio's routes keep their own): for its
/// places, then for the character server to start answering. Together they stay well under the minute CloudFront waits
/// for an origin's answer to start (frontend/infra/aws-static.yaml), so the member gets `wardrobe_busy` or
/// `factory_timeout` from here rather than CloudFront's page; the app's own timeouts for these reads are longer than
/// both.
const MEMBER_WAIT: Duration = Duration::from_secs(6);
const MEMBER_FIRST_BYTE: Duration = Duration::from_secs(18);
/// How long a rig transfer waits for its state, read to learn whether it costs money ([`transfer_paid`]), before the
/// transfer itself is sent.
const TRANSFER_STATE_WAIT: Duration = Duration::from_secs(10);
/// How long a studio upload may stall between two pieces of its body before it is given up.
const BODY_IDLE: Duration = Duration::from_secs(60);
/// The largest JSON answer read: the job listing is the biggest and stays far below this.
const MAX_JSON_BYTES: usize = 8 * 1024 * 1024;
const LISTING_ATTEMPTS: u32 = 3;
const LISTING_RETRY: Duration = Duration::from_secs(2);
pub const MAX_MODEL_BYTES: usize = 64 * 1024 * 1024;
const MIN_SECRET_BYTES: usize = 32;
/// The advisory lock that serializes counting and recording paid requests.
const PAID_LOCK: i64 = 7_309_001;
/// Headers a studio request needs; cookies and the browser's own credentials never reach the character server.
const FORWARDED_REQUEST_HEADERS: [HeaderName; 7] = [
    header::CONTENT_TYPE,
    header::ACCEPT,
    header::IF_MATCH,
    header::IF_NONE_MATCH,
    header::RANGE,
    header::IF_RANGE,
    HeaderName::from_static("idempotency-key"),
];
const FORWARDED_RESPONSE_HEADERS: [HeaderName; 9] = [
    header::CONTENT_TYPE,
    header::CONTENT_DISPOSITION,
    header::ETAG,
    header::LOCATION,
    header::CACHE_CONTROL,
    header::LAST_MODIFIED,
    header::CONTENT_LENGTH,
    header::ACCEPT_RANGES,
    header::CONTENT_RANGE,
];

const UNAVAILABLE: ApiError =
    ApiError::new(StatusCode::BAD_GATEWAY, "factory_unavailable", "캐릭터 서버에 연결하지 못했습니다.");
/// The character server took the request but did not answer in time: unlike [`UNAVAILABLE`], it may have started it.
pub(crate) const TIMED_OUT: ApiError =
    ApiError::new(StatusCode::GATEWAY_TIMEOUT, "factory_timeout", "캐릭터 서버가 제때 답하지 않았습니다.");
const TOO_LARGE: ApiError = ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "model_too_large", "모델 파일이 너무 큽니다.");
/// The character server refused this server's own credentials (401 or 403): its operator token, API key or gateway key
/// is wrong. Not passed on as it came, since the app reads a 401 as its own sign-in having ended.
const FACTORY_AUTH: ApiError =
    ApiError::new(StatusCode::BAD_GATEWAY, "factory_auth", "캐릭터 서버가 이 서버의 인증을 받지 않았습니다.");
const WARDROBE_BUSY: ApiError = ApiError::new(
    StatusCode::SERVICE_UNAVAILABLE,
    "wardrobe_busy",
    "지금 옷장을 여는 사람이 많아요. 잠시 뒤에 다시 시도해 주세요.",
);

/// Members' wardrobe reads and part downloads waiting for the character server's answer (see
/// [`MEMBER_READS_AT_ONCE`]), and how long they wait.
#[derive(Clone)]
pub struct Wardrobe {
    members: KeyedSlots,
    site: Arc<Semaphore>,
    wait: Duration,
    first_byte: Duration,
}

impl Default for Wardrobe {
    fn default() -> Self {
        Self::new(MEMBER_READS_AT_ONCE, MEMBER_READS_SITE, MEMBER_WAIT, MEMBER_FIRST_BYTE)
    }
}

/// The places a member's read holds until its answer starts.
struct WardrobePlaces {
    _member: KeyedSlot,
    _site: OwnedSemaphorePermit,
}

impl Wardrobe {
    /// `per_member` and `site` places; a read waits at most `wait` for both, then at most `first_byte` for the character
    /// server to start answering.
    pub fn new(per_member: usize, site: usize, wait: Duration, first_byte: Duration) -> Self {
        Self { members: KeyedSlots::new(per_member), site: Arc::new(Semaphore::new(site)), wait, first_byte }
    }

    /// Admits one wardrobe read or part download of `user` from `address`: within their budgets, then in one of the
    /// member's places and one of the site's, both waited for within the wardrobe's wait.
    async fn admit(&self, state: &AppState, user: &User, address: &str) -> ApiResult<WardrobePlaces> {
        rate_limit(state, format!("wardrobe:{}", user.id), MEMBER_READS_PER_WINDOW)?;
        rate_limit(state, format!("wardrobe-address:{address}"), MEMBER_READS_PER_ADDRESS)?;
        let until = tokio::time::Instant::now() + self.wait;
        let member = self.members.acquire(&user.id.to_string(), self.wait).await.ok_or(WARDROBE_BUSY)?;
        let site = tokio::time::timeout_at(until, self.site.clone().acquire_owned())
            .await
            .map_err(|_| WARDROBE_BUSY)?
            .map_err(internal)?;
        Ok(WardrobePlaces { _member: member, _site: site })
    }

    /// Sends a member's read once it is admitted, and lets its places go as soon as the answer starts: its body,
    /// however slowly the member's network takes it, holds none of them.
    async fn read(&self, state: &AppState, user: &User, call: Call) -> ApiResult<Response> {
        let places = self.admit(state, user, &client_address(&call.headers)).await?;
        let started =
            tokio::time::timeout(self.first_byte, forward(state, &user.username, call, Some(MEMBER_TIMEOUT), true))
                .await;
        drop(places);
        started.unwrap_or(Err(TIMED_OUT))
    }

    /// Members with a wardrobe read waiting for its places or for the character server's answer to start.
    pub fn members_reading(&self) -> usize {
        self.members.keys()
    }
}

/// A request body for the character server that fails once it stalls longer than [`BODY_IDLE`] between two pieces, so
/// an upload that stops coming does not hold the request forever.
fn paced(body: Body) -> impl futures_util::Stream<Item = Result<Bytes, std::io::Error>> + Send + 'static {
    futures_util::stream::unfold(Some(body.into_data_stream()), |stream| async move {
        let mut stream = stream?;
        match tokio::time::timeout(BODY_IDLE, stream.next()).await {
            Ok(Some(Ok(chunk))) => Some((Ok(chunk), Some(stream))),
            Ok(Some(Err(error))) => Some((Err(std::io::Error::other(error)), None)),
            Ok(None) => None,
            Err(_) => Some((Err(std::io::Error::new(std::io::ErrorKind::TimedOut, "the upload stalled")), None)),
        }
    })
}

/// The HMAC key exactly as the character server's `auth.py` (backend/src) derives it: the stripped secret, used decoded when Python's
/// `base64.b64decode(secret, validate=False)` yields at least 32 bytes, otherwise as its UTF-8 bytes.
pub fn hmac_key(secret: &str) -> Vec<u8> {
    let secret = secret.trim();
    python_b64decode(secret)
        .filter(|decoded| decoded.len() >= MIN_SECRET_BYTES)
        .unwrap_or_else(|| secret.as_bytes().to_vec())
}

/// CPython's non-strict `binascii.a2b_base64` up to 3.12 (the character server pins 3.11): characters outside the
/// alphabet are skipped, a complete `=` run ends the input, and a dangling partial quad is an error. A `str` argument
/// must be ASCII.
fn python_b64decode(text: &str) -> Option<Vec<u8>> {
    if !text.is_ascii() {
        return None;
    }
    let mut out = Vec::with_capacity(text.len() / 4 * 3);
    let (mut quad, mut pads, mut left) = (0u8, 0u8, 0u8);
    for byte in text.bytes() {
        if byte == b'=' {
            if quad >= 2 {
                pads += 1;
                if quad + pads >= 4 {
                    return Some(out);
                }
            }
            continue;
        }
        let value = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => continue,
        };
        pads = 0;
        match quad {
            0 => left = value,
            1 => {
                out.push(left << 2 | value >> 4);
                left = value & 0x0f;
            }
            2 => {
                out.push(left << 4 | value >> 2);
                left = value & 0x03;
            }
            _ => out.push(left << 6 | value),
        }
        quad = (quad + 1) % 4;
    }
    (quad == 0).then_some(out)
}

/// A five-minute HS256 access token for the character server, as its operator (`owner_id`).
pub fn operator_token(token: &FactoryToken, username: &str) -> String {
    scoped_token(token, username, false)
}

/// The operator's token, marked `MEMBER` for a member's wardrobe read: the character server then lists only what
/// members may see and serves only the part files its wardrobe offers (`auth.py` still requires `ADMIN`).
pub fn member_token(token: &FactoryToken, username: &str) -> String {
    scoped_token(token, username, true)
}

fn scoped_token(token: &FactoryToken, username: &str, member: bool) -> String {
    let now = epoch_seconds();
    let roles = if member { json!(["ADMIN", "MEMBER"]) } else { json!(["ADMIN"]) };
    let claims = json!({
        "sub": token.owner_id.to_string(),
        "userId": token.owner_id,
        "roles": roles,
        "token_type": "access",
        "name": username,
        "iss": token.issuer,
        "aud": token.audience,
        "iat": now,
        "exp": now + OPERATOR_TOKEN_SECONDS,
    });
    let header = URL_SAFE_NO_PAD.encode(br#"{"alg":"HS256","typ":"JWT"}"#);
    let payload = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&claims).unwrap_or_default());
    let signing = format!("{header}.{payload}");
    let signature = URL_SAFE_NO_PAD.encode(hmac_sha256(&token.key, signing.as_bytes()));
    format!("{signing}.{signature}")
}

fn factory(state: &AppState) -> ApiResult<&Factory> {
    state.config.factory.as_ref().ok_or(UNAVAILABLE)
}

/// Refuses up front when this server has no character server to reach.
pub fn configured(state: &AppState) -> ApiResult<()> {
    factory(state).map(|_| ())
}

/// The HTTP client for the character server and the files it points to. It follows no redirect by itself: `fetch_file`
/// decides where a file may be fetched from.
pub fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(READ_TIMEOUT)
        .build()
        .expect("HTTP client")
}

/// Sends one request to the character server. When its instance may have powered itself off this asks EC2 first,
/// and a request that cannot reach it wakes it (`studio_power`): the caller then gets `studio_waking` or
/// `studio_stopping` to retry. Its CloudFront answers 502 or 504 while the instance is down or booting.
async fn send(state: &AppState, request: reqwest::RequestBuilder) -> ApiResult<reqwest::Response> {
    if let Some(asleep) = state.power.before().await {
        return Err(asleep);
    }
    match request.send().await {
        Ok(response)
            if matches!(response.status(), reqwest::StatusCode::BAD_GATEWAY | reqwest::StatusCode::GATEWAY_TIMEOUT) =>
        {
            match state.power.after_failure().await {
                Some(asleep) => Err(asleep),
                None => Ok(response),
            }
        }
        Ok(response) => {
            state.power.answered();
            Ok(response)
        }
        Err(error) => {
            let failure = if error.is_timeout() { TIMED_OUT } else { UNAVAILABLE };
            // Without the address: a presigned one carries its signature in the query.
            tracing::warn!(error = %error.without_url(), "Character server request failed");
            Err(state.power.after_failure().await.unwrap_or(failure))
        }
    }
}

fn signed(request: reqwest::RequestBuilder, factory: &Factory, username: &str) -> reqwest::RequestBuilder {
    signed_as(request, factory, username, false)
}

fn signed_as(
    request: reqwest::RequestBuilder,
    factory: &Factory,
    username: &str,
    member: bool,
) -> reqwest::RequestBuilder {
    let request = match &factory.token {
        Some(token) => {
            request.bearer_auth(if member { member_token(token, username) } else { operator_token(token, username) })
        }
        None => request,
    };
    // The scope and the name go as headers as well: the studio's nginx signs a request without a token in as its owner
    // (no FACTORY_JWT_SECRET here), and the character server reads them there. A browser's own headers never get this
    // far (see FORWARDED_REQUEST_HEADERS). The studio's CloudFront keys its cache on the scope (backend/infra/ec2.yaml).
    let request = if member { request.header("x-studio-scope", "member") } else { request };
    let request = match HeaderValue::from_str(username) {
        Ok(name) => request.header("x-studio-user", name),
        Err(_) => request,
    };
    let request = match &factory.gateway_key {
        Some(key) => request.header("x-gateway-key", key),
        None => request,
    };
    match &factory.api_key {
        Some(key) => request.header("x-api-key", key),
        None => request,
    }
}

/// The paths the character studio's screens call; this server answers them under the same names, so the screens run
/// unchanged inside the app.
const STUDIO_PREFIXES: [&str; 4] = ["avatar-factory", "studio", "avatar-blueprints", "characters"];

/// Whether `path` (the full request path) belongs to the studio, including the admins' `/api/factory/*`.
pub fn is_studio_path(path: &str) -> bool {
    path.strip_prefix("/api/").is_some_and(|rest| {
        rest.starts_with("factory/")
            || STUDIO_PREFIXES
                .iter()
                .any(|prefix| rest.strip_prefix(prefix).is_some_and(|tail| tail.is_empty() || tail.starts_with('/')))
    })
}

pub fn router() -> Router<AppState> {
    let mut router = Router::new().route("/api/factory/{*path}", any(proxy));
    for prefix in STUDIO_PREFIXES {
        router = router
            .route(&format!("/api/{prefix}"), any(studio))
            .route(&format!("/api/{prefix}/{{*rest}}"), any(studio));
    }
    router
}

/// What a studio request needs from whoever sends it (permissions are in `rebac`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Need {
    /// Any signed-in member: reading the wardrobe (bodies, parts, colours, previews) and the part models it puts on.
    Member,
    /// `studio_viewer` (an operator or a catalog editor), reading anything else.
    Read,
    /// `operator`, changing the studio's records; `FACTORY_ACCESS=write` or more.
    Write,
    /// `paid_operator`, starting work that can cost money; `FACTORY_ACCESS=paid` and budget left this month.
    Paid,
}

/// Uploads, selections, and work the character server does on its own machine (Blender fitting, image crops, procedural
/// textures, tracing, 2D rigs and motions, baking saved faces), none of which asks a paid provider for anything. Every
/// other POST is treated as paid: the character server starts generation, rigging, retries and resumes with POSTs, and
/// a new one must not slip through as free. A rig transfer ([`RIG_TRANSFER`]) is local work too, but the assembly after
/// it requests the job's default faces from the image provider when they were never made: it is paid exactly when the
/// character server says so ([`transfer_paid`]).
const FREE_POSTS: [&[&str]; 23] = [
    &["avatar-factory", "jobs", "*", "native-parts", "select"],
    // Fitting the generated parts to the body, and fitting one again, without a provider request.
    &["avatar-factory", "jobs", "*", "native-parts"],
    &["avatar-factory", "jobs", "*", "native-parts", "refit"],
    &["avatar-factory", "jobs", "*", "native-parts", "*", "review"],
    &["avatar-factory", "base-bodies", "glb-assets"],
    &["avatar-factory", "meshy-options", "texture-assets"],
    &["avatar-factory", "part-batches", "split-sheet"],
    &["avatar-blueprints", "assets"],
    &["studio", "glb-assets"],
    &["studio", "glb-assets", "upload"],
    &["studio", "animals", "references"],
    &["studio", "textures"],
    &["studio", "generations", "*", "vector"],
    &["studio", "generations", "*", "rig"],
    &["studio", "generations", "*", "motions"],
    // A face drawn, picked from saved PNGs, or already generated, baked into the body.
    &["studio", "bodies", "*", "*", "expressions"],
    &["studio", "bodies", "*", "*", "expressions", "overlay"],
    &["studio", "bodies", "*", "*", "expression-generations", "*", "bake"],
    &["characters"],
    &["characters", "*", "sources"],
    &["characters", "*", "actions", "inspect_model"],
    &["characters", "*", "actions", "organize_parts"],
    &["characters", "*", "actions", "record_review"],
];

/// The POSTs for which the character server requires an `Idempotency-Key` and keeps one piece of work per key: a
/// request sent again with the same key gets the work already started. Among paid POSTs, only on these does the monthly
/// budget count a key once; the other paid POSTs ignore the header, so each of their requests counts.
const KEYED_POSTS: [&[&str]; 17] = [
    &["studio", "layouts", "interpret"],
    &["avatar-factory", "jobs", "*", "native-parts", "*", "review"],
    &["avatar-factory", "base-bodies"],
    &["avatar-factory", "base-bodies", "glb"],
    &["avatar-factory", "image-jobs"],
    &["avatar-factory", "jobs", "*", "rig-transfer"],
    &["avatar-factory", "jobs", "*", "stages", "*", "resume"],
    &["avatar-factory", "part-batches"],
    &["avatar-factory", "variants"],
    &["avatar-factory", "variants", "single-part"],
    &["characters", "*", "actions", "*"],
    &["studio", "animals"],
    &["studio", "animals", "*", "regenerate"],
    &["studio", "bodies", "*", "*", "expression-generations"],
    &["studio", "bodies", "*", "*", "expression-generations", "batch"],
    &["studio", "generations"],
    &["studio", "glb-assets", "*", "prepare"],
];

/// A job's rig transfer, which [`need`] counts paid until the character server says otherwise ([`transfer_paid`]).
const RIG_TRANSFER: &[&str] = &["avatar-factory", "jobs", "*", "rig-transfer"];

/// Whether `segments` are one of `patterns`, a `*` standing for any one segment.
fn listed(patterns: &[&[&str]], segments: &[&str]) -> bool {
    patterns.iter().any(|pattern| {
        pattern.len() == segments.len() && pattern.iter().zip(segments).all(|(want, got)| *want == "*" || want == got)
    })
}

/// Whether `call` starts a rig transfer.
fn is_transfer(call: &Call) -> bool {
    let segments: Vec<&str> = call.segments.iter().map(String::as_str).collect();
    call.method == Method::POST && listed(&[RIG_TRANSFER], &segments)
}

/// Whether the rig transfer at `segments` costs money: the `paid` of the transfer's state on the character server
/// (whether the assembly after it will make the job's default faces), the very field its screen shows the cost by, read
/// as the operator right before the transfer is sent, within [`TRANSFER_STATE_WAIT`]. A state without a clear `false`
/// is paid.
async fn transfer_paid(state: &AppState, username: &str, segments: &[String]) -> ApiResult<bool> {
    let status = tokio::time::timeout(TRANSFER_STATE_WAIT, fetch_json(state, username, &segments.join("/")))
        .await
        .unwrap_or(Err(TIMED_OUT))?;
    Ok(status.as_ref().and_then(|status| status["paid"].as_bool()) != Some(false))
}

/// The policy for one studio request; `segments` are its path below `/api/`, read by [`path_segments`], e.g.
/// `avatar-factory`, `wardrobe`, `bodies`.
fn need(method: &Method, segments: &[String]) -> Need {
    let segments: Vec<&str> = segments.iter().map(String::as_str).collect();
    if matches!(*method, Method::GET | Method::HEAD) {
        let member = match segments.as_slice() {
            ["avatar-factory", "wardrobe", ..] => true,
            // The part models a member puts on; the whole assembly is the studio's own.
            ["avatar-factory", "jobs", _, "native-parts", _, file] => {
                file.ends_with(".glb") && !matches!(*file, "model.glb" | "model.runtime.glb")
            }
            _ => false,
        };
        return if member { Need::Member } else { Need::Read };
    }
    if *method == Method::POST && !listed(&FREE_POSTS, &segments) { Need::Paid } else { Need::Write }
}

const READ_ONLY: ApiError = forbidden("factory_read_only", "이 서버에서는 캐릭터 스튜디오를 읽기만 할 수 있습니다.");
const PAID_OFF: ApiError = forbidden("factory_paid_off", "이 서버에서는 비용이 드는 캐릭터 작업을 시작할 수 없습니다.");
const BUDGET_SPENT: ApiError =
    ApiError::new(StatusCode::TOO_MANY_REQUESTS, "factory_budget", "이번 달 유료 캐릭터 작업 한도를 다 썼습니다.");

/// The paid requests of this month (UTC) that count against its budget: every one that may have started work. One
/// still in flight, or whose answer was never recorded, counts, and so does one that timed out (504). One the character
/// server refused before starting anything started nothing: as it came (400, 404, 405, 413, 422, 429), against the state
/// it found (409: a stage already running or changed, a job changed, a transfer unavailable, a key reused for another
/// request), or unstarted (503); nor did one this server never got to it or whose credentials it refused (this server's
/// own errors, `upstream` false). Any other answer of the character server's counts, its server errors too: its work
/// may have reached a provider before it failed. Rows recorded before `upstream` was kept (NULL) count no server error
/// but a timeout, as they did then.
const COUNTED: &str = "paid AND created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    AND (status IS NULL OR status = 504
      OR (status NOT IN (400, 404, 405, 409, 413, 422, 429, 503) AND (status < 500 OR upstream)))";

/// Paid studio requests counted this month. Requests sent again with the same `Idempotency-Key` to the same path are
/// one: only requests to [`KEYED_POSTS`] keep their key, and the character server answers their replays with the work
/// it already started.
async fn paid_this_month(db: impl PgExecutor<'_>) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar(&format!(
        "SELECT count(*) FILTER (WHERE idempotency_key IS NULL)
              + count(DISTINCT (path, idempotency_key)) FILTER (WHERE idempotency_key IS NOT NULL)
         FROM factory_requests WHERE {COUNTED}"
    ))
    .fetch_one(db)
    .await
}

/// Whether the month's paid budget refuses a request to `path`: a replay of a counted request (by its key) costs
/// nothing more, so it passes even when the budget is spent.
async fn budget_spent(
    connection: &mut PgConnection,
    monthly: i64,
    path: &str,
    key: Option<&str>,
) -> Result<bool, sqlx::Error> {
    if let Some(key) = key {
        let replay: bool = sqlx::query_scalar(&format!(
            "SELECT EXISTS (SELECT 1 FROM factory_requests WHERE {COUNTED} AND path = $1 AND idempotency_key = $2)"
        ))
        .bind(path)
        .bind(key)
        .fetch_one(&mut *connection)
        .await?;
        if replay {
            return Ok(false);
        }
    }
    Ok(paid_this_month(&mut *connection).await? >= monthly)
}

/// The `Idempotency-Key` of a POST to one of [`KEYED_POSTS`], which the studio's screens send with every change and
/// resend on a retry. Elsewhere the character server ignores the header, so it is not kept.
fn idempotency_key(method: &Method, segments: &[String], headers: &HeaderMap) -> Option<String> {
    let segments: Vec<&str> = segments.iter().map(String::as_str).collect();
    if *method != Method::POST || !listed(&KEYED_POSTS, &segments) {
        return None;
    }
    let key = headers.get("idempotency-key")?.to_str().ok()?.trim();
    (!key.is_empty() && key.len() <= 200).then(|| key.to_owned())
}

const NO_SUCH_PATH: ApiError = not_found("not_found", "찾을 수 없습니다.");

fn hex_digit(byte: u8) -> Option<u8> {
    char::from(byte).to_digit(16).map(|digit| digit as u8)
}

/// One request path segment as the character server will read it: percent-decoded once. None when it could mean
/// something else on the way: empty, `.` or `..`, encoded twice (a `%` is left after decoding), a separator, a control
/// character, or bytes that are not UTF-8.
fn path_segment(raw: &str) -> Option<String> {
    let bytes = raw.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        if bytes[at] == b'%' {
            let digits = bytes.get(at + 1..at + 3)?;
            decoded.push(hex_digit(digits[0])? << 4 | hex_digit(digits[1])?);
            at += 3;
        } else {
            decoded.push(bytes[at]);
            at += 1;
        }
    }
    let text = String::from_utf8(decoded).ok()?;
    let plain = !text.is_empty()
        && text != "."
        && text != ".."
        && !text.chars().any(|c| c.is_control() || matches!(c, '/' | '\\' | '%'));
    plain.then_some(text)
}

/// A request path below `/api/` as the client wrote it, read once into the segments both the policy and the character
/// server get, so they cannot disagree about what was asked for; `NO_SUCH_PATH` unless every segment passes
/// [`path_segment`].
fn path_segments(raw: &str) -> ApiResult<Vec<String>> {
    raw.split('/').map(path_segment).collect::<Option<_>>().ok_or(NO_SUCH_PATH)
}

/// A studio request, its path already read: the policy classifies, and the character server is sent, these segments.
struct Call {
    method: Method,
    headers: HeaderMap,
    segments: Vec<String>,
    query: Option<String>,
    body: Body,
}

impl Call {
    /// `path` is the request path below `/api/` (or `/api/factory/`), still as the client wrote it.
    fn read(method: Method, headers: HeaderMap, path: &str, query: Option<String>, body: Body) -> ApiResult<Self> {
        Ok(Self { method, headers, segments: path_segments(path)?, query, body })
    }
}

/// `/api/{avatar-factory,studio,avatar-blueprints,characters}/*`: the studio's own API, checked against [`need`] and the
/// server's [`FactoryAccess`], then sent on signed as the operator. Changes are recorded in `factory_requests`.
async fn studio(
    State(state): State<AppState>,
    method: Method,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    RawQuery(query): RawQuery,
    body: Body,
) -> ApiResult<Response> {
    let started = Instant::now();
    let call = Call::read(method, headers, uri.path().strip_prefix("/api/").unwrap_or_default(), query, body)?;
    let need = need(&call.method, &call.segments);
    let transfer = is_transfer(&call);
    let user = match need {
        Need::Member => current_user(&state, &call.headers).await?,
        Need::Read => require(&state, &call.headers, STUDIO_VIEWER).await?,
        Need::Write => require(&state, &call.headers, OPERATOR).await?,
        // An operator may ask for a rig transfer: it takes a paid operator only once it turns out to cost money.
        Need::Paid if transfer => require(&state, &call.headers, OPERATOR).await?,
        Need::Paid => require(&state, &call.headers, PAID_OPERATOR).await?,
    };
    let need = match transfer {
        true if !transfer_paid(&state, &user.username, &call.segments).await? => Need::Write,
        true => require(&state, &call.headers, PAID_OPERATOR).await.map(|_| Need::Paid)?,
        false => need,
    };
    relay(&state, &user, need, call, started).await
}

/// `/api/factory/*`: the character server's own `/api/*`, signed in as its operator. Reads (model previews on /admin)
/// are for `studio_viewer`, anything else for admins; a change then takes the road the studio's own routes take, under
/// the same server-wide ceiling and record. Bodies stream both ways.
async fn proxy(
    State(state): State<AppState>,
    method: Method,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    RawQuery(query): RawQuery,
    body: Body,
) -> ApiResult<Response> {
    let started = Instant::now();
    let call = Call::read(method, headers, uri.path().strip_prefix("/api/factory/").unwrap_or_default(), query, body)?;
    let read = matches!(call.method, Method::GET | Method::HEAD);
    let user = require(&state, &call.headers, if read { STUDIO_VIEWER } else { ADMIN }).await?;
    let need = match need(&call.method, &call.segments) {
        Need::Paid if is_transfer(&call) && !transfer_paid(&state, &user.username, &call.segments).await? => {
            Need::Write
        }
        need => need,
    };
    relay(&state, &user, need, call, started).await
}

/// How long a request may take in all, its answer included: a member's read, and a change that sends JSON or nothing.
/// A change that sends a file takes as long as the file and the connection need, and staff reads are not bounded.
fn time_limit(need: Need, call: &Call) -> Option<Duration> {
    let json = call
        .headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.starts_with("application/json"));
    match need {
        Need::Member => Some(MEMBER_TIMEOUT),
        Need::Write | Need::Paid if json || call.body.size_hint().exact() == Some(0) => Some(CHANGE_TIMEOUT),
        Need::Read | Need::Write | Need::Paid => None,
    }
}

/// What every studio request goes through once its sender is known: the server-wide ceiling (`FACTORY_ACCESS` and the
/// month's paid budget), the record of a change in `factory_requests`, then the request itself. `started` is when the
/// request came in, which its time limit ([`time_limit`]) counts from.
async fn relay(state: &AppState, user: &User, need: Need, call: Call, started: Instant) -> ApiResult<Response> {
    let factory = factory(state)?;
    let paid = need == Need::Paid;
    let key = idempotency_key(&call.method, &call.segments, &call.headers);
    match need {
        Need::Write if factory.access < FactoryAccess::Write => return Err(READ_ONLY),
        Need::Paid if factory.access < FactoryAccess::Paid => return Err(PAID_OFF),
        // Refused before the sleeping studio is woken for it, and counted again under the lock when it is recorded.
        Need::Paid => {
            let path = call.segments.join("/");
            let mut connection = state.db.acquire().await?;
            if budget_spent(&mut connection, factory.paid_monthly, &path, key.as_deref()).await? {
                return Err(BUDGET_SPENT);
            }
        }
        _ => {}
    }
    let record = if matches!(need, Need::Write | Need::Paid) {
        // A change the sleeping studio cannot take is not recorded (nor counted against the paid budget).
        if let Some(asleep) = state.power.before().await {
            return Err(asleep);
        }
        Some(record_change(state, factory, user, &call.method, &call.segments, paid, key.as_deref()).await?)
    } else {
        None
    };
    // Counted from the request's start: a rig transfer's state read, the budget check, waking check and record above
    // come out of the same limit.
    let timeout = time_limit(need, &call).map(|limit| limit.saturating_sub(started.elapsed()));
    // A member's wardrobe read goes out member-scoped (see `signed_as`), under the wardrobe's places and waits; studio
    // staff keep the operator's full view on the same routes.
    let member = need == Need::Member
        && !Checker::new(&state.db).allows(Subject::User(user.id), &STUDIO_VIEWER).await.unwrap_or(false);
    let response = if member {
        state.wardrobe.read(state, user, call).await
    } else {
        forward(state, &user.username, call, timeout, false).await
    };
    if let Some(id) = record {
        let status =
            response.as_ref().map_or_else(|error| error.status.as_u16(), |response| response.status().as_u16());
        let saved = sqlx::query("UPDATE factory_requests SET status = $2, upstream = $3 WHERE id = $1")
            .bind(id)
            .bind(status as i16)
            .bind(response.is_ok())
            .execute(&state.db)
            .await;
        if let Err(error) = saved {
            tracing::warn!(%error, "could not record a studio request's status");
        }
    }
    response
}

/// `GET /api/catalog/admin/factory-usage`: how far the studio reaches from here, whether members' wardrobe reads are
/// scoped (`memberScope`), and this month's paid requests. They always are: each one is marked `x-studio-scope: member`
/// for the studio, which narrows it whether or not a `MEMBER` token comes with it (see [`signed_as`]).
pub async fn usage(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    require(&state, &headers, STUDIO_VIEWER).await?;
    let Some(factory) = state.config.factory.as_ref() else {
        return Ok(Json(json!({"connected": false})));
    };
    Ok(Json(json!({
        "connected": true,
        "access": factory.access,
        "memberScope": true,
        "paidThisMonth": paid_this_month(&state.db).await?,
        "paidMonthly": factory.paid_monthly,
    })))
}

/// Writes a change down before it is sent, and returns its record's id. The month's paid requests are counted under a
/// lock held until the record is saved, so concurrent requests cannot spend more between them than the budget has left.
async fn record_change(
    state: &AppState,
    factory: &Factory,
    user: &User,
    method: &Method,
    segments: &[String],
    paid: bool,
    key: Option<&str>,
) -> ApiResult<i64> {
    let path = segments.join("/");
    let mut tx = state.db.begin().await?;
    if paid {
        sqlx::query("SELECT pg_advisory_xact_lock($1)").bind(PAID_LOCK).execute(&mut *tx).await?;
        if budget_spent(&mut tx, factory.paid_monthly, &path, key).await? {
            tx.rollback().await?;
            return Err(BUDGET_SPENT);
        }
    }
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO factory_requests (user_id, method, path, paid, idempotency_key) VALUES ($1, $2, $3, $4, $5)
         RETURNING id",
    )
    .bind(user.id)
    .bind(method.as_str())
    .bind(&path)
    .bind(paid)
    .bind(key)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    if paid {
        tracing::warn!(user = %user.username, %method, %path, "paid studio request");
    }
    Ok(id)
}

/// `FACTORY_URL/api/<segments>?<query>`, every segment encoded again: the character server reads exactly the segments
/// the policy saw, however the client wrote them.
fn target(factory: &Factory, segments: &[String], query: Option<&str>) -> ApiResult<reqwest::Url> {
    let mut url = reqwest::Url::parse(&factory.url).map_err(|error| {
        tracing::error!(%error, "FACTORY_URL is not a URL");
        UNAVAILABLE
    })?;
    url.path_segments_mut()
        .map_err(|()| UNAVAILABLE)?
        .extend(std::iter::once("api").chain(segments.iter().map(String::as_str)));
    url.set_query(query);
    Ok(url)
}

/// The character server's URL for one of this server's own paths under `/api/` (`a/b/c`, with `?d=e` when it has a
/// query), whose segments are ids already checked; they are read like a request's all the same.
fn api_url(factory: &Factory, api_path: &str) -> ApiResult<reqwest::Url> {
    let (path, query) = api_path.split_once('?').map_or((api_path, None), |(path, query)| (path, Some(query)));
    let segments = path_segments(path).map_err(|_| internal(format!("{api_path} is not a character server path")))?;
    target(factory, &segments, query)
}

/// Sends one request to the character server's `/api/` as the operator and streams its answer back, all of it within
/// `timeout` when one is given.
async fn forward(
    state: &AppState,
    username: &str,
    call: Call,
    timeout: Option<Duration>,
    member: bool,
) -> ApiResult<Response> {
    let factory = factory(state)?;
    let url = target(factory, &call.segments, call.query.as_deref())?;
    let read = matches!(call.method, Method::GET | Method::HEAD);
    let mut request = state.http.request(call.method, url);
    if let Some(timeout) = timeout {
        request = request.timeout(timeout);
    }
    if !read {
        request = request.body(reqwest::Body::wrap_stream(paced(call.body)));
    }
    for name in FORWARDED_REQUEST_HEADERS {
        if let Some(value) = call.headers.get(&name) {
            request = request.header(name, value.clone());
        }
    }
    let upstream = send(state, signed_as(request, factory, username, member)).await?;
    if matches!(upstream.status(), reqwest::StatusCode::UNAUTHORIZED | reqwest::StatusCode::FORBIDDEN) {
        tracing::error!(status = %upstream.status(), "Character server refused this server's credentials");
        return Err(FACTORY_AUTH);
    }
    let mut response = Response::builder().status(upstream.status().as_u16());
    for name in FORWARDED_RESPONSE_HEADERS {
        if let Some(value) = upstream.headers().get(name.as_str()) {
            response = response.header(name, value.as_bytes());
        }
    }
    response.body(Body::from_stream(upstream.bytes_stream())).map_err(internal)
}

fn unavailable(error: reqwest::Error) -> ApiError {
    // Without the address: a presigned one carries its signature in the query.
    tracing::warn!(error = %error.without_url(), "Character server request failed");
    UNAVAILABLE
}

/// How much of a download has arrived, and the size the server announced (0 when it did not).
#[derive(Default)]
pub struct Received {
    pub bytes: AtomicUsize,
    pub total: AtomicUsize,
}

/// Only the configured origin and AWS-owned S3 endpoints can serve a redirected file. Arbitrary HTTPS destinations
/// could target the internal network. S3 hostnames cannot be registered or repointed by the upstream operator.
fn follows(location: &reqwest::Url, factory: &str) -> bool {
    let region = |name: &str| {
        let parts: Vec<_> = name.split('-').collect();
        (3..=4).contains(&parts.len())
            && matches!(parts[0], "ap" | "us" | "eu" | "sa" | "ca" | "me" | "af" | "il" | "mx")
            && parts[1..parts.len() - 1].iter().all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_lowercase()))
            && parts.last().is_some_and(|p| p.parse::<u8>().is_ok_and(|n| n > 0))
    };
    let own = reqwest::Url::parse(factory).is_ok_and(|own| own.origin() == location.origin());
    let s3 = location.host_str().is_some_and(|host| {
        let Some(prefix) = host.strip_suffix(".amazonaws.com") else { return false };
        let labels: Vec<_> = prefix.split('.').collect();
        let at = labels.iter().position(|label| *label == "s3" || label.starts_with("s3-"));
        at.is_some_and(|at| {
            let endpoint = &labels[at..];
            ((endpoint.len() == 1 && (endpoint[0] == "s3" || endpoint[0].strip_prefix("s3-").is_some_and(region)))
                || (endpoint.len() == 2 && endpoint[0] == "s3" && region(endpoint[1])))
                && at <= 1
        })
    });
    (own || (location.scheme() == "https" && location.port().is_none() && s3))
        && location.username().is_empty()
        && location.password().is_none()
}

/// A file under the character server's `/api/`, at most `limit` bytes, counting what has arrived into `received` as it
/// streams in. Its files answer with a presigned S3 redirect, followed here (see [`follows`]) without the operator
/// token or key.
pub async fn fetch_file(
    state: &AppState,
    username: &str,
    api_path: &str,
    limit: usize,
    received: Option<&Received>,
) -> ApiResult<Vec<u8>> {
    let factory = factory(state)?;
    let url = api_url(factory, api_path)?;
    let mut response = send(state, signed(state.http.get(url), factory, username).timeout(FILE_TIMEOUT)).await?;
    if response.status().is_redirection() {
        let location = response
            .headers()
            .get(header::LOCATION.as_str())
            .and_then(|v| v.to_str().ok())
            .and_then(|v| response.url().join(v).ok())
            .ok_or(UNAVAILABLE)?;
        if !follows(&location, &factory.url) {
            // Only where it points: a presigned address carries its signature in the query.
            let to = location.origin().ascii_serialization();
            tracing::warn!(%to, api_path, "Character server redirected a file elsewhere");
            return Err(UNAVAILABLE);
        }
        response = state.http.get(location).timeout(FILE_TIMEOUT).send().await.map_err(unavailable)?;
    }
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Err(not_found("factory_file_not_found", "캐릭터 서버에 그 파일이 없습니다."));
    }
    if !response.status().is_success() {
        return Err(UNAVAILABLE);
    }
    if response.content_length().is_some_and(|length| length as usize > limit) {
        return Err(TOO_LARGE);
    }
    if let (Some(received), Some(length)) = (received, response.content_length()) {
        received.total.store(length as usize, Ordering::Relaxed);
    }
    // Sized once for what the server announced, not grown chunk by chunk up to a model's 64 MB.
    let mut bytes = Vec::with_capacity(response.content_length().map_or(0, |length| (length as usize).min(limit)));
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(unavailable)?;
        if chunk.len() > limit.saturating_sub(bytes.len()) {
            return Err(TOO_LARGE);
        }
        bytes.extend_from_slice(&chunk);
        if let Some(received) = received {
            received.bytes.store(bytes.len(), Ordering::Relaxed);
        }
    }
    Ok(bytes)
}

/// The body of a JSON answer, read up to [`MAX_JSON_BYTES`]: a larger one is not read on.
async fn read_json(response: reqwest::Response) -> ApiResult<Value> {
    if response.content_length().is_some_and(|length| length > MAX_JSON_BYTES as u64) {
        return Err(UNAVAILABLE);
    }
    let mut bytes = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(unavailable)?;
        if chunk.len() > MAX_JSON_BYTES.saturating_sub(bytes.len()) {
            tracing::warn!("Character server sent more JSON than is read");
            return Err(UNAVAILABLE);
        }
        bytes.extend_from_slice(&chunk);
    }
    tokio::task::spawn_blocking(move || serde_json::from_slice(&bytes))
        .await
        .map_err(internal)?
        .map_err(|_| UNAVAILABLE)
}

/// JSON from the character server's `/api/`; None for each status in `absent`. Its job listing answers 503
/// `listing_pending` while a cold snapshot is still being read, so that is retried a few times.
async fn fetch_json_but(
    state: &AppState,
    username: &str,
    api_path: &str,
    absent: &[reqwest::StatusCode],
    member: bool,
) -> ApiResult<Option<Value>> {
    let factory = factory(state)?;
    let url = api_url(factory, api_path)?;
    for attempt in 1..=LISTING_ATTEMPTS {
        let request = signed_as(state.http.get(url.clone()), factory, username, member).timeout(JSON_TIMEOUT);
        let response = send(state, request).await?;
        match response.status() {
            status if absent.contains(&status) => return Ok(None),
            status if status.is_success() => return read_json(response).await.map(Some),
            reqwest::StatusCode::SERVICE_UNAVAILABLE if attempt < LISTING_ATTEMPTS => {
                tokio::time::sleep(LISTING_RETRY).await;
            }
            status => {
                tracing::warn!(%status, api_path, "Character server refused a read");
                return Err(UNAVAILABLE);
            }
        }
    }
    Err(UNAVAILABLE)
}

/// JSON from the character server's `/api/`, at most [`MAX_JSON_BYTES`]; None for a 404.
pub async fn fetch_json(state: &AppState, username: &str, api_path: &str) -> ApiResult<Option<Value>> {
    fetch_json_but(state, username, api_path, &[reqwest::StatusCode::NOT_FOUND], false).await
}

/// Like [`fetch_json`], and None for a 422 as well: the request was understood but does not apply (a colour palette
/// for a part without a texture).
pub async fn fetch_json_if_applicable(state: &AppState, username: &str, api_path: &str) -> ApiResult<Option<Value>> {
    let absent = [reqwest::StatusCode::NOT_FOUND, reqwest::StatusCode::UNPROCESSABLE_ENTITY];
    fetch_json_but(state, username, api_path, &absent, false).await
}

/// Like [`fetch_json`], read as a member reads the wardrobe: marked as a member's, so the character server narrows it to
/// what members may see (see [`signed_as`]).
pub async fn fetch_wardrobe_json(state: &AppState, username: &str, api_path: &str) -> ApiResult<Option<Value>> {
    fetch_json_but(state, username, api_path, &[reqwest::StatusCode::NOT_FOUND], true).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_decode_like_python_b64decode_when_32_bytes_or_more() {
        let raw: Vec<u8> = (0..48).collect();
        let encoded = base64::engine::general_purpose::STANDARD.encode(&raw);
        assert_eq!(hmac_key(&encoded), raw);
        assert_eq!(hmac_key(&format!("  {encoded}\n")), raw);
        let plain = "not base64 because of spaces and it is long enough!";
        assert_eq!(hmac_key(plain), plain.as_bytes());
        assert_eq!(hmac_key("c2hvcnQ="), b"c2hvcnQ=".to_vec());
        // A finished pad run ends the input, as in CPython.
        let padded = base64::engine::general_purpose::STANDARD.encode(&raw[..34]);
        assert_eq!(hmac_key(&format!("{padded}tail")), raw[..34].to_vec());
    }

    #[test]
    fn operator_tokens_carry_the_claims_auth_py_reads() {
        let token = FactoryToken {
            key: vec![1; 32],
            issuer: "mogaesup".into(),
            audience: "mogaesup-client".into(),
            owner_id: 1,
        };
        let jwt = operator_token(&token, "operator");
        let parts: Vec<&str> = jwt.split('.').collect();
        assert_eq!(parts.len(), 3);
        let claims: serde_json::Value = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(parts[1]).unwrap()).unwrap();
        assert_eq!(claims["userId"], 1);
        assert_eq!(claims["token_type"], "access");
        assert_eq!(claims["roles"][0], "ADMIN");
        let expected = URL_SAFE_NO_PAD.encode(hmac_sha256(&token.key, format!("{}.{}", parts[0], parts[1]).as_bytes()));
        assert_eq!(parts[2], expected);
        // A member's wardrobe read keeps ADMIN (auth.py requires it) and adds MEMBER, which narrows what is served.
        let member = member_token(&token, "member");
        let claims: serde_json::Value =
            serde_json::from_slice(&URL_SAFE_NO_PAD.decode(member.split('.').nth(1).unwrap()).unwrap()).unwrap();
        assert_eq!(claims["roles"], serde_json::json!(["ADMIN", "MEMBER"]));
    }

    fn read(path: &str) -> Option<Vec<String>> {
        path_segments(path).ok()
    }

    fn strings(segments: &[&str]) -> Vec<String> {
        segments.iter().map(|segment| (*segment).to_owned()).collect()
    }

    #[test]
    fn a_path_is_read_once_and_nothing_that_could_mean_another_survives() {
        assert_eq!(read("avatar-factory/wardrobe/bodies"), Some(strings(&["avatar-factory", "wardrobe", "bodies"])));
        // Decoded once: letters, spaces and UTF-8 pass, and come out as the characters they stand for.
        assert_eq!(read("studio/%ED%95%9C%EA%B8%80/a%20b/%77x"), Some(strings(&["studio", "한글", "a b", "wx"])));
        for refused in [
            "",
            "a/",
            "/a",
            "a//b",
            "a/./b",
            "a/../b",
            "a/..",
            "a/%2e/b",
            "a/%2e%2e/b",
            "a/.%2e/b",
            "a/%2e./b",
            "a/%2E%2E/b",
            "a/%252e%252e/b",
            "a/%252f",
            "a/..%2fb",
            "a/b%2Fc",
            "a/b%5cc",
            "a/b\\c",
            "a/%00",
            "a/%0a",
            "a/%7f",
            "a/%c2%85",
            "a/%ff",
            "a/%c3",
            "a/%",
            "a/%2",
            "a/%zz",
            "a/%+f",
            "a/100%",
        ] {
            assert_eq!(read(refused), None, "{refused:?}");
        }
    }

    #[test]
    fn what_a_request_needs_follows_the_segments_it_is_read_into() {
        let need_of = |method: &Method, path: &str| need(method, &read(path).unwrap());
        for path in ["avatar-factory/wardrobe/bodies", "avatar-factory/%77ardrobe/colors/j/hat"] {
            assert_eq!(need_of(&Method::GET, path), Need::Member, "{path}");
        }
        for path in [
            "avatar-factory/jobs/j1/native-parts/v2/body.glb",
            "avatar-factory/jobs/j1/native-parts/v2/hair.runtime.glb",
        ] {
            assert_eq!(need_of(&Method::GET, path), Need::Member, "{path}");
        }
        // The whole assembly is no part a member puts on.
        for path in [
            "avatar-factory/jobs",
            "avatar-factory/jobs/j1/native-parts/v2/model.json",
            "avatar-factory/jobs/j1/native-parts/v2/model.glb",
            "avatar-factory/jobs/j1/native-parts/v2/%6dodel.runtime.glb",
            "studio/catalog",
        ] {
            assert_eq!(need_of(&Method::GET, path), Need::Read, "{path}");
        }
        assert_eq!(need_of(&Method::HEAD, "avatar-factory/wardrobe/bodies"), Need::Member);
        // Uploads, selections and what the character server does on its own machine are free; every other POST starts
        // paid work.
        for path in [
            "avatar-factory/part-batches/split-sheet",
            "avatar-factory/jobs/j1/native-parts/select",
            "avatar-factory/jobs/j1/native-parts",
            "avatar-factory/jobs/j1/native-parts/refit",
            "avatar-factory/jobs/j1/native-parts/v2/review",
            "characters/c1/actions/inspect_model",
            "characters/c1/actions/organize_parts",
            "characters/c1/actions/record_review",
            "studio/glb-assets/upload",
            "studio/textures",
            "studio/generations/g1/vector",
            "studio/generations/g1/rig",
            "studio/generations/g1/motions",
            "studio/bodies/j1/v1/expressions",
            "studio/bodies/j1/v1/expressions/overlay",
            "studio/bodies/j1/v1/expression-generations/e1/bake",
            "characters",
        ] {
            assert_eq!(need_of(&Method::POST, path), Need::Write, "{path}");
        }
        for path in [
            "avatar-factory/part-batches",
            "avatar-factory/part-batches/b1/resume",
            "studio/%67enerations",
            "studio/generations/g1/resume",
            "studio/glb-assets/a1/prepare",
            "studio/bodies/j1/v1/expression-generations",
            "studio/bodies/j1/v1/expression-generations/e1/resume",
            "avatar-factory/jobs/j1/meshy/rig",
            "avatar-factory/jobs/j1/native-parts/v2",
            "characters/c1/actions/generate_mesh",
            "characters/c1/actions/inspect_model/extra",
            "studio/layouts/interpret",
            // Its assembly can request the job's default faces from the image provider.
            "avatar-factory/jobs/j1/rig-transfer",
        ] {
            assert_eq!(need_of(&Method::POST, path), Need::Paid, "{path}");
        }
        for method in [Method::PUT, Method::PATCH, Method::DELETE] {
            assert_eq!(need_of(&method, "studio/generations"), Need::Write, "{method}");
        }
    }

    #[test]
    fn a_key_is_kept_only_where_the_character_server_keeps_one_piece_of_work_per_key() {
        let mut headers = HeaderMap::new();
        headers.insert("idempotency-key", " k-1 ".parse().unwrap());
        let key = |method: &Method, path: &str| idempotency_key(method, &read(path).unwrap(), &headers);
        for path in ["studio/generations", "studio/%67enerations", "avatar-factory/jobs/j1/stages/meshy/resume"] {
            assert_eq!(key(&Method::POST, path).as_deref(), Some("k-1"), "{path}");
        }
        // These start their work again on every request, whatever key they carry.
        for path in
            ["studio/generations/g1/resume", "avatar-factory/jobs/j1/meshy/rig", "avatar-factory/jobs/j1/retry-images"]
        {
            assert_eq!(key(&Method::POST, path), None, "{path}");
        }
        assert_eq!(key(&Method::PUT, "studio/generations"), None);
        assert_eq!(idempotency_key(&Method::POST, &read("studio/generations").unwrap(), &HeaderMap::new()), None);
    }

    fn settings(url: &str) -> Factory {
        Factory {
            url: url.into(),
            api_key: None,
            token: None,
            access: FactoryAccess::Read,
            paid_monthly: 0,
            gateway_key: None,
            instance: None,
        }
    }

    fn call(method: Method, content_type: Option<&str>, body: Body) -> Call {
        let mut headers = HeaderMap::new();
        if let Some(kind) = content_type {
            headers.insert(header::CONTENT_TYPE, kind.parse().unwrap());
        }
        Call::read(method, headers, "studio/generations", None, body).unwrap()
    }

    #[test]
    fn a_change_sending_json_or_nothing_is_cut_short_of_cloudfront_and_a_file_is_not() {
        let json = || Body::from("{}");
        for (need, method, kind) in [
            (Need::Paid, Method::POST, Some("application/json")),
            (Need::Write, Method::PUT, Some("application/json; charset=utf-8")),
        ] {
            assert_eq!(time_limit(need, &call(method, kind, json())), Some(CHANGE_TIMEOUT), "{need:?} {kind:?}");
        }
        // A bake or a delete sends nothing at all.
        for method in [Method::POST, Method::DELETE] {
            assert_eq!(time_limit(Need::Write, &call(method, None, Body::empty())), Some(CHANGE_TIMEOUT));
        }
        // An upload takes as long as its file does, typed or not.
        for kind in [Some("model/gltf-binary"), Some("application/octet-stream"), Some(""), None] {
            assert_eq!(time_limit(Need::Write, &call(Method::POST, kind, Body::from(vec![7u8; 64]))), None, "{kind:?}");
        }
        assert_eq!(time_limit(Need::Member, &call(Method::GET, None, Body::empty())), Some(MEMBER_TIMEOUT));
        assert_eq!(time_limit(Need::Read, &call(Method::GET, None, Body::empty())), None);
        assert!(CHANGE_TIMEOUT < Duration::from_secs(60), "CloudFront waits a minute for this server");
    }

    #[tokio::test]
    async fn a_request_that_outlasts_its_time_is_answered_with_this_servers_json_504() {
        // A character server that takes the request and never answers.
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            let _taken = listener.accept().await;
            std::future::pending::<()>().await
        });
        let models = std::env::temp_dir().join(format!("models-{}", uuid::Uuid::new_v4().simple()));
        let config = crate::config::Config {
            origins: Vec::new(),
            google: None,
            kakao: None,
            cookie_secure: false,
            ticket_secret: vec![0; 32],
            models: crate::models::Models::open(models.to_str().unwrap()).unwrap(),
            model_sweep: false,
            factory: Some(settings(&url)),
            openai: Default::default(),
        };
        // Nothing here reads the database.
        let db = sqlx::postgres::PgPoolOptions::new().connect_lazy("postgres://127.0.0.1:1/none").unwrap();
        let state = AppState::new(db, config);
        let request = call(Method::POST, Some("application/json"), Body::from("{}"));
        let error = forward(&state, "operator", request, Some(Duration::from_millis(200)), false).await.unwrap_err();
        assert_eq!((error.status, error.code), (StatusCode::GATEWAY_TIMEOUT, "factory_timeout"));
        std::fs::remove_dir_all(models).unwrap();
    }

    #[test]
    fn the_character_server_is_sent_each_segment_encoded_again_and_the_query_as_it_came() {
        let factory = settings("http://127.0.0.1:8000");
        let url =
            target(&factory, &strings(&["avatar-factory", "a b", "한", "x?y#z"]), Some("version=v1&q=%20")).unwrap();
        assert_eq!(url.as_str(), "http://127.0.0.1:8000/api/avatar-factory/a%20b/%ED%95%9C/x%3Fy%23z?version=v1&q=%20");
        assert_eq!(target(&factory, &strings(&["health"]), None).unwrap().as_str(), "http://127.0.0.1:8000/api/health");
        // The callers' own paths carry their query in the string.
        let own = api_url(&factory, "avatar-factory/wardrobe/colors/j1/hat/mask?version=v2").unwrap();
        assert_eq!(own.as_str(), "http://127.0.0.1:8000/api/avatar-factory/wardrobe/colors/j1/hat/mask?version=v2");
        assert!(api_url(&factory, "avatar-factory/../jobs").is_err());
    }

    #[test]
    fn a_redirect_is_followed_only_to_s3_or_the_configured_origin() {
        let follow = |location: &str| follows(&reqwest::Url::parse(location).unwrap(), "http://127.0.0.1:8000");
        assert!(follow("https://bucket.s3.ap-northeast-2.amazonaws.com/key?X-Amz-Signature=1"));
        assert!(follow("http://127.0.0.1:8000/signed/a.glb"));
        for blocked in [
            "https://127.0.0.1/key",
            "https://169.254.169.254/key",
            "https://internal.local/key",
            "https://example.com/key",
            "https://bucket.s3.amazonaws.com.evil.test/key",
            "https://s3.evil.amazonaws.com/key",
            "https://bucket.s3.amazonaws.com:8443/key",
        ] {
            assert!(!follow(blocked), "{blocked}");
        }
        assert!(!follow("http://169.254.169.254/latest/meta-data/"));
        assert!(!follow("http://127.0.0.1:9000/signed/a.glb"));
        assert!(!follow("http://bucket.s3.amazonaws.com/key"));
        assert!(!follow("https://user:secret@bucket.s3.amazonaws.com/key"));
        assert!(!follow("https://user@bucket.s3.amazonaws.com/key"));
        assert!(!follow("http://user@127.0.0.1:8000/signed/a.glb"));
        assert!(!follow("file:///etc/passwd"));
        assert!(!follows(&reqwest::Url::parse("http://127.0.0.1:8000/x").unwrap(), "not a url"));
    }
}
