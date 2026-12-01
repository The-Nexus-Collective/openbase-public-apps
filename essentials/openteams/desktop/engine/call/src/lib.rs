//! One meeting call in one LiveKit room. Audio runs through the platform's
//! own devices with echo cancellation, the program pushes its camera frames
//! (so it can blur or frame them first), the screen is captured here, and
//! the program pulls each video it shows, scaled to its tile, when it draws.

mod frames;
#[cfg(target_os = "android")]
mod android;
#[cfg_attr(any(target_os = "ios", target_os = "android"), path = "screen_none.rs")]
mod screen;

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use livekit::DisconnectReason;
use livekit::options::{TrackPublishOptions, VideoEncoding};
use livekit::prelude::{
    AudioProcessingOptions, ConnectionQuality, DataPacket, LocalAudioTrack, LocalParticipant, LocalTrack, LocalTrackPublication, LocalVideoTrack,
    ParticipantIdentity, PlatformAudio, PlayoutDeviceId, RecordingDeviceId, RemoteParticipant, RemoteTrack, Room, RoomEvent, RoomOptions,
    TrackSource,
};
use livekit::webrtc::video_source::native::NativeVideoSource;
use livekit::webrtc::video_source::{RtcVideoSource, VideoResolution};
use tokio::runtime::Runtime;
use tokio::sync::mpsc::UnboundedReceiver;

pub use frames::Frame;
pub use screen::{ScreenKind, ScreenSource, screen_sources};

/// The key of the person's own camera preview in [`Call::frame`].
pub const OWN_CAMERA: &str = "own:camera";
/// The key of the person's own shared screen in [`Call::frame`].
pub const OWN_SCREEN: &str = "own:screen";

const CAMERA: VideoResolution = VideoResolution { width: 1280, height: 720 };
const SCREEN: VideoResolution = VideoResolution { width: 1920, height: 1080 };

#[derive(Debug)]
pub enum CallError {
    Connect(String),
}

impl std::fmt::Display for CallError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CallError::Connect(e) => write!(f, "could not join the meeting room: {e}"),
        }
    }
}

impl std::error::Error for CallError {}

/// Why the room let the person go.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum End {
    Left,
    Ended,
    Removed,
    Elsewhere,
    Lost,
}

