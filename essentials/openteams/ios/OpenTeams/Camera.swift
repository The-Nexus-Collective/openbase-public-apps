import AVFoundation
import CoreImage
import CoreImage.CIFilterBuiltins
import UIKit
import Vision

/// The phone's camera for calls: the front or the back one, upright however the phone is held,
/// frames in BGRA with the background blurred on request (Vision's person segmentation), handed
/// to the engine and kept for the own tile.
final class Camera: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate, @unchecked Sendable {
    private let session = AVCaptureSession()
    private let output = AVCaptureVideoDataOutput()
    private let queue = DispatchQueue(label: "one.openbase.openteams.camera", qos: .userInteractive)
    private let context = CIContext(options: [.cacheIntermediates: false])
    private let segmentation: VNGeneratePersonSegmentationRequest = {
        let request = VNGeneratePersonSegmentationRequest()
        request.qualityLevel = .balanced
        request.outputPixelFormat = kCVPixelFormatType_OneComponent8
        return request
    }()
    private let lock = NSLock()
    private var pool: CVPixelBufferPool?
    private var poolSize = CGSize.zero
    private var input: AVCaptureDeviceInput?
    private var rotation: AVCaptureDevice.RotationCoordinator?
    private var turning: NSKeyValueObservation?
    private var latest: CGImage?
    private var serial: UInt64 = 0
    private var _blur = false
    private var _push: (@Sendable (UInt32, UInt32, UInt32, Data) -> Void)?

    override init() {
        super.init()
        output.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
        output.alwaysDiscardsLateVideoFrames = true
        output.setSampleBufferDelegate(self, queue: queue)
        session.beginConfiguration()
        if session.canAddOutput(output) { session.addOutput(output) }
        session.sessionPreset = session.canSetSessionPreset(.hd1280x720) ? .hd1280x720 : .high
        session.commitConfiguration()
    }

    var blur: Bool {
        get { lock.withLock { _blur } }
        set { lock.withLock { _blur = newValue } }
    }

    /// Where the frames go besides the own tile: the engine while the camera is published.
    var push: (@Sendable (UInt32, UInt32, UInt32, Data) -> Void)? {
        get { lock.withLock { _push } }
        set { lock.withLock { _push = newValue } }
    }

    /// Starts the front or the back camera; false without permission or without that camera.
    func start(front: Bool) async -> Bool {
        guard await AVCaptureDevice.requestAccess(for: .video) else { return false }
        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: front ? .front : .back)
            ?? AVCaptureDevice.default(for: .video)
        else { return false }
        return await withCheckedContinuation { done in
            queue.async {
                self.session.beginConfiguration()
                if let input = self.input, input.device.uniqueID != device.uniqueID {
                    self.session.removeInput(input)
                    self.input = nil
                }
                if self.input == nil, let input = try? AVCaptureDeviceInput(device: device), self.session.canAddInput(input) {
                    self.session.addInput(input)
                    self.input = input
                    self.follow(device)
                }
                self.session.commitConfiguration()
                if self.input != nil && !self.session.isRunning { self.session.startRunning() }
                done.resume(returning: self.input != nil)
            }
        }
    }

    func stop() {
        queue.async {
            if self.session.isRunning { self.session.stopRunning() }
            self.lock.withLock {
                self.latest = nil
                self.serial += 1
            }
        }
    }

    /// The newest frame for the own tile, when there is one newer than `after`.
    func frame(after: UInt64) -> (CGImage, UInt64)? {
        lock.withLock {
            guard serial > after, let latest else { return nil }
            return (latest, serial)
        }
    }

    /// Keeps the frames upright as the phone turns: the others see the room level, not on its side.
    private func follow(_ device: AVCaptureDevice) {
        turning?.invalidate()
        let coordinator = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: nil)
        rotation = coordinator
        turn(coordinator.videoRotationAngleForHorizonLevelCapture)
        turning = coordinator.observe(\.videoRotationAngleForHorizonLevelCapture, options: [.new]) { [weak self] _, change in
            guard let angle = change.newValue else { return }
            self?.queue.async { self?.turn(angle) }
        }
    }

    private func turn(_ angle: CGFloat) {
        guard let connection = output.connection(with: .video), connection.isVideoRotationAngleSupported(angle) else { return }
        connection.videoRotationAngle = angle
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sample: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard let camera = CMSampleBufferGetImageBuffer(sample) else { return }
        let buffer = blur ? blurred(camera) ?? camera : camera
        if let push {
            CVPixelBufferLockBaseAddress(buffer, .readOnly)
            if let base = CVPixelBufferGetBaseAddress(buffer) {
                let stride = CVPixelBufferGetBytesPerRow(buffer)
                let height = CVPixelBufferGetHeight(buffer)
                let data = Data(bytes: base, count: stride * height)
                push(UInt32(CVPixelBufferGetWidth(buffer)), UInt32(height), UInt32(stride), data)
            }
            CVPixelBufferUnlockBaseAddress(buffer, .readOnly)
        }
        let image = CIImage(cvPixelBuffer: buffer)
        guard let picture = context.createCGImage(image, from: image.extent) else { return }
        lock.withLock {
            latest = picture
            serial += 1
        }
    }

    private func blurred(_ camera: CVPixelBuffer) -> CVPixelBuffer? {
        let handler = VNImageRequestHandler(cvPixelBuffer: camera, options: [:])
        guard (try? handler.perform([segmentation])) != nil, let mask = segmentation.results?.first?.pixelBuffer else { return nil }
        let input = CIImage(cvPixelBuffer: camera)
        let shape = CIImage(cvPixelBuffer: mask)
        let scaled = shape.transformed(by: CGAffineTransform(scaleX: input.extent.width / shape.extent.width, y: input.extent.height / shape.extent.height))
        let background = input.clampedToExtent().applyingGaussianBlur(sigma: 22).cropped(to: input.extent)
        let blend = CIFilter.blendWithMask()
        blend.inputImage = input
        blend.backgroundImage = background
        blend.maskImage = scaled
        guard let result = blend.outputImage, let out = buffer(like: camera) else { return nil }
        context.render(result, to: out)
        return out
    }

    private func buffer(like camera: CVPixelBuffer) -> CVPixelBuffer? {
        let size = CGSize(width: CVPixelBufferGetWidth(camera), height: CVPixelBufferGetHeight(camera))
        if pool == nil || poolSize != size {
            let attributes: [String: Any] = [
                kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
                kCVPixelBufferWidthKey as String: Int(size.width),
                kCVPixelBufferHeightKey as String: Int(size.height),
                kCVPixelBufferIOSurfacePropertiesKey as String: [String: Any](),
            ]
            var made: CVPixelBufferPool?
            CVPixelBufferPoolCreate(nil, nil, attributes as CFDictionary, &made)
            pool = made
            poolSize = size
        }
        guard let pool else { return nil }
        var out: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, pool, &out)
        return out
    }
}
