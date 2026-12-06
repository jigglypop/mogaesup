mod common;

use axum::http::StatusCode;
use common::TestApp;
use serde_json::{Value, json};

/// Leaving takes the password, removes the account with all that was kept for it, and signs its browsers out; the
/// name is free again. An account that holds a grant lays it down first.
#[tokio::test]
async fn a_member_leaves_with_their_password_and_everything_of_theirs_goes() {
    let app = TestApp::new(None).await;
    let leaver = app.register("leaver", "떠나는 사람").await;
    let other_device = app.call(
        "POST",
        "/api/auth/login",
        Some(json!({"username": "leaver", "password": "correct horse battery"})),
        None,
    );
    let other_device = other_device.await.cookie.unwrap();
    let friend = app.register("stayer", "남는 사람").await;
    let id = app.user_id("leaver").await;
    let birth =
        json!({"calendar":"solar", "year":1990, "month":5, "day":5, "leapMonth":false, "time":null, "gender":"female"});
    let build = json!({"expectedOwnerId": id, "name": "솔", "birth": birth});
    assert_eq!(app.call("PUT", "/api/homes/me/saju", Some(build), Some(&leaver)).await.status, StatusCode::OK);

    let leave = "/api/auth/leave";
    assert_eq!(app.call("POST", leave, Some(json!({})), None).await.status, StatusCode::UNAUTHORIZED);
    let wrong = app.call("POST", leave, Some(json!({"currentPassword": "not the password"})), Some(&leaver)).await;
    assert_eq!(wrong.body["code"], "wrong_password");
    // Its name alone is not enough for an account with a password.
    let named = app.call("POST", leave, Some(json!({"username": "leaver"})), Some(&leaver)).await;
    assert_eq!(named.body["code"], "wrong_password");

    let gone = app.call("POST", leave, Some(json!({"currentPassword": "correct horse battery"})), Some(&leaver)).await;
    assert_eq!(gone.status, StatusCode::NO_CONTENT);
    assert_eq!(gone.cookie.as_deref(), Some("mogaesup_session="));
    for session in [&leaver, &other_device] {
        assert_eq!(app.call("GET", "/api/auth/me", None, Some(session)).await.body["user"], Value::Null);
    }
    let kept: (i64, i64, i64, i64) = sqlx::query_as(
        "SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM homes), (SELECT count(*) FROM saju_homes),
           (SELECT count(*) FROM sessions WHERE user_id = $1)",
    )
    .bind(id)
    .fetch_one(&app.state.db)
    .await
    .unwrap();
    assert_eq!(kept, (1, 1, 0, 0));
    assert_eq!(app.call("GET", "/api/homes/leaver", None, Some(&friend)).await.status, StatusCode::NOT_FOUND);
    let signs_in = json!({"username": "leaver", "password": "correct horse battery"});
    assert_eq!(app.call("POST", "/api/auth/login", Some(signs_in), None).await.status, StatusCode::UNAUTHORIZED);
    app.register("leaver", "새 사람").await;

    app.make_admin("stayer").await;
    let held = app.call("POST", leave, Some(json!({"currentPassword": "correct horse battery"})), Some(&friend)).await;
    assert_eq!((held.status, held.body["code"].as_str()), (StatusCode::CONFLICT, Some("holds_grants")));
    app.cleanup().await;
}
