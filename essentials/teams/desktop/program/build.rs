//! Windows only: the program's icon and version information in `openteams.exe`. A missing
//! resource compiler is a warning, so a build elsewhere still links, unless
//! `OPENBASE_REQUIRE_WINRES=1` (set by build.sh) makes it an error.

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=brand/openteams.ico");
    println!("cargo:rerun-if-env-changed=OPENBASE_REQUIRE_WINRES");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    let mut res = winresource::WindowsResource::new();
    res.set_icon("brand/openteams.ico")
        .set("ProductName", "OpenTeams")
        .set("FileDescription", "OpenTeams")
        .set("CompanyName", "Openbase")
        .set("OriginalFilename", "openteams.exe")
        .set("InternalName", "openteams");
    if let Err(e) = res.compile() {
        if std::env::var_os("OPENBASE_REQUIRE_WINRES").is_some() {
            println!("cargo:warning=embedding Windows resources failed: {e}");
            std::process::exit(1);
        }
        println!("cargo:warning=openteams.exe built without icon and version: {e}");
    }
}
