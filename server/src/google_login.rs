//! Google OpenID Connect authorization-code flow. Only the server talks to the token endpoint.
use axum::{
    Json,
    extract::{Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Redirect, Response},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::Utc;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::Row;
use std::time::Duration;
use uuid::Uuid;

use crate::{
    AppState, auth,
    config::GoogleLogin,
    error::{ApiError, ApiResult},
    rebac::ROLE_COLUMN,
    security::{client_address, rate_limit, rate_reserve},
};

const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
/// The password verifier takes only encoded Argon2 hashes.
pub(crate) const PASSWORDLESS: &str = "!google";
const UNAVAILABLE: ApiError =
    ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "google_unavailable", "Google 로그인을 시작할 수 없어요.");
const FAILED: ApiError =
    ApiError::new(StatusCode::UNAUTHORIZED, "google_login_failed", "Google 로그인을 다시 시도해 주세요.");

#[derive(Deserialize)]
pub(crate) struct Origin {
    origin: Option<String>,
}

pub(crate) async fn available(State(state): State<AppState>, Query(query): Query<Origin>) -> Json<Value> {
    Json(json!({"available": state.config.google.as_ref().is_some_and(|google|
        query.origin.as_deref() == Some(google.redirect_uri.origin().ascii_serialization().as_str()))}))
}

fn cookie_name(state: &AppState) -> &'static str {
    if state.config.cookie_secure { "__Host-mogaesup_google" } else { "mogaesup_google" }
}

// Google returns by top-level GET. All authenticated session cookies keep the site's stricter policy.
fn cookie(state: &AppState, verifier: &str, seconds: u32) -> header::HeaderValue {
    let secure = if state.config.cookie_secure { "; Secure" } else { "" };
    format!("{}={verifier}; Path=/; HttpOnly; SameSite=Lax; Max-Age={seconds}{secure}", cookie_name(state))
        .parse()
        .expect("the OAuth cookie contains only the generated verifier")
}

fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

fn nonce(verifier: &str) -> String {
    hex::encode(Sha256::digest(format!("google-login-nonce:{verifier}").as_bytes()))
}

#[derive(Deserialize)]
pub(crate) struct Start {
    next: Option<String>,
    /// The account signed in here takes this Google sign-in as its own, instead of signing in with it.
    #[serde(default)]
    link: bool,
    /// Linking, the Google-only account that already holds the Google identity may be removed for it.
    #[serde(default)]
    replace: bool,
}

pub(crate) async fn start(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Start>,
) -> ApiResult<Response> {
    let google = state.config.google.as_ref().ok_or(UNAVAILABLE)?;
    let origin = google.redirect_uri.origin().ascii_serialization();
    if headers.get(header::ORIGIN).and_then(|value| value.to_str().ok()) != Some(origin.as_str()) {
        return Err(UNAVAILABLE);
    }
    rate_limit(&state, format!("google-login-start:{}", client_address(&headers)), 60)?;
    let linking = if body.link { Some(auth::current_user(&state, &headers).await?) } else { None };
    let state_id = Uuid::new_v4();
    let verifier = auth::new_token();
    let proof = challenge(&verifier);
    // next is only ever placed inside the login page's encoded query, where returnPath checks it again.
    let next = body
        .next
        .filter(|path| path.starts_with('/') && !path.starts_with("//") && !path.contains('\\') && path.len() <= 2048);
    sqlx::query("INSERT INTO google_login_attempts (state, verifier_hash, next_path) VALUES ($1,$2,$3)")
        .bind(state_id)
        .bind(&proof)
        .bind(next)
        .execute(&state.db)
        .await?;
    if let Some(user) = linking {
        sqlx::query("INSERT INTO google_link_requests (state, user_id, replace_other) VALUES ($1,$2,$3)")
            .bind(state_id)
            .bind(user.id)
            .bind(body.replace)
            .execute(&state.db)
            .await?;
    }
    let mut url = reqwest::Url::parse(AUTH_URL).expect("fixed Google authorization endpoint");
    url.query_pairs_mut()
        .append_pair("client_id", &google.client_id)
        .append_pair("redirect_uri", google.redirect_uri.as_str())
        .append_pair("response_type", "code")
        .append_pair("scope", "openid")
        .append_pair("state", &state_id.to_string())
        .append_pair("nonce", &nonce(&verifier))
        .append_pair("code_challenge", &proof)
        .append_pair("code_challenge_method", "S256");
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
    id_token: String,
}

#[derive(Deserialize)]
struct Claims {
    iss: String,
    aud: String,
    azp: Option<String>,
    exp: i64,
    nonce: String,
    sub: String,
}

