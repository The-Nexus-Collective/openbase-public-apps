use std::ops::RangeInclusive;

use zeroize::Zeroizing;

use crate::crypto::random;

pub const RANDOM_LENGTH: RangeInclusive<u32> = 8..=100;
pub const WORD_COUNT: RangeInclusive<u32> = 3..=10;
pub const PIN_LENGTH: RangeInclusive<u32> = 4..=12;
pub const SEPARATORS: [&str; 6] = ["-", " ", ".", ",", "_", ""];
pub const SYMBOLS: &str = "!#$%&*+-./:;=?@^_~";
pub const AMBIGUOUS: &str = "Il1O0o";
const LOWER: &str = "abcdefghijklmnopqrstuvwxyz";
const UPPER: &str = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS: &str = "0123456789";
const ATTEMPTS: usize = 1000;

pub(crate) fn words() -> impl Iterator<Item = &'static str> {
    include_str!("eff_large_wordlist.txt").lines()
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum Recipe {
    Random { length: u32, letters: bool, digits: bool, symbols: bool, avoid_ambiguous: bool },
    Memorable { words: u32, separator: String, capitalize: bool, digit: bool },
    Pin { length: u32 },
}

pub(crate) fn below(n: usize) -> Option<usize> {
    let n = u64::try_from(n).ok().filter(|&n| n > 0)?;
    let span = u64::from(u32::MAX) + 1;
    let limit = span - span % n;
    loop {
        let value = u64::from(u32::from_le_bytes(random::<4>().ok()?));
        if value < limit {
            return usize::try_from(value % n).ok();
        }
    }
}

fn pick<T: Copy>(items: &[T]) -> Option<T> {
    items.get(below(items.len())?).copied()
}

pub fn generate(recipe: &Recipe) -> Option<Zeroizing<String>> {
    match recipe {
        Recipe::Random { length, letters, digits, symbols, avoid_ambiguous } => {
            let classes: Vec<Vec<char>> = [(*letters, LOWER), (*letters, UPPER), (*digits, DIGITS), (*symbols, SYMBOLS)]
                .into_iter()
                .filter(|(on, _)| *on)
                .map(|(_, set)| set.chars().filter(|c| !(*avoid_ambiguous && AMBIGUOUS.contains(*c))).collect())
                .collect();
            RANDOM_LENGTH.contains(length).then_some(())?;
            random_password(*length as usize, &classes)
        }
        Recipe::Memorable { words: count, separator, capitalize, digit } => {
            (WORD_COUNT.contains(count) && SEPARATORS.contains(&separator.as_str())).then_some(())?;
            memorable(*count as usize, separator, *capitalize, *digit)
        }
        Recipe::Pin { length } => {
            PIN_LENGTH.contains(length).then_some(())?;
            random_password(*length as usize, &[DIGITS.chars().collect()])
        }
    }
}

fn random_password(length: usize, classes: &[Vec<char>]) -> Option<Zeroizing<String>> {
    let pool = classes.concat();
    for _ in 0..ATTEMPTS {
        let mut password = Zeroizing::new(String::with_capacity(length));
        for _ in 0..length {
            password.push(pick(&pool)?);
        }
        if classes.iter().all(|class| password.chars().any(|c| class.contains(&c))) {
            return Some(password);
        }
    }
    None
}

fn memorable(count: usize, separator: &str, capitalize: bool, digit: bool) -> Option<Zeroizing<String>> {
    let list: Vec<&str> = words().collect();
    let digits: Vec<char> = DIGITS.chars().collect();
    let with_digit = if digit { Some(below(count)?) } else { None };
    let mut chosen = Vec::with_capacity(count);
    for index in 0..count {
        let mut word = Zeroizing::new(pick(&list)?.to_string());
        if capitalize {
            word.get_mut(..1)?.make_ascii_uppercase();
        }
        if with_digit == Some(index) {
            word.push(pick(&digits)?);
        }
        chosen.push(word);
    }
    Some(Zeroizing::new(chosen.iter().map(|w| w.as_str()).collect::<Vec<_>>().join(separator)))
}
