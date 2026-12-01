//! WebRTC on Android calls into its Java half (`livekit.org.webrtc`, shipped in the app) and
//! needs the Java VM for that. The app loads this library with `System.loadLibrary` before
//! anything else touches it, which runs `JNI_OnLoad` on a thread that sees the app's classes;
//! the app then hands WebRTC its context itself (`ContextUtils.initialize`).

use std::ffi::c_void;

use jni::JavaVM;
use jni::sys::{JNI_VERSION_1_6, jint};

#[unsafe(no_mangle)]
pub extern "system" fn JNI_OnLoad(vm: JavaVM, _reserved: *mut c_void) -> jint {
    livekit::webrtc::android::initialize_android(&vm);
    JNI_VERSION_1_6
}
