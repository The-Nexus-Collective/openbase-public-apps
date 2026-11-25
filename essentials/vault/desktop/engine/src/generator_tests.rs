use std::collections::BTreeSet;

use serde::Deserialize;

use crate::generator::{AMBIGUOUS, Recipe, SYMBOLS, below, generate, words};
use crate::strength::{FAIR, pin_score, score};

fn random(length: u32, letters: bool, digits: bool, symbols: bool, avoid_ambiguous: bool) -> Recipe {
    Recipe::Random { length, letters, digits, symbols, avoid_ambiguous }
}

fn memorable(words: u32, separator: &str, capitalize: bool, digit: bool) -> Recipe {
    Recipe::Memorable { words, separator: separator.into(), capitalize, digit }
}

#[test]
fn the_wordlist_is_the_eff_large_list() {
    let list: Vec<&str> = words().collect();
    assert_eq!(list.len(), 7776);
    assert_eq!(list.iter().collect::<BTreeSet<_>>().len(), 7776);
    assert_eq!((list[0], list[7775]), ("abacus", "zoom"));
    assert!(list.iter().all(|w| !w.is_empty() && w.chars().all(|c| c.is_ascii_lowercase() || c == '-')));
}

#[test]
fn random_passwords_have_the_length_and_one_of_each_chosen_class() {
    for length in [8, 9, 24, 100] {
        for _ in 0..50 {
            let password = generate(&random(length, true, true, true, false)).unwrap();
            assert_eq!(password.chars().count(), length as usize);
            assert!(password.chars().any(|c| c.is_ascii_lowercase()));
            assert!(password.chars().any(|c| c.is_ascii_uppercase()));
            assert!(password.chars().any(|c| c.is_ascii_digit()));
            assert!(password.chars().any(|c| SYMBOLS.contains(c)));
            assert!(password.chars().all(|c| c.is_ascii_alphanumeric() || SYMBOLS.contains(c)));
        }
    }
}

#[test]
fn random_passwords_leave_out_classes_that_are_off() {
    for _ in 0..50 {
        let letters = generate(&random(30, true, false, false, false)).unwrap();
        assert!(letters.chars().all(|c| c.is_ascii_alphabetic()));
        let digits = generate(&random(30, false, true, false, false)).unwrap();
        assert!(digits.chars().all(|c| c.is_ascii_digit()));
        let symbols = generate(&random(30, false, false, true, false)).unwrap();
        assert!(symbols.chars().all(|c| SYMBOLS.contains(c)));
    }
}

#[test]
fn random_passwords_can_avoid_ambiguous_characters() {
    for _ in 0..50 {
        let password = generate(&random(100, true, true, true, true)).unwrap();
        assert!(!password.chars().any(|c| AMBIGUOUS.contains(c)));
    }
}

#[test]
fn random_passwords_differ() {
    let recipe = random(24, true, true, true, false);
    assert_ne!(*generate(&recipe).unwrap(), *generate(&recipe).unwrap());
}

#[test]
fn memorable_passwords_join_list_words() {
    let list: BTreeSet<&str> = words().collect();
    for count in [3, 5, 10] {
        let password = generate(&memorable(count, " ", false, false)).unwrap();
        let parts: Vec<&str> = password.split(' ').collect();
        assert_eq!(parts.len(), count as usize);
        assert!(parts.iter().all(|w| list.contains(w)), "{}", *password);
    }
}

#[test]
fn memorable_passwords_capitalize_and_add_one_digit() {
    let list: BTreeSet<&str> = words().collect();
    for _ in 0..50 {
        let password = generate(&memorable(4, ".", true, true)).unwrap();
        let parts: Vec<&str> = password.split('.').collect();
        assert_eq!(parts.len(), 4);
        assert_eq!(password.chars().filter(char::is_ascii_digit).count(), 1);
        for part in parts {
            assert!(part.starts_with(|c: char| c.is_ascii_uppercase()), "{part}");
            let word = part.trim_end_matches(|c: char| c.is_ascii_digit()).to_ascii_lowercase();
            assert!(list.contains(word.as_str()), "{part}");
        }
    }
}

#[test]
fn memorable_passwords_without_separator_still_use_words() {
    let password = generate(&memorable(3, "", false, false)).unwrap();
    assert!(password.chars().all(|c| c.is_ascii_lowercase() || c == '-'));
    assert!(password.len() >= 6);
}

#[test]
fn pins_are_digits_of_the_chosen_length() {
    for length in 4..=12 {
        let pin = generate(&Recipe::Pin { length }).unwrap();
        assert_eq!(pin.len(), length as usize);
        assert!(pin.chars().all(|c| c.is_ascii_digit()));
    }
}

#[test]
fn out_of_range_recipes_generate_nothing() {
    for recipe in [
        random(7, true, true, true, false),
        random(101, true, true, true, false),
        random(20, false, false, false, false),
        memorable(2, "-", false, false),
        memorable(11, "-", false, false),
        memorable(4, "ab", false, false),
        memorable(4, "x", false, false),
        Recipe::Pin { length: 3 },
        Recipe::Pin { length: 13 },
    ] {
        assert!(generate(&recipe).is_none(), "{recipe:?}");
    }
}

#[test]
fn below_is_uniform() {
    let mut counts = [0usize; 3];
    for _ in 0..30_000 {
        counts[below(3).unwrap()] += 1;
    }
    assert!(counts.iter().all(|&n| (9_000..11_000).contains(&n)), "{counts:?}");
    assert_eq!(below(0), None);
    assert_eq!(below(1), Some(0));
}

#[test]
fn pins_are_rated_as_pins_not_as_short_passwords() {
    let generated = generate(&Recipe::Pin { length: 6 }).unwrap();
    assert_eq!(score(&generated), 0);
    for (pin, rating) in [
        ("", 0),
        ("482", 0),
        ("4829", 1),
        ("48291", 1),
        ("482917", 2),
        ("4829173", 2),
        ("48291736", 3),
        ("482917365019", 3),
        ("123456", 1),
        ("987654", 1),
        ("000000", 1),
        ("121212", 1),
        ("11221122", 1),
    ] {
        assert_eq!(pin_score(pin), rating, "{pin}");
    }
    assert_eq!(pin_score("correct-horse-battery"), score("correct-horse-battery"));
    let fair = (0..200).filter_map(|_| generate(&Recipe::Pin { length: 6 })).filter(|pin| pin_score(pin) >= FAIR).count();
    assert!(fair >= 190, "{fair}");
}

#[derive(Deserialize)]
struct PinCase {
    pin: String,
    score: u8,
}

#[derive(Deserialize)]
struct PinTable {
    pins: Vec<PinCase>,
}

#[test]
fn pin_strength_matches_the_shared_table() {
    let table: PinTable = serde_json::from_str(include_str!("../../vectors/strength.json")).unwrap();
    assert_eq!(table.pins.iter().map(|c| c.score).collect::<BTreeSet<_>>(), BTreeSet::from([0, 1, 2, 3]));
    for case in &table.pins {
        assert_eq!(pin_score(&case.pin), case.score, "{:?}", case.pin);
    }
}
