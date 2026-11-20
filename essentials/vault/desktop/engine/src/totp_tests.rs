use crate::crypto::generate_password;
use crate::totp::{Algorithm, parse};

const SHA1: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const SHA256: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA";
const SHA512: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA";

#[test]
fn matches_the_rfc_6238_vectors() {
    let vectors = [
        (59, "94287082", "46119246", "90693936"),
        (1_111_111_109, "07081804", "68084774", "25091201"),
        (1_111_111_111, "14050471", "67062674", "99943326"),
        (1_234_567_890, "89005924", "91819424", "93441116"),
        (2_000_000_000, "69279037", "90698825", "38618901"),
        (20_000_000_000, "65353130", "77737706", "47863826"),
    ];
    for (seconds, sha1, sha256, sha512) in vectors {
        for (secret, algorithm, code) in [(SHA1, "SHA1", sha1), (SHA256, "SHA256", sha256), (SHA512, "SHA512", sha512)] {
            let totp = parse(&format!("otpauth://totp/Test?secret={secret}&algorithm={algorithm}&digits=8&period=30")).unwrap();
            assert_eq!(totp.code(seconds).unwrap().0, code, "{algorithm} at {seconds}");
        }
    }
}

#[test]
fn reads_a_bare_base32_secret_with_spaces_lower_case_and_padding() {
    let spaced: String = SHA1.to_lowercase().chars().collect::<Vec<_>>().chunks(4).map(|c| format!("{} ", c.iter().collect::<String>())).collect();
    let totp = parse(&format!("  {spaced}==== ")).unwrap();
    assert_eq!((totp.algorithm, totp.digits, totp.period), (Algorithm::Sha1, 6, 30));
    assert_eq!(totp.code(59).unwrap().0, "287082");
}

#[test]
fn reports_seconds_left_in_the_period() {
    let totp = parse(SHA1).unwrap();
    assert_eq!(totp.code(59).unwrap().1, 1);
    assert_eq!(totp.code(60).unwrap().1, 30);
}

#[test]
fn refuses_what_the_web_refuses() {
    for value in [
        String::new(),
        "not base32!".into(),
        format!("otpauth://hotp/x?secret={SHA1}"),
        "otpauth://totp/x".into(),
        format!("otpauth://totp/x?secret={SHA1}&digits=12"),
        format!("otpauth://totp/x?secret={SHA1}&algorithm=MD5"),
    ] {
        assert!(parse(&value).is_none(), "{value}");
    }
}

#[test]
fn generated_passwords_use_the_web_alphabet_and_length() {
    let first = generate_password(24).unwrap();
    assert_eq!(first.len(), 24);
    assert!(first.chars().all(|c| "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%*-_=+".contains(c)));
    assert_ne!(*first, *generate_password(24).unwrap());
    assert!(generate_password(15).is_err());
    assert!(generate_password(129).is_err());
}
