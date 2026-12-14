import AppKit
import SwiftUI

/// The image the viewer shows over the window, and whether it is one of the open thread's.
struct ImageViewing: Equatable {
    var file: String
    var thread: Bool
}

/// An image of a conversation as the viewer steps through them, with the message it came in.
struct ViewerImage: Identifiable {
    let file: FileView
    let message: MessageView
    let path: String
    var id: String { file.id }

    /// The images on this computer of a conversation or thread, in the order they were sent.
    static func of(_ conv: ConversationView?) -> [ViewerImage] {
        guard let conv else { return [] }
        return ([conv.root].compactMap { $0 } + conv.messages)
            .filter { !$0.deleted && !$0.notice }
            .flatMap { m in m.files.compactMap { f in f.image ? f.preview.map { ViewerImage(file: f, message: m, path: $0) } : nil } }
    }
}

/// An image over the whole window, as in Slack: who sent it and when on top, the image fitted in
/// the middle (a click shows it at its own size), arrows and ← → to the conversation's other
/// images, Esc or a click beside it to close.
struct ImageViewer: View {
    @Environment(AppModel.self) private var model
    let viewing: ImageViewing
    @State private var actual = false
    @FocusState private var focused: Bool

    private var images: [ViewerImage] { ViewerImage.of(viewing.thread ? model.thread : model.conversation) }

    var body: some View {
        let images = images
        let index = images.firstIndex { $0.id == viewing.file }
        ZStack {
            Color.black.opacity(0.95)
                .ignoresSafeArea()
                .onTapGesture { model.viewing = nil }
            if let index, let image = Previews.image(images[index].path) {
                let shown = images[index]
                VStack(spacing: 0) {
                    header(shown)
                    ZStack {
                        picture(image, name: shown.file.name)
                        HStack {
                            step(index > 0 ? images[index - 1] : nil, symbol: "chevron.left", label: L("Previous image"))
                            Spacer()
                            step(index + 1 < images.count ? images[index + 1] : nil, symbol: "chevron.right", label: L("Next image"))
                        }
                        .padding(.horizontal, 16)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            }
        }
        .environment(\.colorScheme, .dark)
        .focusable()
        .focusEffectDisabled()
        .focused($focused)
        .onKeyPress(.escape) { model.viewing = nil; return .handled }
        .onKeyPress(.leftArrow) { go(index.flatMap { $0 > 0 ? images[$0 - 1] : nil }) }
        .onKeyPress(.rightArrow) { go(index.flatMap { $0 + 1 < images.count ? images[$0 + 1] : nil }) }
        .onAppear { focused = true }
        .onChange(of: viewing.file) { actual = false }
        // The image went away (deleted, another conversation opened): nothing left to show.
        .onChange(of: index == nil) { _, gone in if gone { model.viewing = nil } }
        .accessibilityAddTraits(.isModal)
    }

    private func header(_ shown: ViewerImage) -> some View {
        HStack(spacing: 10) {
            Avatar(person: shown.message.author, size: 32)
            VStack(alignment: .leading, spacing: 1) {
                Text(shown.message.bot ?? shown.message.author.name).fontWeight(.semibold).lineLimit(1)
                Text("\(shown.message.when) · \(shown.file.name)").font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 12)
            Button { save(shown) } label: { Image(systemName: "arrow.down.to.line") }
                .help(L("Save"))
                .accessibilityLabel(L("Save"))
            Button { model.engine.openFile(id: shown.file.id, name: shown.file.name) } label: { Image(systemName: "arrow.up.forward.app") }
                .help(L("Open"))
                .accessibilityLabel(L("Open"))
            Button { model.viewing = nil } label: { Image(systemName: "xmark") }
                .help(L("Close image (Esc)"))
                .accessibilityLabel(L("Close image (Esc)"))
        }
        .buttonStyle(.borderless)
        .font(.title3)
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .foregroundStyle(.primary)
    }

    @ViewBuilder
    private func picture(_ image: NSImage, name: String) -> some View {
        if actual {
            ScrollView([.horizontal, .vertical]) {
                Image(nsImage: image)
                    .onTapGesture { actual = false }
            }
            .defaultScrollAnchor(.center)
            .help(L("Fit to window"))
        } else {
            Image(nsImage: image)
                .resizable()
                .interpolation(.high)
                .scaledToFit()
                .frame(maxWidth: image.size.width, maxHeight: image.size.height)
                .padding([.horizontal, .bottom], 24)
                .onTapGesture { actual = true }
                .help(L("Show at actual size"))
                .accessibilityLabel(name)
        }
    }

    @ViewBuilder
    private func step(_ to: ViewerImage?, symbol: String, label: String) -> some View {
        if let to {
            Button { model.viewing?.file = to.id } label: {
                Image(systemName: symbol)
                    .font(.title2.weight(.semibold))
                    .frame(width: 44, height: 44)
                    .background(.black.opacity(0.5), in: Circle())
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(.white)
            .help(label)
            .accessibilityLabel(label)
        }
    }

    private func go(_ to: ViewerImage?) -> KeyPress.Result {
        guard let to else { return .ignored }
        model.viewing?.file = to.id
        return .handled
    }

    private func save(_ shown: ViewerImage) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = shown.file.name
        panel.begin { answer in
            guard answer == .OK, let to = panel.url else { return }
            try? FileManager.default.removeItem(at: to)
            do {
                try FileManager.default.copyItem(at: URL(fileURLWithPath: shown.path), to: to)
            } catch {
                model.say(L("Could not save the file."))
            }
        }
    }
}
