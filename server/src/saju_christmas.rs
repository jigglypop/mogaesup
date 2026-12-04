//! 크리스마스 트리: through December a tree stands on every 사주 home's island, and members hang gifts on it for its
//! owner. A gift is a wrapping, a place on the tree and a few words. Nobody is told who hung one, and the words stay
//! sealed until Christmas (Seoul's), when the owner opens the gifts.
use std::sync::{Arc, Mutex};

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{delete, get, post},
};
use chrono::{DateTime, Datelike, FixedOffset, TimeZone, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgConnection, Row};
use uuid::Uuid;

use crate::{
    AppState,
    auth::{current_user, optional_user},
    error::{ApiError, ApiResult, bad, conflict, not_found},
    homes::{same_owner, visible_home},
    security::rate_limit,
};

/// Places for gifts on and under one tree (the migration's check on `slot`), and how many one giver hangs on it.
pub const SLOTS: i32 = 120;
pub const EACH: i64 = 3;
const MESSAGE_MAX: usize = 200;
const MESSAGE_LINES: usize = 6;
const WRAPS: [&str; 6] = ["box", "sock", "bell", "star", "cane", "ball"];
const COLORS: [&str; 6] = ["red", "green", "gold", "blue", "white", "pink"];
/// Gifts one member hangs in the rate window (ten minutes), on every tree together.
const HANGS_PER_WINDOW: u32 = 30;

const INVALID: ApiError = bad("invalid_gift", "선물의 포장과 자리, 글을 확인해 주세요.");
const CLOSED: ApiError = conflict("christmas_closed", "지금은 선물을 달 수 없어요.");
const NO_HOME: ApiError = conflict("no_home", "사주 집이 있는 섬에만 트리가 서요.");
const NOT_YET: ApiError = conflict("not_yet", "선물은 12월 25일부터 열 수 있어요.");
const NO_GIFT: ApiError = not_found("gift_not_found", "없는 선물이에요.");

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

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/homes/{username}/saju/christmas", get(view))
        .route("/api/homes/{username}/saju/christmas/gifts", post(hang))
        .route("/api/homes/{username}/saju/christmas/gifts/{id}", delete(take_down))
        .route("/api/homes/me/saju/christmas/open", post(open))
}

/// The tree of `owner` as `viewer` sees it at `now`: every gift's wrapping and place, never its giver. A gift's words
/// are told to the one who hung it, and to the owner once it is Christmas and the gift is opened. Out of season, or on
/// an island without a 사주 home, there is no tree (`season` is null).
async fn tree(db: &mut PgConnection, now: DateTime<Utc>, owner: Uuid, viewer: Option<Uuid>) -> ApiResult<Json<Value>> {
    let Some(season) = season_at(now) else { return Ok(Json(json!({"season": null}))) };
    let housed: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM saju_homes WHERE owner_id = $1)")
        .bind(owner)
        .fetch_one(&mut *db)
        .await?;
    if !housed {
        return Ok(Json(json!({"season": null})));
    }
    let rows = sqlx::query(
        "SELECT id, giver_id, slot, wrap, color, message, opened_at FROM saju_christmas_gifts
         WHERE owner_id = $1 AND season = $2 ORDER BY slot",
    )
    .bind(owner)
    .bind(season.year)
    .fetch_all(&mut *db)
    .await?;
    let own = viewer == Some(owner);
    let open = now >= season.opens_at;
    let mut hung = 0;
    let gifts: Vec<Value> = rows
        .iter()
        .map(|row| {
            let mine = viewer.is_some() && row.get::<Option<Uuid>, _>("giver_id") == viewer;
            if mine {
                hung += 1;
            }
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
    let free = i64::from(SLOTS) - gifts.len() as i64;
    let left = if viewer.is_none() || own || now >= season.hang_until { 0 } else { (EACH - hung).min(free).max(0) };
    Ok(Json(json!({
        "season": season.year,
        "phase": if open { "open" } else { "hanging" },
        "opensAt": season.opens_at,
        "hangUntil": season.hang_until,
        "endsAt": season.ends_at,
        "slots": SLOTS,
        "each": EACH,
        "left": left,
        "gifts": gifts,
    })))
}

async fn view(State(state): State<AppState>, headers: HeaderMap, Path(name): Path<String>) -> ApiResult<Json<Value>> {
    let viewer = optional_user(&state, &headers).await?;
    let (home, _) = visible_home(&state, &name, viewer.as_ref()).await?;
    tree(&mut *state.db.acquire().await?, state.christmas.now(), home.owner_id, viewer.map(|user| user.id)).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Hang {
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
) -> ApiResult<(StatusCode, Json<Value>)> {
    let giver = current_user(&state, &headers).await?;
    same_owner(body.expected_giver_id, giver.id)?;
    let (home, own) = visible_home(&state, &name, Some(&giver)).await?;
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
    rate_limit(&state, format!("saju-christmas:{}", giver.id), HANGS_PER_WINDOW)?;
    let mut tx = state.db.begin().await?;
    // The home's row is held while a gift is hung: two givers after the last place, or one giver's fourth gift from
    // another tab, are counted one after the other.
    if sqlx::query("SELECT owner_id FROM saju_homes WHERE owner_id = $1 FOR UPDATE")
        .bind(home.owner_id)
        .fetch_optional(&mut *tx)
        .await?
        .is_none()
    {
        return Err(NO_HOME);
    }
    let (all, mine): (i64, i64) = sqlx::query_as(
        "SELECT count(*), count(*) FILTER (WHERE giver_id = $3) FROM saju_christmas_gifts WHERE owner_id = $1 AND season = $2",
    )
    .bind(home.owner_id)
    .bind(season.year)
    .bind(giver.id)
    .fetch_one(&mut *tx)
    .await?;
    if all >= i64::from(SLOTS) {
        return Err(conflict("tree_full", "트리에 선물이 가득 달렸어요."));
    }
    if mine >= EACH {
        return Err(conflict("gift_limit", "한 트리에는 선물을 세 개까지 달 수 있어요."));
    }
    let hung: Option<Uuid> = sqlx::query_scalar(
        "INSERT INTO saju_christmas_gifts (owner_id, giver_id, season, slot, wrap, color, message, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (owner_id, season, slot) DO NOTHING RETURNING id",
    )
    .bind(home.owner_id)
    .bind(giver.id)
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
    let shown = tree(&mut tx, now, home.owner_id, Some(giver.id)).await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, shown))
}

/// The giver takes back a gift nobody has opened yet, or the owner takes one off their tree.
async fn take_down(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((name, id)): Path<(String, Uuid)>,
) -> ApiResult<Json<Value>> {
    let user = current_user(&state, &headers).await?;
    let (home, own) = visible_home(&state, &name, Some(&user)).await?;
    let mut tx = state.db.begin().await?;
    let gone = sqlx::query(
        "DELETE FROM saju_christmas_gifts WHERE id = $1 AND owner_id = $2 AND ($3 OR (giver_id = $4 AND opened_at IS NULL))",
    )
    .bind(id)
    .bind(home.owner_id)
    .bind(own)
    .bind(user.id)
    .execute(&mut *tx)
    .await?;
    if gone.rows_affected() == 0 {
        return Err(NO_GIFT);
    }
    let shown = tree(&mut tx, state.christmas.now(), home.owner_id, Some(user.id)).await?;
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
    let shown = tree(&mut tx, now, owner.id, Some(owner.id)).await?;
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
