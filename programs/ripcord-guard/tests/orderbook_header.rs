//! The Guard's orderbook header parse against real bytes: the first 64 bytes of the mainnet
//! SOL orderbook `71Si24E4…SsC2`, fetched read-only (tests/fixtures/sol_orderbook_header.json).
//! Catches offset bugs like the one B's first fork rescue hit (`SequenceNumber` is 16 bytes).

use ripcord_guard::health::{parse_orderbook_header, phoenix_orderbook_discriminant};

fn fixture() -> Vec<u8> {
    let raw = include_str!("fixtures/sol_orderbook_header.json");
    let v: serde_json::Value = serde_json::from_str(raw).expect("fixture json");
    let hex = v["header64Hex"].as_str().expect("hex");
    (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).expect("hex byte"))
        .collect()
}

#[test]
fn parses_real_sol_orderbook_header() {
    let data = fixture();
    assert_eq!(data.len(), 64);
    assert_eq!(&data[..8], &phoenix_orderbook_discriminant(), "discriminant = sha2_const(account:orderbook)");
    let (asset_id, symbol) = parse_orderbook_header(&data).expect("parse");
    assert_eq!(asset_id, 0, "SOL is asset 0");
    let mut want = [0u8; 16];
    want[..3].copy_from_slice(b"SOL");
    assert_eq!(symbol, want);
}

#[test]
fn rejects_wrong_discriminant_and_short_data() {
    let mut data = fixture();
    assert!(parse_orderbook_header(&data[..40]).is_err(), "too short for the symbol");
    data[0] ^= 1;
    assert!(parse_orderbook_header(&data).is_err(), "not an orderbook");
}
