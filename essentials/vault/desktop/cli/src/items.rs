use std::io::{Read, Write};
use std::path::Path;

use serde_json::{Map, Value, json};

use crate::{Failure, exchange, fail, value_of};

#[derive(Default)]
struct Options {
    vault: Option<String>,
    json: bool,
    reveal: bool,
    otp: bool,
    fields: Vec<String>,
    names: Vec<String>,
    category: Option<String>,
    title: Option<String>,
    url: Option<String>,
    tags: Vec<String>,
    generate: Option<String>,
    favorite: Option<bool>,
}

fn options(args: &[String], command: &str, takes: &[&str]) -> Result<Options, Failure> {
    let mut found = Options::default();
    let mut i = 0;
    while i < args.len() {
        let arg = args[i].as_str();
        let (flag, inline) = match arg.split_once('=') {
            Some((flag, value)) if flag.starts_with("--") => (flag, Some(value.to_string())),
            _ => (arg, None),
        };
        if flag.starts_with('-') && !takes.contains(&flag) {
            return Err(fail(format!("unknown flag {flag} for obv {command}")));
        }
        let mut value = |name: &str| inline.clone().map_or_else(|| value_of(args, &mut i, name).cloned(), Ok);
        match flag {
            "--vault" => found.vault = Some(value("--vault")?),
            "--format" => match value("--format")?.as_str() {
                "json" => found.json = true,
                "human" => found.json = false,
                other => return Err(fail(format!("unknown format {other}; use human or json"))),
            },
            "--fields" => found
                .fields
                .extend(value("--fields")?.split(',').map(|f| f.trim().trim_start_matches("label=").to_string()).filter(|f| !f.is_empty())),
            "--reveal" => found.reveal = true,
            "--otp" => found.otp = true,
            "--category" => found.category = Some(value("--category")?),
            "--title" => found.title = Some(value("--title")?),
            "--url" => found.url = Some(value("--url")?),
            "--tag" => found.tags.push(value("--tag")?),
            "--generate-password" => found.generate = Some(inline.clone().unwrap_or_default()),
            "--favorite" => found.favorite = Some(true),
            "--no-favorite" => found.favorite = Some(false),
            _ => found.names.push(arg.to_string()),
        }
        i += 1;
    }
    Ok(found)
}

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn edited(value: &Value) -> &str {
    let at = text(value, "updated_at");
    at.get(..10).unwrap_or(at)
}

fn pretty(out: &mut dyn Write, value: &Value) -> Result<(), Failure> {
    let text = serde_json::to_string_pretty(value).map_err(|e| fail(e.to_string()))?;
    writeln!(out, "{text}").map_err(|e| fail(e.to_string()))
}

fn table(out: &mut dyn Write, rows: &[[&str; 4]]) -> Result<(), Failure> {
    let width = |c: usize| rows.iter().map(|r| r[c].chars().count()).max().unwrap_or(0);
    let widths = [width(0), width(1), width(2)];
    for row in rows {
        let mut line = String::new();
        for (c, cell) in row.iter().enumerate() {
            line.push_str(cell);
            if let Some(w) = widths.get(c) {
                line.push_str(&" ".repeat(w - cell.chars().count() + 4));
            }
        }
        writeln!(out, "{}", line.trim_end()).map_err(|e| fail(e.to_string()))?;
    }
    Ok(())
}

fn ask(socket: &Path, op: &str, item: Option<&str>, vault: Option<&str>) -> Result<Value, Failure> {
    let mut request = Map::new();
    request.insert("op".into(), json!(op));
    if let Some(item) = item {
        request.insert("item".into(), json!(item));
    }
    if let Some(vault) = vault {
        request.insert("vault".into(), json!(vault));
    }
    exchange(socket, &Value::Object(request))
}

