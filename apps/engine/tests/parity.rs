//! The engine must agree with the web client. Needs Node.js.
use serde_json::Value;
use std::process::Command;
use yeobaek_engine::{
    recommend::{home, Index, Past},
    shorts::passages,
    Listing, ORIGINALS,
};

fn node(script: &str) -> String {
    let script = format!("{}/{script}", env!("CARGO_MANIFEST_DIR"));
    let output = Command::new("node").arg(script).output().unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap()
}

#[test]
fn originals_are_up_to_date() {
    assert!(
        node("originals.mjs") == include_str!("../originals.json"),
        "run: node apps/engine/originals.mjs > apps/engine/originals.json"
    );
}

#[test]
fn recommends_the_same_books_as_the_web() {
    let sample: Value = serde_json::from_str(&node("tests/parity.mjs")).unwrap();
    let books: Vec<Listing> = serde_json::from_value(sample["books"].clone()).unwrap();
    let index = Index::new(books.iter().chain(ORIGINALS.iter()));
    let cases = sample["cases"].as_array().unwrap();
    let mut recommended = 0;
    for (n, case) in cases.iter().enumerate() {
        let history: Vec<_> = case["history"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| Past {
                id: item["id"].as_str().unwrap().into(),
                saved: item["saved"].as_bool().unwrap(),
                pos: serde_json::from_value(item["pos"].clone()).unwrap(),
                time: item["time"].as_u64().unwrap(),
            })
            .collect();
        let following: Vec<String> = serde_json::from_value(case["following"].clone()).unwrap();
        let picks = index.rank(&history, &following, sample["now"].as_u64().unwrap());
        let web: Vec<(String, String)> = serde_json::from_value(case["picks"].clone()).unwrap();
        let ours: Vec<_> = picks
            .iter()
            .map(|pick| (pick.id.clone(), pick.reason.clone()))
            .collect();
        assert_eq!(ours, web, "case {n}");
        recommended += ours.len();
        let web: Vec<String> = serde_json::from_value(case["home"].clone()).unwrap();
        let ours: Vec<_> = home(&books, &ORIGINALS, &picks)
            .iter()
            .map(|book| book.id.clone())
            .collect();
        assert_eq!(ours, web, "case {n}");
    }
    assert!(recommended > cases.len());
}

#[test]
fn finds_the_same_passages_as_the_web() {
    let sample: Value = serde_json::from_str(&node("tests/passages.mjs")).unwrap();
    let mut found = 0;
    for (n, case) in sample.as_array().unwrap().iter().enumerate() {
        let web: Vec<(u32, String)> = serde_json::from_value(case["passages"].clone()).unwrap();
        let ours = passages(case["text"].as_str().unwrap());
        assert_eq!(ours, web, "case {n}");
        found += ours.len();
    }
    assert!(found > 500, "{found}");
}
