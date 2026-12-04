//! The proxy's HTTP/1.1 server: one thread per connection, one request per connection, answered
//! with `connection: close`. It is this small on purpose: the proxy needs the connection's own
//! socket to pass a WebSocket upgrade through (the desktop browser's tunnel, a terminal).

use std::io::{BufRead, BufReader, Read};
use std::net::{TcpListener, TcpStream};
use std::time::Duration;

pub struct Request {
    pub method: String,
    /// The path with its query, as the client sent it.
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
    pub stream: TcpStream,
    /// Bytes after the head that belong to the next protocol (a WebSocket's first frames).
    pub rest: Vec<u8>,
}

const MAX_HEAD: usize = 64 << 10;

pub fn serve(listener: TcpListener, max_body: u64, handle: impl Fn(Request) + Send + Sync + 'static) {
    let handle = std::sync::Arc::new(handle);
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else { continue };
            let handle = std::sync::Arc::clone(&handle);
            std::thread::spawn(move || match read(stream, max_body) {
                Ok(req) => handle(req),
                Err(e) => log::debug!("request: {e}"),
            });
        }
    });
}

fn read(stream: TcpStream, max_body: u64) -> std::io::Result<Request> {
    stream.set_read_timeout(Some(Duration::from_secs(60)))?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut line = String::new();
    let mut head = 0;
    reader.read_line(&mut line)?;
    let mut parts = line.split_whitespace();
    let (method, url) = match (parts.next(), parts.next(), parts.next()) {
        (Some(m), Some(u), Some(v)) if v.starts_with("HTTP/1.") => (m.to_ascii_uppercase(), u.to_string()),
        _ => return Err(std::io::Error::other("not HTTP/1.x")),
    };
    let mut headers = Vec::new();
    loop {
        line.clear();
        let n = reader.read_line(&mut line)?;
        head += n;
        if n == 0 || head > MAX_HEAD {
            return Err(std::io::Error::other("head too large or cut off"));
        }
        let text = line.trim_end_matches(['\r', '\n']);
        if text.is_empty() {
            break;
        }
        if let Some((k, v)) = text.split_once(':') {
            headers.push((k.trim().to_string(), v.trim().to_string()));
        }
    }
    let get = |name: &str| headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.clone());
    let mut body = Vec::new();
    if get("transfer-encoding").is_some_and(|v| v.to_ascii_lowercase().contains("chunked")) {
        body = chunked(&mut reader, max_body)?;
    } else if let Some(len) = get("content-length").and_then(|v| v.parse::<u64>().ok()) {
        if len > max_body {
            return Err(std::io::Error::other("body too large"));
        }
        (&mut reader).take(len).read_to_end(&mut body)?;
    }
    let rest = reader.buffer().to_vec();
    let stream = reader.into_inner();
    stream.set_read_timeout(None)?;
    Ok(Request { method, url, headers, body, stream, rest })
}

fn chunked(reader: &mut BufReader<TcpStream>, max_body: u64) -> std::io::Result<Vec<u8>> {
    let mut body = Vec::new();
    let mut line = String::new();
    loop {
        line.clear();
        reader.read_line(&mut line)?;
        let size = u64::from_str_radix(line.trim().split(';').next().unwrap_or(""), 16).map_err(std::io::Error::other)?;
        if body.len() as u64 + size > max_body {
            return Err(std::io::Error::other("body too large"));
        }
        if size == 0 {
            loop {
                line.clear();
                if reader.read_line(&mut line)? == 0 || line.trim().is_empty() {
                    return Ok(body);
                }
            }
        }
        reader.by_ref().take(size).read_to_end(&mut body)?;
        line.clear();
        reader.read_line(&mut line)?;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn roundtrip(raw: &'static [u8]) -> Request {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            let mut s = TcpStream::connect(addr).unwrap();
            s.write_all(raw).unwrap();
            std::thread::sleep(Duration::from_millis(200));
        });
        let (stream, _) = listener.accept().unwrap();
        read(stream, 1 << 20).unwrap()
    }

    #[test]
    fn reads_a_request_with_a_body() {
        let req = roundtrip(b"POST /api/session/s1/prompt?x=1 HTTP/1.1\r\nHost: 127.0.0.1:1\r\nContent-Length: 5\r\n\r\nhello");
        assert_eq!(req.method, "POST");
        assert_eq!(req.url, "/api/session/s1/prompt?x=1");
        assert_eq!(req.body, b"hello");
        assert_eq!(req.headers[0], ("Host".to_string(), "127.0.0.1:1".to_string()));
    }

    #[test]
    fn reads_a_chunked_body() {
        let req = roundtrip(b"POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n2\r\nde\r\n0\r\n\r\n");
        assert_eq!(req.body, b"abcde");
    }

    #[test]
    fn keeps_what_follows_an_upgrade() {
        let req = roundtrip(b"GET /ws HTTP/1.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n\x81\x00");
        assert_eq!(req.rest, b"\x81\x00");
    }
}
