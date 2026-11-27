import AppKit
import AVFoundation
import SwiftUI

/// A huddle ringing the person, as Slack rings: a small window at the bottom left of the app's
/// window, in front of every other app, with who calls, *Not now* and *Join*, and the ringtone
/// until it is answered or gone. The engine decides when it rings and stops (`ring`); this only
/// draws it.
@MainActor
final class Ringer {
    static let shared = Ringer()
    private var panel: NSPanel?
    private var shown: RingView?

    func show(_ ring: RingView?, model: AppModel) {
        guard ring != shown else { return }
        shown = ring
        guard let ring else {
            panel?.orderOut(nil)
            Ringtone.shared.stop()
            return
        }
        let panel = self.panel ?? make()
        self.panel = panel
        let card = RingCard(ring: ring, workspaces: model.account.workspaces.count).environment(model)
        let content = NSHostingController(rootView: card)
        content.sizingOptions = [.preferredContentSize]
        panel.contentViewController = content
        panel.setContentSize(content.view.fittingSize)
        panel.setFrameOrigin(Self.origin(for: panel.frame.size))
        panel.orderFrontRegardless()
        Ringtone.shared.start()
        let text = L("%@ is inviting you to a huddle", ring.caller.name)
        NSAccessibility.post(element: panel, notification: .announcementRequested, userInfo: [.announcement: text, .priority: NSAccessibilityPriorityLevel.high.rawValue])
    }

    /// Floats above the windows of every app and on every Space, without taking the focus from
    /// what the person types in.
    private func make() -> NSPanel {
        let panel = RingPanel(
            contentRect: NSRect(x: 0, y: 0, width: 340, height: 120),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered, defer: false)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.isMovableByWindowBackground = true
        panel.level = .floating
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        return panel
    }

    /// Where Slack puts it: the bottom left of the app's window while it is on screen, else of
    /// the screen.
    private static func origin(for size: NSSize) -> NSPoint {
        let window = NSApp.windows
            .filter { $0.isVisible && !$0.isMiniaturized && !($0 is NSPanel) && $0.contentView != nil }
            .max { $0.frame.width * $0.frame.height < $1.frame.width * $1.frame.height }
        let area = (window?.screen ?? NSScreen.main)?.visibleFrame ?? .zero
        let frame = window?.frame.intersection(area) ?? area
        let x = max(area.minX + 8, min(frame.minX + 12, area.maxX - size.width - 8))
        return NSPoint(x: x, y: max(area.minY + 8, frame.minY + 12))
    }

    /// The card alone, for the tour's picture.
    var tourView: NSView? { panel?.contentView }
}

/// Takes clicks and keys while it is in front without making the app active.
private final class RingPanel: NSPanel {
    override var canBecomeKey: Bool { true }
}

struct RingCard: View {
    let ring: RingView
    let workspaces: Int
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var pulse = false

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) {
                Avatar(person: ring.caller, size: 44)
                    .background {
                        RoundedRectangle(cornerRadius: 44 * 0.28 + 4, style: .continuous)
                            .stroke(Color.green.opacity(pulse ? 0 : 0.7), lineWidth: 3)
                            .padding(-4)
                            .scaleEffect(pulse ? 1.18 : 1)
                    }
                VStack(alignment: .leading, spacing: 2) {
                    Text(ring.caller.name).font(.headline).lineLimit(1)
                    Text(L("is inviting you to a huddle")).font(.callout).foregroundStyle(.secondary)
                    if workspaces > 1 {
                        Text(ring.workspaceName).font(.caption).foregroundStyle(.tertiary).lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
            }
            .accessibilityElement(children: .combine)
            HStack(spacing: 8) {
                Spacer(minLength: 0)
                Button(L("Not now")) { model.engine.dismissRing() }
                    .buttonStyle(RingButton(fill: Color.secondary.opacity(0.25), text: .primary))
                    .help(L("Stop ringing without telling them; you can still join from the conversation"))
                    .keyboardShortcut(.cancelAction)
                Button {
                    NSApp.activate(ignoringOtherApps: true)
                    model.meeting.joinRing()
                } label: {
                    Label(L("Join"), systemImage: "headphones")
                }
                .buttonStyle(RingButton(fill: .green))
                .keyboardShortcut(.defaultAction)
            }
        }
        .padding(16)
        .frame(width: 340)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Color.primary.opacity(0.12), lineWidth: 0.5))
        .onAppear {
            guard !still else { return }
            withAnimation(.easeOut(duration: 1.4).repeatForever(autoreverses: false)) { pulse = true }
        }
    }
}

private struct RingButton: ButtonStyle {
    let fill: Color
    var text: Color = .white

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.callout.weight(.semibold))
            .foregroundStyle(text)
            .padding(.horizontal, 14)
            .padding(.vertical, 6)
            .background(fill.opacity(configuration.isPressed ? 0.75 : 1), in: Capsule())
            .contentShape(Capsule())
    }
}

/// The ring of a huddle: three soft rising notes every two seconds, made here so no sound file
/// ships with the app.
@MainActor
final class Ringtone {
    static let shared = Ringtone()
    private var player: AVAudioPlayer?

    func start() {
        guard player == nil, let player = try? AVAudioPlayer(data: Self.wave) else { return }
        player.numberOfLoops = -1
        player.volume = 0.7
        player.play()
        self.player = player
    }

    func stop() {
        player?.stop()
        player = nil
    }

    private static let wave: Data = {
        let rate = 44_100
        var samples = [Double](repeating: 0, count: rate * 2)
        for (start, frequency) in [(0.0, 783.99), (0.14, 1046.5), (0.28, 1318.51)] {
            let first = Int(start * Double(rate))
            for i in 0..<Int(0.9 * Double(rate)) where first + i < samples.count {
                let t = Double(i) / Double(rate)
                let envelope = min(1, t / 0.006) * exp(-t * 5.5)
                samples[first + i] += (sin(2 * .pi * frequency * t) + 0.25 * sin(4 * .pi * frequency * t)) * envelope * 0.28
            }
        }
        var data = Data()
        func put<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) } }
        let bytes = samples.count * 2
        data.append(contentsOf: Array("RIFF".utf8)); put(UInt32(36 + bytes)); data.append(contentsOf: Array("WAVE".utf8))
        data.append(contentsOf: Array("fmt ".utf8)); put(UInt32(16)); put(UInt16(1)); put(UInt16(1))
        put(UInt32(rate)); put(UInt32(rate * 2)); put(UInt16(2)); put(UInt16(16))
        data.append(contentsOf: Array("data".utf8)); put(UInt32(bytes))
        for s in samples { put(Int16(max(-1, min(1, s)) * 32_767)) }
        return data
    }()
}
