import AppKit
import CoreImage
import QuartzCore
import SwiftUI

/// Where a tile's picture comes from: a video of the meeting by its key, or the own camera.
enum VideoSource: Hashable, Sendable {
    case remote(String)
    case own
}

/// A video of the meeting, drawn by a layer. It asks for frames only while on screen and at the
/// size it shows them, so the engine receives each video in the quality it is seen in.
struct VideoTile: NSViewRepresentable {
    let source: VideoSource
    let engine: Engine
    let camera: Camera
    var fit = false
    var mirrored = false

    func makeNSView(context: Context) -> VideoView {
        VideoView(engine: engine, camera: camera)
    }

    func updateNSView(_ view: VideoView, context: Context) {
        view.source = source
        view.fit = fit
        view.mirrored = mirrored
    }

    static func dismantleNSView(_ view: VideoView, coordinator: ()) {
        view.source = nil
    }
}

final class VideoView: NSView {
    private static let queue = DispatchQueue(label: "one.openbase.openteams.frames", qos: .userInteractive, attributes: .concurrent)
    nonisolated(unsafe) private static let context = CIContext(options: [.cacheIntermediates: false])

    private let engine: Engine
    private let camera: Camera
    private let content = CALayer()
    private var link: CADisplayLink?
    private var busy = false
    private var serial: UInt64 = 0
    private var image: CGImage?

    var source: VideoSource? {
        didSet {
            guard source != oldValue else { return }
            serial = 0
            if source == nil { show(nil) }
            updateLink()
        }
    }

    var fit = false {
        didSet { content.contentsGravity = fit ? .resizeAspect : .resizeAspectFill }
    }

    var mirrored = false {
        didSet { if mirrored != oldValue { needsLayout = true } }
    }

    init(engine: Engine, camera: Camera) {
        self.engine = engine
        self.camera = camera
        super.init(frame: .zero)
        wantsLayer = true
        layer?.masksToBounds = true
        content.contentsGravity = .resizeAspectFill
        content.actions = ["contents": NSNull(), "bounds": NSNull(), "position": NSNull(), "transform": NSNull()]
        layer?.addSublayer(content)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not from a nib") }

    override var isFlipped: Bool { true }

    override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        content.bounds = bounds
        content.position = CGPoint(x: bounds.midX, y: bounds.midY)
        content.setAffineTransform(mirrored ? CGAffineTransform(scaleX: -1, y: 1) : .identity)
        CATransaction.commit()
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        updateLink()
    }

    override func viewDidChangeBackingProperties() {
        super.viewDidChangeBackingProperties()
        content.contentsScale = window?.backingScaleFactor ?? 2
    }

    private func updateLink() {
        if window != nil && source != nil {
            guard link == nil else { return }
            let link = displayLink(target: self, selector: #selector(step))
            link.preferredFrameRateRange = CAFrameRateRange(minimum: 10, maximum: 30, preferred: 30)
            link.add(to: .main, forMode: .common)
            self.link = link
        } else {
            link?.invalidate()
            link = nil
        }
    }

    @objc private func step(_ link: CADisplayLink) {
        // A tile scrolled out of the filmstrip or in a covered window pulls nothing, so the engine
        // rests its video (no download, no decoding) until it shows again.
        guard !busy, let source, bounds.width > 1, !visibleRect.isEmpty, window?.occlusionState.contains(.visible) == true else { return }
        busy = true
        let scale = window?.backingScaleFactor ?? 2
        let width = UInt32(max(16, bounds.width * scale)), height = UInt32(max(16, bounds.height * scale))
        let after = serial
        let engine = engine, camera = camera
        VideoView.queue.async {
            let next: (CGImage, UInt64)?
            switch source {
            case .remote(let key): next = engine.meetingFrame(key: key, maxWidth: width, maxHeight: height, after: after).flatMap(VideoView.picture)
            case .own: next = camera.frame(after: after)
            }
            DispatchQueue.main.async { [weak self] in
                MainActor.assumeIsolated {
                    guard let self else { return }
                    self.busy = false
                    if let next, self.source == source {
                        self.serial = next.1
                        self.show(next.0)
                    }
                }
            }
        }
    }

    private func show(_ picture: CGImage?) {
        image = picture
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        content.contents = picture
        CATransaction.commit()
    }

    /// Pictures of the window (the tour) draw the views, not their layers.
    override func draw(_ dirtyRect: NSRect) {
        guard let image, let context = NSGraphicsContext.current?.cgContext else { return }
        let size = CGSize(width: image.width, height: image.height)
        let scale = fit ? min(bounds.width / size.width, bounds.height / size.height) : max(bounds.width / size.width, bounds.height / size.height)
        let drawn = CGSize(width: size.width * scale, height: size.height * scale)
        let rect = CGRect(x: (bounds.width - drawn.width) / 2, y: (bounds.height - drawn.height) / 2, width: drawn.width, height: drawn.height)
        context.saveGState()
        context.translateBy(x: mirrored ? bounds.width : 0, y: bounds.height)
        context.scaleBy(x: mirrored ? -1 : 1, y: -1)
        context.draw(image, in: rect)
        context.restoreGState()
    }

    /// A frame of the engine (BGRA rows) as a picture, turned upright.
    nonisolated private static func picture(_ frame: VideoFrame) -> (CGImage, UInt64)? {
        let width = Int(frame.width), height = Int(frame.height)
        guard width > 0, height > 0, frame.bgra.count >= width * height * 4,
              let provider = CGDataProvider(data: frame.bgra as CFData),
              let image = CGImage(
                width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4,
                space: CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue),
                provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
        else { return nil }
        guard frame.rotation % 360 != 0 else { return (image, frame.serial) }
        let orientation: CGImagePropertyOrientation = switch frame.rotation % 360 {
        case 90: .right
        case 180: .down
        default: .left
        }
        let turned = CIImage(cgImage: image).oriented(orientation)
        guard let upright = context.createCGImage(turned, from: turned.extent) else { return (image, frame.serial) }
        return (upright, frame.serial)
    }
}