pub(crate) fn item(args: &[String], socket: &Path, out: &mut dyn Write, stdin: &mut dyn Read) -> Result<i32, Failure> {
    match args.split_first() {
        Some((sub, rest)) if sub == "list" || sub == "ls" => list(rest, socket, out),
        Some((sub, rest)) if sub == "get" => get(rest, socket, out),
        Some((sub, rest)) if sub == "create" => create(rest, socket, out, stdin),
        Some((sub, rest)) if sub == "edit" => edit(rest, socket, out, stdin),
        Some((sub, rest)) if sub == "delete" => delete(rest, socket, out),
        Some((sub, _)) => Err(fail(format!("unknown command obv item {sub}; see obv --help"))),
        None => Err(fail("obv item needs list, get, create, edit or delete")),
    }
}

const WRITE_FLAGS: &[&str] =
    &["--vault", "--format", "--reveal", "--category", "--title", "--url", "--tag", "--generate-password", "--favorite", "--no-favorite"];

fn assignments(names: &[String], command: &str, stdin: &mut dyn Read) -> Result<Vec<String>, Failure> {
    for name in names {
        if !name.contains('=') {
            return Err(fail(format!("“{name}” sets no field; obv {command} takes field assignments like password=secret")));
        }
    }
    let piped: Vec<&String> = names.iter().filter(|name| name.ends_with("=-")).collect();
    if piped.len() > 1 {
        return Err(fail("only one field at a time can read its value from standard input"));
    }
    if piped.is_empty() {
        return Ok(names.to_vec());
    }
    let mut value = String::new();
    stdin.read_to_string(&mut value).map_err(|e| fail(format!("cannot read standard input: {e}")))?;
    let value = value.strip_suffix('\n').unwrap_or(&value).to_string();
    Ok(names
        .iter()
        .map(|name| match name.ends_with("=-") {
            true => format!("{}{value}", name.get(..name.len() - 1).unwrap_or_default()),
            false => name.clone(),
        })
        .collect())
}

fn write(socket: &Path, op: &str, found: &Options, item: Option<&str>, assignments: Vec<String>) -> Result<Value, Failure> {
    let mut request = Map::new();
    request.insert("op".into(), json!(op));
    request.insert("assignments".into(), json!(assignments));
    for (key, value) in [
        ("item", item.map(str::to_string)),
        ("vault", found.vault.clone()),
        ("title", found.title.clone()),
        ("url", found.url.clone()),
        ("category", found.category.clone()),
        ("generate", found.generate.clone()),
    ] {
        if let Some(value) = value {
            request.insert(key.into(), json!(value));
        }
    }
    if let Some(favorite) = found.favorite {
        request.insert("favorite".into(), json!(favorite));
    }
    if !found.tags.is_empty() {
        request.insert("tags".into(), json!(found.tags));
    }
    exchange(socket, &Value::Object(request))
}

fn saved(out: &mut dyn Write, reply: &Value, found: &Options) -> Result<i32, Failure> {
    let item = reply.get("item").ok_or_else(|| fail("Vault sent an answer obv does not understand"))?;
    show(out, item, found)
}

fn create(args: &[String], socket: &Path, out: &mut dyn Write, stdin: &mut dyn Read) -> Result<i32, Failure> {
    let found = options(args, "item create", WRITE_FLAGS)?;
    if found.vault.is_none() {
        return Err(fail("obv item create needs --vault, the vault to create the item in"));
    }
    if found.title.is_none() {
        return Err(fail("obv item create needs --title"));
    }
    let assignments = assignments(&found.names, "item create", stdin)?;
    let reply = write(socket, "create", &found, None, assignments)?;
    saved(out, &reply, &found)
}

fn edit(args: &[String], socket: &Path, out: &mut dyn Write, stdin: &mut dyn Read) -> Result<i32, Failure> {
    let found = options(args, "item edit", WRITE_FLAGS)?;
    let Some((item, rest)) = found.names.split_first() else {
        return Err(fail("obv item edit needs one item, by its title or ID"));
    };
    let assignments = assignments(rest, "item edit", stdin)?;
    if assignments.is_empty()
        && found.title.is_none()
        && found.url.is_none()
        && found.generate.is_none()
        && found.favorite.is_none()
        && found.tags.is_empty()
    {
        return Err(fail("obv item edit needs something to change, like password=secret or --title"));
    }
    let reply = write(socket, "edit", &found, Some(item), assignments)?;
    saved(out, &reply, &found)
}