// The token comes exclusively from Google's fixed HTTPS endpoint via our authenticated code exchange,
// never from the browser. Google documents this direct TLS channel as authenticating the ID token.
fn subject(id_token: &str, google: &GoogleLogin, verifier: &str) -> ApiResult<String> {
    let mut parts = id_token.split('.');
    let _header = parts.next().filter(|part| !part.is_empty()).ok_or(FAILED)?;
    let data = parts.next().ok_or(FAILED)?;
    if parts.next().is_none_or(str::is_empty) || parts.next().is_some() {
        return Err(FAILED);
    }
    let bytes = URL_SAFE_NO_PAD.decode(data).map_err(|_| FAILED)?;
    let c: Claims = serde_json::from_slice(&bytes).map_err(|_| FAILED)?;
    if !matches!(c.iss.as_str(), "https://accounts.google.com" | "accounts.google.com")
        || c.aud != google.client_id
        || c.azp.is_some_and(|party| party != google.client_id)
        || c.exp <= Utc::now().timestamp()
        || c.nonce != nonce(verifier)
        || c.sub.is_empty()
        || c.sub.len() > 255
        || !c.sub.bytes().all(|byte| byte.is_ascii_graphic())
    {
        return Err(FAILED);
    }
    Ok(c.sub)
}

async fn exchange(state: &AppState, google: &GoogleLogin, code: &str, verifier: &str) -> ApiResult<String> {
    let response = state
        .http
        .post(google.token_endpoint.clone())
        .timeout(Duration::from_secs(10))
        .form(&[
            ("grant_type", "authorization_code"),
            ("client_id", &google.client_id),
            ("client_secret", &google.client_secret),
            ("code", code),
            ("code_verifier", verifier),
            ("redirect_uri", google.redirect_uri.as_str()),
        ])
        .send()
        .await
        .map_err(|_| FAILED)?;
    if !response.status().is_success() {
        return Err(FAILED);
    }
    let bytes = response.bytes().await.map_err(|_| FAILED)?;
    let token: TokenResponse = serde_json::from_slice(&bytes).map_err(|_| FAILED)?;
    subject(&token.id_token, google, verifier)
}

async fn sign_in(state: &AppState, headers: &HeaderMap, subject: &str) -> ApiResult<Response> {
    let mut tx = state.db.begin().await?;
    // Two first sign-ins for the same Google user must create exactly one local account and one home.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 28112026))").bind(subject).execute(&mut *tx).await?;
    let row = sqlx::query(&format!(
        "SELECT u.id, u.username, u.display_name, u.password_hash, {ROLE_COLUMN}
        FROM google_accounts g JOIN users u ON u.id = g.user_id WHERE g.subject = $1"
    ))
    .bind(subject)
    .fetch_optional(&mut *tx)
    .await?;
    let (user, hash, created) = if let Some(row) = row {
        (auth::User::from_row(&row), row.get::<String, _>("password_hash"), None)
    } else {
        rate_limit(state, format!("register-address:{}", client_address(headers)), 20)?;
        let budget = rate_reserve(state, &[("register-created".into(), 600)])?;
        // A public handle is local and independent of Google's private subject, email and legal name.
        let id = Uuid::new_v4();
        let name = format!("g_{}", &id.simple().to_string()[..16]);
        let user = auth::User { id, username: name.clone(), display_name: name, role: "user".into() };
        let hash = PASSWORDLESS.to_owned();
        if !auth::insert_account(&mut tx, &user, &hash, false).await? {
            return Err(FAILED);
        }
        sqlx::query("INSERT INTO google_accounts (subject,user_id) VALUES ($1,$2)")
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

/// How linking Google to an account came out, as the landing page is told it (`?google=`).
enum Linked {
    Done,
    /// The Google identity belongs to another account, one made by signing in with Google alone: `username`.
    Taken(String),
    /// It belongs to an account that cannot be removed for this (one with a password or another sign-in), or the
    /// account asking already has another Google identity.
    InUse,
}

/// Gives the Google identity `subject` to the account `user_id`. Held by a Google-only account already, it moves only
/// when `replace` says that account may go, which removes it with its island (see [`auth::erase_account`]).
async fn link(state: &AppState, user_id: Uuid, subject: &str, replace: bool) -> ApiResult<Linked> {
    let mut tx = state.db.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 28112026))").bind(subject).execute(&mut *tx).await?;
    let holder: Option<(Uuid, String, bool)> = sqlx::query_as(
        "SELECT u.id, u.username,
           LEFT(u.password_hash, 1) = '!' AND NOT EXISTS (SELECT 1 FROM kakao_accounts k WHERE k.user_id = u.id)
         FROM google_accounts g JOIN users u ON u.id = g.user_id WHERE g.subject = $1",
    )
    .bind(subject)
    .fetch_optional(&mut *tx)
    .await?;
    let mut ended = Vec::new();
    match holder {
        Some((id, _, _)) if id == user_id => return Ok(Linked::Done),
        Some((_, _, false)) => return Ok(Linked::InUse),
        Some((_, username, true)) if !replace => return Ok(Linked::Taken(username)),
        Some((id, _, true)) => match auth::erase_account(&mut tx, id).await {
            Ok(sessions) => ended = sessions,
            Err(_) => return Ok(Linked::InUse),
        },
        None => {}
    }
    let linked = sqlx::query(
        "INSERT INTO google_accounts (subject, user_id) SELECT $1, id FROM users WHERE id = $2
         ON CONFLICT (user_id) DO NOTHING",
    )
    .bind(subject)
    .bind(user_id)
    .execute(&mut *tx)
    .await?;
    if linked.rows_affected() == 0 {
        return Ok(Linked::InUse);
    }
    tx.commit().await?;
    auth::end_sockets(state, &ended);
    Ok(Linked::Done)
}

