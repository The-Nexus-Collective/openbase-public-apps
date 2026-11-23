use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use livekit::webrtc::desktop_capturer::{CaptureError, DesktopCaptureSourceType, DesktopCapturer, DesktopCapturerOptions, DesktopFrame};
use livekit::webrtc::prelude::{I420Buffer, VideoBuffer};
use livekit::webrtc::video_source::native::NativeVideoSource;

use crate::{Event, Inner, OWN_SCREEN, frames};

const TICK: Duration = Duration::from_millis(66);
const MAX: (u32, u32) = (1920, 1080);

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

fn options(kind: ScreenKind, picker: bool) -> DesktopCapturerOptions {
    let mut options = DesktopCapturerOptions::new(match kind {
        ScreenKind::Screen => DesktopCaptureSourceType::Screen,
        ScreenKind::Window => DesktopCaptureSourceType::Window,
    });
    options.set_include_cursor(true);
    #[cfg(target_os = "macos")]
    options.set_sck_system_picker(picker);
    #[cfg(not(target_os = "macos"))]
    let _ = picker;
    options
}

/// The screens or windows the person can share. Empty where the system asks itself.
pub fn screen_sources(kind: ScreenKind) -> Vec<ScreenSource> {
    DesktopCapturer::new(options(kind, false))
        .map_or_else(Vec::new, |capturer| capturer.get_source_list().into_iter().map(|s| ScreenSource { id: s.id(), title: s.title() }).collect())
}

fn picture(frame: &DesktopFrame) -> Option<I420Buffer> {
    let (width, height) = (u32::try_from(frame.width()).ok()?, u32::try_from(frame.height()).ok()?);
    let mut buffer = frames::from_bgra(width, height, frame.stride(), frame.data())?;
    let scale = (f64::from(MAX.0) / f64::from(width)).min(f64::from(MAX.1) / f64::from(height));
    if scale < 1.0 {
        let w = ((f64::from(buffer.width()) * scale) as i32) & !1;
        let h = ((f64::from(buffer.height()) * scale) as i32) & !1;
        buffer = buffer.scale(w, h);
    }
    Some(buffer)
}

pub(crate) fn capture(kind: ScreenKind, source: Option<u64>, video: NativeVideoSource, stop: Arc<AtomicBool>, inner: Arc<Inner>) {
    let spawned = std::thread::Builder::new().name("openteams-screen".into()).spawn(move || {
        let picker = cfg!(target_os = "macos") && source.is_none();
        let Some(mut capturer) = DesktopCapturer::new(options(kind, picker)) else {
            stopped(&stop, &inner, "screen capture is not available");
            return;
        };
        let chosen = match source {
            Some(id) => capturer.get_source_list().into_iter().find(|s| s.id() == id),
            None if picker => None,
            None => capturer.get_source_list().into_iter().next(),
        };
        if chosen.is_none() && !picker {
            stopped(&stop, &inner, "the screen or window is gone");
            return;
        }
        let failed = Arc::new(AtomicBool::new(false));
        let callback = {
            let failed = failed.clone();
            let inner = inner.clone();
            move |result: Result<DesktopFrame, CaptureError>| match result {
                Ok(frame) => {
                    if let Some(buffer) = picture(&frame) {
                        frames::send(&video, &buffer);
                        inner.frames.own(OWN_SCREEN, buffer);
                    }
                }
                Err(CaptureError::Permanent) => failed.store(true, Ordering::Relaxed),
                Err(CaptureError::Temporary) => {}
            }
        };
        capturer.start_capture(chosen, callback);
        while !stop.load(Ordering::Relaxed) && !failed.load(Ordering::Relaxed) {
            capturer.capture_frame();
            std::thread::sleep(TICK);
        }
        if !stop.swap(true, Ordering::Relaxed) {
            inner.sink.event(Event::ScreenStopped);
        }
    });
    if let Err(e) = spawned {
        log::warn!("call: screen thread: {e}");
    }
}

fn stopped(stop: &AtomicBool, inner: &Inner, why: &str) {
    if !stop.swap(true, Ordering::Relaxed) {
        inner.sink.event(Event::Problem(format!("screen: {why}")));
        inner.sink.event(Event::ScreenStopped);
    }
}
