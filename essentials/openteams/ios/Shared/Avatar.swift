import SwiftUI

extension Color {
    init(rgb: UInt32) {
        self.init(
            .sRGB,
            red: Double((rgb >> 16) & 0xFF) / 255,
            green: Double((rgb >> 8) & 0xFF) / 255,
            blue: Double(rgb & 0xFF) / 255
        )
    }
}

/// A picture from disk at the size it is drawn, decoded off the main thread; `placeholder`
/// stands until it is there. A picture decoded before shows in the first frame.
struct DiskImage<Placeholder: View>: View {
    let path: String?
    let pixels: Int
    @ViewBuilder let placeholder: () -> Placeholder
    @State private var image: UIImage?

    init(path: String?, pixels: Int, @ViewBuilder placeholder: @escaping () -> Placeholder) {
        self.path = path
        self.pixels = pixels
        self.placeholder = placeholder
        _image = State(initialValue: path.flatMap { Images.shared.cached($0, pixels: pixels) })
    }

    var body: some View {
        ZStack {
            if let image {
                Image(uiImage: image).resizable().scaledToFill().transition(.opacity)
            } else {
                placeholder()
            }
        }
        .task(id: path) {
            guard let path else {
                image = nil
                return
            }
            if let hit = Images.shared.cached(path, pixels: pixels) {
                image = hit
                return
            }
            let loaded = await Images.shared.image(path, pixels: pixels)
            withAnimation(.easeOut(duration: 0.2)) { image = loaded }
        }
    }
}

struct Avatar: View {
    let person: PersonView
    var size: CGFloat = 36
    @Environment(\.displayScale) private var scale

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
        DiskImage(path: person.image, pixels: Int(size * scale)) {
            shape.fill(Color(rgb: person.color).gradient)
                .overlay(
                    Text(person.initials)
                        .font(.system(size: size * 0.4, weight: .semibold))
                        .foregroundStyle(.white)
                )
        }
        .frame(width: size, height: size)
        .clipShape(shape)
        .overlay(alignment: .bottomTrailing) {
            if !person.statusEmoji.isEmpty { StatusEmoji(emoji: person.statusEmoji, size: size) }
        }
        .accessibilityLabel(person.name)
    }
}

/// The emoji of someone's status over the corner of their picture, in place of the presence dot,
/// as on the web.
struct StatusEmoji: View {
    let emoji: String
    let size: CGFloat

    var body: some View {
        let d = max(12, size * 0.5)
        Text(emoji)
            .font(.system(size: d * 0.66))
            .frame(width: d, height: d)
            .background(Circle().fill(Color(uiColor: .systemBackground)))
            .offset(x: d * 0.25, y: d * 0.25)
            .accessibilityHidden(true)
    }
}

struct WorkspaceTile: View {
    let workspace: WorkspaceView
    var size: CGFloat = 28

    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.26, style: .continuous)
            .fill(Color(rgb: workspace.color).gradient)
            .frame(width: size, height: size)
            .overlay(Text(workspace.initials).font(.system(size: size * 0.4, weight: .bold)).foregroundStyle(.white))
            .accessibilityHidden(true)
    }
}
