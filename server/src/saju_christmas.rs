//! 크리스마스 트리: through December a tree stands on every 사주 home's island, and anyone who sees the island hangs
//! gifts on it for its owner, signed in or not. A gift is a wrapping, a place on the tree and a few words. Nobody is
//! told who hung one, and the words stay sealed until Christmas (Seoul's), when the owner opens the gifts.
use std::sync::{Arc, Mutex};

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{delete, get, post, put},
};
use chrono::{DateTime, Datelike, FixedOffset, TimeZone, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgConnection, Row};
use uuid::Uuid;

use crate::{
    AppState,
    auth::{cookie, current_user, new_token, optional_user},
    error::{ApiError, ApiResult, bad, conflict, internal, not_found},
    homes::{same_owner, visible_home},
    security::{client_address, rate_limit},
};

/// Places for gifts on one tree (the migration's check on `slot`). A giver hangs as many as there are places free.
pub const SLOTS: i32 = 120;
const MESSAGE_MAX: usize = 200;
const MESSAGE_LINES: usize = 6;
const WRAPS: [&str; 6] = ["box", "sock", "bell", "star", "cane", "ball"];
const COLORS: [&str; 6] = ["red", "green", "gold", "blue", "white", "pink"];
/// Gifts one member hangs in the rate window (ten minutes), on every tree together; and those hung without an account
/// from one address.
const HANGS_PER_WINDOW: u32 = 30;
const GUEST_HANGS_PER_WINDOW: u32 = 12;
/// The cookie a browser keeps once a gift was hung from it without an account (`__Host-` where cookies are Secure).
const GUEST_COOKIE: &str = "mogaesup_gift";
const HOST_GUEST_COOKIE: &str = "__Host-mogaesup_gift";

const INVALID: ApiError = bad("invalid_gift", "선물의 포장과 자리, 글을 확인해 주세요.");
const CLOSED: ApiError = conflict("christmas_closed", "지금은 선물을 달 수 없어요.");
const NO_HOME: ApiError = conflict("no_home", "사주 집이 있는 섬에만 트리가 서요.");
const NOT_YET: ApiError = conflict("not_yet", "선물은 12월 25일부터 열 수 있어요.");
const NO_GIFT: ApiError = not_found("gift_not_found", "없는 선물이에요.");
const NO_TREE: ApiError = conflict("no_tree", "지금은 트리가 서 있지 않아요.");

/// The time the tree goes by: the server's own, unless one is set (a test, or `CHRISTMAS_NOW` for a look at another day
/// on a local server).
#[derive(Clone, Default)]
pub struct Clock(Arc<Mutex<Option<DateTime<Utc>>>>);

impl Clock {
    /// The server's clock, or the moment `CHRISTMAS_NOW` names (RFC 3339) held still.
    pub fn from_env() -> Self {
        let set = std::env::var("CHRISTMAS_NOW")
            .ok()
            .and_then(|value| DateTime::parse_from_rfc3339(value.trim()).ok())
            .map(|at| at.with_timezone(&Utc));
        Self(Arc::new(Mutex::new(set)))
    }

    pub fn set(&self, now: DateTime<Utc>) {
        *self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(now);
    }

    pub fn now(&self) -> DateTime<Utc> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).unwrap_or_else(Utc::now)
    }
}

/// One Christmas: the tree stands through December in Seoul. Gifts are hung until the end of Christmas Day and opened
/// from its first moment.
pub struct Season {
    pub year: i32,
    pub opens_at: DateTime<Utc>,
    pub hang_until: DateTime<Utc>,
    pub ends_at: DateTime<Utc>,
}

/// The season `now` falls in, if the tree stands then.
pub fn season_at(now: DateTime<Utc>) -> Option<Season> {
    let seoul = FixedOffset::east_opt(9 * 3600)?;
    let local = now.with_timezone(&seoul);
    if local.month() != 12 {
        return None;
    }
    let year = local.year();
    let midnight = |year: i32, month: u32, day: u32| {
        seoul.with_ymd_and_hms(year, month, day, 0, 0, 0).single().map(|at| at.with_timezone(&Utc))
    };
    Some(Season {
        year,
        opens_at: midnight(year, 12, 25)?,
        hang_until: midnight(year, 12, 26)?,
        ends_at: midnight(year + 1, 1, 1)?,
    })
}

