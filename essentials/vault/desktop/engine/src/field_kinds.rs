pub(crate) fn card_digits(value: &str) -> Option<String> {
    let digits: String = value.chars().filter(|c| !c.is_whitespace() && *c != '-').collect();
    (!digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit())).then_some(digits)
}

pub(crate) fn luhn(digits: &str) -> bool {
    let sum: u32 = digits
        .chars()
        .rev()
        .filter_map(|c| c.to_digit(10))
        .enumerate()
        .map(|(i, d)| if i % 2 == 1 { if d * 2 > 9 { d * 2 - 9 } else { d * 2 } } else { d })
        .sum();
    sum.is_multiple_of(10)
}

fn within(digits: &str, length: usize, low: u32, high: u32) -> bool {
    digits.get(..length).and_then(|head| head.parse::<u32>().ok()).is_some_and(|n| (low..=high).contains(&n))
}

pub(crate) fn card_brand(value: &str) -> Option<&'static str> {
    let d = card_digits(value)?;
    Some(match () {
        _ if within(&d, 2, 34, 34) || within(&d, 2, 37, 37) => "American Express",
        _ if d.starts_with('4') => "Visa",
        _ if within(&d, 2, 51, 55) || within(&d, 4, 2221, 2720) => "Mastercard",
        _ if d.starts_with("6011") || d.starts_with("65") || within(&d, 3, 644, 649) => "Discover",
        _ if within(&d, 4, 3528, 3589) => "JCB",
        _ if within(&d, 2, 36, 36) || within(&d, 2, 38, 39) || within(&d, 3, 300, 305) => "Diners Club",
        _ if d.starts_with("62") => "UnionPay",
        _ if d.starts_with("50") || within(&d, 2, 56, 58) || d.starts_with("63") || d.starts_with("67") => "Maestro",
        _ => return None,
    })
}

fn groups(digits: &str) -> String {
    let sizes: &[usize] = match card_brand(digits) {
        Some("American Express") if digits.len() == 15 => &[4, 6, 5],
        Some("Diners Club") if digits.len() == 14 => &[4, 6, 4],
        _ => &[],
    };
    let mut parts = Vec::new();
    let mut at = 0;
    for size in sizes {
        parts.push(&digits[at..at + size]);
        at += size;
    }
    while at < digits.len() {
        parts.push(&digits[at..(at + 4).min(digits.len())]);
        at += 4;
    }
    parts.join(" ")
}

fn all_digits(text: &str) -> bool {
    !text.is_empty() && text.chars().all(|c| c.is_ascii_digit())
}

pub(crate) fn parse_expiry(value: &str) -> Option<(u32, u32)> {
    let text = value.trim();
    let split = text.find(['/', '.', '-']).or_else(|| text.find(char::is_whitespace));
    let (month, year) = match split {
        Some(at) => (text[..at].trim(), text[at + 1..].trim()),
        None if text.len() == 4 || text.len() == 6 => (text.get(..2)?, text.get(2..)?),
        None => return None,
    };
    if !all_digits(month) || month.len() > 2 || !all_digits(year) || !(year.len() == 2 || year.len() == 4) {
        return None;
    }
    let m: u32 = month.parse().ok()?;
    let y: u32 = year.parse().ok()?;
    (1..=12).contains(&m).then_some((m, if year.len() == 2 { 2000 + y } else { y }))
}

pub(crate) fn displayed(kind: &str, value: &str) -> String {
    match kind {
        "cardNumber" => card_digits(value).map_or_else(|| value.to_string(), |d| groups(&d)),
        "expiry" if value.len() == 7 && value.as_bytes()[2] == b'/' && all_digits(&value[..2]) && all_digits(&value[3..]) => {
            format!("{}{}", &value[..3], &value[5..])
        }
        _ => value.to_string(),
    }
}

pub(crate) fn stored(kind: &str, value: &str) -> String {
    match kind {
        "cardNumber" => value.chars().filter(|c| !c.is_whitespace()).collect(),
        "expiry" => parse_expiry(value).map_or_else(|| value.to_string(), |(m, y)| format!("{m:02}/{y}")),
        _ => value.to_string(),
    }
}

pub(crate) fn warning(kind: &str, value: &str) -> Option<&'static str> {
    let text = value.trim();
    if text.is_empty() {
        return None;
    }
    match kind {
        "cardNumber" => match card_digits(text) {
            None => Some("cardDigits"),
            Some(d) if !(12..=19).contains(&d.len()) || !luhn(&d) => Some("cardCheck"),
            Some(_) => None,
        },
        "cvv" => (!(all_digits(text) && (3..=4).contains(&text.len()))).then_some("cvv"),
        "pin" => (!all_digits(text)).then_some("pin"),
        "expiry" => parse_expiry(text).is_none().then_some("expiry"),
        _ => None,
    }
}

pub(crate) fn message(code: &str) -> String {
    match code {
        "cardDigits" => "A card number has only digits. You can still save it.",
        "cardCheck" => "This card number fails the check digit test. Check it; you can still save it.",
        "cvv" => "A verification number has 3 or 4 digits. You can still save it.",
        "pin" => "A PIN has only digits. You can still save it.",
        _ => "Enter the date as MM/YY. You can still save it.",
    }
    .into()
}
