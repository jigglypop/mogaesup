//! 타로: the deck, a card's picture drawn from a dog's portrait, and a reading of a draw, with a stand-in for the
//! OpenAI API that keeps what it was sent.

mod common;

use axum::{Json, Router, body::Bytes, extract::State, http::StatusCode, routing::post};
use base64::{Engine, engine::general_purpose::STANDARD};
use common::TestApp;
use image::{ImageEncoder, codecs::png::PngEncoder};
use mogaesup_server::config::OpenAi;
use serde_json::{Value, json};
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

#[derive(Default)]
struct Fake {
    readings: Vec<Value>,
    pictures: Vec<Vec<u8>>,
    /// The next reading is one card short.
    short: bool,
}
type Shared = Arc<Mutex<Fake>>;

async fn responses(State(fake): State<Shared>, body: Bytes) -> Json<Value> {
    let request: Value = serde_json::from_slice(&body).unwrap();
    let cards = request["input"][1]["content"].as_str().unwrap().lines().filter(|line| line.contains("자리:")).count();
    let short = {
        let mut fake = fake.lock().unwrap();
        fake.readings.push(request.clone());
        std::mem::take(&mut fake.short)
    };
    let body =
        "이 자리의 카드는 서두르지 말고 지금 가진 것을 살펴보라고 말해요. 마음이 가는 쪽을 한 번 더 들여다보면 좋아요.";
    let reading = json!({"summary": "지금은 새로 내딛기 전에 숨을 고르는 흐름이에요.",
        "cards": vec![json!({"body": body}); cards - usize::from(short)], "advice": "오늘은 작은 일 하나만 정해서 해 보세요."});
    Json(json!({"id": "resp_1", "object": "response", "status": "completed", "model": request["model"],
        "output": [{"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": reading.to_string()}]}],
        "usage": {"input_tokens": 300, "output_tokens": 500}}))
}

/// A WebP's header as far as its size, 1024×1536.
fn card_picture() -> Vec<u8> {
    b"RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0\0\0\0\0\xff\x03\0\xff\x05\0card".to_vec()
}

async fn edits(State(fake): State<Shared>, body: Bytes) -> Json<Value> {
    fake.lock().unwrap().pictures.push(body.to_vec());
    Json(json!({"data": [{"b64_json": STANDARD.encode(card_picture())}]}))
}

fn portrait() -> String {
    let mut bytes = Vec::new();
    PngEncoder::new(&mut bytes)
        .write_image(&vec![200u8; 1024 * 1024 * 3], 1024, 1024, image::ExtendedColorType::Rgb8)
        .unwrap();
    format!("data:image/png;base64,{}", STANDARD.encode(bytes))
}