impl End {
    fn of(reason: DisconnectReason) -> End {
        match reason {
            DisconnectReason::ClientInitiated => End::Left,
            DisconnectReason::RoomDeleted => End::Ended,
            DisconnectReason::ParticipantRemoved => End::Removed,
            DisconnectReason::DuplicateIdentity => End::Elsewhere,
            _ => End::Lost,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Event {
    /// Someone came or went, a track, a mute, an attribute, the room's metadata, who speaks.
    Changed,
    Reconnecting,
    Reconnected,
    Ended(End),
    Data {
        topic: String,
        from: String,
        payload: Vec<u8>,
    },
    /// The screen share stopped by itself: the person closed the picker, the window went away.
    ScreenStopped,
    /// A device or publish step failed; the call goes on without it.
    Problem(String),
}

pub trait Sink: Send + Sync {
    fn event(&self, event: Event);
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Quality {
    Excellent,
    Good,
    Poor,
    Lost,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Person {
    pub identity: String,
    pub name: String,
    pub own: bool,
    pub attributes: HashMap<String, String>,
    pub speaking: bool,
    pub level: f32,
    pub microphone: bool,
    /// The key to pull the camera with, while the camera runs.
    pub camera: Option<String>,
    pub screen: Option<String>,
    pub quality: Quality,
    pub joined_at: i64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct State {
    pub people: Vec<Person>,
    pub metadata: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Device {
    pub id: String,
    pub name: String,
}

#[derive(Clone, Debug, Default)]
pub struct Join {
    pub microphone: bool,
    pub microphone_device: Option<String>,
    pub speaker_device: Option<String>,
}

struct Camera {
    token: Arc<()>,
    source: NativeVideoSource,
    publication: Option<LocalTrackPublication>,
}

struct Screen {
    stop: Arc<AtomicBool>,
    publication: Option<LocalTrackPublication>,
}

struct Inner {
    sink: Arc<dyn Sink>,
    frames: frames::Frames,
    microphone: Mutex<Option<LocalTrackPublication>>,
    camera: Mutex<Option<Camera>>,
    screen: Mutex<Option<Screen>>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

pub struct Call {
    runtime: Runtime,
    room: Arc<Room>,
    audio: Option<PlatformAudio>,
    inner: Arc<Inner>,
}

impl Call {
    /// Joins the room. Blocks until the room answers; run it off the UI thread.
    pub fn connect(url: &str, token: &str, join: Join, sink: Arc<dyn Sink>) -> Result<Call, CallError> {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .thread_name("openteams-call")
            .enable_all()
            .build()
            .map_err(|e| CallError::Connect(e.to_string()))?;
        let audio = match PlatformAudio::new() {
            Ok(audio) => Some(audio),
            Err(e) => {
                log::warn!("call: no audio devices: {e}");
                None
            }
        };
        if let Some(audio) = &audio {
            let processing = AudioProcessingOptions {
                echo_cancellation: true,
                noise_suppression: true,
                auto_gain_control: true,
                prefer_hardware_processing: true,
            };
            if let Err(e) = audio.configure_audio_processing(processing) {
                log::warn!("call: audio processing: {e}");
            }
            if let Some(id) = &join.microphone_device {
                let _ = audio.set_recording_device(&RecordingDeviceId::from_unchecked_guid(id));
            }
            if let Some(id) = &join.speaker_device {
                let _ = audio.set_playout_device(&PlayoutDeviceId::from_unchecked_guid(id));
            }
        }
        let mut options = RoomOptions::default();
        options.auto_subscribe = true;
        options.dynacast = true;
        let (room, events) = runtime.block_on(Room::connect(url, token, options)).map_err(|e| CallError::Connect(e.to_string()))?;
        let room = Arc::new(room);
        let inner = Arc::new(Inner {
            sink,
            frames: frames::Frames::default(),
            microphone: Mutex::new(None),
            camera: Mutex::new(None),
            screen: Mutex::new(None),
        });
        for participant in room.remote_participants().values() {
            for publication in participant.track_publications().values() {
                if let Some(RemoteTrack::Video(track)) = publication.track() {
                    inner.frames.watch(runtime.handle(), publication.clone(), track);
                }
            }
        }
        runtime.spawn(listen(events, inner.clone()));
        runtime.spawn(frames::Frames::rest(inner.clone()));
        let call = Call { runtime, room, audio, inner };
        if call.audio.is_some() {
            call.publish_microphone(join.microphone);
        }
        Ok(call)
    }

    pub fn state(&self) -> State {
        let _runtime = self.runtime.enter();
        let mut people = vec![self.own()];
        let mut others: Vec<RemoteParticipant> = self.room.remote_participants().into_values().collect();
        others.sort_by_key(|p| (p.joined_at(), p.identity().0));
        people.extend(others.iter().map(remote));
        State { people, metadata: self.room.metadata() }
    }

    fn own(&self) -> Person {
        let local = self.room.local_participant();
        let microphone = lock(&self.inner.microphone).as_ref().is_some_and(|p| !p.is_muted());
        let camera = lock(&self.inner.camera).as_ref().is_some_and(|c| c.publication.is_some());
        let screen = lock(&self.inner.screen).as_ref().is_some_and(|s| s.publication.is_some());
        Person {
            identity: local.identity().0,
            name: local.name(),
            own: true,
            attributes: local.attributes(),
            speaking: local.is_speaking(),
            level: local.audio_level(),
            microphone,
            camera: camera.then(|| OWN_CAMERA.to_string()),
            screen: screen.then(|| OWN_SCREEN.to_string()),
            quality: quality(local.connection_quality()),
            joined_at: local.joined_at(),
        }
    }

    /// The newest frame of a video when it is newer than `after`, scaled to fit the box without enlarging.
    pub fn frame(&self, key: &str, max_width: u32, max_height: u32, after: u64) -> Option<Frame> {
        let _runtime = self.runtime.enter();
        self.inner.frames.pull(key, max_width, max_height, after)
    }

    fn local(&self) -> LocalParticipant {
        self.room.local_participant()
    }

    fn publish_microphone(&self, on: bool) {
        let Some(audio) = self.audio.clone() else { return };
        let local = self.local();
        let inner = self.inner.clone();
        self.runtime.spawn(async move {
            let track = LocalAudioTrack::create_audio_track("microphone", audio.rtc_source());
            let options = TrackPublishOptions { source: TrackSource::Microphone, ..TrackPublishOptions::default() };
            match local.publish_track(LocalTrack::Audio(track), options).await {
                Ok(publication) => {
                    if !on {
                        publication.mute();
                        let _ = audio.stop_recording();
                    }
                    *lock(&inner.microphone) = Some(publication);
                    inner.sink.event(Event::Changed);
                }
                Err(e) => inner.sink.event(Event::Problem(format!("microphone: {e}"))),
            }
        });
    }

    pub fn set_microphone(&self, on: bool) {
        let _runtime = self.runtime.enter();
        let Some(audio) = &self.audio else {
            if on {
                self.inner.sink.event(Event::Problem("microphone: no audio device".into()));
            }
            return;
        };
        let publication = lock(&self.inner.microphone).clone();
        let Some(publication) = publication else { return };
        if on {
            if let Err(e) = audio.start_recording() {
                self.inner.sink.event(Event::Problem(format!("microphone: {e}")));
                return;
            }
            publication.unmute();
        } else {
            publication.mute();
            let _ = audio.stop_recording();
        }
        self.inner.sink.event(Event::Changed);
    }

    /// Starts or stops sending the camera; the frames come through [`Call::push_camera`].
    pub fn set_camera(&self, on: bool) {
        let _runtime = self.runtime.enter();
        let mut camera = lock(&self.inner.camera);
        if !on {
            if let Some(Camera { publication: Some(publication), .. }) = camera.take() {
                self.unpublish(publication);
            }
            self.inner.frames.forget(OWN_CAMERA);
            drop(camera);
            self.inner.sink.event(Event::Changed);
            return;
        }
        if camera.is_some() {
            return;
        }
        let source = NativeVideoSource::new(CAMERA, false);
        let token = Arc::new(());
        *camera = Some(Camera { token: token.clone(), source: source.clone(), publication: None });
        drop(camera);
        let local = self.local();
        let inner = self.inner.clone();
        self.runtime.spawn(async move {
            let track = LocalVideoTrack::create_video_track("camera", RtcVideoSource::Native(source));
            let options = TrackPublishOptions { source: TrackSource::Camera, simulcast: true, ..TrackPublishOptions::default() };
            match local.publish_track(LocalTrack::Video(track), options).await {
                Ok(publication) => {
                    let kept = {
                        let mut camera = lock(&inner.camera);
                        match camera.as_mut() {
                            Some(camera) if Arc::ptr_eq(&camera.token, &token) => {
                                camera.publication = Some(publication.clone());
                                true
                            }
                            _ => false,
                        }
                    };
                    if !kept {
                        let _ = local.unpublish_track(&publication.sid()).await;
                    }
                    inner.sink.event(Event::Changed);
                }
                Err(e) => {
                    let mut camera = lock(&inner.camera);
                    if camera.as_ref().is_some_and(|c| Arc::ptr_eq(&c.token, &token)) {
                        camera.take();
                    }
                    drop(camera);
                    inner.sink.event(Event::Problem(format!("camera: {e}")));
                    inner.sink.event(Event::Changed);
                }
            }
        });
    }

    /// One camera frame as BGRA rows of `stride` bytes.
    pub fn push_camera(&self, width: u32, height: u32, stride: u32, bgra: &[u8]) {
        let _runtime = self.runtime.enter();
        let Some(buffer) = frames::from_bgra(width, height, stride, bgra) else { return };
        let camera = lock(&self.inner.camera);
        let Some(camera) = camera.as_ref() else { return };
        frames::send(&camera.source, &buffer);
        self.inner.frames.own(OWN_CAMERA, buffer);
    }

    /// Shares a screen or window. On macOS without a source the system picker asks the person.
    pub fn share_screen(&self, kind: ScreenKind, source: Option<u64>) {
        let _runtime = self.runtime.enter();
        self.stop_screen();
        let stop = Arc::new(AtomicBool::new(false));
        let video = NativeVideoSource::new(SCREEN, true);
        *lock(&self.inner.screen) = Some(Screen { stop: stop.clone(), publication: None });
        screen::capture(kind, source, video.clone(), stop.clone(), self.inner.clone());
        let local = self.local();
        let inner = self.inner.clone();
        self.runtime.spawn(async move {
            let track = LocalVideoTrack::create_video_track("screen", RtcVideoSource::Native(video));
            let options = TrackPublishOptions {
                source: TrackSource::Screenshare,
                simulcast: false,
                video_encoding: Some(VideoEncoding { max_bitrate: 3_000_000, max_framerate: 15.0 }),
                ..TrackPublishOptions::default()
            };
            match local.publish_track(LocalTrack::Video(track), options).await {
                Ok(publication) => {
                    let kept = {
                        let mut screen = lock(&inner.screen);
                        match screen.as_mut() {
                            Some(screen) if Arc::ptr_eq(&screen.stop, &stop) && !stop.load(Ordering::Relaxed) => {
                                screen.publication = Some(publication.clone());
                                true
                            }
                            _ => false,
                        }
                    };
                    if !kept {
                        let _ = local.unpublish_track(&publication.sid()).await;
                    }
                    inner.sink.event(Event::Changed);
                }
                Err(e) => {
                    stop.store(true, Ordering::Relaxed);
                    inner.sink.event(Event::Problem(format!("screen: {e}")));
                    inner.sink.event(Event::ScreenStopped);
                }
            }
        });
    }

    pub fn stop_screen(&self) {
        let _runtime = self.runtime.enter();
        let screen = lock(&self.inner.screen).take();
        let Some(screen) = screen else { return };
        screen.stop.store(true, Ordering::Relaxed);
        if let Some(publication) = screen.publication {
            self.unpublish(publication);
        }
        self.inner.frames.forget(OWN_SCREEN);
        self.inner.sink.event(Event::Changed);
    }

    fn unpublish(&self, publication: LocalTrackPublication) {
        let local = self.local();
        self.runtime.spawn(async move {
            let _ = local.unpublish_track(&publication.sid()).await;
        });
    }

    /// Sends data to everyone, or to the people named. Lossy data may get lost.
    pub fn send(&self, topic: &str, payload: Vec<u8>, reliable: bool, to: Vec<String>) {
        let _runtime = self.runtime.enter();
        let packet = DataPacket {
            payload,
            topic: Some(topic.to_string()),
            reliable,
            destination_identities: to.into_iter().map(ParticipantIdentity).collect(),
        };
        let local = self.local();
        let inner = self.inner.clone();
        self.runtime.spawn(async move {
            if let Err(e) = local.publish_data(packet).await {
                inner.sink.event(Event::Problem(format!("data: {e}")));
            }
        });
    }

    /// Sets the person's own attributes; a value of "" removes it.
    pub fn set_attributes(&self, attributes: HashMap<String, String>) {
        let _runtime = self.runtime.enter();
        let local = self.local();
        let inner = self.inner.clone();
        self.runtime.spawn(async move {
            match local.set_attributes(attributes).await {
                Ok(()) => inner.sink.event(Event::Changed),
                Err(e) => inner.sink.event(Event::Problem(format!("attributes: {e}"))),
            }
        });
    }

    pub fn microphones(&self) -> Vec<Device> {
        self.audio.as_ref().map_or_else(Vec::new, |a| a.recording_devices().map(|d| Device { id: d.id.as_str().to_string(), name: d.name }).collect())
    }

    pub fn speakers(&self) -> Vec<Device> {
        self.audio.as_ref().map_or_else(Vec::new, |a| a.playout_devices().map(|d| Device { id: d.id.as_str().to_string(), name: d.name }).collect())
    }

    pub fn use_microphone(&self, id: &str) {
        let _runtime = self.runtime.enter();
        if let Some(audio) = &self.audio
            && let Err(e) = audio.switch_recording_device(&RecordingDeviceId::from_unchecked_guid(id))
        {
            self.inner.sink.event(Event::Problem(format!("microphone: {e}")));
        }
    }

    pub fn use_speaker(&self, id: &str) {
        let _runtime = self.runtime.enter();
        if let Some(audio) = &self.audio
            && let Err(e) = audio.switch_playout_device(&PlayoutDeviceId::from_unchecked_guid(id))
        {
            self.inner.sink.event(Event::Problem(format!("speaker: {e}")));
        }
    }

    /// Leaves the room. Blocks for at most a few seconds.
    pub fn leave(&self) {
        self.stop_screen();
        let room = self.room.clone();
        let _ = self.runtime.block_on(async move { tokio::time::timeout(Duration::from_secs(3), room.close()).await });
    }
}

impl Drop for Call {
    fn drop(&mut self) {
        if let Some(screen) = lock(&self.inner.screen).take() {
            screen.stop.store(true, Ordering::Relaxed);
        }
    }
}

fn quality(q: ConnectionQuality) -> Quality {
    match q {
        ConnectionQuality::Excellent => Quality::Excellent,
        ConnectionQuality::Good => Quality::Good,
        ConnectionQuality::Poor => Quality::Poor,
        ConnectionQuality::Lost => Quality::Lost,
    }
}

fn remote(p: &RemoteParticipant) -> Person {
    let mut microphone = false;
    let mut camera = None;
    let mut screen = None;
    for publication in p.track_publications().values() {
        let live = !publication.is_muted();
        match publication.source() {
            TrackSource::Microphone => microphone |= live,
            TrackSource::Camera if live && publication.track().is_some() => camera = Some(publication.sid().to_string()),
            TrackSource::Screenshare if live && publication.track().is_some() => screen = Some(publication.sid().to_string()),
            _ => {}
        }
    }
    Person {
        identity: p.identity().0,
        name: p.name(),
        own: false,
        attributes: p.attributes(),
        speaking: p.is_speaking(),
        level: p.audio_level(),
        microphone,
        camera,
        screen,
        quality: quality(p.connection_quality()),
        joined_at: p.joined_at(),
    }
}

async fn listen(mut events: UnboundedReceiver<RoomEvent>, inner: Arc<Inner>) {
    while let Some(event) = events.recv().await {
        let out = match event {
            RoomEvent::TrackSubscribed { track: RemoteTrack::Video(track), publication, .. } => {
                inner.frames.watch(&tokio::runtime::Handle::current(), publication, track);
                Some(Event::Changed)
            }
            RoomEvent::TrackUnsubscribed { publication, .. } | RoomEvent::TrackUnpublished { publication, .. } => {
                inner.frames.forget(publication.sid().as_str());
                Some(Event::Changed)
            }
            RoomEvent::DataReceived { payload, topic, participant, .. } => Some(Event::Data {
                topic: topic.unwrap_or_default(),
                from: participant.map(|p| p.identity().0).unwrap_or_default(),
                payload: payload.to_vec(),
            }),
            RoomEvent::Reconnecting => Some(Event::Reconnecting),
            RoomEvent::Reconnected => Some(Event::Reconnected),
            RoomEvent::Disconnected { reason } => {
                inner.sink.event(Event::Ended(End::of(reason)));
                break;
            }
            RoomEvent::ParticipantConnected(_)
            | RoomEvent::ParticipantDisconnected(_)
            | RoomEvent::TrackSubscribed { .. }
            | RoomEvent::TrackPublished { .. }
            | RoomEvent::TrackMuted { .. }
            | RoomEvent::TrackUnmuted { .. }
            | RoomEvent::RoomMetadataChanged { .. }
            | RoomEvent::ParticipantAttributesChanged { .. }
            | RoomEvent::ParticipantNameChanged { .. }
            | RoomEvent::ActiveSpeakersChanged { .. }
            | RoomEvent::ConnectionQualityChanged { .. }
            | RoomEvent::Connected { .. } => Some(Event::Changed),
            _ => None,
        };
        if let Some(out) = out {
            inner.sink.event(out);
        }
    }
}

/// The microphones and speakers of this computer, before joining a room.
pub fn devices() -> (Vec<Device>, Vec<Device>) {
    let Ok(audio) = PlatformAudio::new() else { return (Vec::new(), Vec::new()) };
    let microphones = audio.recording_devices().map(|d| Device { id: d.id.as_str().to_string(), name: d.name }).collect();
    let speakers = audio.playout_devices().map(|d| Device { id: d.id.as_str().to_string(), name: d.name }).collect();
    (microphones, speakers)
}
