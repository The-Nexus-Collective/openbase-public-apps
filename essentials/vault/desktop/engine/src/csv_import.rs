use std::collections::BTreeMap;

use serde_json::Map;
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use crate::core::blank;
use crate::csv::rows;
use crate::item::{Contents, Field, Kind, Link, Section};
use crate::onepux::{ImportError, ParsedItem, ParsedVault, Skipped, field, fits};
use crate::text::msg;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Column {
    Title,
    Url,
    Username,
    Email,
    Password,
    Otp,
    Notes,
    Favorite,
    Archived,
    Tags,
    Folder,
    Type,
    Fields,
    Ignored,
    Other,
}

const APPLE: [&str; 6] = ["notes", "otpauth", "password", "title", "url", "username"];

fn key(text: &str) -> String {
    text.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

fn column(header: &str) -> Column {
    match key(header).as_str() {
        "title" | "name" | "itemname" => Column::Title,
        "url" | "urls" | "website" | "websites" | "loginuri" | "loginuris" | "uri" | "loginurl" | "weburl" | "site" => Column::Url,
        "username" | "user" | "login" | "loginusername" | "loginname" => Column::Username,
        "email" | "emailaddress" => Column::Email,
        "password" | "loginpassword" | "pass" => Column::Password,
        "otpauth" | "otp" | "totp" | "logintotp" | "onetimepassword" | "2fa" => Column::Otp,
        "notes" | "note" | "comments" | "comment" | "extra" => Column::Notes,
        "favorite" | "favourite" | "fav" | "starred" => Column::Favorite,
        "archived" => Column::Archived,
        "tags" | "tag" | "labels" | "collections" => Column::Tags,
        "folder" | "grouping" | "group" => Column::Folder,
        "type" => Column::Type,
        "fields" => Column::Fields,
        "httprealm"
        | "formactionorigin"
        | "guid"
        | "id"
        | "uuid"
        | "reprompt"
        | "timecreated"
        | "timelastused"
        | "timepasswordchanged"
        | "created"
        | "modified"
        | "lastmodified"
        | "lastused" => Column::Ignored,
        _ => Column::Other,
    }
}

fn columns(headers: &[String]) -> Vec<Column> {
    let mut taken = Vec::new();
    headers
        .iter()
        .map(|h| {
            let found = column(h);
            if matches!(found, Column::Ignored | Column::Other) || !taken.contains(&found) {
                taken.push(found);
                found
            } else {
                Column::Other
            }
        })
        .collect()
}

fn source_name(headers: &[String]) -> &'static str {
    let mut keys: Vec<String> = headers.iter().map(|h| key(h)).collect();
    if keys.iter().any(|k| k == "loginuri" || k == "loginusername") {
        return "Bitwarden";
    }
    keys.sort();
    if keys == APPLE { "Apple Passwords" } else { "CSV" }
}

fn yes(value: &str) -> bool {
    matches!(key(value).as_str(), "1" | "true" | "yes" | "y" | "x")
}

fn host(url: &str) -> Option<String> {
    let parsed = url::Url::parse(url).or_else(|_| url::Url::parse(&format!("https://{url}"))).ok()?;
    parsed.host_str().map(String::from)
}

fn custom(value: &str) -> Vec<Field> {
    value
        .lines()
        .filter(|line| !line.trim().is_empty())
        .map(|line| match line.split_once(": ") {
            Some((name, value)) => field(name.trim(), value.into(), false),
            None => field("Field", line.into(), false),
        })
        .collect()
}