fn delete(args: &[String], socket: &Path, out: &mut dyn Write) -> Result<i32, Failure> {
    let found = options(args, "item delete", &["--vault", "--format"])?;
    let [item] = found.names.as_slice() else {
        return Err(fail("obv item delete needs one item, by its title or ID"));
    };
    let reply = exchange(socket, &json!({ "op": "delete", "item": item, "vault": found.vault }))?;
    let deleted = reply.get("deleted").ok_or_else(|| fail("Vault sent an answer obv does not understand"))?;
    if found.json {
        pretty(out, deleted)?;
    }
    Ok(0)
}

fn list(args: &[String], socket: &Path, out: &mut dyn Write) -> Result<i32, Failure> {
    let found = options(args, "item list", &["--vault", "--format"])?;
    if let Some(extra) = found.names.first() {
        return Err(fail(format!("unexpected argument {extra} for obv item list")));
    }
    let reply = ask(socket, "items", None, found.vault.as_deref())?;
    let items = reply.get("items").and_then(Value::as_array).ok_or_else(|| fail("Vault sent an answer obv does not understand"))?;
    if found.json {
        pretty(out, &Value::Array(items.clone()))?;
        return Ok(0);
    }
    let mut rows = vec![["ID", "TITLE", "VAULT", "EDITED"]];
    rows.extend(items.iter().map(|i| [text(i, "id"), text(i, "title"), i.get("vault").map_or("", |v| text(v, "name")), edited(i)]));
    table(out, &rows)?;
    Ok(0)
}

fn shown(field: &Value, id: &str, reveal: bool) -> String {
    if text(field, "type") == "STRING" || reveal {
        return text(field, "value").to_string();
    }
    format!("[use 'obv item get {id} --reveal' to reveal]")
}

fn matches(field: &Value, wanted: &str) -> bool {
    let wanted = wanted.trim().to_lowercase();
    text(field, "label").to_lowercase() == wanted || text(field, "id").to_lowercase() == wanted
}

fn get(args: &[String], socket: &Path, out: &mut dyn Write) -> Result<i32, Failure> {
    let found = options(args, "item get", &["--vault", "--format", "--fields", "--reveal", "--otp"])?;
    let [name] = found.names.as_slice() else {
        return Err(fail("obv item get needs one item, by its title or ID"));
    };
    let reply = ask(socket, "item", Some(name), found.vault.as_deref())?;
    let item = reply.get("item").ok_or_else(|| fail("Vault sent an answer obv does not understand"))?;
    let id = text(item, "id");
    let fields: &[Value] = item.get("fields").and_then(Value::as_array).map_or(&[], Vec::as_slice);
    let written = |e: std::io::Error| fail(e.to_string());
    if found.otp {
        let code = fields.iter().find_map(|f| f.get("totp").and_then(Value::as_str));
        let code = code.ok_or_else(|| fail(format!("“{}” has no one-time password", text(item, "title"))))?;
        writeln!(out, "{code}").map_err(written)?;
        return Ok(0);
    }
    if !found.fields.is_empty() {
        let picked = found
            .fields
            .iter()
            .map(|wanted| {
                fields.iter().find(|f| matches(f, wanted)).ok_or_else(|| fail(format!("“{wanted}” is not a field of “{}”", text(item, "title"))))
            })
            .collect::<Result<Vec<_>, _>>()?;
        if found.json {
            match picked.as_slice() {
                [one] => pretty(out, one)?,
                many => pretty(out, &Value::Array(many.iter().map(|f| (*f).clone()).collect()))?,
            }
        } else {
            writeln!(out, "{}", picked.iter().map(|f| shown(f, id, found.reveal)).collect::<Vec<_>>().join(",")).map_err(written)?;
        }
        return Ok(0);
    }
    show(out, item, &found)
}

