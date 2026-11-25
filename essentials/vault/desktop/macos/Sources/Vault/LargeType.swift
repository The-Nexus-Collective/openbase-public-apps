import AppKit
import Carbon.HIToolbox
import SwiftUI
import VaultText

struct LargeTypeView: View {
    let text: String
    let columns: Int
    let close: () -> Void

    var body: some View {
        let characters = Array(text)
        LazyVGrid(columns: Array(repeating: GridItem(.fixed(58), spacing: 0), count: columns), spacing: 0) {
            ForEach(characters.indices, id: \.self) { index in
                VStack(spacing: 4) {
                    Text(String(characters[index]))
                        .font(.system(size: 46, weight: .medium, design: .monospaced))
                        .foregroundStyle(PasswordText.colour(characters[index]) ?? .primary)
                    Text((index + 1).formatted(.number.locale(Language.shared.locale)))
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
                .frame(width: 58, height: 84)
                .background(index % 2 == 0 ? Color.primary.opacity(0.06) : .clear)
            }
        }
        .padding(28)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 20))
        .overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(.separator))
        .contentShape(Rectangle())
        .onTapGesture(perform: close)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(tr("largeType.label"))
    }
}

@MainActor
final class LargeType: NSObject, NSWindowDelegate {
    private var panel: QuickPanel?

    func show(_ text: String) {
        close()
        let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 800)
        let fits = max(Int((screen.width * 0.9 - 56) / 58), 1)
        let columns = min(max(text.count, 1), min(fits, 20))
        let panel = QuickPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.delegate = self
        panel.onKey = { [weak self] event in
            guard Int(event.keyCode) == kVK_Escape else { return false }
            self?.close()
            return true
        }
        let host = NSHostingView(rootView: LargeTypeView(text: text, columns: columns) { [weak self] in self?.close() })
        panel.contentView = host
        panel.setContentSize(host.fittingSize)
        panel.setFrameOrigin(NSPoint(x: screen.midX - panel.frame.width / 2, y: screen.midY - panel.frame.height / 2))
        self.panel = panel
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
    }

    func close() {
        guard let panel else { return }
        self.panel = nil
        panel.delegate = nil
        panel.orderOut(nil)
        panel.contentView = nil
    }

    func windowDidResignKey(_ notification: Notification) {
        close()
    }
}
