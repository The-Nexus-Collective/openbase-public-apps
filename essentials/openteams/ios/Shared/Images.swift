import Foundation
import ImageIO
import UIKit
import UniformTypeIdentifiers

/// Pictures from disk, decoded off the main thread at the size they are drawn and kept for the
/// next time. A full photo is never decoded only to show it 300 points wide.
final class Images: @unchecked Sendable {
    static let shared = Images()

    private let cache = NSCache<NSString, UIImage>()
    private let queue = DispatchQueue(label: "one.openbase.openteams.images", qos: .userInitiated, attributes: .concurrent)
    private let lock = NSLock()
    private var waiting: [NSString: [(UIImage?) -> Void]] = [:]

    private init() {
        cache.totalCostLimit = 96 * 1024 * 1024
    }

    private static func key(_ path: String, _ pixels: Int) -> NSString { "\(pixels)|\(path)" as NSString }

    func cached(_ path: String, pixels: Int) -> UIImage? {
        cache.object(forKey: Self.key(path, pixels))
    }

    /// Calls `done` on the main thread.
    func load(_ path: String, pixels: Int, done: @escaping (UIImage?) -> Void) {
        let key = Self.key(path, pixels)
        if let hit = cache.object(forKey: key) {
            done(hit)
            return
        }
        lock.lock()
        if waiting[key] != nil {
            waiting[key]?.append(done)
            lock.unlock()
            return
        }
        waiting[key] = [done]
        lock.unlock()
        queue.async { [self] in
            let image = Self.downsample(URL(fileURLWithPath: path), pixels: pixels)
            if let image { cache.setObject(image, forKey: key, cost: image.cost) }
            lock.lock()
            let calls = waiting.removeValue(forKey: key) ?? []
            lock.unlock()
            DispatchQueue.main.async { calls.forEach { $0(image) } }
        }
    }

    func prefetch(_ path: String, pixels: Int) {
        load(path, pixels: pixels) { _ in }
    }

    func image(_ path: String, pixels: Int) async -> UIImage? {
        await withCheckedContinuation { cont in load(path, pixels: pixels) { cont.resume(returning: $0) } }
    }

    static func downsample(_ url: URL, pixels: Int) -> UIImage? {
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithURL(url as CFURL, options) else { return nil }
        let thumb = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: max(pixels, 1),
        ] as CFDictionary
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, thumb) else { return nil }
        return UIImage(cgImage: image)
    }

    static func needsJPEG(_ url: URL) -> Bool {
        guard let type = UTType(filenameExtension: url.pathExtension), type.conforms(to: .image) else { return false }
        return !(type.conforms(to: .jpeg) || type.conforms(to: .png) || type.conforms(to: .gif) || type.conforms(to: .webP))
    }

    static func writeJPEG(from source: URL, to target: URL) -> Bool {
        guard let input = CGImageSourceCreateWithURL(source as CFURL, nil),
              let output = CGImageDestinationCreateWithURL(target as CFURL, UTType.jpeg.identifier as CFString, 1, nil)
        else { return false }
        let options = [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary
        CGImageDestinationAddImageFromSource(output, input, 0, options)
        return CGImageDestinationFinalize(output)
    }
}

private extension UIImage {
    var cost: Int {
        guard let cg = cgImage else { return 1 }
        return cg.bytesPerRow * cg.height
    }
}
