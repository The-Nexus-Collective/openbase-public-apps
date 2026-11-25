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

fn iban_text(value: &str) -> Option<String> {
    let text: String = value.chars().filter(|c| !c.is_whitespace()).collect::<String>().to_uppercase();
    (!text.is_empty() && text.chars().all(|c| c.is_ascii_alphanumeric())).then_some(text)
}

pub(crate) fn iban_valid(value: &str) -> bool {
    let Some(text) = iban_text(value) else { return false };
    let head = text.as_bytes();
    if !(15..=34).contains(&text.len()) || !head[..2].iter().all(u8::is_ascii_uppercase) || !head[2..4].iter().all(u8::is_ascii_digit) {
        return false;
    }
    let rest = text[4..]
        .chars()
        .chain(text[..4].chars())
        .filter_map(|c| c.to_digit(36))
        .fold(0, |rest, n| if n < 10 { (rest * 10 + n) % 97 } else { (rest * 100 + n) % 97 });
    rest == 1
}

pub(crate) fn date_valid(value: &str) -> bool {
    let bytes = value.as_bytes();
    if !value.is_ascii()
        || bytes.len() != 10
        || bytes[4] != b'-'
        || bytes[7] != b'-'
        || !all_digits(&value[..4])
        || !all_digits(&value[5..7])
        || !all_digits(&value[8..])
    {
        return false;
    }
    let (Ok(year), Ok(month), Ok(day)) = (value[..4].parse::<u32>(), value[5..7].parse::<u32>(), value[8..].parse::<u32>()) else { return false };
    let leap = year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400));
    let days = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    (1..=12).contains(&month) && day >= 1 && day <= days[month as usize - 1]
}

pub(crate) fn email_valid(value: &str) -> bool {
    let Some((local, domain)) = value.split_once('@') else { return false };
    !local.is_empty()
        && !value.chars().any(char::is_whitespace)
        && !domain.contains('@')
        && domain.split('.').count() >= 2
        && domain.split('.').all(|part| !part.is_empty())
}

pub(crate) fn phone_valid(value: &str) -> bool {
    value.chars().filter(char::is_ascii_digit).count() >= 3
        && value.chars().enumerate().all(|(i, c)| c.is_ascii_digit() || c.is_whitespace() || "()./-".contains(c) || (c == '+' && i == 0))
}

pub(crate) fn displayed(kind: &str, value: &str) -> String {
    match kind {
        "cardNumber" => card_digits(value).map_or_else(|| value.to_string(), |d| groups(&d)),
        "iban" => iban_text(value).map_or_else(
            || value.to_string(),
            |text| text.as_bytes().chunks(4).map(|chunk| String::from_utf8_lossy(chunk).into_owned()).collect::<Vec<_>>().join(" "),
        ),
        "expiry" if value.len() == 7 && value.as_bytes()[2] == b'/' && all_digits(&value[..2]) && all_digits(&value[3..]) => {
            format!("{}{}", &value[..3], &value[5..])
        }
        _ => value.to_string(),
    }
}

pub(crate) fn stored(kind: &str, value: &str) -> String {
    match kind {
        "cardNumber" | "iban" => value.chars().filter(|c| !c.is_whitespace()).collect(),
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
        "iban" => (!iban_valid(text)).then_some("iban"),
        "date" => (!date_valid(text)).then_some("date"),
        "email" => (!email_valid(text)).then_some("email"),
        "phone" => (!phone_valid(text)).then_some("phone"),
        _ => None,
    }
}

pub(crate) fn message(code: &str) -> String {
    match code {
        "cardDigits" => "A card number has only digits. You can still save it.",
        "cardCheck" => "This card number fails the check digit test. Check it; you can still save it.",
        "cvv" => "A verification number has 3 or 4 digits. You can still save it.",
        "pin" => "A PIN has only digits. You can still save it.",
        "iban" => "This IBAN fails its check digit test. Check it; you can still save it.",
        "date" => "Enter the date as YYYY-MM-DD. You can still save it.",
        "email" => "This does not look like an email address. You can still save it.",
        "phone" => "A phone number has digits, spaces and + ( ) - . / only. You can still save it.",
        _ => "Enter the date as MM/YY. You can still save it.",
    }
    .into()
}
