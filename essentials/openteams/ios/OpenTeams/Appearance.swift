import SwiftUI
import UIKit

/// Light or dark for this app alone, or whatever the system shows. Set on the windows, so UIKit
/// screens, sheets and menus follow too.
enum Appearance: String, CaseIterable, Identifiable {
    case automatic, light, dark

    static let key = "appearance"

    var id: String { rawValue }

    var title: String {
        switch self {
        case .automatic: L("Automatic")
        case .light: L("Light")
        case .dark: L("Dark")
        }
    }

    var style: UIUserInterfaceStyle {
        switch self {
        case .automatic: .unspecified
        case .light: .light
        case .dark: .dark
        }
    }

    @MainActor
    func apply() {
        for scene in UIApplication.shared.connectedScenes {
            guard let scene = scene as? UIWindowScene else { continue }
            for window in scene.windows { window.overrideUserInterfaceStyle = style }
        }
    }
}

/// The choice of appearance, for the You tab and the menu of the person.
struct AppearancePicker: View {
    @AppStorage(Appearance.key) private var appearance = Appearance.automatic

    var body: some View {
        Picker(selection: $appearance) {
            ForEach(Appearance.allCases) { Text($0.title).tag($0) }
        } label: {
            Label(L("Appearance"), systemImage: "circle.lefthalf.filled")
        }
        .pickerStyle(.menu)
    }
}

extension View {
    /// The main action of a place, filled in the accent. The accent is near-black in light and
    /// near-white in dark, so the label takes the page's own colour to stay readable in both.
    func primaryButton() -> some View {
        buttonStyle(.borderedProminent).foregroundStyle(Color(uiColor: .systemBackground))
    }
}
