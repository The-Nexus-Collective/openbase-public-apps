//! Where the files a person attaches to a chat go: a hidden folder beside the workspace's apps, as
//! apps.rs expects and empties it. OpenCode writes them to the computer's temporary folder, which all
//! workspaces share and where the agent of this one may read nothing.

use std::path::Path;

use crate::guard::percent_decode;

const WRITE: &str = "/api/experimental/fs/write";

/// The query of a request to OpenCode's server, with the target of an upload moved to `root`. OpenCode's
/// window goes on with the path the server answers.
pub fn placed(root: &Path, path: &str, query: String) -> String {
    if path != WRITE {
        return query;
    }
    let place = |pair: &str| {
        let target = pair.strip_prefix("path=").map(percent_decode)?;
        let mut parts = target.rsplit(['/', '\\']);
        let (name, id, folder) = (parts.next()?, parts.next()?, parts.next()?);
        let own = |part: &str| !part.is_empty() && part != "." && part != "..";
        (folder == "uploads" && own(name) && own(id)).then(|| {
            let file = root.join(".uploads").join(id).join(name);
            format!("path={}", encoded(&file.to_string_lossy()))
        })
    };
    query.split('&').map(|pair| place(pair).unwrap_or_else(|| pair.to_string())).collect::<Vec<_>>().join("&")
}

fn encoded(text: &str) -> String {
    let plain = |b: u8| b.is_ascii_alphanumeric() || b"-._~".contains(&b);
    text.bytes().map(|b| if plain(b) { char::from(b).to_string() } else { format!("%{b:02X}") }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const QUERY: &str = "location%5Bdirectory%5D=%2Fw%2Fshop&path=%2Ftmp%2Fuploads%2Fmsg_1%2FPreise%20%C3%A4.csv";

    #[test]
    fn an_attached_file_goes_beside_the_workspaces_apps() {
        let query = placed(Path::new("/w"), WRITE, QUERY.into());
        let (place, target) = query.split_once("&path=").unwrap();
        assert_eq!(place, "location%5Bdirectory%5D=%2Fw%2Fshop");
        assert_eq!(Path::new(&percent_decode(target)), Path::new("/w").join(".uploads").join("msg_1").join("Preise ä.csv"));
    }

    #[test]
    fn a_target_that_climbs_out_stays_as_it_is() {
        let query = "path=%2Ftmp%2Fuploads%2F..%2Fx";
        assert_eq!(placed(Path::new("/w"), WRITE, query.into()), query);
    }

    #[test]
    fn other_requests_are_left_alone() {
        assert_eq!(placed(Path::new("/w"), "/api/session", QUERY.into()), QUERY);
    }
}
