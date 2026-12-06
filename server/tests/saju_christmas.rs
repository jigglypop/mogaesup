mod common;

use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use common::TestApp;
use serde_json::{Value, json};

fn at(text: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(text).unwrap().with_timezone(&Utc)
}

fn gift(giver: uuid::Uuid, slot: i32, message: &str) -> Value {
    json!({"expectedGiverId": giver, "slot": slot, "wrap": "box", "color": "red", "message": message})
}

/// The gift in `tree` that hangs at `slot`.
fn hung(tree: &Value, slot: i64) -> &Value {
    tree["gifts"].as_array().unwrap().iter().find(|gift| gift["slot"] == slot).unwrap()
}

#[tokio::test]
async fn gifts_hang_unsigned_and_sealed_until_the_owner_opens_them_at_christmas() {
    let app = TestApp::new(None).await;
    app.state.christmas.set(at("2026-12-10T12:00:00+09:00"));
    let host = app.register("tree_host", "주인").await;
    let friend = app.register("tree_friend", "손님").await;
    let other = app.register("tree_other", "다른 손님").await;
    let (owner, giver, second) =
        (app.user_id("tree_host").await, app.user_id("tree_friend").await, app.user_id("tree_other").await);
    let read = "/api/homes/tree_host/saju/christmas";
    let gifts = "/api/homes/tree_host/saju/christmas/gifts";
    let open = "/api/homes/me/saju/christmas/open";

    // An island without a 사주 home has no tree, and nothing is hung on it.
    assert_eq!(app.call("GET", read, None, None).await.body["season"], Value::Null);
    assert_eq!(app.call("POST", gifts, Some(gift(giver, 0, "안녕")), Some(&friend)).await.body["code"], "no_home");
    let birth =
        json!({"calendar":"solar", "year":1990, "month":5, "day":5, "leapMonth":false, "time":null, "gender":"female"});
    let build = json!({"expectedOwnerId": owner, "name": "솔", "birth": birth});
    assert_eq!(app.call("PUT", "/api/homes/me/saju", Some(build), Some(&host)).await.status, StatusCode::OK);

    let empty = app.call("GET", read, None, None).await.body;
    assert_eq!(empty["season"], 2026);
    assert_eq!(empty["phase"], "hanging");
    assert_eq!(empty["opensAt"], "2026-12-24T15:00:00Z");
    assert_eq!(empty["left"], 120);
    assert_eq!(app.call("GET", read, None, Some(&host)).await.body["left"], 0);
    assert_eq!(empty["gifts"], json!([]));

    // Who may hang, and what. A page that hangs as a member is answered only as that member.
    assert_eq!(app.call("POST", gifts, Some(gift(giver, 0, "안녕")), None).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(app.call("POST", gifts, Some(gift(owner, 0, "안녕")), Some(&host)).await.body["code"], "own_tree");
    assert_eq!(
        app.call("POST", gifts, Some(gift(second, 0, "안녕")), Some(&friend)).await.body["code"],
        "owner_changed"
    );
    for wrong in [
        gift(giver, -1, "안녕"),
        gift(giver, 120, "안녕"),
        gift(giver, 0, "   "),
        gift(giver, 0, &"가".repeat(201)),
        json!({"expectedGiverId": giver, "slot": 0, "wrap": "bomb", "color": "red", "message": "안녕"}),
        json!({"expectedGiverId": giver, "slot": 0, "wrap": "box", "color": "black", "message": "안녕"}),
    ] {
        assert_eq!(app.call("POST", gifts, Some(wrong), Some(&friend)).await.body["code"], "invalid_gift");
    }

    let first = app.call("POST", gifts, Some(gift(giver, 7, "  메리 크리스마스!  ")), Some(&friend)).await;
    assert_eq!(first.status, StatusCode::CREATED);
    assert_eq!(first.body["left"], 119);
    let mine = hung(&first.body, 7);
    assert_eq!(
        (&mine["mine"], &mine["message"], &mine["opened"]),
        (&json!(true), &json!("메리 크리스마스!"), &json!(false))
    );
    let id = mine["id"].as_str().unwrap().to_owned();

    // Nobody else is told whose it is or what it says: not the owner, not another member, not a passer-by.
    for viewer in [Some(&host), Some(&other), None] {
        let seen = app.call("GET", read, None, viewer.map(String::as_str)).await.body;
        let gift = hung(&seen, 7);
        assert_eq!((&gift["mine"], &gift["message"]), (&json!(false), &Value::Null));
        assert_eq!(gift.as_object().unwrap().len(), 7);
        assert!(!seen.to_string().contains("tree_friend") && !seen.to_string().contains(&giver.to_string()));
    }
    assert_eq!(app.call("GET", read, None, Some(&other)).await.body["left"], 119);

    // A place holds one gift; a giver hangs as many as they like while places are free.
    assert_eq!(app.call("POST", gifts, Some(gift(second, 7, "나도")), Some(&other)).await.body["code"], "slot_taken");
    assert_eq!(app.call("POST", gifts, Some(gift(giver, 8, "둘")), Some(&friend)).await.status, StatusCode::CREATED);
    assert_eq!(app.call("POST", gifts, Some(gift(giver, 9, "셋")), Some(&friend)).await.body["left"], 117);
    assert_eq!(app.call("POST", gifts, Some(gift(giver, 10, "넷")), Some(&friend)).await.status, StatusCode::CREATED);
    assert_eq!(
        app.call("POST", gifts, Some(gift(second, 30, "다른 손님의 선물")), Some(&other)).await.status,
        StatusCode::CREATED
    );

    // A giver takes back their own; another member cannot.
    let third = hung(&app.call("GET", read, None, Some(&friend)).await.body, 9)["id"].as_str().unwrap().to_owned();
    assert_eq!(
        app.call("DELETE", &format!("{gifts}/{third}"), None, Some(&other)).await.body["code"],
        "gift_not_found"
    );
    let taken = app.call("DELETE", &format!("{gifts}/{third}"), None, Some(&friend)).await;
    assert_eq!((taken.status, &taken.body["left"]), (StatusCode::OK, &json!(116)));
    assert_eq!(taken.body["gifts"].as_array().unwrap().len(), 4);

    // A passer-by hangs gifts too, known from then on by the cookie their browser is given: their own to read and to
    // take back, and nobody else's.
    let loose = |slot: i32, message: &str| json!({"slot": slot, "wrap": "sock", "color": "green", "message": message});
    assert_eq!(app.call("POST", gifts, Some(loose(40, "지나가다")), Some(&friend)).await.body["code"], "owner_changed");
    let passing = app.call("POST", gifts, Some(loose(40, "지나가다 들렀어요")), None).await;
    assert_eq!((passing.status, &passing.body["left"]), (StatusCode::CREATED, &json!(115)));
    assert_eq!(hung(&passing.body, 40)["message"], "지나가다 들렀어요");
    let guest = passing.cookie.clone().unwrap();
    assert!(guest.starts_with("mogaesup_gift="));
    let again = app.call("POST", gifts, Some(loose(41, "둘")), Some(&guest)).await;
    assert_eq!((again.status, again.cookie.is_none(), &again.body["left"]), (StatusCode::CREATED, true, &json!(114)));
    assert_eq!(app.call("POST", gifts, Some(loose(42, "셋")), Some(&guest)).await.body["left"], 113);
    let theirs = app.call("GET", read, None, Some(&guest)).await.body;
    assert_eq!((&hung(&theirs, 40)["mine"], &hung(&theirs, 7)["mine"]), (&json!(true), &json!(false)));
    for viewer in [Some(&host), Some(&other), None] {
        let seen = app.call("GET", read, None, viewer.map(String::as_str)).await.body;
        assert_eq!((&hung(&seen, 40)["mine"], &hung(&seen, 40)["message"]), (&json!(false), &Value::Null));
        assert_eq!(hung(&seen, 40).as_object().unwrap().len(), 7);
    }
    let fortieth = format!("{gifts}/{}", hung(&theirs, 40)["id"].as_str().unwrap());
    assert_eq!(app.call("DELETE", &fortieth, None, None).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(app.call("DELETE", &fortieth, None, Some(&friend)).await.body["code"], "gift_not_found");
    let stranger = app.call("POST", gifts, Some(loose(44, "다른 길손")), None).await.cookie.unwrap();
    assert_ne!(stranger, guest);
    assert_eq!(app.call("DELETE", &fortieth, None, Some(&stranger)).await.body["code"], "gift_not_found");
    let back = app.call("DELETE", &fortieth, None, Some(&guest)).await;
    assert_eq!((back.status, &back.body["left"]), (StatusCode::OK, &json!(113)));
    assert_eq!(back.body["gifts"].as_array().unwrap().len(), 7);

    // Sealed until Christmas.
    let all = json!({"expectedOwnerId": owner});
    assert_eq!(app.call("POST", open, Some(all.clone()), Some(&host)).await.body["code"], "not_yet");
    app.state.christmas.set(at("2026-12-24T23:59:59+09:00"));
    assert_eq!(app.call("POST", open, Some(all.clone()), Some(&host)).await.body["code"], "not_yet");

    app.state.christmas.set(at("2026-12-25T00:00:00+09:00"));
    let morning = app.call("GET", read, None, Some(&host)).await.body;
    assert_eq!(morning["phase"], "open");
    assert_eq!(hung(&morning, 7)["message"], Value::Null);
    let one = json!({"expectedOwnerId": owner, "giftId": id});
    assert_eq!(app.call("POST", open, Some(one.clone()), None).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(app.call("POST", open, Some(one.clone()), Some(&friend)).await.body["code"], "owner_changed");
    let stranger = json!({"expectedOwnerId": giver, "giftId": id});
    assert_eq!(app.call("POST", open, Some(stranger), Some(&friend)).await.body["code"], "gift_not_found");
    let opened = app.call("POST", open, Some(one.clone()), Some(&host)).await.body;
    assert_eq!((&hung(&opened, 7)["opened"], &hung(&opened, 7)["message"]), (&json!(true), &json!("메리 크리스마스!")));
    assert_eq!((&hung(&opened, 8)["opened"], &hung(&opened, 8)["message"]), (&json!(false), &Value::Null));
    assert_eq!(app.call("POST", open, Some(one), Some(&host)).await.body, opened);
    // Others see that it was opened, never what it said or whose it was.
    let passer = app.call("GET", read, None, None).await.body;
    assert_eq!((&hung(&passer, 7)["opened"], &hung(&passer, 7)["message"]), (&json!(true), &Value::Null));
    // An opened gift stays with its owner: the giver no longer takes it back.
    assert_eq!(app.call("DELETE", &format!("{gifts}/{id}"), None, Some(&friend)).await.body["code"], "gift_not_found");

    // Christmas Day still takes gifts; the day after does not.
    let late = app.call("POST", gifts, Some(gift(second, 31, "늦은 선물")), Some(&other)).await;
    assert_eq!(late.status, StatusCode::CREATED);
    let everything = app.call("POST", open, Some(all), Some(&host)).await.body;
    assert!(
        everything["gifts"]
            .as_array()
            .unwrap()
            .iter()
            .all(|gift| gift["opened"] == true && gift["message"].is_string())
    );
    assert_eq!(hung(&everything, 31)["message"], "늦은 선물");
    app.state.christmas.set(at("2026-12-26T00:00:00+09:00"));
    assert_eq!(app.call("GET", read, None, Some(&other)).await.body["left"], 0);
    assert_eq!(
        app.call("POST", gifts, Some(gift(second, 32, "더 늦은")), Some(&other)).await.body["code"],
        "christmas_closed"
    );
    // The owner takes one off their own tree.
    let cleared = app.call("DELETE", &format!("{gifts}/{id}"), None, Some(&host)).await;
    assert_eq!((cleared.status, cleared.body["gifts"].as_array().unwrap().len()), (StatusCode::OK, 7));

    // The tree comes down with the year, and the next one starts bare.
    app.state.christmas.set(at("2027-01-01T00:00:00+09:00"));
    assert_eq!(app.call("GET", read, None, Some(&host)).await.body, json!({"season": null}));
    assert_eq!(
        app.call("POST", gifts, Some(gift(second, 33, "새해")), Some(&other)).await.body["code"],
        "christmas_closed"
    );
    app.state.christmas.set(at("2027-12-01T00:00:00+09:00"));
    let next = app.call("GET", read, None, Some(&host)).await.body;
    assert_eq!((&next["season"], &next["gifts"]), (&json!(2027), &json!([])));
    app.cleanup().await;
}

#[tokio::test]
async fn a_tree_is_seen_by_those_who_see_the_home() {
    let app = TestApp::new(None).await;
    app.state.christmas.set(at("2026-12-10T12:00:00+09:00"));
    let host = app.register("quiet_host", "주인").await;
    let friend = app.register("quiet_friend", "손님").await;
    let (owner, giver) = (app.user_id("quiet_host").await, app.user_id("quiet_friend").await);
    let birth = json!({"calendar":"solar", "year":1988, "month":2, "day":9, "leapMonth":false, "time":"07:30", "gender":"male"});
    let build = json!({"expectedOwnerId": owner, "name": "숲", "birth": birth});
    assert_eq!(app.call("PUT", "/api/homes/me/saju", Some(build), Some(&host)).await.status, StatusCode::OK);
    let closed = json!({"expectedOwnerId": owner, "visibility": "private"});
    assert_eq!(app.call("PATCH", "/api/homes/me", Some(closed), Some(&host)).await.status, StatusCode::OK);
    let read = "/api/homes/quiet_host/saju/christmas";
    let gifts = "/api/homes/quiet_host/saju/christmas/gifts";
    assert_eq!(app.call("GET", read, None, Some(&host)).await.body["season"], 2026);
    assert_eq!(app.call("GET", read, None, Some(&friend)).await.status, StatusCode::FORBIDDEN);
    assert_eq!(app.call("GET", read, None, None).await.status, StatusCode::FORBIDDEN);
    assert_eq!(
        app.call("POST", gifts, Some(gift(giver, 0, "안녕")), Some(&friend)).await.status,
        StatusCode::FORBIDDEN
    );
    let loose = json!({"slot": 0, "wrap": "box", "color": "red", "message": "안녕"});
    assert_eq!(app.call("POST", gifts, Some(loose), None).await.status, StatusCode::FORBIDDEN);
    assert_eq!(
        app.call("GET", "/api/homes/nobody_here/saju/christmas", None, None).await.status,
        StatusCode::NOT_FOUND
    );
    app.cleanup().await;
}

/// The owner moves their tree, and puts it back; anyone who sees the island is told where it stands.
#[tokio::test]
async fn the_owner_moves_the_tree_and_everyone_sees_where_it_stands() {
    let app = TestApp::new(None).await;
    app.state.christmas.set(at("2026-12-10T12:00:00+09:00"));
    let host = app.register("mover", "주인").await;
    let guest = app.register("looker", "손님").await;
    let (owner, other) = (app.user_id("mover").await, app.user_id("looker").await);
    let place = "/api/homes/me/saju/christmas/place";
    let read = "/api/homes/mover/saju/christmas";
    let to = |owner: uuid::Uuid, at: Value| json!({"expectedOwnerId": owner, "at": at});
    // No home, no tree to move.
    assert_eq!(app.call("PUT", place, Some(to(owner, json!([1.5, -2.0]))), Some(&host)).await.body["code"], "no_home");
    let birth =
        json!({"calendar":"solar", "year":1990, "month":5, "day":5, "leapMonth":false, "time":null, "gender":"female"});
    let build = json!({"expectedOwnerId": owner, "name": "솔", "birth": birth});
    assert_eq!(app.call("PUT", "/api/homes/me/saju", Some(build), Some(&host)).await.status, StatusCode::OK);
    assert_eq!(app.call("GET", read, None, None).await.body["at"], Value::Null);

    assert_eq!(
        app.call("PUT", place, Some(to(owner, json!([1.5, -2.0]))), None).await.status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        app.call("PUT", place, Some(to(owner, json!([1.5, -2.0]))), Some(&guest)).await.body["code"],
        "owner_changed"
    );
    assert_eq!(
        app.call("PUT", place, Some(to(owner, json!([90.0, 0.0]))), Some(&host)).await.body["code"],
        "invalid_place"
    );
    let moved = app.call("PUT", place, Some(to(owner, json!([-12.5, 8.25]))), Some(&host)).await;
    assert_eq!((moved.status, &moved.body["at"]), (StatusCode::OK, &json!([-12.5, 8.25])));
    assert_eq!(app.call("GET", read, None, Some(&guest)).await.body["at"], json!([-12.5, 8.25]));
    // The guest's own island has no home: their place is theirs alone to ask for, and there is nothing there.
    assert_eq!(app.call("PUT", place, Some(to(other, json!([1.0, 1.0]))), Some(&guest)).await.body["code"], "no_home");
    let again = app.call("PUT", place, Some(to(owner, json!([3.0, 4.0]))), Some(&host)).await;
    assert_eq!(again.body["at"], json!([3.0, 4.0]));
    let back = app.call("PUT", place, Some(to(owner, Value::Null)), Some(&host)).await;
    assert_eq!((back.status, &back.body["at"]), (StatusCode::OK, &Value::Null));

    app.state.christmas.set(at("2027-02-01T12:00:00+09:00"));
    assert_eq!(app.call("PUT", place, Some(to(owner, json!([3.0, 4.0]))), Some(&host)).await.body["code"], "no_tree");
    app.cleanup().await;
}
