use std::path::PathBuf;

use serde::Deserialize;

use crate::field_kinds::{card_brand, displayed, luhn, stored, warning};

#[derive(Deserialize)]
struct Vector {
    kind: String,
    value: String,
    display: String,
    stored: String,
    warning: Option<String>,
    brand: Option<String>,
}

#[derive(Deserialize)]
struct Vectors {
    format: String,
    cases: Vec<Vector>,
}

#[test]
fn formats_stores_warns_and_names_the_brand_exactly_as_the_web_vault() {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../vectors/fields.json");
    let vectors: Vectors = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    assert_eq!(vectors.format, "vault-field-vectors-v1");
    assert!(vectors.cases.len() > 20);
    for v in &vectors.cases {
        let brand = if v.kind == "cardNumber" { card_brand(&v.value).map(String::from) } else { None };
        assert_eq!(
            (displayed(&v.kind, &v.value), stored(&v.kind, &v.value), warning(&v.kind, &v.value).map(String::from), brand),
            (v.display.clone(), v.stored.clone(), v.warning.clone(), v.brand.clone()),
            "{} {:?}",
            v.kind,
            v.value
        );
    }
}

#[test]
fn the_luhn_check_accepts_valid_numbers_and_rejects_a_changed_digit() {
    for (digits, valid) in [
        ("4242424242424242", true),
        ("4242424242424241", false),
        ("378282246310005", true),
        ("378282246310006", false),
        ("79927398713", true),
        ("79927398710", false),
        ("0", true),
        ("18", true),
    ] {
        assert_eq!(luhn(digits), valid, "{digits}");
    }
}

#[test]
fn detects_the_card_brand_from_the_number_prefix() {
    for (number, brand) in [
        ("4000056655665556", Some("Visa")),
        ("5105105105105100", Some("Mastercard")),
        ("2720999999999996", Some("Mastercard")),
        ("2721000000000004", None),
        ("371449635398431", Some("American Express")),
        ("6445644564456445", Some("Discover")),
        ("6511000000000000", Some("Discover")),
        ("3528000000000007", Some("JCB")),
        ("3590000000000000", None),
        ("30569309025904", Some("Diners Club")),
        ("6250941006528599", Some("UnionPay")),
        ("5018000000000009", Some("Maestro")),
        ("1234567812345670", None),
        ("", None),
        ("4242 abcd", None),
    ] {
        assert_eq!(card_brand(number), brand, "{number}");
    }
}

#[test]
fn an_expiry_is_read_in_any_common_form_and_never_panics_on_odd_text() {
    for text in ["", "/", "1/", "/28", "ż/28", "08/żż", "0ż28", "08/2ż28", "🙂🙂", "12345", "00/28", "  "] {
        assert_eq!(warning("expiry", text).is_some(), !text.trim().is_empty(), "{text:?}");
        assert_eq!(stored("expiry", text), text, "{text:?}");
        let _ = displayed("expiry", text);
    }
    assert_eq!(displayed("expiry", "ż/2028"), "ż/2028");
}
