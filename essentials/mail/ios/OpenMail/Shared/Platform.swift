import SwiftUI
#if os(iOS)
import UIKit
#else
import AppKit
#endif

/// What differs between the iPhone and iPad app and the Mac app, for the views both share.
enum Platform {
    /// Opens an address in the app that handles it.
    @MainActor
    static func open(_ url: URL) {
        #if os(iOS)
        UIApplication.shared.open(url)
        #else
        NSWorkspace.shared.open(url)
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

    /// The paper a mail is read on: white in light mode, as in a document.
    static var canvas: Color {
        #if os(iOS)
        Color(uiColor: .systemBackground)
        #else
        Color(nsColor: .textBackgroundColor)
        #endif
    }

    /// The fill of a card set apart from the page.
    static var card: Color {
        #if os(iOS)
        Color(uiColor: .secondarySystemBackground)
        #else
        Color(nsColor: .quaternarySystemFill)
        #endif
    }

    /// The faint fill behind a small control.
    static var faintFill: Color {
        #if os(iOS)
        Color(uiColor: .tertiarySystemFill)
        #else
        Color(nsColor: .quaternaryLabelColor)
        #endif
    }

    /// Mail's red, a little darker in dark mode.
    static let brand = adaptive(light: Color(red: 0xDC / 255, green: 0x26 / 255, blue: 0x26 / 255),
                                dark: Color(red: 0xC8 / 255, green: 0x1E / 255, blue: 0x1E / 255))

    /// One shade in light mode, another in dark mode.
    static func adaptive(light: Color, dark: Color) -> Color {
        #if os(iOS)
        Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(dark) : UIColor(light) })
        #else
        Color(nsColor: NSColor(name: nil) { $0.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? NSColor(dark) : NSColor(light) })
        #endif
    }

    /// The iPad and the Mac can show the reader beside the list or the list across the width.
    @MainActor
    static var choosesReadingLayout: Bool {
        #if os(iOS)
        UIDevice.current.userInterfaceIdiom == .pad
        #else
        false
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

    /// A field for mail addresses.
    func addressField() -> some View {
        #if os(iOS)
        textContentType(.emailAddress).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
        #else
        autocorrectionDisabled()
        #endif
    }

    /// A sheet on the Mac gets a size of its own; on the phone it fills the screen.
    func sheetSize(width: CGFloat, height: CGFloat) -> some View {
        #if os(iOS)
        self
        #else
        frame(minWidth: width, idealWidth: width, minHeight: height, idealHeight: height)
        #endif
    }

    /// The notice of the last change at the bottom, with Undo while a sent mail can be taken back.
    func notice(_ model: AppModel, bottom: CGFloat) -> some View {
        overlay(alignment: .bottom) {
            if let notice = model.notice {
                HStack(spacing: 14) {
                    Text(notice.text)
                        .font(.callout)
                        .multilineTextAlignment(.center)
                    if let key = notice.unsend {
                        Button(L("Undo")) { model.unsend(key) }
                            .font(.callout.weight(.semibold))
                    } else if let key = notice.undoMove {
                        Button(L("Undo")) {
                            model.notice = nil
                            model.engine.undoMove(key: key)
                        }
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
