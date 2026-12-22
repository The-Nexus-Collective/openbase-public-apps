//! The meeting room as the engine sees it: who is there, what they send, the person's own
//! microphone, camera and screen. The app builds with the `media` feature, which joins the room
//! through [`openbase_call`] (the desktop SDK's LiveKit call, which `../sdk.sh` puts beside the
//! engine); without it (the tests) there is no [`Connector`] and meetings open in the browser.

use std::collections::HashMap;
use std::sync::Arc;

#[derive(Debug, Clone, PartialEq)]
pub struct RoomPerson {
    pub identity: String,
    pub name: String,
    pub own: bool,
    pub attributes: HashMap<String, String>,
    pub speaking: bool,
    pub level: f32,
    pub microphone: bool,
    pub camera: Option<String>,
    pub screen: Option<String>,
    /// `excellent`, `good`, `poor` or `lost`.
    pub quality: &'static str,
    pub joined_at: i64,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct RoomState {
    pub people: Vec<RoomPerson>,
    pub metadata: String,
}

#[derive(Debug, Clone, PartialEq)]
pub enum RoomEvent {
    Changed,
    Reconnecting,
    Reconnected,
    Ended(RoomEnd),
    Data { topic: String, from: String, payload: Vec<u8> },
    ScreenStopped,
    Problem(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RoomEnd {
    Left,
    Ended,
    Removed,
    Elsewhere,
    Lost,
}

/// One video frame as rows of `width * 4` bytes, blue green red alpha.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct VideoFrame {
    pub width: u32,
    pub height: u32,
    /// How far to turn it clockwise to show it upright: 0, 90, 180 or 270.
    pub rotation: u16,
    /// Grows with every frame; pass the last one shown to get only newer frames.
    pub serial: u64,
    pub bgra: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DeviceView {
    pub id: String,
    pub name: String,
}

/// The microphones and speakers the person may pick before going in.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct MeetingDevices {
    pub microphones: Vec<DeviceView>,
    pub speakers: Vec<DeviceView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ScreenSourceView {
    pub id: u64,
    pub title: String,
}

#[derive(Debug, Clone, Default)]
pub struct JoinMedia {
    pub microphone: bool,
    pub microphone_device: Option<String>,
    pub speaker_device: Option<String>,
}

pub type OnEvent = Arc<dyn Fn(RoomEvent) + Send + Sync>;

pub trait Room: Send + Sync {
    fn state(&self) -> RoomState;
    fn frame(&self, key: &str, max_width: u32, max_height: u32, after: u64) -> Option<VideoFrame>;
    fn set_microphone(&self, on: bool);
    fn set_camera(&self, on: bool);
    fn push_camera(&self, width: u32, height: u32, stride: u32, bgra: &[u8]);
    fn share_screen(&self, window: bool, source: Option<u64>);
    fn stop_screen(&self);
    fn send(&self, topic: &str, payload: Vec<u8>, reliable: bool);
    fn microphones(&self) -> Vec<DeviceView>;
    fn speakers(&self) -> Vec<DeviceView>;
    fn use_microphone(&self, id: &str);
    fn use_speaker(&self, id: &str);
    /// Return promptly so the engine can refresh the room after leaving.
    fn leave(self: Arc<Self>);
}

pub trait Connector: Send + Sync {
    /// Joins a room; blocks until it answers.
    fn connect(&self, url: &str, token: &str, media: JoinMedia, on: OnEvent) -> Result<Arc<dyn Room>, String>;
    /// The screens or windows to share; empty where the system asks the person itself.
    fn screen_sources(&self, window: bool) -> Vec<ScreenSourceView>;
    /// The microphones and speakers, before joining.
    fn devices(&self) -> (Vec<DeviceView>, Vec<DeviceView>);
}

#[cfg(feature = "media")]
pub fn connector() -> Option<Arc<dyn Connector>> {
    Some(Arc::new(media::Media))
}

#[cfg(not(feature = "media"))]
pub fn connector() -> Option<Arc<dyn Connector>> {
    None
}

#[cfg(feature = "media")]
mod media {
    use std::sync::Arc;

    use openbase_call::{Call, End, Event, Join, Quality, ScreenKind, Sink};

    use super::{Connector, DeviceView, JoinMedia, OnEvent, Room, RoomEnd, RoomEvent, RoomPerson, RoomState, ScreenSourceView, VideoFrame};

    pub struct Media;

    struct Relay(OnEvent);

    impl Sink for Relay {
        fn event(&self, event: Event) {
            (self.0)(match event {
                Event::Changed => RoomEvent::Changed,
                Event::Reconnecting => RoomEvent::Reconnecting,
                Event::Reconnected => RoomEvent::Reconnected,
                Event::Ended(end) => RoomEvent::Ended(match end {
                    End::Left => RoomEnd::Left,
                    End::Ended => RoomEnd::Ended,
                    End::Removed => RoomEnd::Removed,
                    End::Elsewhere => RoomEnd::Elsewhere,
                    End::Lost => RoomEnd::Lost,
                }),
                Event::Data { topic, from, payload } => RoomEvent::Data { topic, from, payload },
                Event::ScreenStopped => RoomEvent::ScreenStopped,
                Event::Problem(p) => RoomEvent::Problem(p),
            });
        }
    }

    fn kind(window: bool) -> ScreenKind {
        if window { ScreenKind::Window } else { ScreenKind::Screen }
    }

    impl Connector for Media {
        fn connect(&self, url: &str, token: &str, media: JoinMedia, on: OnEvent) -> Result<Arc<dyn Room>, String> {
            let join = Join { microphone: media.microphone, microphone_device: media.microphone_device, speaker_device: media.speaker_device };
            Call::connect(url, token, join, Arc::new(Relay(on))).map(|c| Arc::new(c) as Arc<dyn Room>).map_err(|e| e.to_string())
        }

        fn screen_sources(&self, window: bool) -> Vec<ScreenSourceView> {
            openbase_call::screen_sources(kind(window)).into_iter().map(|s| ScreenSourceView { id: s.id, title: s.title }).collect()
        }

        fn devices(&self) -> (Vec<DeviceView>, Vec<DeviceView>) {
            let (microphones, speakers) = openbase_call::devices();
            (devices(microphones), devices(speakers))
        }
    }

    fn devices(list: Vec<openbase_call::Device>) -> Vec<DeviceView> {
        list.into_iter().map(|d| DeviceView { id: d.id, name: d.name }).collect()
    }

    impl Room for Call {
        fn state(&self) -> RoomState {
            let s = Call::state(self);
            RoomState {
                metadata: s.metadata,
                people: s
                    .people
                    .into_iter()
                    .map(|p| RoomPerson {
                        identity: p.identity,
                        name: p.name,
                        own: p.own,
                        attributes: p.attributes,
                        speaking: p.speaking,
                        level: p.level,
                        microphone: p.microphone,
                        camera: p.camera,
                        screen: p.screen,
                        quality: match p.quality {
                            Quality::Excellent => "excellent",
                            Quality::Good => "good",
                            Quality::Poor => "poor",
                            Quality::Lost => "lost",
                        },
                        joined_at: p.joined_at,
                    })
                    .collect(),
            }
        }

        fn frame(&self, key: &str, max_width: u32, max_height: u32, after: u64) -> Option<VideoFrame> {
            Call::frame(self, key, max_width, max_height, after).map(|f| VideoFrame {
                width: f.width,
                height: f.height,
                rotation: f.rotation,
                serial: f.serial,
                bgra: f.bgra,
            })
        }

        fn set_microphone(&self, on: bool) {
            Call::set_microphone(self, on);
        }

        fn set_camera(&self, on: bool) {
            Call::set_camera(self, on);
        }

        fn push_camera(&self, width: u32, height: u32, stride: u32, bgra: &[u8]) {
            Call::push_camera(self, width, height, stride, bgra);
        }

        fn share_screen(&self, window: bool, source: Option<u64>) {
            Call::share_screen(self, kind(window), source);
        }

        fn stop_screen(&self) {
            Call::stop_screen(self);
        }

        fn send(&self, topic: &str, payload: Vec<u8>, reliable: bool) {
            Call::send(self, topic, payload, reliable, Vec::new());
        }

        fn microphones(&self) -> Vec<DeviceView> {
            devices(Call::microphones(self))
        }

        fn speakers(&self) -> Vec<DeviceView> {
            devices(Call::speakers(self))
        }

        fn use_microphone(&self, id: &str) {
            Call::use_microphone(self, id);
        }

        fn use_speaker(&self, id: &str) {
            Call::use_speaker(self, id);
        }

        fn leave(self: Arc<Self>) {
            std::thread::spawn(move || Call::leave(&self));
        }
    }
}
