import SwiftUI
#if os(iOS)
import UIKit
#else
import AppKit
#endif

/// What differs between the iPhone and iPad app and the Mac app, for the screens both share.
enum Platform {
    /// Opens an address in the app that handles it; `done` hears whether one did.
    @MainActor
    static func open(_ url: URL, done: ((Bool) -> Void)? = nil) {
        #if os(iOS)
        UIApplication.shared.open(url) { done?($0) }
        #else
        guard let app = NSWorkspace.shared.urlForApplication(toOpen: url) else {
            done?(false)
            return
        }
        // Since macOS 14 an app comes to the front only when the active one yields to it. A
        // meeting reaches here from the engine, after the click is over, so without this Meet or
        // the browser takes the link behind Calendar's window and nothing seems to happen.
        if let id = Bundle(url: app)?.bundleIdentifier {
            NSApp.yieldActivation(toApplicationWithBundleIdentifier: id)
        }
        NSWorkspace.shared.open(url, configuration: NSWorkspace.OpenConfiguration()) { _, error in
            Task { @MainActor in done?(error == nil) }
        }
        #endif
    }

    @MainActor
    static func copy(_ text: String) {
        #if os(iOS)
        UIPasteboard.general.string = text
        #else
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        #endif
    }

    static var background: Color {
        #if os(iOS)
        Color(uiColor: .systemBackground)
        #else
        Color(nsColor: .windowBackgroundColor)
        #endif
    }

    /// The faint fill behind a symbol in place of a picture.
    static var faintFill: Color {
        #if os(iOS)
        Color(uiColor: .tertiarySystemFill)
        #else
        Color(nsColor: .quaternaryLabelColor)
        #endif
    }

    /// One shade in light mode, another in dark mode.
    static func adaptive(light: Color, dark: Color) -> Color {
        #if os(iOS)
        Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(dark) : UIColor(light) })
        #else
        Color(nsColor: NSColor(name: nil) { $0.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? NSColor(dark) : NSColor(light) })
        #endif
    }

    /// A menu draws its icons as templates; the swatch keeps its colour.
    static func swatch(_ hex: String, picked: Bool) -> Image {
        let symbol = picked ? "checkmark.circle.fill" : "circle.fill"
        #if os(iOS)
        let image = UIImage(systemName: symbol) ?? UIImage()
        return Image(uiImage: image.withTintColor(UIColor(Color(hex: hex)), renderingMode: .alwaysOriginal))
        #else
        let config = NSImage.SymbolConfiguration(paletteColors: [NSColor(Color(hex: hex))])
        let image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?.withSymbolConfiguration(config) ?? NSImage()
        return Image(nsImage: image)
        #endif
    }
}

extension View {
    /// A small title in the bar on the phone; the Mac has no large titles.
    func inlineTitle() -> some View {
        #if os(iOS)
        navigationBarTitleDisplayMode(.inline)
        #else
        self
        #endif
    }

    /// The title of a detail in the bar on the phone. On the Mac the detail is an inspector and
    /// the window keeps the title of what it shows.
    func detailTitle(_ title: String) -> some View {
        #if os(iOS)
        navigationTitle(title).navigationBarTitleDisplayMode(.inline)
        #else
        self
        #endif
    }

    /// A field for a mail address.
    func addressField() -> some View {
        #if os(iOS)
        textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.emailAddress)
        #else
        autocorrectionDisabled()
        #endif
    }

    /// A sheet on the Mac gets a size of its own; on the phone it fills the screen.
    func sheetSize(width: CGFloat, height: CGFloat) -> some View {
        #if os(iOS)
        self
        #else
        frame(minWidth: width, idealWidth: width, minHeight: height, idealHeight: height).formStyle(.grouped)
        #endif
    }

    /// The notice of the last change at the bottom, with Undo when it can be undone.
    func notice(_ model: AppModel, bottom: CGFloat) -> some View {
        overlay(alignment: .bottom) {
            if let notice = model.notice {
                HStack(spacing: 14) {
                    Text(notice.text)
                        .font(.callout)
                        .multilineTextAlignment(.center)
                    if notice.undo {
                        Button(L("Undo")) { model.undo() }
                            .font(.callout.weight(.semibold))
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .background(.regularMaterial, in: Capsule())
                .shadow(color: .black.opacity(0.15), radius: 12, y: 4)
                .padding(.horizontal, 24)
                .padding(.bottom, bottom)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
    }
}
