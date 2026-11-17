//! Uploads of the files a message carries. The engine prepares each transfer (the address, the
//! session, a large file's part) and either runs it itself (desktop) or hands it to the program
//! through [`crate::Uploader`]: on a phone the system then carries it on while the app is
//! suspended or closed, and the program reports the answer with `upload_done`.

use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use openbase_desktop::ApiError;
use serde_json::{Value, json};

use crate::backend::Backend;
use crate::model::FileRef;
use crate::outbox::{Parts, SINGLE_UPLOAD, Upload};

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Header {
    pub name: String,
    pub value: String,
}

/// One HTTP request that sends the bytes of the file at `path`.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct UploadJob {
    /// Stays the same for the same transfer, also after a restart: start it only once.
    pub id: String,
    /// The key of the message the file belongs to.
    pub message: String,
    pub method: String,
    pub url: String,
    pub headers: Vec<Header>,
    pub path: String,
    pub size: u64,
}

/// A file the person attaches. The engine moves it into its outbox, so put it in a folder of
/// its own under the engine's data folder.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct NewFile {
    pub path: String,
    pub name: String,
}

pub struct Prepared {
    pub job: UploadJob,
    pub parts: Option<Parts>,
}

fn enc(s: &str) -> String {
    percent_encoding::utf8_percent_encode(s, percent_encoding::NON_ALPHANUMERIC).to_string()
}

fn header(name: &str, value: &str) -> Header {
    Header { name: name.into(), value: value.into() }
}

/// The next transfer of a file, prepared off the engine's thread: a large file's upload in parts
/// is opened first and the part due is cut into a file of its own beside it.
pub fn prepare(b: &dyn Backend, key: &str, f: &Upload, dir: &Path) -> Result<Prepared, ApiError> {
    let (base, token) = b.upload_base(f.tries > 0)?;
    let mut parts = f.parts.clone();
    if f.size > SINGLE_UPLOAD && parts.is_none() {
        let started = b.call(
            "POST",
            "_files/uploads",
            &json!({ "collection": "attachments", "field": "file", "name": f.name, "contentType": f.content_type, "size": f.size }),
        )?;
        let file: FileRef =
            serde_json::from_value(started.get("file").cloned().unwrap_or(Value::Null)).map_err(|e| ApiError::Invalid(e.to_string()))?;
        let part_size = started.get("partSize").and_then(Value::as_u64).filter(|s| *s > 0).ok_or_else(|| ApiError::Invalid("no part size".into()))?;
        let count = started.get("parts").and_then(Value::as_u64).unwrap_or_else(|| f.size.div_ceil(part_size)) as u32;
        parts = Some(Parts { file, part_size, count, next: 0 });
    }
    let probe = Upload { parts: parts.clone(), ..f.clone() };
    let id = f.job.clone().unwrap_or_else(|| probe.job_id(key));
    let auth = header("authorization", &format!("Bearer {token}"));
    let job = match &parts {
        Some(p) => {
            let offset = u64::from(p.next) * p.part_size;
            let len = p.part_size.min(f.size.saturating_sub(offset));
            let part = dir.join(format!("{}.part{}", f.local, p.next));
            cut(Path::new(&f.path), &part, offset, len).map_err(|e| ApiError::Invalid(format!("part of {}: {e}", f.name)))?;
            UploadJob {
                id,
                message: key.into(),
                method: "PUT".into(),
                url: format!("{base}_files/uploads/{}/parts/{}", enc(&p.file.id), p.next),
                headers: vec![auth, header("content-type", "application/octet-stream")],
                path: part.to_string_lossy().into_owned(),
                size: len,
            }
        }
        None => UploadJob {
            id,
            message: key.into(),
            method: "POST".into(),
            url: format!("{base}_files?collection=attachments&field=file"),
            headers: vec![auth, header("content-type", &f.content_type), header("x-file-name", &enc(&f.name))],
            path: f.path.clone(),
            size: f.size,
        },
    };
    Ok(Prepared { job, parts })
}

