use std::collections::BTreeSet;

use zeroize::Zeroizing;

pub const MIN_PASSWORD: usize = 14;
pub const FAIR: u8 = 2;

type Pool = (fn(&char) -> bool, f64);

const POOLS: [Pool; 4] =
    [(char::is_ascii_lowercase, 26.0), (char::is_ascii_uppercase, 26.0), (char::is_ascii_digit, 10.0), (|c| !c.is_ascii_alphanumeric(), 33.0)];

fn unit(chars: &[char]) -> &[char] {
    let n = chars.len();
    (1..n)
        .filter(|&size| n.is_multiple_of(size))
        .find(|&size| chars.chunks(size).all(|chunk| chunk == &chars[..size]))
        .map_or(chars, |size| &chars[..size])
}

pub fn score(password: &str) -> u8 {
    let chars = Zeroizing::new(password.chars().collect::<Vec<char>>());
    if chars.len() < MIN_PASSWORD {
        return 0;
    }
    let pool: f64 = POOLS.iter().filter(|(test, _)| chars.iter().any(test)).map(|(_, size)| size).sum();
    let unit = unit(&chars);
    let distinct = unit.iter().collect::<BTreeSet<_>>().len();
    let bits = unit.len().min(distinct * 2) as f64 * pool.log2();
    if bits < 70.0 {
        1
    } else if bits < 100.0 {
        2
    } else {
        3
    }
}
