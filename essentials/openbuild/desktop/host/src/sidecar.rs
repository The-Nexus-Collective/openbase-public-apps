//! OpenCode's server, one per workspace: `opencode serve` on a free port of 127.0.0.1 with a
//! password of this run, in the workspace's folder, with OpenBuild's configuration.

use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;

pub struct Sidecar {
    pub port: u16,
    pub password: String,
    child: Child,
}

impl Sidecar {
    pub fn base(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    /// The `Authorization` header OpenCode's server takes (user `opencode`, server/src/auth.ts).
    pub fn authorization(&self) -> String {
        format!("Basic {}", STANDARD.encode(format!("opencode:{}", self.password)))
    }

    #[cfg(test)]
    pub fn for_test(port: u16, password: String, child: Child) -> Self {
        Self { port, password, child }
    }
}

impl Drop for Sidecar {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

pub fn free_port() -> std::io::Result<u16> {
    Ok(TcpListener::bind(("127.0.0.1", 0))?.local_addr()?.port())
}

/// Where the program's parts are: the desktop app's resources, which its `openbase` plugin names
/// in `OPENBUILD_RESOURCES`; else beside the executable, or the bundle's Resources on macOS.
pub fn resources() -> PathBuf {
    if let Some(dir) = std::env::var_os("OPENBUILD_RESOURCES") {
        return PathBuf::from(dir);
    }
    let exe = std::env::current_exe().unwrap_or_default();
    let dir = exe.parent().map(Path::to_path_buf).unwrap_or_default();
    if cfg!(target_os = "macos") { dir.parent().map(|c| c.join("Resources")).unwrap_or(dir) } else { dir }
}

/// OpenCode's server: the binary the desktop app runs as its own (`opencode-cli`), which its
/// `openbase` plugin names in `OPENBUILD_OPENCODE`.
pub fn opencode_binary(resources: &Path) -> PathBuf {
    if let Some(file) = std::env::var_os("OPENBUILD_OPENCODE") {
        return PathBuf::from(file);
    }
    resources.join(if cfg!(windows) { "opencode-cli.exe" } else { "opencode-cli" })
}

/// The bundled git: built for macOS, MinGit on Windows.
pub fn git_dir(resources: &Path) -> PathBuf {
    if cfg!(windows) { resources.join("git").join("cmd") } else { resources.join("git").join("bin") }
}

/// The bundled Node (with npm), which the CLI and the app's checks run on.
pub fn node_dir(resources: &Path) -> PathBuf {
    if cfg!(windows) { resources.join("node") } else { resources.join("node").join("bin") }
}

pub fn node_binary(resources: &Path) -> PathBuf {
    node_dir(resources).join(if cfg!(windows) { "node.exe" } else { "node" })
}

pub fn cli_entry(resources: &Path) -> PathBuf {
    resources.join("cli").join("dist").join("index.js")
}

/// A folder with an `openbase` command for the agent's shell, beside the bundled Node.
pub fn command_dir(state: &Path, resources: &Path) -> std::io::Result<PathBuf> {
    let dir = state.join("bin");
    std::fs::create_dir_all(&dir)?;
    let (node, cli) = (node_binary(resources), cli_entry(resources));
    if cfg!(windows) {
        std::fs::write(dir.join("openbase.cmd"), format!("@\"{}\" \"{}\" %*\r\n", node.display(), cli.display()))?;
    } else {
        let script = dir.join("openbase");
        std::fs::write(&script, format!("#!/bin/sh\nexec '{}' '{}' \"$@\"\n", node.display(), cli.display()))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755))?;
        }
    }
    Ok(dir)
}

/// `PATH` for OpenCode and the agent's shell: the `openbase` command and Node first.
pub fn search_path(first: &[PathBuf]) -> String {
    let rest = std::env::var_os("PATH").unwrap_or_default();
    let all = first.iter().cloned().chain(std::env::split_paths(&rest));
    std::env::join_paths(all).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default()
}

pub fn start(binary: &Path, cwd: &Path, env: &[(String, String)], password: String, log: &Path) -> std::io::Result<Sidecar> {
    let port = free_port()?;
    let out = std::fs::File::create(log)?;
    let mut cmd = Command::new(binary);
    // `--stdio` ends the server when the bridge's end of its input closes, which every system does however the
    // bridge ended. It also keeps the server's password from the agent's shell.
    cmd.args(["serve", "--stdio", "--hostname", "127.0.0.1", "--port", &port.to_string()])
        .current_dir(cwd)
        .envs(env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
        .stdin(Stdio::piped())
        .stdout(out.try_clone()?)
        .stderr(out);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let child = cmd.spawn()?;
    let sidecar = Sidecar { port, password, child };
    wait_ready(&sidecar, Duration::from_secs(60))?;
    Ok(sidecar)
}

fn wait_ready(sidecar: &Sidecar, within: Duration) -> std::io::Result<()> {
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(2)).build();
    let deadline = Instant::now() + within;
    let url = format!("{}/api/project", sidecar.base());
    while Instant::now() < deadline {
        match agent.get(&url).set("authorization", &sidecar.authorization()).call() {
            Ok(_) | Err(ureq::Error::Status(_, _)) => return Ok(()),
            Err(_) => std::thread::sleep(Duration::from_millis(250)),
        }
    }
    Err(std::io::Error::new(std::io::ErrorKind::TimedOut, "OpenCode did not start"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_openbase_command_comes_first() {
        let path = search_path(&[PathBuf::from("/state/bin"), PathBuf::from("/res/node/bin")]);
        let parts: Vec<PathBuf> = std::env::split_paths(&path).collect();
        assert_eq!(parts[0], PathBuf::from("/state/bin"));
        assert_eq!(parts[1], PathBuf::from("/res/node/bin"));
    }

    #[test]
    fn the_command_starts_the_bundled_cli() {
        let state = std::env::temp_dir().join(format!("openbuild-test-{}", std::process::id()));
        let dir = command_dir(&state, Path::new("/res")).unwrap();
        let name = if cfg!(windows) { "openbase.cmd" } else { "openbase" };
        let script = std::fs::read_to_string(dir.join(name)).unwrap();
        assert!(script.contains("cli"));
        std::fs::remove_dir_all(state).unwrap();
    }
}