fn show(out: &mut dyn Write, item: &Value, found: &Options) -> Result<i32, Failure> {
    let written = |e: std::io::Error| fail(e.to_string());
    let id = text(item, "id");
    let fields: &[Value] = item.get("fields").and_then(Value::as_array).map_or(&[], Vec::as_slice);
    if found.json {
        pretty(out, item)?;
        return Ok(0);
    }
    let vault = item.get("vault").cloned().unwrap_or_default();
    let mut lines = vec![
        format!("ID:          {id}"),
        format!("Title:       {}", text(item, "title")),
        format!("Vault:       {} ({})", text(&vault, "name"), text(&vault, "id")),
        format!("Updated:     {}", edited(item)),
        format!("Category:    {}", text(item, "category")),
    ];
    let mut sections: Vec<&str> = Vec::new();
    for field in fields {
        let section = text(field, "section");
        if !sections.contains(&section) {
            sections.push(section);
        }
    }
    for section in sections {
        lines.push(if section.is_empty() { "Fields:".to_string() } else { format!("{section}:") });
        for field in fields.iter().filter(|f| text(f, "section") == section) {
            lines.push(format!("  {}:    {}", text(field, "label"), shown(field, id, found.reveal)));
        }
    }
    let urls: &[Value] = item.get("urls").and_then(Value::as_array).map_or(&[], Vec::as_slice);
    if !urls.is_empty() {
        lines.push("URLs:".to_string());
        lines.extend(urls.iter().map(|u| format!("  {}:    {}", text(u, "label"), text(u, "href"))));
    }
    writeln!(out, "{}", lines.join("\n")).map_err(written)?;
    Ok(0)
}

pub(crate) fn whoami(args: &[String], socket: &Path, out: &mut dyn Write) -> Result<i32, Failure> {
    let found = options(args, "whoami", &["--format"])?;
    if let Some(extra) = found.names.first() {
        return Err(fail(format!("unexpected argument {extra} for obv whoami")));
    }
    let reply = exchange(socket, &json!({ "op": "whoami" }))?;
    let account = reply.get("account").ok_or_else(|| fail("Vault sent an answer obv does not understand"))?;
    if found.json {
        pretty(out, account)?;
        return Ok(0);
    }
    writeln!(
        out,
        "Workspace:       {}\nWorkspace ID:    {}\nPerson:          {}\nSigned in with:  Vault for Mac",
        text(account, "workspace"),
        text(account, "workspace_id"),
        text(account, "person")
    )
    .map_err(|e| fail(e.to_string()))?;
    Ok(0)
}

pub(crate) fn vault(args: &[String], socket: &Path, out: &mut dyn Write) -> Result<i32, Failure> {
    match args.split_first() {
        Some((sub, rest)) if sub == "create" => create_vault(rest, socket, out),
        Some((sub, _)) => Err(fail(format!("unknown command obv vault {sub}; obv vault create makes a vault"))),
        None => Err(fail("obv vault needs create")),
    }
}

fn create_vault(args: &[String], socket: &Path, out: &mut dyn Write) -> Result<i32, Failure> {
    let found = options(args, "vault create", &["--format"])?;
    let [name] = found.names.as_slice() else {
        return Err(fail("obv vault create needs one name for the vault"));
    };
    if name.trim().is_empty() {
        return Err(fail("a vault needs a name"));
    }
    let reply = exchange(socket, &json!({ "op": "create_vault", "name": name }))?;
    let made = reply.get("vault").ok_or_else(|| fail("Vault sent an answer obv does not understand"))?;
    if found.json {
        pretty(out, made)?;
        return Ok(0);
    }
    writeln!(out, "ID:          {}\nName:        {}", text(made, "id"), text(made, "name")).map_err(|e| fail(e.to_string()))?;
    Ok(0)
}
