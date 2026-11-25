import CoreGraphics
import Foundation
import ImageIO
import Observation
import SwiftUI
import VaultText

@Observable
@MainActor
final class WebsiteIcons {
    private(set) var images: [String: CGImage] = [:]
    private(set) var generation = 0
    private(set) var enabled: Bool
    @ObservationIgnored private var asked: Set<String> = []
    @ObservationIgnored private(set) var pending = 0
    @ObservationIgnored private var found = 0
    @ObservationIgnored private var missing = 0
    @ObservationIgnored private let queue: OperationQueue = {
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 4
        queue.qualityOfService = .utility
        return queue
    }()

    private static let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        .appendingPathComponent(Bundle.main.bundleIdentifier ?? "one.openbase.vault", isDirectory: true)
        .appendingPathComponent("Website Icons", isDirectory: true)

    init(enabled: Bool) {
        self.enabled = enabled
    }

    var requested: Int { asked.count }

    func image(for host: String?) -> CGImage? {
        guard enabled, let host else { return nil }
        return images[host]
    }

    func setEnabled(_ on: Bool) {
        guard on != enabled else { return }
        enabled = on
        reset()
    }

    func clear() {
        reset()
        let dir = Self.folder.path
        queue.addBarrierBlock { clearWebsiteIcons(cacheDir: dir) }
        Log.info("website icons: cache cleared")
    }

    func want(_ host: String?) {
        guard enabled, let host, !asked.contains(host) else { return }
        asked.insert(host)
        pending += 1
        let dir = Self.folder.path
        let generation = self.generation
        queue.addOperation { [weak self] in
            let image = websiteIcon(cacheDir: dir, host: host).flatMap(WebsiteIcons.decode)
            DispatchQueue.main.async {
                MainActor.assumeIsolated { self?.loaded(host, image, generation: generation) }
            }
        }
    }

    private func reset() {
        queue.cancelAllOperations()
        asked = []
        images = [:]
        pending = 0
        found = 0
        missing = 0
        generation += 1
    }

    private func loaded(_ host: String, _ image: CGImage?, generation: Int) {
        guard generation == self.generation else { return }
        pending -= 1
        if let image {
            images[host] = image
            found += 1
        } else {
            missing += 1
        }
        if pending == 0 {
            Log.info("website icons: \(found) shown, \(missing) without an icon")
            found = 0
            missing = 0
        }
    }

    nonisolated private static func decode(_ data: Data) -> CGImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let count = CGImageSourceGetCount(source)
        guard count > 0 else { return nil }
        let width = { (index: Int) -> Int in
            let properties = CGImageSourceCopyPropertiesAtIndex(source, index, nil) as? [CFString: Any]
            return properties?[kCGImagePropertyPixelWidth] as? Int ?? 0
        }
        let best = (0..<count).max { width($0) < width($1) } ?? 0
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 96,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, best, options as CFDictionary)
    }
}

private struct IconAsk: Equatable {
    let host: String?
    let generation: Int
}

func typeSymbol(category: String, symbol: String) -> String? {
    category == "Login" ? nil : symbol
}

struct ItemIcon: View {
    @Environment(AppModel.self) private var model
    let title: String
    let website: String
    var symbol: String? = nil
    var size: CGFloat = 28

    private var letter: String {
        shown(title).trimmingCharacters(in: .whitespacesAndNewlines).first.map { String($0).uppercased() } ?? "•"
    }

    private func tint(_ host: String?) -> UInt32 {
        let seed = (host ?? title.lowercased()).utf8.reduce(UInt32(2_166_136_261)) { ($0 ^ UInt32($1)) &* 16_777_619 }
        return tileColors[Int(seed % UInt32(tileColors.count))]
    }

    var body: some View {
        let host = symbol == nil ? iconHost(website: website) : nil
        let shape = RoundedRectangle(cornerRadius: size * 0.22, style: .continuous)
        Group {
            if let symbol {
                shape
                    .fill(Color.secondary.opacity(0.18))
                    .overlay(Image(systemName: symbol).font(.system(size: size * 0.46, weight: .medium)).foregroundStyle(.secondary))
            } else if let image = model.icons.image(for: host) {
                Image(decorative: image, scale: 1)
                    .resizable()
                    .interpolation(.high)
                    .aspectRatio(contentMode: .fit)
                    .padding(size * 0.12)
                    .background(Color.white, in: shape)
                    .overlay(shape.strokeBorder(Color.primary.opacity(0.08)))
            } else {
                shape
                    .fill(Color(rgb: tint(host)).gradient)
                    .overlay(Text(letter).font(.system(size: size * 0.48, weight: .semibold)).foregroundStyle(.white))
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
        .onChange(of: IconAsk(host: host, generation: model.icons.generation), initial: true) { _, ask in
            model.icons.want(ask.host)
        }
    }
}
