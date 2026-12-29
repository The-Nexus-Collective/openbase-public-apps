//! Where the browser engine comes from: the package itself. OpenCode's program downloads it from OpenCode at the first
//! start; ours carries the archive in `openbuild/engine`, and OpenCode's own code checks and unpacks it from there.

use std::path::{Path, PathBuf};

/// The engine's index in the package, as the `file:` address OpenCode's code reads.
pub(crate) fn index() -> String {
    let program = std::env::current_exe().unwrap_or_default();
    address(&beside(&program).to_string_lossy())
}

fn beside(program: &Path) -> PathBuf {
    let folder = program.parent().unwrap_or(program);
    let base = if cfg!(target_os = "macos") { folder.parent().unwrap_or(folder).join("Resources") } else { folder.to_path_buf() };
    base.join("openbuild").join("engine").join("index.json")
}

/// The reader undoes percent signs, takes what follows `?` and `#` for no part of the path, and looks for the
/// archives behind the last `/`.
fn address(path: &str) -> String {
    let path = if cfg!(windows) { path.replace('\\', "/") } else { path.to_owned() };
    let path = path.replace('%', "%25").replace('?', "%3F").replace('#', "%23");
    format!("file://{}{path}", if path.starts_with('/') { "" } else { "/" })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_with_signs_of_an_address_stays_that_path() {
        assert_eq!(address("/Apps/100% #1?/index.json"), "file:///Apps/100%25 %231%3F/index.json");
    }

    #[test]
    fn a_drive_stands_behind_a_third_slash() {
        assert_eq!(address("C:/Programs/index.json"), "file:///C:/Programs/index.json");
    }

    #[test]
    fn it_lies_with_what_else_the_program_brings() {
        let (program, index) = if cfg!(target_os = "macos") {
            ("/A/OpenBuild.app/Contents/MacOS/OpenBuild", "/A/OpenBuild.app/Contents/Resources/openbuild/engine/index.json")
        } else {
            ("/A/openbuild", "/A/openbuild/engine/index.json")
        };
        assert_eq!(beside(Path::new(program)), Path::new(index));
    }
}
