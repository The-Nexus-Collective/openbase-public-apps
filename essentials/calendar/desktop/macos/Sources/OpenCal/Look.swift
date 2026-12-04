import AppKit
import SwiftUI

/// The shades of the calendar's surface.
enum Look {
    /// The paper the days are drawn on: white in light mode, as in a document.
    static let canvas = Color(nsColor: .textBackgroundColor)
    static let line = Color.primary.opacity(0.08)
    static let today = Color.accentColor.opacity(0.05)
    static let weekend = Color.primary.opacity(0.025)
}

/// An event's colour as a light fill with darker text, and the colour itself for a selected or
/// all-day event. Dark mode turns the fill dark and the text light.
struct Tint {
    let base: Color
    let fill: Color
    let ink: Color

    init(hex: String) {
        let value = UInt32(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0x039BE5
        let rgb = [Double((value >> 16) & 0xFF) / 255, Double((value >> 8) & 0xFF) / 255, Double(value & 0xFF) / 255]
        func mix(_ toward: Double, _ amount: Double) -> Color {
            let c = rgb.map { $0 * (1 - amount) + toward * amount }
            return Color(red: c[0], green: c[1], blue: c[2])
        }
        base = Color(red: rgb[0], green: rgb[1], blue: rgb[2])
        fill = Platform.adaptive(light: mix(1, 0.84), dark: mix(0.12, 0.66))
        ink = Platform.adaptive(light: mix(0, 0.55), dark: mix(1, 0.6))
    }
}
