use std::collections::BTreeSet;

use zeroize::Zeroizing;

pub const MIN_PASSWORD: usize = 10;
pub const FAIR: u8 = 2;
pub const MIN_PIN: usize = 4;

type Pool = (fn(&char) -> bool, f64);

const POOLS: [Pool; 4] =
    [(char::is_ascii_lowercase, 26.0), (char::is_ascii_uppercase, 26.0), (char::is_ascii_digit, 10.0), (|c| !c.is_ascii_alphanumeric(), 33.0)];

const WORD_BITS: f64 = 10.0;

const COMMON: [&str; 50] = [
    "password", "passwort", "haslo", "passord", "qwerty", "qwertz", "azerty", "asdf", "zxcv", "qazwsx", "admin", "welcome", "letmein", "login",
    "iloveyou", "love", "monkey", "dragon", "master", "football", "baseball", "soccer", "hockey", "sunshine", "princess", "shadow", "superman",
    "batman", "trustno", "whatever", "freedom", "hello", "secret", "access", "flower", "starwars", "computer", "internet", "summer", "winter",
    "spring", "autumn", "test", "guest", "user", "pass", "root", "changeme", "default", "vault",
];

fn plain(c: char) -> char {
    match c {
        '0' => 'o',
        '1' | '!' => 'i',
        '3' => 'e',
        '4' | '@' => 'a',
        '5' | '$' => 's',
        '7' => 't',
        c => c.to_ascii_lowercase(),
    }
}

fn unit(chars: &[char]) -> &[char] {
    let n = chars.len();
    (1..n)
        .filter(|&size| n.is_multiple_of(size))
        .find(|&size| chars.chunks(size).all(|chunk| chunk == &chars[..size]))
        .map_or(chars, |size| &chars[..size])
}

fn word(chars: &[char], at: usize) -> usize {
    COMMON
        .iter()
        .filter(|w| chars.get(at..at + w.len()).is_some_and(|slice| slice.iter().zip(w.chars()).all(|(&c, w)| plain(c) == w)))
        .map(|w| w.len())
        .max()
        .unwrap_or(0)
}

fn run(chars: &[char], at: usize) -> usize {
    let step = |i: usize| i64::from(u32::from(chars[i + 1])) - i64::from(u32::from(chars[i]));
    if at + 1 >= chars.len() || step(at).abs() > 1 {
        return 1;
    }
    let mut end = at + 1;
    while end + 1 < chars.len() && step(end) == step(at) {
        end += 1;
    }
    end - at + 1
}

fn rate(chars: &[char]) -> u8 {
    let pool: f64 = POOLS.iter().filter(|(test, _)| chars.iter().any(test)).map(|(_, size)| size).sum();
    let unit = unit(chars);
    let per_char = pool.log2();
    let (mut structured, mut random, mut at) = (0.0, 0usize, 0usize);
    while at < unit.len() {
        let (w, r) = (word(unit, at), run(unit, at));
        if r >= 3 && r >= w {
            structured += per_char + (r as f64).log2();
            at += r;
        } else if w > 0 {
            structured += WORD_BITS;
            at += w;
        } else {
            random += 1;
            at += 1;
        }
    }
    let distinct = unit.iter().collect::<BTreeSet<_>>().len();
    let bits = structured + random.min(distinct * 2) as f64 * per_char;
    if bits < 60.0 {
        1
    } else if bits < 100.0 {
        2
    } else {
        3
    }
}

pub fn score(password: &str) -> u8 {
    let chars = Zeroizing::new(password.chars().collect::<Vec<char>>());
    if chars.len() < MIN_PASSWORD { 0 } else { rate(&chars) }
}

pub fn pin_score(pin: &str) -> u8 {
    let digits = Zeroizing::new(pin.chars().collect::<Vec<char>>());
    if !digits.iter().all(char::is_ascii_digit) {
        return score(pin);
    }
    let distinct = digits.iter().collect::<BTreeSet<_>>().len();
    let patterned = unit(&digits).len() < digits.len() || run(&digits, 0) == digits.len() || distinct <= 2;
    match digits.len() {
        0..MIN_PIN => 0,
        _ if patterned => 1,
        MIN_PIN..6 => 1,
        6..8 => 2,
        _ => 3,
    }
}
