import AppKit
import SwiftUI

extension View {
    func toolTip(_ text: String) -> some View {
        overlay(ToolTipArea(text: text))
    }
}

private struct ToolTipArea: NSViewRepresentable {
    let text: String

    func makeNSView(context: Context) -> ToolTipView {
        ToolTipView()
    }

    func updateNSView(_ view: ToolTipView, context: Context) {
        view.toolTip = text
    }
}

final class ToolTipView: NSView {
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}
