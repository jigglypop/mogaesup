use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::HeaderMap,
    routing::put,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashSet;
use uuid::Uuid;

use crate::{
    AppState,
    auth::current_user,
    error::{ApiResult, bad, conflict},
    homes::same_owner,
    saju_decor::shown,
    security::rate_limit,
};

pub(super) fn router() -> Router<AppState> {
    // A whole lawn painted and built on goes up in one save, past the small limit the rest of the API keeps.
    Router::new().route("/api/homes/me/saju/terrain", put(save).layer(DefaultBodyLimit::max(MOST_BYTES)))
}

#[derive(Deserialize)]
struct Tile {
    x: i32,
    z: i32,
    terrain: String,
}

#[derive(Deserialize)]
struct Block {
    x: i32,
    z: i32,
    h: i32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Choice {
    expected_owner_id: Option<Uuid>,
    terrain: Option<String>,
    tiles: Option<Vec<Tile>>,
    blocks: Option<Vec<Block>>,
}

/// The whole of an estate's lawn, 60 metres across (the app's MOST_CELLS).
const MOST_TILES: usize = 60 * 60;
/// The grounds a cell may be painted with, and the island's whole ground besides the lawn it has (`default`): the app's
/// PAINTED.
const GROUNDS: [&str; 5] = ["snow", "desert", "moss", "gravel", "soil"];
/// The most blocks stacked on one cell, half a metre each (the app's MOST_LEVELS).
const MOST_LEVELS: i32 = 12;
/// A save's body: every cell painted (some 37 bytes each as JSON) and built on (some 25), and room besides.
const MOST_BYTES: usize = 256 * 1024;
/// Terrain saves of one member in the rate window (ten minutes). The app sends what was laid and stacked in a pause,
/// not each press, so this is an owner building steadily for the whole window.
const SAVES_PER_MEMBER: u32 = 200;

/// Painted cells, each a metre and a known terrain, with no cell twice.
fn checked_tiles(tiles: &[Tile]) -> ApiResult<Vec<Value>> {
    if tiles.len() > MOST_TILES {
        return Err(bad("invalid_terrain", "칸은 3600개까지 깔 수 있어요."));
    }
    let mut seen = HashSet::new();
    let mut kept = Vec::with_capacity(tiles.len());
    for tile in tiles {
        if !GROUNDS.contains(&tile.terrain.as_str()) || tile.x.abs() > 40 || tile.z.abs() > 40 {
            return Err(bad("invalid_terrain", "목록에서 땅 타일을 골라 주세요."));
        }
        if !seen.insert((tile.x, tile.z)) {
            return Err(bad("invalid_terrain", "같은 칸에 타일이 두 번 있어요."));
        }
        kept.push(json!({"x": tile.x, "z": tile.z, "terrain": tile.terrain}));
    }
    Ok(kept)
}

/// Stacked cells, each on the island and 1 to [`MOST_LEVELS`] blocks high, with no cell twice.
fn checked_blocks(blocks: &[Block]) -> ApiResult<Vec<Value>> {
    if blocks.len() > MOST_TILES {
        return Err(bad("invalid_terrain", "칸은 3600개까지 쌓을 수 있어요."));
    }
    let mut seen = HashSet::new();
    let mut kept = Vec::with_capacity(blocks.len());
    for block in blocks {
        if !(1..=MOST_LEVELS).contains(&block.h) || block.x.abs() > 40 || block.z.abs() > 40 {
            return Err(bad("invalid_terrain", "블록은 한 칸에 12단까지 쌓을 수 있어요."));
        }
        if !seen.insert((block.x, block.z)) {
            return Err(bad("invalid_terrain", "같은 칸에 블록이 두 번 있어요."));
        }
        kept.push(json!({"x": block.x, "z": block.z, "h": block.h}));
    }
    Ok(kept)
}

/// `PUT /api/homes/me/saju/terrain` `{expectedOwnerId, terrain?, tiles?, blocks?}`: the island's whole ground, the
/// cells painted another and the blocks stacked on cells. Each is kept as it was when it is left out.
async fn save(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Choice>) -> ApiResult<Json<Value>> {
    let user = current_user(&state, &headers).await?;
    same_owner(body.expected_owner_id, user.id)?;
    if body.terrain.is_none() && body.tiles.is_none() && body.blocks.is_none() {
        return Err(bad("invalid_terrain", "목록에서 땅 타일을 골라 주세요."));
    }
    if let Some(terrain) = &body.terrain
        && terrain != "default"
        && !GROUNDS.contains(&terrain.as_str())
    {
        return Err(bad("invalid_terrain", "목록에서 땅 타일을 골라 주세요."));
    }
    let tiles = body.tiles.as_deref().map(checked_tiles).transpose()?;
    let blocks = body.blocks.as_deref().map(checked_blocks).transpose()?;
    rate_limit(&state, format!("saju-terrain:{}", user.id), SAVES_PER_MEMBER)?;
    let mut tx = state.db.begin().await?;
    let saved = sqlx::query(
        "INSERT INTO saju_decor (owner_id, terrain, tiles, blocks)
         SELECT owner_id, COALESCE($2, 'default'), COALESCE($3, '[]'::jsonb), COALESCE($4, '[]'::jsonb)
         FROM saju_homes WHERE owner_id = $1 FOR KEY SHARE
         ON CONFLICT (owner_id) DO UPDATE SET
           terrain = COALESCE($2, saju_decor.terrain),
           tiles = COALESCE($3, saju_decor.tiles),
           blocks = COALESCE($4, saju_decor.blocks),
           updated_at = now()",
    )
    .bind(user.id)
    .bind(body.terrain)
    .bind(tiles.map(|tiles| json!(tiles)))
    .bind(blocks.map(|blocks| json!(blocks)))
    .execute(&mut *tx)
    .await?;
    if saved.rows_affected() == 0 {
        return Err(conflict("no_home", "아직 지은 사주 집이 없어요."));
    }
    let decor = shown(&mut tx, user.id, true).await?;
    tx.commit().await?;
    Ok(Json(decor))
}

#[cfg(test)]
mod tests {
    use super::{Block, MOST_LEVELS, Tile, checked_blocks, checked_tiles};