pub(crate) async fn callback(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<Callback>,
) -> Response {
    complete(&state, &headers, query).await.unwrap_or_else(|_| Redirect::to("/?google=failed").into_response())
}

async fn complete(state: &AppState, headers: &HeaderMap, query: Callback) -> ApiResult<Response> {
    let google = state.config.google.as_ref().ok_or(UNAVAILABLE)?;
    let verifier = auth::cookie(headers, cookie_name(state))
        .filter(|value| value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or(FAILED)?;
    let attempt = query.state.as_deref().and_then(|s| Uuid::parse_str(s).ok()).ok_or(FAILED)?;
    let (next,): (Option<String>,) = sqlx::query_as(
        "DELETE FROM google_login_attempts
        WHERE state = $1 AND verifier_hash = $2 AND expires_at > now() RETURNING next_path",
    )
    .bind(attempt)
    .bind(challenge(verifier))
    .fetch_optional(&state.db)
    .await?
    .ok_or(FAILED)?;
    let linking: Option<(Uuid, bool)> =
        sqlx::query_as("DELETE FROM google_link_requests WHERE state = $1 RETURNING user_id, replace_other")
            .bind(attempt)
            .fetch_optional(&state.db)
            .await?;
    let mut landing = google.redirect_uri.join("/").expect("configured callback has an origin");
    if let Some(next) = next {
        landing.query_pairs_mut().append_pair("next", &next);
    }
    let code = query.code.as_deref().filter(|code| !code.is_empty() && code.len() <= 4096 && query.error.is_none());
    if let Some((user_id, replace)) = linking {
        // The account that asked stays signed in as it was: no session is made or changed here.
        let linked = match code {
            Some(code) => match exchange(state, google, code, verifier).await {
                Ok(subject) => link(state, user_id, &subject, replace).await.ok(),
                Err(_) => None,
            },
            None => None,
        };
        let outcome = match &linked {
            Some(Linked::Done) => "linked",
            Some(Linked::Taken(username)) => {
                landing.query_pairs_mut().append_pair("account", username);
                "link_taken"
            }
            Some(Linked::InUse) => "link_in_use",
            None if query.error.as_deref() == Some("access_denied") => "link_cancelled",
            None => "link_failed",
        };
        landing.query_pairs_mut().append_pair("google", outcome);
        let mut reply = Redirect::to(landing.as_str()).into_response();
        reply.headers_mut().append(header::SET_COOKIE, cookie(state, "", 0));
        return Ok(reply);
    }
    let signed_in = match code {
        Some(code) => match exchange(state, google, code, verifier).await {
            Ok(subject) => sign_in(state, headers, &subject).await.ok(),
            Err(_) => None,
        },
        None => None,
    };
    let outcome = if signed_in.is_some() {
        "signed_in"
    } else if query.error.as_deref() == Some("access_denied") {
        "cancelled"
    } else {
        "failed"
    };
    landing.query_pairs_mut().append_pair("google", outcome);
    let mut reply = Redirect::to(landing.as_str()).into_response();
    if let Some(session) = signed_in {
        for cookie in session.headers().get_all(header::SET_COOKIE) {
            reply.headers_mut().append(header::SET_COOKIE, cookie.clone());
        }
    }
    reply.headers_mut().append(header::SET_COOKIE, cookie(state, "", 0));
    Ok(reply)
}
