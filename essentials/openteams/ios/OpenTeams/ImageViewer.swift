import SwiftUI
import UIKit

/// The image the viewer shows over the screen, and whether it is one of the open thread's.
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

    /// The images on the phone of a conversation or thread, in the order they were sent.
    static func of(_ conv: ConversationView?) -> [ViewerImage] {
        guard let conv else { return [] }
        return ([conv.root].compactMap { $0 } + conv.messages)
            .filter { !$0.deleted && !$0.notice }
            .flatMap { m in m.files.compactMap { f in f.image ? f.preview.map { ViewerImage(file: f, message: m, path: $0) } : nil } }
    }
}

/// An image over the whole screen, as in Slack: swipe to the conversation's other images, pinch
/// or tap twice to zoom, pull down to close; a tap hides and shows who sent it, when, and sharing.
struct ImageViewerScreen: View {
    @Environment(AppModel.self) private var model
    @State private var chrome = true
    @State private var pull: CGFloat = 0

    var body: some View {
        let viewing = model.viewing
        let images = ViewerImage.of(viewing?.thread == true ? model.thread : model.conversation)
        let shown = images.first { $0.id == viewing?.file }
        ZStack {
            Color.black.opacity(1 - min(abs(pull) / 400, 0.6)).ignoresSafeArea()
            TabView(selection: Binding(get: { viewing?.file ?? "" }, set: { model.viewing?.file = $0 })) {
                ForEach(images) { image in
                    ViewerPage(path: image.path, name: image.file.name, onTap: { chrome.toggle() }, onPull: { pull = $0 }, onDismiss: close)
                        .tag(image.id)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .ignoresSafeArea()
            if let shown, chrome {
                bars(shown).transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.2), value: chrome)
        .statusBarHidden(!chrome)
        .environment(\.colorScheme, .dark)
        // The image went away (deleted, another conversation opened): nothing left to show.
        .onChange(of: shown == nil) { _, gone in if gone { close() } }
    }

    private func bars(_ shown: ViewerImage) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Button(action: close) {
                    Image(systemName: "xmark").font(.body.weight(.semibold)).frame(width: 44, height: 44)
                }
                .accessibilityLabel(L("Close"))
                Avatar(person: shown.message.author, size: 32)
                VStack(alignment: .leading, spacing: 1) {
                    Text(shown.message.bot ?? shown.message.author.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                    Text(shown.message.when).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 8)
            .padding(.bottom, 6)
            .background(.black.opacity(0.6))
            Spacer()
            HStack {
                Text(shown.file.name).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                Spacer(minLength: 12)
                ShareLink(item: URL(fileURLWithPath: shown.path)) {
                    Image(systemName: "square.and.arrow.up").font(.body.weight(.semibold)).frame(width: 44, height: 44)
                }
                .accessibilityLabel(L("Share"))
            }
            .padding(.horizontal, 16)
            .background(.black.opacity(0.6))
        }
        .foregroundStyle(.white)
        .opacity(pull == 0 ? 1 : 0)
    }

    private func close() {
        model.viewing = nil
    }
}

/// One image, decoded at the size the screen can show zoomed in.
private struct ViewerPage: View {
    let path: String
    let name: String
    let onTap: () -> Void
    let onPull: (CGFloat) -> Void
    let onDismiss: () -> Void
    @State private var image: UIImage?

    var body: some View {
        ZStack {
            if let image {
                ZoomableImage(image: image, onTap: onTap, onPull: onPull, onDismiss: onDismiss)
                    .accessibilityLabel(name)
                    .accessibilityAddTraits(.isImage)
            } else {
                ProgressView().tint(.white)
            }
        }
        .task(id: path) {
            let screen = UIScreen.main
            let pixels = Int(max(screen.bounds.width, screen.bounds.height) * screen.scale * 2)
            image = await Images.shared.image(path, pixels: pixels)
        }
    }
}

/// UIKit's zooming scroll view: pinch, a double tap to zoom in and out, and a pull down while
/// not zoomed that closes.
private struct ZoomableImage: UIViewRepresentable {
    let image: UIImage
    let onTap: () -> Void
    let onPull: (CGFloat) -> Void
    let onDismiss: () -> Void

