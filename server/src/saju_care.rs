use axum::{
    Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::Value;
use sqlx::PgConnection;
use uuid::Uuid;

use crate::{
    AppState,
    auth::{current_user, optional_user},
    error::{ApiResult, conflict, not_found},
    homes::{TODAY, same_owner, visible_home},
};

pub fn router() -> Router<AppState> {
    Router::new().route("/api/homes/{username}/saju/care", get(view)).route("/api/homes/me/saju/care", post(care))
}

async fn shown(db: &mut PgConnection, owner: Uuid) -> ApiResult<Json<Value>> {
    // A single snapshot returns public care information. The trained brain and its records stay private.
    let record = sqlx::query_scalar::<_, Value>(&format!(
        "SELECT jsonb_build_object(
           'nextDayAt', (({TODAY} + 1)::timestamp AT TIME ZONE 'Asia/Seoul'),
           'pet', CASE WHEN p.id IS NOT NULL THEN jsonb_build_object(
               'id', p.id, 'name', p.name, 'breed', b.label, 'species', b.animal, 'modelUrl', b.model_url, 'thumbnailUrl', b.thumbnail_url, 'emoji', b.emoji,
               'fedToday', COALESCE(p.fed_on = {TODAY}, false), 'pattedToday', COALESCE(p.patted_on = {TODAY}, false),
               'careDays', p.care_days) END,
           'plant', CASE WHEN g.id IS NOT NULL THEN jsonb_build_object(
               'id', g.id, 'species', g.species, 'wateredDays', g.watered_days, 'wateredToday', COALESCE(g.watered_on = {TODAY}, false)) END,
           'lastHarvest', (SELECT jsonb_build_object('species', h.species, 'date', h.harvested_on, 'today', h.harvested_on = {TODAY})
               FROM saju_plants h WHERE h.owner_id = s.owner_id AND h.harvested_on IS NOT NULL ORDER BY h.harvested_on DESC LIMIT 1))
         FROM saju_homes s LEFT JOIN pets p ON p.owner_id = s.owner_id
         LEFT JOIN pet_breeds b ON b.id = p.breed_id LEFT JOIN saju_plants g ON g.owner_id = s.owner_id AND g.harvested_on IS NULL
         WHERE s.owner_id = $1"
    ))
    .bind(owner)
    .fetch_optional(db)
    .await?
    .ok_or(conflict("no_home", "아직 지은 사주 집이 없어요."))?;
    Ok(Json(record))
}

async fn view(State(state): State<AppState>, headers: HeaderMap, Path(name): Path<String>) -> ApiResult<Json<Value>> {
    let viewer = optional_user(&state, &headers).await?;
    let (home, _) = visible_home(&state, &name, viewer.as_ref()).await?;
    shown(&mut *state.db.acquire().await?, home.owner_id).await
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum Action {
    Feed { pet_id: Uuid },
    Pat { pet_id: Uuid },
    Plant { species: Species },
    Water { plant_id: Uuid },
    Harvest { plant_id: Uuid },
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Species {
    Sunflower,
    Tomato,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Care {
    expected_owner_id: Uuid,
    #[serde(flatten)]
    action: Action,
}

async fn care(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<Care>) -> ApiResult<Json<Value>> {
    let user = current_user(&state, &headers).await?;
    same_owner(Some(body.expected_owner_id), user.id)?;
    let mut tx = state.db.begin().await?;
    if sqlx::query("SELECT owner_id FROM saju_homes WHERE owner_id = $1 FOR SHARE")
        .bind(user.id)
        .fetch_optional(&mut *tx)
        .await?
        .is_none()
    {
        return Err(conflict("no_home", "아직 지은 사주 집이 없어요."));
    }
    match body.action {
        Action::Feed { pet_id } | Action::Pat { pet_id } => {
            let field = if matches!(body.action, Action::Feed { .. }) { "fed_on" } else { "patted_on" };
            // The row lock serializes feed and pat. Together they count as one day, even across tabs.
            let result = sqlx::query(&format!(
                "UPDATE pets SET care_days = care_days + CASE WHEN fed_on IS DISTINCT FROM {TODAY}
                   AND patted_on IS DISTINCT FROM {TODAY} THEN 1 ELSE 0 END, {field} = {TODAY}
                 WHERE id = $1 AND owner_id = $2"
            ))
            .bind(pet_id)
            .bind(user.id)
            .execute(&mut *tx)
            .await?;
            if result.rows_affected() == 0 {
                return Err(not_found("pet_not_found", "돌볼 강아지를 찾을 수 없어요."));
            }
        }
        Action::Plant { species } => {
            let species = match species {
                Species::Sunflower => "sunflower",
                Species::Tomato => "tomato",
            };
            let saved: Option<String> = sqlx::query_scalar(
                "INSERT INTO saju_plants (owner_id, species) VALUES ($1, $2)
                 ON CONFLICT (owner_id) WHERE harvested_on IS NULL DO UPDATE SET species = saju_plants.species
                 WHERE saju_plants.species = EXCLUDED.species RETURNING species",
            )
            .bind(user.id)
            .bind(species)
            .fetch_optional(&mut *tx)
            .await?;
            if saved.is_none() {
                return Err(conflict("plant_exists", "이미 다른 식물을 키우고 있어요."));
            }
        }
        Action::Water { plant_id } => {
            let result = sqlx::query(&format!(
                "UPDATE saju_plants SET watered_days = LEAST(7, watered_days + CASE WHEN watered_on IS DISTINCT FROM {TODAY}
                   THEN 1 ELSE 0 END), watered_on = {TODAY} WHERE owner_id = $1 AND id = $2 AND harvested_on IS NULL"
            ))
            .bind(user.id)
            .bind(plant_id)
            .execute(&mut *tx)
            .await?;
            if result.rows_affected() == 0 {
                return Err(not_found("no_plant", "물을 줄 식물을 찾을 수 없어요."));
            }
        }
        Action::Harvest { plant_id } => {
            // A retry names the previous crop even after another tab has planted its successor.
            let result = sqlx::query(&format!(
                "UPDATE saju_plants SET harvested_on = COALESCE(harvested_on, {TODAY}) WHERE owner_id = $1 AND id = $2 AND watered_days = 7"
            )).bind(user.id).bind(plant_id).execute(&mut *tx).await?;
            if result.rows_affected() == 0 {
                return Err(conflict("not_ready", "수확할 수 있는 식물이 없어요."));
            }
        }
    }
    let result = shown(&mut tx, user.id).await?;
    tx.commit().await?;
    Ok(result)
}
