mod common;

use axum::{
    Form, Json, Router,
    http::{StatusCode, header},
    routing::post,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use common::{ORIGIN, Reply, TestApp};
use mogaesup_server::config::GoogleLogin;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, sync::Arc};

async fn provider(Form(fields): Form<HashMap<String, String>>) -> Json<Value> {
    assert_eq!(fields["redirect_uri"], format!("{ORIGIN}/api/auth/google/callback"));
    assert_eq!(fields["client_secret"], "test-client-secret");
    assert_eq!(fields["grant_type"], "authorization_code");
    let nonce = hex::encode(Sha256::digest(format!("google-login-nonce:{}", fields["code_verifier"])));
    let payload = json!({"sub":"stable-google-subject", "iss":"https://accounts.google.com", "aud":"test-client",
        "nonce": if fields["code"] == "wrong-nonce" { "another-nonce" } else { &nonce },
        "exp": chrono::Utc::now().timestamp() + 60});
    Json(json!({"id_token": format!("header.{}.standin", URL_SAFE_NO_PAD.encode(payload.to_string()))}))
}

async fn start(app: &TestApp) -> (String, String) {
    let reply = app.call("POST", "/api/auth/google", Some(json!({"next":"/explore?q=wood"})), None).await;
    assert_eq!(reply.status, StatusCode::OK);
    let url = reqwest::Url::parse(reply.body["url"].as_str().unwrap()).unwrap();
    assert_eq!(url.host_str(), Some("accounts.google.com"));
    let fields: HashMap<_, _> = url.query_pairs().collect();
    assert_eq!(fields["code_challenge_method"], "S256");
    assert!(!fields.contains_key("client_secret"));
    let cookie = reply.cookie.unwrap();
    let verifier = cookie.split_once('=').unwrap().1;
    assert_eq!(fields["code_challenge"], URL_SAFE_NO_PAD.encode(Sha256::digest(verifier)));
    assert!(reply.headers[header::SET_COOKIE].to_str().unwrap().contains("SameSite=Lax"));
    (fields["state"].to_string(), cookie)
}

async fn callback(app: &TestApp, state: &str, cookie: &str, code: &str) -> Reply {
    app.call("GET", &format!("/api/auth/google/callback?state={state}&code={code}"), None, Some(cookie)).await
}

async fn account(app: &TestApp, reply: &Reply) -> Value {
    assert_eq!(reply.status, StatusCode::SEE_OTHER);
    let target = reqwest::Url::parse(reply.headers[header::LOCATION].to_str().unwrap()).unwrap();
    assert_eq!(target.query_pairs().find(|(key, _)| key == "next").unwrap().1, "/explore?q=wood");
    assert_eq!(target.query_pairs().find(|(key, _)| key == "google").unwrap().1, "signed_in");
    let (session, _) = reply.cookie.as_ref().unwrap().split_once('=').unwrap();
    assert_eq!(session, "mogaesup_session");
    app.call("GET", "/api/auth/me", None, reply.cookie.as_deref()).await.body["user"].clone()
}

#[tokio::test]
async fn google_login_uses_one_account_across_browsers_and_consumes_only_the_matching_attempt() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("http://{}/token", listener.local_addr().unwrap());
    let fake = tokio::spawn(async move {
        axum::serve(listener, Router::new().route("/token", post(provider))).await.unwrap();
    });
    let app = TestApp::tuned(None, |state| {
        Arc::make_mut(&mut state.config).google = Some(GoogleLogin {
            client_id: "test-client".into(),
            client_secret: "test-client-secret".into(),
            redirect_uri: format!("{ORIGIN}/api/auth/google/callback").parse().unwrap(),
            token_endpoint: endpoint.parse().unwrap(),
        })
    })
    .await;
    let available = app.call("GET", "/api/auth/google?origin=http%3A%2F%2Ftest.local", None, None).await;
    assert_eq!(available.body["available"], true);
    let (one, first_cookie) = start(&app).await;
    let (two, second_cookie) = start(&app).await;
    let wrong_browser = callback(&app, &one, &second_cookie, "first").await;
    assert_eq!(wrong_browser.headers[header::LOCATION], "/?google=failed");
    let (first, second) =
        tokio::join!(callback(&app, &one, &first_cookie, "first"), callback(&app, &two, &second_cookie, "second"));
    let first_user = account(&app, &first).await;
    assert_eq!(first_user["hasPassword"], false);
    assert_eq!(first_user, account(&app, &second).await);
    let count: (i64, i64) =
        sqlx::query_as("SELECT (SELECT count(*) FROM google_accounts), (SELECT count(*) FROM homes)")
            .fetch_one(&app.state.db)
            .await
            .unwrap();
    assert_eq!(count, (1, 1));
    let replay = callback(&app, &one, &first_cookie, "first").await;
    assert!(replay.cookie.is_none());
    let (three, third_cookie) = start(&app).await;
    let invalid = callback(&app, &three, &third_cookie, "wrong-nonce").await;
    assert!(invalid.headers[header::LOCATION].to_str().unwrap().contains("google=failed"));
    assert_eq!(invalid.cookie.unwrap(), "mogaesup_google=");
    let (four, fourth_cookie) = start(&app).await;
    sqlx::query("UPDATE google_login_attempts SET expires_at=now() - interval '1 second' WHERE state=$1")
        .bind(uuid::Uuid::parse_str(&four).unwrap())
        .execute(&app.state.db)
        .await
        .unwrap();
    assert!(callback(&app, &four, &fourth_cookie, "expired").await.cookie.is_none());

    // The handle the server made up for the account names nobody. It is refused as a home's name, and the name the
    // member gives their home is the one they are seen by from then on; a name they have, they keep.
    let session = first.cookie.clone().unwrap();
    let handle = first_user["username"].as_str().unwrap().to_owned();
    assert!(handle.starts_with("g_") && handle.len() == 18 && first_user["displayName"] == handle.as_str());
    let birth =
        json!({"calendar":"solar", "year":1990, "month":5, "day":5, "leapMonth":false, "time":null, "gender":"female"});
    let home = |name: &str| json!({"expectedOwnerId": first_user["id"], "name": name, "birth": birth});
    let save = "/api/homes/me/saju";
    let cut: String = handle.chars().take(12).collect();
    assert_eq!(app.call("PUT", save, Some(home(&cut)), Some(&session)).await.body["code"], "invalid_name");
    let built = app.call("PUT", save, Some(home("솔")), Some(&session)).await;
    assert_eq!((built.status, &built.body["displayName"]), (StatusCode::OK, &json!("솔")));
    let seen =
        || async { app.call("GET", "/api/auth/me", None, Some(&session)).await.body["user"]["displayName"].clone() };
    assert_eq!(seen().await, "솔");
    let again = app.call("PUT", save, Some(home("달")), Some(&session)).await;
    assert_eq!(
        (again.status, &again.body["displayName"], &again.body["saju"]["name"]),
        (StatusCode::OK, &Value::Null, &json!("달"))
    );
    assert_eq!(seen().await, "솔");
    app.cleanup().await;
    fake.abort();
}

