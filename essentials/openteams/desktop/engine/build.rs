//! On Android, WebRTC's Java half calls native methods (`Java_livekit_org_webrtc_*`) that live
//! in WebRTC's static library. Cargo hands WebRTC's own link arguments only to its own targets,
//! so the engine's library keeps and exports those symbols itself, as LiveKit's Android
//! examples do.

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    #[cfg(feature = "media")]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
        webrtc_sys_build::configure_jni_symbols().expect("WebRTC's JNI symbols for Android");
    }
}
