import AVFoundation
import SwiftUI

#if os(iOS)
/// The phone while a call runs: speech in and out, Bluetooth and the loudspeaker allowed, kept
/// going when the screen locks (background audio), and the screen kept on while nobody touches it.
/// Off again once it ended.
@MainActor
final class CallAudio {
    static let shared = CallAudio()
    private var on = false

    func follow(_ meeting: MeetingView?) {
        let wanted = meeting.map { $0.phase != .ended && $0.phase != .declined } ?? false
        guard wanted != on else { return }
        on = wanted
        UIApplication.shared.isIdleTimerDisabled = wanted
        let session = AVAudioSession.sharedInstance()
        do {
            if wanted {
                try session.setCategory(.playAndRecord, mode: .videoChat, options: [.allowBluetooth, .allowBluetoothA2DP, .defaultToSpeaker])
                try session.setActive(true)
            } else {
                try session.setActive(false, options: .notifyOthersOnDeactivation)
            }
        } catch {
            NSLog("OpenMeet call audio: \(error.localizedDescription)")
        }
    }

    /// The loudspeaker, or the earpiece held to the ear.
    func speaker(_ on: Bool) {
        try? AVAudioSession.sharedInstance().overrideOutputAudioPort(on ? .speaker : .none)
    }
}
#endif

/// The camera while the person's camera is on in a call (the front one on the phone, the
/// system's choice on the Mac): its frames go to the engine, which sends them to the others and
/// shows them in the person's own tile.
@MainActor
final class Camera {
    static let shared = Camera()
    /// The camera the person picked (the Mac); nil is the system's choice. A call switches at once.
    var deviceID: String? {
        didSet {
            guard deviceID != oldValue, let running = capture else { return }
            running.stop()
            capture = nil
            start(running.engine)
        }
    }
    private var capture: Capture?
    private var asked = false

    func follow(_ meeting: MeetingView?, engine: Engine) {
        let wanted = meeting.map { $0.camera && ($0.phase == .live || $0.phase == .connecting || $0.phase == .reconnecting) } ?? false
        if !wanted {
            capture?.stop()
            capture = nil
            return
        }
        guard capture == nil else { return }
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            start(engine)
        case .notDetermined where !asked:
            asked = true
            Task { @MainActor in
                if await AVCaptureDevice.requestAccess(for: .video) {
                    self.follow(engine.meeting(), engine: engine)
                } else {
                    engine.meetingCamera(on: false)
                }
            }
        default:
            engine.meetingCamera(on: false)
        }
    }

    private func start(_ engine: Engine) {
        let capture = Capture(engine: engine, deviceID: deviceID)
        if capture.start() {
            self.capture = capture
        } else {
            engine.meetingCamera(on: false)
        }
    }
}

