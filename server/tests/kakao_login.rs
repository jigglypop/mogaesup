mod common;

use axum::{
    Form, Json, Router,
    http::{HeaderMap, StatusCode, header},
    routing::{get, post},
};
use common::{ORIGIN, Reply, TestApp};
use mogaesup_server::config::KakaoLogin;
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Arc};

async fn token_provider(Form(fields): Form<HashMap<String, String>>) -> Json<Value> {
    assert_eq!(fields["redirect_uri"], format!("{ORIGIN}/api/auth/kakao/callback"));
    assert_eq!(fields["client_id"], "test-kakao-client");
    assert_eq!(fields["client_secret"], "test-kakao-secret");
    assert_eq!(fields["grant_type"], "authorization_code");
    let token = if fields["code"] == "bad-token" { "bad-access-token" } else { "good-access-token" };
    Json(json!({"access_token": token, "token_type": "bearer"}))
}

async fn userinfo_provider(headers: HeaderMap) -> (StatusCode, Json<Value>) {
    if headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()) == Some("Bearer good-access-token") {
        (StatusCode::OK, Json(json!({"id": 9876543210_u64})))
    } else {
        (StatusCode::UNAUTHORIZED, Json(json!({"code": -401})))
    }
}

async fn start(app: &TestApp) -> (String, String) {
    let reply = app.call("POST", "/api/auth/kakao", Some(json!({"next":"/explore?q=water"})), None).await;
    assert_eq!(reply.status, StatusCode::OK);
    let url = reqwest::Url::parse(reply.body["url"].as_str().unwrap()).unwrap();
    assert_eq!(url.host_str(), Some("kauth.kakao.com"));
    let fields: HashMap<_, _> = url.query_pairs().collect();
    assert_eq!(fields["client_id"], "test-kakao-client");
    assert!(!fields.contains_key("client_secret"));
    let cookie = reply.cookie.unwrap();
    assert!(reply.headers[header::SET_COOKIE].to_str().unwrap().contains("SameSite=Lax"));
    (fields["state"].to_string(), cookie)
}

async fn callback(app: &TestApp, state: &str, cookie: &str, code: &str) -> Reply {
    app.call("GET", &format!("/api/auth/kakao/callback?state={state}&code={code}"), None, Some(cookie)).await
}

async fn account(app: &TestApp, reply: &Reply) -> Value {
    assert_eq!(reply.status, StatusCode::SEE_OTHER);
    let target = reqwest::Url::parse(reply.headers[header::LOCATION].to_str().unwrap()).unwrap();
    assert_eq!(target.query_pairs().find(|(key, _)| key == "next").unwrap().1, "/explore?q=water");
    assert_eq!(target.query_pairs().find(|(key, _)| key == "kakao").unwrap().1, "signed_in");
    let (session, _) = reply.cookie.as_ref().unwrap().split_once('=').unwrap();
    assert_eq!(session, "mogaesup_session");
    app.call("GET", "/api/auth/me", None, reply.cookie.as_deref()).await.body["user"].clone()
}

#[tokio::test]
async fn kakao_login_uses_one_account_across_browsers_and_consumes_only_the_matching_attempt() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let fake = tokio::spawn(async move {
        axum::serve(
            listener,
            Router::new().route("/oauth/token", post(token_provider)).route("/v2/user/me", get(userinfo_provider)),
        )
        .await
        .unwrap();
    });
    let app = TestApp::tuned(None, |state| {
        Arc::make_mut(&mut state.config).kakao = Some(KakaoLogin {
            client_id: "test-kakao-client".into(),
            client_secret: Some("test-kakao-secret".into()),
            redirect_uri: format!("{ORIGIN}/api/auth/kakao/callback").parse().unwrap(),
            token_endpoint: format!("{base}/oauth/token").parse().unwrap(),
            userinfo_endpoint: format!("{base}/v2/user/me").parse().unwrap(),
        })
    })
    .await;
    let available = app.call("GET", "/api/auth/kakao?origin=http%3A%2F%2Ftest.local", None, None).await;
    assert_eq!(available.body["available"], true);
    let (one, first_cookie) = start(&app).await;
    let (two, second_cookie) = start(&app).await;
    let wrong_browser = callback(&app, &one, &second_cookie, "first").await;
    assert_eq!(wrong_browser.headers[header::LOCATION], "/?kakao=failed");
    let (first, second) =
        tokio::join!(callback(&app, &one, &first_cookie, "first"), callback(&app, &two, &second_cookie, "second"));
    let first_user = account(&app, &first).await;
    assert_eq!(first_user["hasPassword"], false);
    assert_eq!(first_user, account(&app, &second).await);
    let count: (i64, i64) =
        sqlx::query_as("SELECT (SELECT count(*) FROM kakao_accounts), (SELECT count(*) FROM homes)")
            .fetch_one(&app.state.db)
            .await
            .unwrap();
    assert_eq!(count, (1, 1));
    let replay = callback(&app, &one, &first_cookie, "first").await;
    assert!(replay.cookie.is_none());
    let (three, third_cookie) = start(&app).await;
    let invalid = callback(&app, &three, &third_cookie, "bad-token").await;
    assert!(invalid.headers[header::LOCATION].to_str().unwrap().contains("kakao=failed"));
    assert_eq!(invalid.cookie.unwrap(), "mogaesup_kakao=");
    let (four, fourth_cookie) = start(&app).await;
    sqlx::query("UPDATE kakao_login_attempts SET expires_at=now() - interval '1 second' WHERE state=$1")
        .bind(uuid::Uuid::parse_str(&four).unwrap())
        .execute(&app.state.db)
        .await
        .unwrap();
    assert!(callback(&app, &four, &fourth_cookie, "expired").await.cookie.is_none());
    app.cleanup().await;
    fake.abort();
}
