import AppKit
import CoreImage
import CoreImage.CIFilterBuiltins
import Vision

/// What shows behind the person instead of their room: nothing, a blur or a picture, the choices
/// of the web app. The Mac tells person and room apart itself, so nothing leaves it.
@Observable
@MainActor
final class Backdrop {
    static let shared = Backdrop()

    struct Picture: Identifiable {
        let id: String
        let name: String
        fileprivate let colors: [Int]
    }

    static let slight = "blur-light"
    static let strong = "blur-strong"
    static let own = "own"
    static var pictures: [Picture] {
        [
            Picture(id: "dawn", name: L("Dawn"), colors: [0xFDE2C4, 0xF6B8A8, 0xC9A7D8]),
            Picture(id: "sea", name: L("Sea"), colors: [0xCFE9F1, 0x7FB8D6, 0x3F6F9A]),
            Picture(id: "forest", name: L("Forest"), colors: [0xDFE9D2, 0x8FB38A, 0x3F6B4F]),
            Picture(id: "slate", name: L("Slate"), colors: [0xE7E9EE, 0x9AA3B2, 0x4B5563]),
            Picture(id: "night", name: L("Night"), colors: [0x3B3F6B, 0x1F2340, 0x0C0E1D]),
        ]
    }

    /// Empty is no effect. The person's own picture lasts until the app quits.
    var choice: String {
        didSet {
            UserDefaults.standard.set(choice == Self.own ? "" : choice, forKey: "backdrop")
            apply()
        }
    }
    @ObservationIgnored private var picture: CIImage?

    private init() {
        choice = UserDefaults.standard.string(forKey: "backdrop") ?? ""
        apply()
    }

    /// Lets the person pick a picture of their own and puts it behind them.
    func pick() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.image]
        guard panel.runModal() == .OK, let url = panel.url, let image = CIImage(contentsOf: url, options: [.applyOrientationProperty: true]) else { return }
        picture = image
        choice = Self.own
    }

    private func apply() {
        let look: BackdropFilter.Look = switch choice {
        case Self.slight: .blur(10)
        case Self.strong: .blur(22)
        case "": .none
        case Self.own: picture.map(BackdropFilter.Look.picture) ?? .blocked
        default: Self.pictures.first { $0.id == choice }.flatMap(Self.draw).map(BackdropFilter.Look.picture) ?? .blocked
        }
        BackdropFilter.look = look
    }

    /// The web app's calm pictures: three colours across, with light falling in at the top right.
    private static func draw(_ picture: Picture) -> CIImage? {
        let size = CGSize(width: 1280, height: 720)
        let space = CGColorSpaceCreateDeviceRGB()
        guard let canvas = CGContext(data: nil, width: 1280, height: 720, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
              let across = CGGradient(colorsSpace: space, colors: picture.colors.map { NSColor(rgb: $0).cgColor } as CFArray, locations: [0, 0.55, 1]),
              let glow = CGGradient(colorsSpace: space, colors: [CGColor(gray: 1, alpha: 0.35), CGColor(gray: 1, alpha: 0)] as CFArray, locations: [0, 1])
        else { return nil }
        canvas.drawLinearGradient(across, start: CGPoint(x: 0, y: size.height), end: CGPoint(x: size.width, y: 0), options: [])
        let light = CGPoint(x: 980, y: size.height - 160)
        canvas.drawRadialGradient(glow, startCenter: light, startRadius: 20, endCenter: light, endRadius: 620, options: [])
        return canvas.makeImage().map { CIImage(cgImage: $0) }
    }
}

private extension NSColor {
    convenience init(rgb: Int) {
        self.init(red: CGFloat(rgb >> 16 & 0xFF) / 255, green: CGFloat(rgb >> 8 & 0xFF) / 255, blue: CGFloat(rgb & 0xFF) / 255, alpha: 1)
    }
}

/// Puts the chosen look behind the person in a camera's frames. One for each camera session, used
/// on that session's queue.
final class BackdropFilter: @unchecked Sendable {
    enum Look: Sendable {
        case none
        case blocked
        case blur(Double)
        case picture(CIImage)
    }

    private static let lock = NSLock()
    nonisolated(unsafe) private static var current = Look.none
    static var look: Look {
        get { lock.withLock { current } }
        set { lock.withLock { current = newValue } }
    }

    private let context = CIContext(options: [.cacheIntermediates: false])
    private let segmentation: VNGeneratePersonSegmentationRequest = {
        let request = VNGeneratePersonSegmentationRequest()
        request.qualityLevel = .balanced
        request.outputPixelFormat = kCVPixelFormatType_OneComponent8
        return request
    }()
    private var pool: CVPixelBufferPool?
    private var poolSize = CGSize.zero

    /// The frame with the look behind the person. While one is chosen but the person cannot be
    /// told from the room, the whole frame is covered: the room never shows by accident.
    func apply(to camera: CVPixelBuffer) -> CVPixelBuffer? {
        let look = Self.look
        let input = CIImage(cvPixelBuffer: camera)
        let behind: CIImage
        switch look {
        case .none: return camera
        case .blocked: return nil
        case .blur(let strength): behind = input.clampedToExtent().applyingGaussianBlur(sigma: strength).cropped(to: input.extent)
        case .picture(let picture): behind = Self.fill(picture, input.extent)
        }
        guard let out = buffer(like: camera) else { return nil }
        let handler = VNImageRequestHandler(cvPixelBuffer: camera, options: [:])
        var result = behind
        if (try? handler.perform([segmentation])) != nil, let mask = segmentation.results?.first?.pixelBuffer {
            let shape = CIImage(cvPixelBuffer: mask)
            let blend = CIFilter.blendWithMask()
            blend.inputImage = input
            blend.backgroundImage = behind
            blend.maskImage = shape.transformed(by: CGAffineTransform(scaleX: input.extent.width / shape.extent.width, y: input.extent.height / shape.extent.height))
            result = blend.outputImage ?? behind
        }
        context.render(result, to: out)
        return out
    }

    /// The picture over the whole frame, cut where it is wider or taller.
    private static func fill(_ picture: CIImage, _ frame: CGRect) -> CIImage {
        let scale = max(frame.width / picture.extent.width, frame.height / picture.extent.height)
        let scaled = picture.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        return scaled
            .transformed(by: CGAffineTransform(translationX: frame.midX - scaled.extent.midX, y: frame.midY - scaled.extent.midY))
            .cropped(to: frame)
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
