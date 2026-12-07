import SwiftUI
#if os(iOS)
import UIKit
#else
import AppKit
#endif

/// What differs between the iPhone and iPad app and the Mac app, for the screens both share.
enum Platform {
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

    /// A field for a meeting code or link: no capitals, no corrections.
    func codeField() -> some View {
        #if os(iOS)
        textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.asciiCapable)
        #else
        autocorrectionDisabled()
        #endif
    }

    /// Buttons in a form read as rows, as on the phone; the Mac would draw each as a push button.
    /// Buttons that set a style of their own keep it.
    func rowButtons() -> some View {
        #if os(iOS)
        self
        #else
        buttonStyle(.borderless)
        #endif
    }

    /// A sheet on the Mac gets a size of its own; on the phone it takes the detents it asks for.
    func sheetSize(width: CGFloat, height: CGFloat) -> some View {
        #if os(iOS)
        self
        #else
        frame(minWidth: width, idealWidth: width, minHeight: height, idealHeight: height).formStyle(.grouped)
        #endif
    }
}

/// Closes a sheet: the phone's round close button where the system has it, Cancel elsewhere.
struct CloseButton: View {
    let action: () -> Void

    var body: some View {
        #if os(iOS)
        if #available(iOS 26, *) {
            Button(role: .close, action: action)
        } else {
            Button(L("Cancel"), action: action)
        }
        #else
        Button(L("Cancel"), action: action)
        #endif
    }
}
