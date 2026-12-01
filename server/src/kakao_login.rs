//! Kakao OAuth 2.0 authorization-code flow. Only the server talks to the token and userinfo endpoints.
use axum::{
    Json,
    extract::{Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Redirect, Response},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::Row;
use std::time::Duration;
use uuid::Uuid;

use crate::{
    AppState, auth,
    config::KakaoLogin,
    error::{ApiError, ApiResult},
    rebac::ROLE_COLUMN,
    security::{client_address, rate_limit, rate_reserve},
};

const AUTH_URL: &str = "https://kauth.kakao.com/oauth/authorize";
/// The password verifier takes only encoded Argon2 hashes.
pub(crate) const PASSWORDLESS: &str = "!kakao";
const UNAVAILABLE: ApiError =
    ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "kakao_unavailable", "카카오 로그인을 시작할 수 없어요.");
const FAILED: ApiError =
    ApiError::new(StatusCode::UNAUTHORIZED, "kakao_login_failed", "카카오 로그인을 다시 시도해 주세요.");

#[derive(Deserialize)]
pub(crate) struct Origin {
    origin: Option<String>,
}

pub(crate) async fn available(State(state): State<AppState>, Query(query): Query<Origin>) -> Json<Value> {
    Json(json!({"available": state.config.kakao.as_ref().is_some_and(|kakao|
        query.origin.as_deref() == Some(kakao.redirect_uri.origin().ascii_serialization().as_str()))}))
}

fn cookie_name(state: &AppState) -> &'static str {
    if state.config.cookie_secure { "__Host-mogaesup_kakao" } else { "mogaesup_kakao" }
}

// Kakao returns by top-level GET. All authenticated session cookies keep the site's stricter policy.
fn cookie(state: &AppState, verifier: &str, seconds: u32) -> header::HeaderValue {
    let secure = if state.config.cookie_secure { "; Secure" } else { "" };
    format!("{}={verifier}; Path=/; HttpOnly; SameSite=Lax; Max-Age={seconds}{secure}", cookie_name(state))
        .parse()
        .expect("the OAuth cookie contains only the generated verifier")
}