async fn settled(app: &TestApp, read: impl Fn(&Value) -> bool, path: &str, cookie: Option<&str>) -> Value {
    for _ in 0..100 {
        let body = app.call("GET", path, None, cookie).await.body;
        if read(&body) {
            return body;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("{path} did not settle");
}

#[tokio::test]
async fn a_deck_is_drawn_from_the_dogs_and_a_members_draw_is_read() {
    let fake: Shared = Default::default();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base_url = format!("http://{}/v1", listener.local_addr().unwrap());
    let served = fake.clone();
    let server = tokio::spawn(async move {
        let api = Router::new().route("/v1/responses", post(responses)).route("/v1/images/edits", post(edits));
        axum::serve(listener, api.with_state(served)).await.unwrap();
    });
    let app = TestApp::with_openai(OpenAi {
        api_key: Some("sk-test".into()),
        base_url,
        readings_monthly: 3,
        ..OpenAi::default()
    })
    .await;
    let member = app.register("drawer", "뽑는 사람").await;
    let operator = app.register("painter", "그리는 사람").await;
    app.make_admin("painter").await;
    let spender = app.register("spender", "쓰는 사람").await;
    app.grant("spender", "system:mogaesup", "paid_operator").await;
    let id = app.user_id("drawer").await;

    // The deck: seventy-eight cards, none drawn yet, the twenty dogs taking them in turn.
    let deck = app.call("GET", "/api/tarot/deck", None, None).await.body;
    let cards = deck["cards"].as_array().unwrap();
    assert_eq!(cards.len(), 78);
    assert_eq!((cards[0]["id"].as_str(), cards[0]["name"].as_str()), (Some("major-00"), Some("바보")));
    assert_eq!(deck["characterUrl"], Value::Null);
    assert_eq!(
        (cards[77]["suit"].as_str(), cards[77]["number"].as_u64(), &cards[77]["imageUrl"]),
        (Some("pentacles"), Some(14), &Value::Null)
    );

    // The deck's character: an administrator's to put up, a square picture of the size the cards are drawn from.
    let art = "/api/tarot/cards/major-00/art";
    let character = "/api/tarot/character";
    let body = || Some(json!({"image": portrait()}));
    assert_eq!(app.call("PUT", character, body(), None).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(app.call("PUT", character, body(), Some(&member)).await.status, StatusCode::FORBIDDEN);
    // Spending on generation elsewhere is not enough: the deck is the administrators'.
    assert_eq!(app.call("PUT", character, body(), Some(&spender)).await.status, StatusCode::FORBIDDEN);
    let small = json!({"image": "data:image/png;base64,AAAA"});
    assert_eq!(app.call("PUT", character, Some(small), Some(&operator)).await.status, StatusCode::BAD_REQUEST);
    // No card is drawn before there is a character to draw it from.
    assert_eq!(app.call("PUT", art, None, Some(&operator)).await.body["code"], "no_character");
    let put = app.call("PUT", character, body(), Some(&operator)).await;
    assert_eq!(put.status, StatusCode::OK);
    assert!(put.body["characterUrl"].as_str().unwrap().starts_with("/models/"));

    // A card's picture: only for an administrator.
    assert_eq!(app.call("PUT", art, None, None).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(app.call("PUT", art, None, Some(&member)).await.status, StatusCode::FORBIDDEN);
    assert_eq!(app.call("PUT", art, None, Some(&spender)).await.status, StatusCode::FORBIDDEN);
    let missing = app.call("PUT", "/api/tarot/cards/major-99/art", None, Some(&operator)).await;
    assert_eq!(missing.body["code"], "card_not_found");
    // No card is drawn before the first, which every other is matched to.
    let early = app.call("PUT", "/api/tarot/cards/cups-03/art", None, Some(&operator)).await;
    assert_eq!(early.body["code"], "style_first");
    assert_eq!(app.call("PUT", art, None, Some(&operator)).await.status, StatusCode::ACCEPTED);
    let drawn = settled(&app, |deck| deck["cards"][0]["art"] == "ready", "/api/tarot/deck", None).await;
    let url = drawn["cards"][0]["imageUrl"].as_str().unwrap();
    assert!(url.starts_with("/models/") && url.ends_with(".webp"));
    assert_eq!(app.call("GET", url, None, None).await.bytes, card_picture());
    {
        let fake = fake.lock().unwrap();
        let sent = String::from_utf8_lossy(&fake.pictures[0]).into_owned();
        assert!(
            sent.contains("Paint one tarot card: The Fool.")
                && sent.contains("1024x1536")
                && sent.contains("No lettering")
        );
        assert!(sent.contains("name=\"image\";") && !sent.contains("Two pictures are given"));
    }
    // A later card goes with the first card's picture beside the character's, and the same style in words.
    assert_eq!(
        app.call("PUT", "/api/tarot/cards/cups-03/art", None, Some(&operator)).await.status,
        StatusCode::ACCEPTED
    );
    settled(
        &app,
        |deck| deck["cards"].as_array().unwrap().iter().any(|card| card["id"] == "cups-03" && card["art"] == "ready"),
        "/api/tarot/deck",
        None,
    )
    .await;
    {
        let fake = fake.lock().unwrap();
        let sent = String::from_utf8_lossy(&fake.pictures[1]).into_owned();
        assert_eq!(sent.matches("name=\"image[]\";").count(), 2);
        assert!(
            sent.contains("Two pictures are given")
                && sent.contains("double ruled border")
                && sent.contains("plain golden goblet")
        );
        assert!(fake.pictures[1].windows(4).any(|part| part == b"card"), "the first card's picture is sent along");
    }

    // A reading: the member's own draw, each card a different one of the deck, as many as the spread takes.
    let readings = "/api/tarot/readings";
    let draw = |spread: &str, cards: Value| json!({"expectedUserId": id, "question": "  이직해도 될까요?  ", "spread": spread, "cards": cards});
    let three = json!([{"id": "major-00", "reversed": false}, {"id": "cups-03", "reversed": true}, {"id": "swords-10", "reversed": false}]);
    assert_eq!(
        app.call("POST", readings, Some(draw("three", three.clone())), None).await.status,
        StatusCode::UNAUTHORIZED
    );
    for wrong in [
        draw("three", json!([{"id": "major-00", "reversed": false}])),
        draw("one", three.clone()),
        draw(
            "three",
            json!([{"id": "major-00", "reversed": false}, {"id": "major-00", "reversed": true}, {"id": "cups-03", "reversed": false}]),
        ),
        draw("one", json!([{"id": "major-22", "reversed": false}])),
        draw("five", three.clone()),
        json!({"expectedUserId": id, "question": "가".repeat(201), "spread": "three", "cards": three}),
    ] {
        assert_eq!(app.call("POST", readings, Some(wrong), Some(&member)).await.body["code"], "invalid_draw");
    }
    let asked = app.call("POST", readings, Some(draw("three", three.clone())), Some(&member)).await;
    assert_eq!(
        (asked.status, asked.body["status"].as_str(), asked.body["question"].as_str()),
        (StatusCode::ACCEPTED, Some("pending"), Some("이직해도 될까요?"))
    );
    let path = format!("{readings}/{}", asked.body["id"].as_str().unwrap());
    let read = settled(&app, |reading| reading["status"] != "pending", &path, Some(&member)).await;
    assert_eq!(read["status"], "ready");
    assert_eq!(read["reading"]["cards"].as_array().unwrap().len(), 3);
    assert_eq!(read["cards"], three);
    // Nobody else reads it.
    assert_eq!(app.call("GET", &path, None, Some(&operator)).await.status, StatusCode::NOT_FOUND);
    {
        let fake = fake.lock().unwrap();
        let text = fake.readings[0]["input"][1]["content"].as_str().unwrap();
        assert!(text.contains("2. 자리: 현재 / 카드: 컵 3 / 방향: 역방향"));
    }

    // What the model wrote for too few cards is no reading; and the month's readings are bounded for everyone.
    fake.lock().unwrap().short = true;
    let one = json!([{"id": "major-17", "reversed": false}]);
    let asked = app.call("POST", readings, Some(draw("one", one.clone())), Some(&member)).await;
    let path = format!("{readings}/{}", asked.body["id"].as_str().unwrap());
    let failed = settled(&app, |reading| reading["status"] != "pending", &path, Some(&member)).await;
    assert_eq!((failed["status"].as_str(), failed["failure"].as_str()), (Some("failed"), Some("bad_output")));
    assert_eq!(
        app.call("POST", readings, Some(draw("one", one.clone())), Some(&member)).await.status,
        StatusCode::ACCEPTED
    );
    let over = app.call("POST", readings, Some(draw("one", one)), Some(&member)).await;
    assert_eq!((over.status, over.body["code"].as_str()), (StatusCode::SERVICE_UNAVAILABLE, Some("tarot_unavailable")));
    app.cleanup().await;
    server.abort();
}