fn item(headers: &[String], columns: &[Column], row: &[String], split_uris: bool) -> Contents {
    let mut contents = blank();
    let (mut email, mut note, mut urls, mut fields, mut others) = (String::new(), false, Vec::new(), Vec::new(), Vec::new());
    for (i, column) in columns.iter().enumerate() {
        let value = row.get(i).map_or("", String::as_str);
        if value.trim().is_empty() {
            continue;
        }
        match column {
            Column::Title => contents.title = value.trim().into(),
            Column::Url => {
                urls.extend(value.split(|c| c == '\n' || (split_uris && c == ',')).map(str::trim).filter(|u| !u.is_empty()).map(String::from))
            }
            Column::Username => contents.username = value.into(),
            Column::Email => email = value.into(),
            Column::Password => contents.password = value.into(),
            Column::Otp => contents.totp = value.trim().into(),
            Column::Notes => contents.notes = value.into(),
            Column::Favorite => contents.favorite = yes(value),
            Column::Archived => contents.archived = yes(value),
            Column::Tags => contents.tags.extend(value.split([',', ';', '\n']).map(str::trim).filter(|t| !t.is_empty()).map(String::from)),
            Column::Folder => contents.tags.push(value.trim().replace('\\', "/")),
            Column::Type => note = matches!(key(value).as_str(), "note" | "securenote"),
            Column::Fields => fields.extend(custom(value)),
            Column::Ignored => {}
            Column::Other => others.push(field(headers[i].trim(), value.into(), false)),
        }
    }
    if contents.username.is_empty() {
        contents.username = email;
    } else if !email.is_empty() {
        others.insert(0, field("email", email, false));
    }
    let mut urls = urls.into_iter();
    contents.url = urls.next().unwrap_or_default();
    contents.urls = urls.map(|url| Link { label: String::new(), url, extra: Map::new() }).collect();
    let mut tags = Vec::new();
    for tag in contents.tags.drain(..) {
        if !tags.contains(&tag) {
            tags.push(tag);
        }
    }
    contents.tags = tags;
    let login = !note && [&contents.username, &contents.password, &contents.url, &contents.totp].iter().any(|v| !v.is_empty());
    (contents.kind, contents.item_type) = if login { (Kind::Login, "Login".into()) } else { (Kind::Note, "Secure Note".into()) };
    if contents.title.is_empty() {
        contents.title = host(&contents.url)
            .filter(|h| !h.is_empty())
            .or_else(|| Some(contents.username.clone()).filter(|u| !u.is_empty()))
            .unwrap_or_else(|| "Untitled".into());
    }
    for (title, fields) in [("Custom fields", fields), ("Other fields", others)] {
        if !fields.is_empty() {
            contents.sections.push(Section { title: title.into(), fields, extra: Map::new() });
        }
    }
    contents
}

fn digest(row: &[String]) -> String {
    let mut hash = Sha256::new();
    for (i, cell) in row.iter().enumerate() {
        if i > 0 {
            hash.update([0x1f]);
        }
        hash.update(cell.as_bytes());
    }
    hash.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

pub(crate) fn parse_csv(bytes: &[u8], include_archived: bool) -> Result<Vec<ParsedVault>, ImportError> {
    let text = Zeroizing::new(String::from_utf8_lossy(bytes).into_owned());
    let table = rows(&text);
    let mut lines = table.iter().filter(|row| row.iter().any(|cell| !cell.trim().is_empty()));
    let headers = lines.next().ok_or(ImportError::UnknownCsv)?;
    let columns = columns(headers);
    if !columns.iter().any(|c| matches!(c, Column::Url | Column::Username | Column::Password | Column::Otp)) {
        return Err(ImportError::UnknownCsv);
    }
    let split_uris = headers.iter().any(|h| key(h) == "loginuri");
    let mut vault = ParsedVault { name: source_name(headers).into(), shared: false, personal: true, items: Vec::new(), skipped: Vec::new() };
    let mut seen: BTreeMap<String, usize> = BTreeMap::new();
    for row in lines {
        let contents = item(headers, &columns, row, split_uris);
        let skipped = |reason: &str| Skipped { title: contents.title.clone(), reason: reason.into() };
        if contents.archived && !include_archived {
            vault.skipped.push(skipped(&msg("skipArchived")));
            continue;
        }
        if !fits(&contents) {
            vault.skipped.push(skipped(&msg("skipTooLarge")));
            continue;
        }
        let digest = digest(row);
        let count = seen.entry(digest.clone()).or_default();
        let source = format!("csv:{digest}:{count}");
        *count += 1;
        vault.items.push(ParsedItem { source, contents });
    }
    Ok(vec![vault])
}