/// Who is at the tree: a member, the browser a gift was hung from without an account, both or neither.
#[derive(Default)]
struct Viewer {
    member: Option<Uuid>,
    /// What a guest's gifts are kept under: the hash of their browser's cookie.
    guest: Option<Vec<u8>>,
}

fn guest_cookie(state: &AppState) -> &'static str {
    if state.config.cookie_secure { HOST_GUEST_COOKIE } else { GUEST_COOKIE }
}

/// The guest token the request's browser keeps, when it is one this server gave.
fn guest_token<'a>(state: &AppState, headers: &'a HeaderMap) -> Option<&'a str> {
    cookie(headers, guest_cookie(state))
        .filter(|token| token.len() == 64 && token.bytes().all(|b| b.is_ascii_hexdigit()))
}

fn guest_key(token: &str) -> Vec<u8> {
    Sha256::digest(token.as_bytes()).to_vec()
}

fn viewer_of(state: &AppState, headers: &HeaderMap, member: Option<Uuid>) -> Viewer {
    Viewer { member, guest: guest_token(state, headers).map(guest_key) }
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/homes/{username}/saju/christmas", get(view))
        .route("/api/homes/{username}/saju/christmas/gifts", post(hang))
        .route("/api/homes/{username}/saju/christmas/gifts/{id}", delete(take_down))
        .route("/api/homes/me/saju/christmas/open", post(open))
        .route("/api/homes/me/saju/christmas/place", put(place))
}

/// The tree of `owner` as `viewer` sees it at `now`: every gift's wrapping and place, never its giver. A gift's words
/// are told to the one who hung it, and to the owner once it is Christmas and the gift is opened. Out of season, or on
/// an island without a 사주 home, there is no tree (`season` is null).
async fn tree(db: &mut PgConnection, now: DateTime<Utc>, owner: Uuid, viewer: &Viewer) -> ApiResult<Json<Value>> {
    let Some(season) = season_at(now) else { return Ok(Json(json!({"season": null}))) };
    let housed: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM saju_homes WHERE owner_id = $1)")
        .bind(owner)
        .fetch_one(&mut *db)
        .await?;
    if !housed {
        return Ok(Json(json!({"season": null})));
    }
    let rows = sqlx::query(
        "SELECT id, giver_id, guest_key, slot, wrap, color, message, opened_at FROM saju_christmas_gifts
         WHERE owner_id = $1 AND season = $2 ORDER BY slot",
    )
    .bind(owner)
    .bind(season.year)
    .fetch_all(&mut *db)
    .await?;
    let own = viewer.member == Some(owner);
    let open = now >= season.opens_at;
    let gifts: Vec<Value> = rows
        .iter()
        .map(|row| {
            let mine = (viewer.member.is_some() && row.get::<Option<Uuid>, _>("giver_id") == viewer.member)
                || (viewer.guest.is_some() && row.get::<Option<Vec<u8>>, _>("guest_key") == viewer.guest);
            let opened = row.get::<Option<DateTime<Utc>>, _>("opened_at").is_some();
            let told = mine || (own && open && opened);
            json!({
                "id": row.get::<Uuid, _>("id"),
                "slot": row.get::<i32, _>("slot"),
                "wrap": row.get::<String, _>("wrap"),
                "color": row.get::<String, _>("color"),
                "mine": mine,
                "opened": opened,
                "message": told.then(|| row.get::<String, _>("message")),
            })
        })
        .collect();
    // How many more the one looking may hang: every free place, for anyone but the owner while gifts are taken.
    let left = if own || now >= season.hang_until { 0 } else { (i64::from(SLOTS) - gifts.len() as i64).max(0) };
    let at: Option<(f64, f64)> = sqlx::query_as("SELECT x, z FROM saju_christmas_trees WHERE owner_id = $1")
        .bind(owner)
        .fetch_optional(&mut *db)
        .await?;
    Ok(Json(json!({
        // Where the owner moved the tree to, about the island's middle; null on the lawn the island keeps for it.
        "at": at.map(|(x, z)| [x, z]),
        "season": season.year,
        "phase": if open { "open" } else { "hanging" },
        "opensAt": season.opens_at,
        "hangUntil": season.hang_until,
        "endsAt": season.ends_at,
        "slots": SLOTS,
        "left": left,
        "gifts": gifts,
    })))
}