fn verifier_hash(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

#[derive(Deserialize)]
pub(crate) struct Start {
    next: Option<String>,
}

pub(crate) async fn start(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Start>,
) -> ApiResult<Response> {
    let kakao = state.config.kakao.as_ref().ok_or(UNAVAILABLE)?;
    let origin = kakao.redirect_uri.origin().ascii_serialization();
    if headers.get(header::ORIGIN).and_then(|value| value.to_str().ok()) != Some(origin.as_str()) {
        return Err(UNAVAILABLE);
    }
    rate_limit(&state, format!("kakao-login-start:{}", client_address(&headers)), 60)?;
    let state_id = Uuid::new_v4();
    let verifier = auth::new_token();
    let proof = verifier_hash(&verifier);
    let next = body
        .next
        .filter(|path| path.starts_with('/') && !path.starts_with("//") && !path.contains('\\') && path.len() <= 2048);
    sqlx::query("INSERT INTO kakao_login_attempts (state, verifier_hash, next_path) VALUES ($1,$2,$3)")
        .bind(state_id)
        .bind(&proof)
        .bind(next)
        .execute(&state.db)
        .await?;
    let mut url = reqwest::Url::parse(AUTH_URL).expect("fixed Kakao authorization endpoint");
    url.query_pairs_mut()
        .append_pair("client_id", &kakao.client_id)
        .append_pair("redirect_uri", kakao.redirect_uri.as_str())
        .append_pair("response_type", "code")
        .append_pair("state", &state_id.to_string());
    let mut reply = Json(json!({"url": url.as_str()})).into_response();
    reply.headers_mut().append(header::SET_COOKIE, cookie(&state, &verifier, 600));
    Ok(reply)
}

#[derive(Deserialize)]
pub(crate) struct Callback {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
}

#[derive(Deserialize)]
struct UserResponse {
    id: u64,
}

async fn exchange(state: &AppState, kakao: &KakaoLogin, code: &str) -> ApiResult<String> {
    let mut params = vec![
        ("grant_type", "authorization_code"),
        ("client_id", kakao.client_id.as_str()),
        ("redirect_uri", kakao.redirect_uri.as_str()),
        ("code", code),
    ];
    if let Some(secret) = kakao.client_secret.as_deref() {
        params.push(("client_secret", secret));
    }
    let response = state
        .http
        .post(kakao.token_endpoint.clone())
        .timeout(Duration::from_secs(10))
        .form(&params)
        .send()
        .await
        .map_err(|_| FAILED)?;
    if !response.status().is_success() {
        return Err(FAILED);
    }
    let bytes = response.bytes().await.map_err(|_| FAILED)?;
    let token: TokenResponse = serde_json::from_slice(&bytes).map_err(|_| FAILED)?;
    if token.access_token.is_empty() {
        return Err(FAILED);
    }
    let me = state
        .http
        .get(kakao.userinfo_endpoint.clone())
        .bearer_auth(&token.access_token)
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .map_err(|_| FAILED)?;
    if !me.status().is_success() {
        return Err(FAILED);
    }
    let me_bytes = me.bytes().await.map_err(|_| FAILED)?;
    let user: UserResponse = serde_json::from_slice(&me_bytes).map_err(|_| FAILED)?;
    if user.id == 0 {
        return Err(FAILED);
    }
    Ok(user.id.to_string())
}

async fn sign_in(state: &AppState, headers: &HeaderMap, subject: &str) -> ApiResult<Response> {
    let mut tx = state.db.begin().await?;
    // Two first sign-ins for the same Kakao user must create exactly one local account and one home.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 28112027))").bind(subject).execute(&mut *tx).await?;
    let row = sqlx::query(&format!(
        "SELECT u.id, u.username, u.display_name, u.password_hash, {ROLE_COLUMN}
        FROM kakao_accounts k JOIN users u ON u.id = k.user_id WHERE k.subject = $1"
    ))
    .bind(subject)
    .fetch_optional(&mut *tx)
    .await?;
    let (user, hash, created) = if let Some(row) = row {
        (auth::User::from_row(&row), row.get::<String, _>("password_hash"), None)
    } else {
        rate_limit(state, format!("register-address:{}", client_address(headers)), 20)?;
        let budget = rate_reserve(state, &[("register-created".into(), 600)])?;
        // A public handle is local and independent of Kakao's private id, email and profile name.
        let id = Uuid::new_v4();
        let name = format!("k_{}", &id.simple().to_string()[..16]);
        let user = auth::User { id, username: name.clone(), display_name: name, role: "user".into() };
        let hash = PASSWORDLESS.to_owned();
        if !auth::insert_account(&mut tx, &user, &hash, false).await? {
            return Err(FAILED);
        }
        sqlx::query("INSERT INTO kakao_accounts (subject,user_id) VALUES ($1,$2)")
            .bind(subject)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        (user, hash, Some(budget))
    };
    tx.commit().await?;
    if let Some(budget) = created {
        budget.keep();
    }
    auth::session(state, headers, user, &hash, None, StatusCode::OK).await
}

pub(crate) async fn callback(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<Callback>,
) -> Response {
    complete(&state, &headers, query).await.unwrap_or_else(|_| Redirect::to("/?kakao=failed").into_response())
}

async fn complete(state: &AppState, headers: &HeaderMap, query: Callback) -> ApiResult<Response> {
    let kakao = state.config.kakao.as_ref().ok_or(UNAVAILABLE)?;
    let verifier = auth::cookie(headers, cookie_name(state))
        .filter(|value| value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or(FAILED)?;
    let attempt = query.state.as_deref().and_then(|s| Uuid::parse_str(s).ok()).ok_or(FAILED)?;
    let (next,): (Option<String>,) = sqlx::query_as(
        "DELETE FROM kakao_login_attempts
        WHERE state = $1 AND verifier_hash = $2 AND expires_at > now() RETURNING next_path",
    )
    .bind(attempt)
    .bind(verifier_hash(verifier))
    .fetch_optional(&state.db)
    .await?
    .ok_or(FAILED)?;
    let mut landing = kakao.redirect_uri.join("/").expect("configured callback has an origin");
    if let Some(next) = next {
        landing.query_pairs_mut().append_pair("next", &next);
    }
    let signed_in = if let Some(code) = query.code.as_deref().filter(|code| !code.is_empty() && code.len() <= 4096)
        && query.error.is_none()
    {
        match exchange(state, kakao, code).await {
            Ok(subject) => sign_in(state, headers, &subject).await.ok(),
            Err(_) => None,
        }
    } else {
        None
    };
    let outcome = if signed_in.is_some() {
        "signed_in"
    } else if query.error.as_deref() == Some("access_denied") {
        "cancelled"
    } else {
        "failed"
    };
    landing.query_pairs_mut().append_pair("kakao", outcome);
    let mut reply = Redirect::to(landing.as_str()).into_response();
    if let Some(session) = signed_in {
        for cookie in session.headers().get_all(header::SET_COOKIE) {
            reply.headers_mut().append(header::SET_COOKIE, cookie.clone());
        }
    }
    reply.headers_mut().append(header::SET_COOKIE, cookie(state, "", 0));
    Ok(reply)
}
