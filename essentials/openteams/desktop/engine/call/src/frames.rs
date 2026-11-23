use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use livekit::prelude::{RemoteTrackPublication, RemoteVideoTrack};
use livekit::track::VideoQuality;
use livekit::webrtc::native::yuv_helper;
use livekit::webrtc::prelude::{BoxVideoBuffer, I420Buffer, VideoBuffer, VideoFormatType, VideoFrame, VideoRotation};
use livekit::webrtc::video_frame::native::VideoFrameBufferExt;
use livekit::webrtc::video_source::native::NativeVideoSource;
use livekit::webrtc::video_stream::native::NativeVideoStream;
use tokio::runtime::Handle;
use tokio::task::JoinHandle;

use crate::{Inner, lock};

/// A video unseen for this long stops coming over the network until it is pulled again.
const UNSEEN: Duration = Duration::from_secs(4);

/// One video frame as rows of `width * 4` bytes, blue green red alpha in memory (libyuv ARGB). `rotation` is how far the
/// program turns it clockwise to show it upright.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Frame {
    pub width: u32,
    pub height: u32,
    pub rotation: u16,
    pub serial: u64,
    pub bgra: Vec<u8>,
}

enum Picture {
    Remote(BoxVideoBuffer),
    Own(I420Buffer),
}

struct Video {
    picture: Option<(Picture, u16)>,
    serial: u64,
    publication: Option<RemoteTrackPublication>,
    quality: Option<VideoQuality>,
    enabled: bool,
    pulled: Instant,
    task: Option<JoinHandle<()>>,
}

impl Video {
    fn new(publication: Option<RemoteTrackPublication>) -> Video {
        Video { picture: None, serial: 0, publication, quality: None, enabled: true, pulled: Instant::now(), task: None }
    }
}

#[derive(Default)]
struct Store {
    videos: Mutex<HashMap<String, Video>>,
    serial: AtomicU64,
}

#[derive(Default)]
pub(crate) struct Frames(Arc<Store>);

fn rotation(r: VideoRotation) -> u16 {
    match r {
        VideoRotation::VideoRotation0 => 0,
        VideoRotation::VideoRotation90 => 90,
        VideoRotation::VideoRotation180 => 180,
        VideoRotation::VideoRotation270 => 270,
    }
}

fn wanted(width: u32, height: u32) -> VideoQuality {
    match width.max(height) {
        0..=400 => VideoQuality::Low,
        401..=960 => VideoQuality::Medium,
        _ => VideoQuality::High,
    }
}

/// The largest size of `width`×`height` inside the box, never larger than the picture, even in both sides for I420.
fn fit(width: u32, height: u32, max_width: u32, max_height: u32) -> (u32, u32) {
    if width == 0 || height == 0 {
        return (0, 0);
    }
    let scale = (f64::from(max_width.max(2)) / f64::from(width)).min(f64::from(max_height.max(2)) / f64::from(height)).min(1.0);
    let even = |v: f64| ((v.round() as u32) & !1).max(2);
    (even(f64::from(width) * scale), even(f64::from(height) * scale))
}

impl Frames {
    pub(crate) fn watch(&self, runtime: &Handle, publication: RemoteTrackPublication, track: RemoteVideoTrack) {
        let key = publication.sid().to_string();
        let mut videos = lock(&self.0.videos);
        if let Some(old) = videos.get(&key).and_then(|v| v.task.as_ref()) {
            old.abort();
        }
        let stream = NativeVideoStream::new(track.rtc_track());
        let mut video = Video::new(Some(publication));
        video.task = Some(runtime.spawn(Self::stream(key.clone(), stream, self.0.clone())));
        videos.insert(key, video);
    }

    async fn stream(key: String, mut stream: NativeVideoStream, store: Arc<Store>) {
        while let Some(frame) = stream.next().await {
            let serial = store.serial.fetch_add(1, Ordering::Relaxed) + 1;
            let mut videos = lock(&store.videos);
            let Some(video) = videos.get_mut(&key) else { break };
            video.picture = Some((Picture::Remote(frame.buffer), rotation(frame.rotation)));
            video.serial = serial;
        }
    }

    pub(crate) fn own(&self, key: &str, buffer: I420Buffer) {
        let serial = self.0.serial.fetch_add(1, Ordering::Relaxed) + 1;
        let mut videos = lock(&self.0.videos);
        let video = videos.entry(key.to_string()).or_insert_with(|| Video::new(None));
        video.picture = Some((Picture::Own(buffer), 0));
        video.serial = serial;
    }

    pub(crate) fn forget(&self, key: &str) {
        if let Some(video) = lock(&self.0.videos).remove(key)
            && let Some(task) = video.task
        {
            task.abort();
        }
    }

    pub(crate) fn pull(&self, key: &str, max_width: u32, max_height: u32, after: u64) -> Option<Frame> {
        let mut videos = lock(&self.0.videos);
        let video = videos.get_mut(key)?;
        video.pulled = Instant::now();
        if let Some(publication) = &video.publication {
            if !video.enabled {
                publication.set_enabled(true);
                video.enabled = true;
            }
            let quality = wanted(max_width, max_height);
            if video.quality != Some(quality) {
                publication.set_video_quality(quality);
                video.quality = Some(quality);
            }
        }
        if video.serial <= after {
            return None;
        }
        let (picture, turn) = video.picture.as_ref()?;
        let mut i420 = match picture {
            Picture::Remote(buffer) => buffer.as_ref().to_i420(),
            Picture::Own(buffer) => buffer.to_i420(),
        };
        let serial = video.serial;
        let turn = *turn;
        drop(videos);
        let (box_w, box_h) = if turn % 180 == 90 { (max_height, max_width) } else { (max_width, max_height) };
        let (width, height) = fit(i420.width(), i420.height(), box_w, box_h);
        if width == 0 {
            return None;
        }
        let scaled = if (width, height) == (i420.width(), i420.height()) { i420 } else { i420.scale(width as i32, height as i32) };
        let mut bgra = vec![0u8; (width * height * 4) as usize];
        scaled.to_argb(VideoFormatType::ARGB, &mut bgra, width * 4, width as i32, height as i32);
        Some(Frame { width, height, rotation: turn, serial, bgra })
    }

    /// Pauses the videos nobody looks at, so they cost no bandwidth.
    pub(crate) async fn rest(inner: Arc<Inner>) {
        let mut tick = tokio::time::interval(Duration::from_secs(2));
        loop {
            tick.tick().await;
            for video in lock(&inner.frames.0.videos).values_mut() {
                if let Some(publication) = &video.publication
                    && video.enabled
                    && video.pulled.elapsed() > UNSEEN
                {
                    publication.set_enabled(false);
                    video.enabled = false;
                }
            }
        }
    }
}

pub(crate) fn from_bgra(width: u32, height: u32, stride: u32, bgra: &[u8]) -> Option<I420Buffer> {
    if width < 2 || height < 2 || stride < width * 4 || bgra.len() < (stride * height) as usize {
        return None;
    }
    let (width, height) = (width & !1, height & !1);
    let mut buffer = I420Buffer::new(width, height);
    let (sy, su, sv) = buffer.strides();
    let (y, u, v) = buffer.data_mut();
    yuv_helper::argb_to_i420(bgra, stride, y, sy, u, su, v, sv, width as i32, height as i32);
    Some(buffer)
}

pub(crate) fn send<T: AsRef<dyn VideoBuffer>>(source: &NativeVideoSource, buffer: T) {
    source.capture_frame(&VideoFrame::new(VideoRotation::VideoRotation0, buffer));
}