    #[test]
    fn 블록은_섬_안의_칸에_한_번씩_열두_단까지_쌓인다() {
        let kept = checked_blocks(&[Block { x: -3, z: 4, h: 1 }, Block { x: 0, z: 0, h: MOST_LEVELS }]).unwrap();
        assert_eq!(kept[1]["h"], MOST_LEVELS);
        for wrong in [
            vec![Block { x: 0, z: 0, h: 0 }],
            vec![Block { x: 0, z: 0, h: MOST_LEVELS + 1 }],
            vec![Block { x: 41, z: 0, h: 1 }],
            vec![Block { x: 1, z: 1, h: 2 }, Block { x: 1, z: 1, h: 3 }],
        ] {
            assert!(checked_blocks(&wrong).is_err());
        }
    }

    #[test]
    fn 칸_타일은_알려진_땅만_한_칸에_하나다() {
        let tiles = vec![Tile { x: 1, z: -2, terrain: "snow".into() }, Tile { x: 1, z: -2, terrain: "moss".into() }];
        assert!(checked_tiles(&tiles).is_err());
        assert!(checked_tiles(&[Tile { x: 41, z: 0, terrain: "snow".into() }]).is_err());
        assert!(checked_tiles(&[Tile { x: 0, z: 0, terrain: "default".into() }]).is_err());
        let kept = checked_tiles(&[Tile { x: 3, z: 4, terrain: "desert".into() }]).unwrap();
        assert_eq!(kept[0]["terrain"], "desert");
        let paths = [Tile { x: 0, z: 0, terrain: "gravel".into() }, Tile { x: 1, z: 0, terrain: "soil".into() }];
        assert_eq!(checked_tiles(&paths).unwrap().len(), 2);
    }
}
