//! Where WebRTC has no desktop capturer (iPhone, iPad and Android) the call shares no screen: there are
//! no sources, and asking to share stops at once and says why.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use livekit::webrtc::video_source::native::NativeVideoSource;

use crate::{Event, Inner};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ScreenKind {
    Screen,
    Window,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ScreenSource {
    pub id: u64,
    pub title: String,
}

pub fn screen_sources(_kind: ScreenKind) -> Vec<ScreenSource> {
    Vec::new()
}

pub(crate) fn capture(_kind: ScreenKind, _source: Option<u64>, _video: NativeVideoSource, stop: Arc<AtomicBool>, inner: Arc<Inner>) {
    if !stop.swap(true, Ordering::Relaxed) {
        inner.sink.event(Event::Problem("screen: screen capture is not available".into()));
        inner.sink.event(Event::ScreenStopped);
    }
}