/// Writes `len` bytes of `from` at `offset` into `to`, unless an earlier run already did.
fn cut(from: &Path, to: &Path, offset: u64, len: u64) -> std::io::Result<()> {
    if std::fs::metadata(to).is_ok_and(|m| m.len() == len) {
        return Ok(());
    }
    if let Some(dir) = to.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let mut src = std::fs::File::open(from)?;
    src.seek(SeekFrom::Start(offset))?;
    let tmp = to.with_extension("cut");
    {
        let mut dst = std::fs::File::create(&tmp)?;
        let copied = std::io::copy(&mut src.take(len), &mut dst)?;
        if copied != len {
            return Err(std::io::Error::other("the file is shorter than it was"));
        }
        dst.sync_all()?;
    }
    std::fs::rename(tmp, to)
}

/// Finishes a large file's upload once every part is there.
pub fn complete(b: &dyn Backend, parts: &Parts) -> Result<FileRef, ApiError> {
    let out = b.call("POST", &format!("_files/uploads/{}/complete", enc(&parts.file.id)), &json!({}))?;
    file_of(&out.to_string()).ok_or_else(|| ApiError::Invalid("no file".into()))
}

/// The file an upload answered with.
pub fn file_of(body: &str) -> Option<FileRef> {
    serde_json::from_str::<FileRef>(body).ok().filter(|f| !f.id.is_empty())
}

/// Runs a transfer here, as the desktop programs do: the status and the body of the answer, or
/// status 0 when the server was not reached.
pub fn put(job: &UploadJob) -> (u16, String) {
    let bytes = match std::fs::read(&job.path) {
        Ok(b) => b,
        Err(e) => return (0, e.to_string()),
    };
    let agent =
        openbase_desktop::agent().timeout_connect(std::time::Duration::from_secs(15)).timeout_read(std::time::Duration::from_secs(300)).build();
    let mut req = agent.request(&job.method, &job.url);
    for h in &job.headers {
        req = req.set(&h.name, &h.value);
    }
    match req.send_bytes(&bytes) {
        Ok(res) => (res.status(), res.into_string().unwrap_or_default()),
        Err(ureq::Error::Status(code, res)) => (code, res.into_string().unwrap_or_default()),
        Err(e) => (0, e.to_string()),
    }
}

/// What a transfer's answer means for its file.
#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    Done,
    /// The session ran out: once more with a fresh one.
    Renew,
    /// Not reached or asked to wait: again later.
    Later,
    Refused(String),
}

pub fn outcome(status: u16, body: &str) -> Outcome {
    match status {
        200..=299 => Outcome::Done,
        401 => Outcome::Renew,
        0 | 408 | 425 | 429 | 500..=599 => Outcome::Later,
        413 => Outcome::Refused(crate::lang::t().file_too_large.into()),
        _ => {
            let v: Value = serde_json::from_str(body).unwrap_or(Value::Null);
            let text = |k: &str| v.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
            Outcome::Refused(
                text("message")
                    .or_else(|| text("error"))
                    .unwrap_or_else(|| crate::lang::fill(crate::lang::t().file_not_accepted, &[("status", &status.to_string())])),
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_decide_what_happens_to_a_file() {
        assert_eq!(outcome(201, "{}"), Outcome::Done);
        assert_eq!(outcome(401, ""), Outcome::Renew);
        assert_eq!(outcome(0, "offline"), Outcome::Later);
        assert_eq!(outcome(503, ""), Outcome::Later);
        assert_eq!(outcome(413, ""), Outcome::Refused("Die Datei ist zu groß.".into()));
        assert_eq!(outcome(400, r#"{"error":"invalid","message":"Nur Bilder"}"#), Outcome::Refused("Nur Bilder".into()));
        assert_eq!(file_of(r#"{"id":"f1","name":"a.png","size":3,"contentType":"image/png"}"#).map(|f| f.id), Some("f1".into()));
        assert_eq!(file_of("{}"), None);
    }

    #[test]
    fn a_part_is_cut_once() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("big.bin");
        std::fs::write(&src, (0u8..=255).cycle().take(1000).collect::<Vec<u8>>()).unwrap();
        let part = dir.path().join("0.part1");
        cut(&src, &part, 400, 400).unwrap();
        let bytes = std::fs::read(&part).unwrap();
        assert_eq!(bytes.len(), 400);
        assert_eq!(bytes[0], (400 % 256) as u8);
        cut(&src, &part, 400, 400).unwrap();
        assert!(cut(&src, &dir.path().join("0.part2"), 900, 400).is_err(), "past the end");
    }
}