/// An account with a password takes a Google sign-in as its own. Where that Google identity already made an account
/// of its own, nothing moves until the member says that account may go; then it goes, and Google signs in to the
/// account that asked.
#[tokio::test]
async fn a_member_links_google_and_the_account_google_made_goes_only_when_they_say_so() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("http://{}/token", listener.local_addr().unwrap());
    let fake = tokio::spawn(async move {
        axum::serve(listener, Router::new().route("/token", post(provider))).await.unwrap();
    });
    let app = TestApp::tuned(None, |state| {
        Arc::make_mut(&mut state.config).google = Some(GoogleLogin {
            client_id: "test-client".into(),
            client_secret: "test-client-secret".into(),
            redirect_uri: format!("{ORIGIN}/api/auth/google/callback").parse().unwrap(),
            token_endpoint: endpoint.parse().unwrap(),
        })
    })
    .await;
    let outcome = |reply: &Reply| {
        let target = reqwest::Url::parse(reply.headers[header::LOCATION].to_str().unwrap()).unwrap();
        let field = |name: &str| target.query_pairs().find(|(key, _)| key == name).map(|(_, value)| value.into_owned());
        (field("google").unwrap(), field("account"))
    };
    // Google alone makes an account of its own first.
    let (state, cookie) = start(&app).await;
    let made = callback(&app, &state, &cookie, "first").await;
    let google_only = account(&app, &made).await;
    let handle = google_only["username"].as_str().unwrap().to_owned();
    let its_session = made.cookie.clone().unwrap();
    // It has no password to leave with: its own name, typed out, is asked for.
    let wrong =
        app.call("POST", "/api/auth/leave", Some(json!({"username": "someone_else"})), Some(&its_session)).await;
    assert_eq!(wrong.body["code"], "name_mismatch");

    let member = app.register("linker", "솔").await;
    let me = || async { app.call("GET", "/api/auth/me", None, Some(&member)).await.body["user"].clone() };
    assert_eq!(me().await["hasGoogle"], false);
    let link = |replace: bool| {
        let (app, member) = (&app, &member);
        async move {
            let body = json!({"next": "/@linker", "link": true, "replace": replace});
            let reply = app.call("POST", "/api/auth/google", Some(body), Some(member)).await;
            assert_eq!(reply.status, StatusCode::OK);
            let url = reqwest::Url::parse(reply.body["url"].as_str().unwrap()).unwrap();
            let state = url.query_pairs().find(|(key, _)| key == "state").unwrap().1.into_owned();
            // Google comes back by a top-level GET: the session cookie does not ride on it, only the attempt's own.
            callback(app, &state, &reply.cookie.unwrap(), "link").await
        }
    };
    // Nobody links without being signed in.
    let nobody = app.call("POST", "/api/auth/google", Some(json!({"link": true})), None).await;
    assert_eq!(nobody.status, StatusCode::UNAUTHORIZED);

    let taken = link(false).await;
    assert_eq!(outcome(&taken), ("link_taken".to_owned(), Some(handle.clone())));
    assert!(taken.cookie.as_deref() == Some("mogaesup_google="), "linking signs nobody in");
    assert_eq!(me().await["hasGoogle"], false);
    assert_eq!(
        app.call("GET", "/api/auth/me", None, Some(&its_session)).await.body["user"]["username"],
        handle.as_str()
    );

    let linked = link(true).await;
    assert_eq!(outcome(&linked), ("linked".to_owned(), None));
    assert_eq!(me().await["hasGoogle"], true);
    assert_eq!(app.call("GET", "/api/auth/me", None, Some(&its_session)).await.body["user"], Value::Null);
    let left: (i64, i64, i64) = sqlx::query_as(
        "SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM homes), (SELECT count(*) FROM google_accounts)",
    )
    .fetch_one(&app.state.db)
    .await
    .unwrap();
    assert_eq!(left, (1, 1, 1));
    // Linking again changes nothing, and Google now signs in to the member's account.
    assert_eq!(outcome(&link(false).await).0, "linked");
    let (state, cookie) = start(&app).await;
    let signed = callback(&app, &state, &cookie, "again").await;
    let user = account(&app, &signed).await;
    assert_eq!((user["username"].as_str(), user["hasPassword"].as_bool()), (Some("linker"), Some(true)));
    app.cleanup().await;
    fake.abort();
}