async fn view(State(state): State<AppState>, headers: HeaderMap, Path(name): Path<String>) -> ApiResult<Json<Value>> {
    let member = optional_user(&state, &headers).await?;
    let (home, _) = visible_home(&state, &name, member.as_ref()).await?;
    let viewer = viewer_of(&state, &headers, member.map(|user| user.id));
    tree(&mut *state.db.acquire().await?, state.christmas.now(), home.owner_id, &viewer).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Hang {
    /// The member the page hangs it as; none when it is hung without an account.
    expected_giver_id: Option<Uuid>,
    slot: i32,
    wrap: String,
    color: String,
    message: String,
}

/// A gift's words as they are kept: trimmed, a few lines at most, with nothing in them a page cannot show.
fn words(message: &str) -> Option<String> {
    let text = message.replace("\r\n", "\n").replace('\r', "\n");
    let text = text.trim();
    let count = text.chars().count();
    let plain = text.chars().all(|c| c == '\n' || !c.is_control());
    (count > 0 && count <= MESSAGE_MAX && plain && text.lines().count() <= MESSAGE_LINES).then(|| text.to_owned())
}

async fn hang(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(name): Path<String>,
    Json(body): Json<Hang>,
) -> ApiResult<Response> {
    // A page that hangs as a member is answered only as that member; one that hangs without an account, only signed out.
    let member = match body.expected_giver_id {
        Some(_) => Some(current_user(&state, &headers).await?),
        None => optional_user(&state, &headers).await?,
    };
    if let Some(member) = &member {
        same_owner(body.expected_giver_id, member.id)?;
    }
    let (home, own) = visible_home(&state, &name, member.as_ref()).await?;
    if own {
        return Err(bad("own_tree", "내 트리에는 다른 사람이 선물을 달아 줘요."));
    }
    let now = state.christmas.now();
    let season = season_at(now).filter(|season| now < season.hang_until).ok_or(CLOSED)?;
    let message = words(&body.message).ok_or(INVALID)?;
    if !(0..SLOTS).contains(&body.slot)
        || !WRAPS.contains(&body.wrap.as_str())
        || !COLORS.contains(&body.color.as_str())
    {
        return Err(INVALID);
    }
    match &member {
        Some(member) => rate_limit(&state, format!("saju-christmas:{}", member.id), HANGS_PER_WINDOW)?,
        None => {
            rate_limit(&state, format!("saju-christmas-guest:{}", client_address(&headers)), GUEST_HANGS_PER_WINDOW)?
        }
    }
    // A guest's browser is given a cookie with its first gift, and is known by it from then on.
    let fresh = (member.is_none() && guest_token(&state, &headers).is_none()).then(new_token);
    let viewer = Viewer {
        member: member.as_ref().map(|member| member.id),
        guest: fresh.as_deref().or_else(|| guest_token(&state, &headers)).map(guest_key),
    };
    let mut tx = state.db.begin().await?;
    // The home's row is held while a gift is hung: two givers after the last place are counted one after the other.
    if sqlx::query("SELECT owner_id FROM saju_homes WHERE owner_id = $1 FOR UPDATE")
        .bind(home.owner_id)
        .fetch_optional(&mut *tx)
        .await?
        .is_none()
    {
        return Err(NO_HOME);
    }
    let all: i64 = sqlx::query_scalar("SELECT count(*) FROM saju_christmas_gifts WHERE owner_id = $1 AND season = $2")
        .bind(home.owner_id)
        .bind(season.year)
        .fetch_one(&mut *tx)
        .await?;
    if all >= i64::from(SLOTS) {
        return Err(conflict("tree_full", "트리에 선물이 가득 달렸어요."));
    }
    let hung: Option<Uuid> = sqlx::query_scalar(
        "INSERT INTO saju_christmas_gifts (owner_id, giver_id, guest_key, season, slot, wrap, color, message, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (owner_id, season, slot) DO NOTHING RETURNING id",
    )
    .bind(home.owner_id)
    .bind(viewer.member)
    .bind(if viewer.member.is_none() { viewer.guest.as_deref() } else { None })
    .bind(season.year)
    .bind(body.slot)
    .bind(&body.wrap)
    .bind(&body.color)
    .bind(&message)
    .bind(now)
    .fetch_optional(&mut *tx)
    .await?;
    if hung.is_none() {
        return Err(conflict("slot_taken", "그 자리에는 벌써 선물이 달려 있어요."));
    }
    let shown = tree(&mut tx, now, home.owner_id, &viewer).await?;
    tx.commit().await?;
    let mut response = (StatusCode::CREATED, shown).into_response();
    if let Some(token) = fresh {
        // Kept until the tree comes down.
        let secure = if state.config.cookie_secure { "; Secure" } else { "" };
        let line = format!(
            "{}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={}{secure}",
            guest_cookie(&state),
            (season.ends_at - now).num_seconds().max(0)
        );
        response.headers_mut().append(header::SET_COOKIE, line.parse().map_err(internal)?);
    }
    Ok(response)
}

/// The giver takes back a gift nobody has opened yet, or the owner takes one off their tree.
async fn take_down(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((name, id)): Path<(String, Uuid)>,
) -> ApiResult<Json<Value>> {
    let member = optional_user(&state, &headers).await?;
    let viewer = viewer_of(&state, &headers, member.as_ref().map(|user| user.id));
    if viewer.member.is_none() && viewer.guest.is_none() {
        // Nobody the tree knows: answered as any request that needs an account is.
        current_user(&state, &headers).await?;
    }
    let (home, own) = visible_home(&state, &name, member.as_ref()).await?;
    let mut tx = state.db.begin().await?;
    let gone = sqlx::query(
        "DELETE FROM saju_christmas_gifts WHERE id = $1 AND owner_id = $2
         AND ($3 OR (opened_at IS NULL AND (giver_id = $4 OR guest_key = $5)))",
    )
    .bind(id)
    .bind(home.owner_id)
    .bind(own)
    .bind(viewer.member)
    .bind(viewer.guest.as_deref())
    .execute(&mut *tx)
    .await?;
    if gone.rows_affected() == 0 {
        return Err(NO_GIFT);
    }
    let shown = tree(&mut tx, state.christmas.now(), home.owner_id, &viewer).await?;
    tx.commit().await?;
    Ok(shown)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Open {
    expected_owner_id: Uuid,
    /// The gift to open; every gift on the tree without one.
    gift_id: Option<Uuid>,
}

/// The owner opens a gift, or all of them, once it is Christmas. Opening one again changes nothing.
async fn open(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Open>) -> ApiResult<Json<Value>> {
    let owner = current_user(&state, &headers).await?;
    same_owner(Some(body.expected_owner_id), owner.id)?;
    let now = state.christmas.now();
    let season = season_at(now).filter(|season| now >= season.opens_at).ok_or(NOT_YET)?;
    let mut tx = state.db.begin().await?;
    let opened = sqlx::query(
        "UPDATE saju_christmas_gifts SET opened_at = COALESCE(opened_at, $4)
         WHERE owner_id = $1 AND season = $2 AND ($3::uuid IS NULL OR id = $3)",
    )
    .bind(owner.id)
    .bind(season.year)
    .bind(body.gift_id)
    .bind(now)
    .execute(&mut *tx)
    .await?;
    if body.gift_id.is_some() && opened.rows_affected() == 0 {
        return Err(NO_GIFT);
    }
    let shown = tree(&mut tx, now, owner.id, &viewer_of(&state, &headers, Some(owner.id))).await?;
    tx.commit().await?;
    Ok(shown)
}

/// How far from the island's middle a tree may be put, either way: the island's own half and a little. Whether the
/// spot is open ground is the island's to say, which the page lays out: a spot it cannot use stands the tree on its lawn.
const PLACE_MOST: f64 = 34.0;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Place {
    expected_owner_id: Uuid,
    /// The tree's foot, about the island's middle; none puts it back on its lawn.
    at: Option<[f64; 2]>,
}

/// The owner moves their tree, with every gift on it, to another spot on their island.
async fn place(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Place>) -> ApiResult<Json<Value>> {
    let owner = current_user(&state, &headers).await?;
    same_owner(Some(body.expected_owner_id), owner.id)?;
    rate_limit(&state, format!("christmas-place:{}", owner.id), 60)?;
    let now = state.christmas.now();
    season_at(now).ok_or(NO_TREE)?;
    let mut tx = state.db.begin().await?;
    match body.at {
        Some([x, z]) => {
            if !(x.is_finite() && z.is_finite() && x.abs() <= PLACE_MOST && z.abs() <= PLACE_MOST) {
                return Err(bad("invalid_place", "트리를 세울 자리가 올바르지 않아요."));
            }
            let moved = sqlx::query(
                "INSERT INTO saju_christmas_trees (owner_id, x, z) SELECT owner_id, $2, $3 FROM saju_homes WHERE owner_id = $1
                 ON CONFLICT (owner_id) DO UPDATE SET x = EXCLUDED.x, z = EXCLUDED.z, updated_at = now()",
            )
            .bind(owner.id)
            .bind(x)
            .bind(z)
            .execute(&mut *tx)
            .await?;
            if moved.rows_affected() == 0 {
                return Err(NO_HOME);
            }
        }
        None => {
            sqlx::query("DELETE FROM saju_christmas_trees WHERE owner_id = $1")
                .bind(owner.id)
                .execute(&mut *tx)
                .await?;
        }
    }
    let shown = tree(&mut tx, now, owner.id, &viewer_of(&state, &headers, Some(owner.id))).await?;
    tx.commit().await?;
    Ok(shown)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(text: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(text).unwrap().with_timezone(&Utc)
    }

    #[test]
    fn the_tree_stands_through_december_in_seoul() {
        assert!(season_at(at("2026-11-30T23:59:59+09:00")).is_none());
        let first = season_at(at("2026-12-01T00:00:00+09:00")).unwrap();
        assert_eq!(first.year, 2026);
        assert_eq!(first.opens_at, at("2026-12-25T00:00:00+09:00"));
        assert_eq!(first.hang_until, at("2026-12-26T00:00:00+09:00"));
        assert_eq!(first.ends_at, at("2027-01-01T00:00:00+09:00"));
        // New Year's Eve in Seoul is still December there, though UTC has not left the 31st's afternoon.
        assert_eq!(season_at(at("2026-12-31T23:59:59+09:00")).unwrap().year, 2026);
        assert!(season_at(at("2027-01-01T00:00:00+09:00")).is_none());
        // The last hours of November in UTC are already December in Seoul.
        assert_eq!(season_at(at("2027-11-30T15:00:00Z")).unwrap().year, 2027);
    }

    #[test]
    fn words_are_trimmed_and_kept_short_and_plain() {
        assert_eq!(
            words("  메리 크리스마스\r\n내년에도 잘 부탁해  ").as_deref(),
            Some("메리 크리스마스\n내년에도 잘 부탁해")
        );
        assert!(words("   ").is_none());
        assert!(words(&"가".repeat(MESSAGE_MAX)).is_some());
        assert!(words(&"가".repeat(MESSAGE_MAX + 1)).is_none());
        assert!(words("종\u{7}소리").is_none());
        assert!(words("1\n2\n3\n4\n5\n6").is_some());
        assert!(words("1\n2\n3\n4\n5\n6\n7").is_none());
    }
}