/// The capture session on its own queue; frames go to the engine as they come, at most fifteen a
/// second.
private final class Capture: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate, @unchecked Sendable {
    let engine: Engine
    private let deviceID: String?
    private let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "openmeet.camera")
    #if os(macOS)
    private let backdrop = BackdropFilter()
    #endif
    private var last = CMTime.zero
    private var rotation: AVCaptureDevice.RotationCoordinator?
    private var turning: NSKeyValueObservation?

    init(engine: Engine, deviceID: String?) {
        self.engine = engine
        self.deviceID = deviceID
    }

    private var device: AVCaptureDevice? {
        #if os(iOS)
        deviceID.flatMap(AVCaptureDevice.init(uniqueID:)) ?? AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front)
        #else
        deviceID.flatMap(AVCaptureDevice.init(uniqueID:)) ?? AVCaptureDevice.default(for: .video)
        #endif
    }

    func start() -> Bool {
        guard let device, let input = try? AVCaptureDeviceInput(device: device) else { return false }
        session.beginConfiguration()
        #if os(iOS)
        session.sessionPreset = .vga640x480
        #else
        session.sessionPreset = session.canSetSessionPreset(.hd1280x720) ? .hd1280x720 : .high
        #endif
        let output = AVCaptureVideoDataOutput()
        output.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
        output.alwaysDiscardsLateVideoFrames = true
        output.setSampleBufferDelegate(self, queue: queue)
        guard session.canAddInput(input), session.canAddOutput(output) else {
            session.commitConfiguration()
            return false
        }
        session.addInput(input)
        session.addOutput(output)
        session.commitConfiguration()
        if let connection = output.connection(with: .video) {
            keepUpright(connection, device: device)
        }
        queue.async { self.session.startRunning() }
        return true
    }

    /// The angle that stands the frames upright depends on how the camera sits in the device (the
    /// front camera of the iPhone 17 is mounted a quarter turn from earlier ones) and on how the
    /// device is held, so it comes from the system and follows the device as it turns.
    private func keepUpright(_ connection: AVCaptureConnection, device: AVCaptureDevice) {
        let coordinator = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: nil)
        let turn = { [queue] (angle: CGFloat) in
            queue.async {
                if connection.isVideoRotationAngleSupported(angle) {
                    connection.videoRotationAngle = angle
                }
            }
        }
        turn(coordinator.videoRotationAngleForHorizonLevelCapture)
        turning = coordinator.observe(\.videoRotationAngleForHorizonLevelCapture, options: .new) { _, change in
            if let angle = change.newValue { turn(angle) }
        }
        rotation = coordinator
    }

    func stop() {
        queue.async { self.session.stopRunning() }
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        let time = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        guard CMTimeGetSeconds(CMTimeSubtract(time, last)) >= 1.0 / 15, let camera = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        last = time
        #if os(macOS)
        guard let buffer = backdrop.apply(to: camera) else { return }
        #else
        let buffer = camera
        #endif
        CVPixelBufferLockBaseAddress(buffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(buffer) else { return }
        let width = CVPixelBufferGetWidth(buffer)
        let height = CVPixelBufferGetHeight(buffer)
        let stride = CVPixelBufferGetBytesPerRow(buffer)
        let bytes = Data(bytes: base, count: stride * height)
        engine.meetingPushCamera(width: UInt32(width), height: UInt32(height), stride: UInt32(stride), bgra: bytes)
    }
}

/// A video of the call (someone's camera or screen), drawn from the engine's newest frames.
struct VideoTile: View {
    @Environment(AppModel.self) private var model
    @Environment(\.displayScale) private var displayScale
    let key: String
    var fill = true
    @State private var image: Image?

    var body: some View {
        GeometryReader { box in
            ZStack {
                Color.black
                if let image {
                    image
                        .resizable()
                        .aspectRatio(contentMode: fill ? .fill : .fit)
                        .frame(width: box.size.width, height: box.size.height)
                        .clipped()
                }
            }
            .task(id: key) { await draw(box.size) }
        }
    }

    private func draw(_ size: CGSize) async {
        let engine = model.engine
        let width = UInt32(max(64, size.width * displayScale))
        let height = UInt32(max(64, size.height * displayScale))
        var serial: UInt64 = 0
        while !Task.isCancelled {
            let after = serial
            let frame = await Task.detached { engine.meetingFrame(key: key, maxWidth: width, maxHeight: height, after: after) }.value
            if let frame, let picture = Self.picture(frame) {
                serial = frame.serial
                image = picture
            }
            try? await Task.sleep(for: .milliseconds(66))
        }
    }

    private static func picture(_ frame: VideoFrame) -> Image? {
        guard frame.width > 0, frame.height > 0, let provider = CGDataProvider(data: frame.bgra as CFData) else { return nil }
        let info = CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
        guard let cgImage = CGImage(
            width: Int(frame.width),
            height: Int(frame.height),
            bitsPerComponent: 8,
            bitsPerPixel: 32,
            bytesPerRow: frame.bgra.count / Int(frame.height),
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: info,
            provider: provider,
            decode: nil,
            shouldInterpolate: true,
            intent: .defaultIntent
        ) else { return nil }
        let orientation: Image.Orientation = switch frame.rotation {
        case 90: .right
        case 180: .down
        case 270: .left
        default: .up
        }
        return Image(decorative: cgImage, scale: 1, orientation: orientation)
    }
}

/// The sound every Openbase.one call client plays when someone else raises a hand, through the call's audio route.
@MainActor
enum HandSound {
    private static let player = Bundle.main.url(forResource: "hand-raised", withExtension: "wav").flatMap { try? AVAudioPlayer(contentsOf: $0) }

    static func play() {
        guard let player else { return }
        player.currentTime = 0
        player.play()
    }
}
