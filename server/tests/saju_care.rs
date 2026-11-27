mod common;

use axum::http::StatusCode;
use common::TestApp;
use serde_json::json;

#[tokio::test]
async fn daily_care_belongs_to_the_home_owner_and_survives_visits_and_retries() {
    let app = TestApp::new(None).await;
    let host = app.register("care_host", "주인").await;
    let visitor = app.register("care_friend", "손님").await;
    let owner = app.user_id("care_host").await;
    let write = "/api/homes/me/saju/care";
    let read = "/api/homes/care_host/saju/care";
    let plant = json!({"expectedOwnerId": owner, "action": "plant", "species": "tomato"});

    assert_eq!(app.call("POST", write, Some(plant.clone()), None).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(app.call("POST", write, Some(plant.clone()), Some(&visitor)).await.body["code"], "owner_changed");
    assert_eq!(app.call("POST", write, Some(plant.clone()), Some(&host)).await.body["code"], "no_home");
    let birth =
        json!({"calendar":"solar", "year":1990, "month":5, "day":5, "leapMonth":false, "time":null, "gender":"female"});
    let build = json!({"expectedOwnerId":owner, "name":"솔", "birth":birth});
    assert_eq!(app.call("PUT", "/api/homes/me/saju", Some(build), Some(&host)).await.status, StatusCode::OK);
    let absent = json!({"expectedOwnerId": owner, "action": "water", "plantId": uuid::Uuid::new_v4()});
    assert_eq!(app.call("POST", write, Some(absent), Some(&host)).await.body["code"], "no_plant");
    let adopt = json!({"expectedOwnerId":owner, "breedId":"shiba-inu", "name":"소금", "home":{"x":0,"z":0}});
    let adopted = app.call("POST", "/api/pets/me", Some(adopt), Some(&host)).await;
    assert_eq!(adopted.status, StatusCode::CREATED);
    let pet = &adopted.body["pet"]["id"];
    let feed = json!({"expectedOwnerId":owner, "action":"feed", "petId":pet});
    let pat = json!({"expectedOwnerId":owner, "action":"pat", "petId":pet});
    let (fed, patted) = tokio::join!(
        app.call("POST", write, Some(feed.clone()), Some(&host)),
        app.call("POST", write, Some(pat), Some(&host))
    );
    assert_eq!((fed.status, patted.status), (StatusCode::OK, StatusCode::OK));
    let again = app.call("POST", write, Some(feed.clone()), Some(&host)).await.body;
    assert_eq!(again["pet"]["careDays"], 1);
    assert_eq!(again["pet"]["fedToday"], true);
    assert_eq!(again["pet"]["pattedToday"], true);
    assert!(again["pet"].get("brain").is_none());
    let planted = app.call("POST", write, Some(plant.clone()), Some(&host)).await.body;
    assert_eq!(planted["plant"]["wateredDays"], 0);
    let id = &planted["plant"]["id"];
    let water = json!({"expectedOwnerId":owner, "action":"water", "plantId":id});
    let harvest = json!({"expectedOwnerId":owner, "action":"harvest", "plantId":id});
    assert_eq!(app.call("POST", write, Some(harvest.clone()), Some(&host)).await.body["code"], "not_ready");
    let (a, b) = tokio::join!(
        app.call("POST", write, Some(water.clone()), Some(&host)),
        app.call("POST", write, Some(water.clone()), Some(&host))
    );
    assert_eq!(a.body["plant"]["wateredDays"], 1);
    assert_eq!(b.body["plant"]["wateredDays"], 1);
    assert_eq!(app.call("POST", write, Some(plant), Some(&host)).await.body["plant"]["wateredDays"], 1);
    let wrong = json!({"expectedOwnerId": owner, "action": "plant", "species": "sunflower"});
    assert_eq!(app.call("POST", write, Some(wrong), Some(&host)).await.body["code"], "plant_exists");

    let public = app.call("GET", read, None, None).await.body;
    assert_eq!(public["pet"]["name"], "소금");
    assert_eq!(public["plant"]["species"], "tomato");
    sqlx::query("UPDATE pets SET fed_on = DATE '2001-01-01', patted_on = DATE '2001-01-01' WHERE owner_id = $1")
        .bind(owner)
        .execute(&app.state.db)
        .await
        .unwrap();
    sqlx::query("UPDATE saju_plants SET watered_on = DATE '2001-01-01' WHERE owner_id = $1")
        .bind(owner)
        .execute(&app.state.db)
        .await
        .unwrap();
    assert_eq!(app.call("GET", read, None, None).await.body["plant"]["wateredToday"], false);
    assert_eq!(app.call("POST", write, Some(water.clone()), Some(&host)).await.body["plant"]["wateredDays"], 2);
    assert_eq!(app.call("POST", write, Some(feed), Some(&host)).await.body["pet"]["careDays"], 2);
    app.call("PATCH", "/api/homes/me", Some(json!({"visibility":"ilchon"})), Some(&host)).await;
    assert_eq!(app.call("GET", read, None, Some(&visitor)).await.status, StatusCode::FORBIDDEN);
    let asked = app
        .call("POST", "/api/ilchon/care_host/request", Some(json!({"name":"주인","theirName":"친구"})), Some(&visitor))
        .await;
    assert_eq!(asked.status, StatusCode::CREATED);
    let requests = app.call("GET", "/api/ilchon-requests", None, Some(&host)).await.body;
    let request = requests["received"][0]["id"].as_str().unwrap();
    app.call("POST", &format!("/api/ilchon-requests/{request}/accept"), Some(json!({"name":"친구"})), Some(&host))
        .await;
    assert_eq!(app.call("GET", read, None, Some(&visitor)).await.body["plant"]["wateredDays"], 2);
    app.call("PATCH", "/api/homes/me", Some(json!({"visibility":"private"})), Some(&host)).await;
    assert_eq!(app.call("GET", read, None, None).await.status, StatusCode::FORBIDDEN);
    assert_eq!(app.call("GET", read, None, Some(&visitor)).await.status, StatusCode::FORBIDDEN);
    assert_eq!(app.call("GET", read, None, Some(&host)).await.body["plant"]["wateredDays"], 2);
    sqlx::query("UPDATE saju_plants SET watered_days = 6, watered_on = DATE '2001-01-01' WHERE owner_id = $1")
        .bind(owner)
        .execute(&app.state.db)
        .await
        .unwrap();
    assert_eq!(app.call("POST", write, Some(water.clone()), Some(&host)).await.body["plant"]["wateredDays"], 7);
    let (a, b) = tokio::join!(
        app.call("POST", write, Some(harvest.clone()), Some(&host)),
        app.call("POST", write, Some(harvest.clone()), Some(&host))
    );
    for picked in [a, b] {
        assert_eq!(picked.status, StatusCode::OK);
        assert!(picked.body["plant"].is_null());
        assert_eq!(picked.body["lastHarvest"]["species"], "tomato");
        assert_eq!(picked.body["lastHarvest"]["today"], true);
    }
    let next = json!({"expectedOwnerId": owner, "action": "plant", "species":"sunflower"});
    let next = app.call("POST", write, Some(next), Some(&host)).await.body;
    assert_ne!(next["plant"]["id"], *id);
    assert_eq!(next["lastHarvest"]["species"], "tomato");
    assert_eq!(app.call("POST", write, Some(water), Some(&host)).await.body["code"], "no_plant");
    let replay = app.call("POST", write, Some(harvest), Some(&host)).await;
    assert_eq!(replay.status, StatusCode::OK);
    assert_eq!(replay.body["plant"], next["plant"]);
    assert_eq!(replay.body["lastHarvest"], next["lastHarvest"]);
    app.cleanup().await;
}