    func makeUIView(context: Context) -> ZoomView { ZoomView() }

    func updateUIView(_ view: ZoomView, context: Context) {
        view.onTap = onTap
        view.onPull = onPull
        view.onDismiss = onDismiss
        view.show(image)
    }
}

private final class ZoomView: UIScrollView, UIScrollViewDelegate {
    private let imageView = UIImageView()
    private let pulling = PullDelegate()
    private var fitted = CGSize.zero
    var onTap: () -> Void = {}
    var onPull: (CGFloat) -> Void = { _ in }
    var onDismiss: () -> Void = {}

    init() {
        super.init(frame: .zero)
        delegate = self
        showsHorizontalScrollIndicator = false
        showsVerticalScrollIndicator = false
        contentInsetAdjustmentBehavior = .never
        minimumZoomScale = 1
        maximumZoomScale = 4
        imageView.contentMode = .scaleAspectFit
        addSubview(imageView)
        let double = UITapGestureRecognizer(target: self, action: #selector(doubleTap(_:)))
        double.numberOfTapsRequired = 2
        let single = UITapGestureRecognizer(target: self, action: #selector(singleTap))
        single.require(toFail: double)
        let pull = UIPanGestureRecognizer(target: self, action: #selector(pull(_:)))
        pulling.view = self
        pull.delegate = pulling
        [double, single, pull].forEach(addGestureRecognizer)
    }

    required init?(coder: NSCoder) { nil }

    var zoomed: Bool { zoomScale > minimumZoomScale + 0.01 }

    func show(_ image: UIImage) {
        guard imageView.image !== image else { return }
        imageView.image = image
        fitted = .zero
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let image = imageView.image, image.size.width > 0, image.size.height > 0, bounds.width > 0 else { return }
        let scale = min(bounds.width / image.size.width, bounds.height / image.size.height)
        let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        if size != fitted {
            fitted = size
            zoomScale = 1
            imageView.frame = CGRect(origin: .zero, size: size)
            contentSize = size
        }
        center()
    }

    private func center() {
        let x = max((bounds.width - contentSize.width) / 2, 0)
        let y = max((bounds.height - contentSize.height) / 2, 0)
        contentInset = UIEdgeInsets(top: y, left: x, bottom: y, right: x)
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { imageView }

    func scrollViewDidZoom(_ scrollView: UIScrollView) { center() }

    @objc private func singleTap() { onTap() }

    @objc private func doubleTap(_ gesture: UITapGestureRecognizer) {
        if zoomed {
            setZoomScale(minimumZoomScale, animated: true)
            return
        }
        let at = gesture.location(in: imageView)
        let size = CGSize(width: bounds.width / 2.5, height: bounds.height / 2.5)
        zoom(to: CGRect(x: at.x - size.width / 2, y: at.y - size.height / 2, width: size.width, height: size.height), animated: true)
    }

    @objc private func pull(_ gesture: UIPanGestureRecognizer) {
        let y = gesture.translation(in: self).y
        switch gesture.state {
        case .changed:
            imageView.transform = CGAffineTransform(translationX: 0, y: y)
            onPull(y)
        case .ended where abs(y) > 120 || abs(gesture.velocity(in: self).y) > 900:
            onDismiss()
        case .ended, .cancelled, .failed:
            UIView.animate(withDuration: 0.2) { self.imageView.transform = .identity }
            onPull(0)
        default:
            break
        }
    }
}

/// Lets the pull begin only for a mostly vertical drag on an image that is not zoomed in, so
/// swiping to the next image and moving around a zoomed one stay as they are.
private final class PullDelegate: NSObject, UIGestureRecognizerDelegate {
    weak var view: ZoomView?

    func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        guard let view, let pan = gesture as? UIPanGestureRecognizer, !view.zoomed else { return false }
        let v = pan.velocity(in: view)
        return abs(v.y) > abs(v.x)
    }
}
