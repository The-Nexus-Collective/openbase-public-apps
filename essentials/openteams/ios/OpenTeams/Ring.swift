import AVFoundation
import SwiftUI
import UIKit

/// A huddle ringing the person, as Slack rings: a card above everything with who calls,
/// *Not now* and *Join*, and the ringtone until it is answered or gone. The engine decides
/// when it rings and stops (`ring`); while the app is closed the push of the server rings.
struct RingCard: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var still
    let ring: RingView
    let workspaces: Int
    @State private var pulse = false

    var body: some View {
        VStack(spacing: 14) {
            HStack(spacing: 12) {
                Avatar(person: ring.caller, size: 48)
                    .background {
                        RoundedRectangle(cornerRadius: 48 * 0.28 + 4, style: .continuous)
                            .stroke(Color.green.opacity(pulse ? 0 : 0.7), lineWidth: 3)
                            .padding(-4)
                            .scaleEffect(pulse ? 1.18 : 1)
                    }
                VStack(alignment: .leading, spacing: 2) {
                    Text(ring.caller.name).font(.headline).lineLimit(1)
                    Text(L("is inviting you to a huddle")).font(.subheadline).foregroundStyle(.secondary)
                    if workspaces > 1 {
                        Text(ring.workspaceName).font(.caption).foregroundStyle(.tertiary).lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
            }
            .accessibilityElement(children: .combine)
            HStack(spacing: 10) {
                button(L("Not now"), symbol: "bell.slash.fill", fill: Color(uiColor: .tertiarySystemFill), text: .primary) { model.engine.dismissRing() }
                    .accessibilityHint(L("Stop ringing without telling them; you can still join from the conversation"))
                button(L("Join"), symbol: "headphones", fill: .green) { model.engine.joinRing(microphoneDevice: nil, speakerDevice: nil) }
            }
        }
        .padding(14)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .shadow(color: .black.opacity(0.2), radius: 18, y: 6)
        .onAppear {
            UINotificationFeedbackGenerator().notificationOccurred(.warning)
            UIAccessibility.post(notification: .announcement, argument: L("%@ is inviting you to a huddle", ring.caller.name))
            guard !still else { return }
            withAnimation(.easeOut(duration: 1.4).repeatForever(autoreverses: false)) { pulse = true }
        }
    }

    private func button(_ title: String, symbol: String, fill: Color, text: Color = .white, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: symbol)
                .font(.subheadline.weight(.semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .frame(maxWidth: .infinity, minHeight: 44)
                .foregroundStyle(text)
                .background(fill, in: Capsule())
        }
        .buttonStyle(.plain)
    }
}

/// The ring of a huddle: three soft rising notes every two seconds, made here so no sound file
/// ships with the app. It follows the ring/silent switch, as other apps' rings in the app do,
/// and plays into the running huddle's sound without changing it.
@MainActor
final class Ringtone {
    static let shared = Ringtone()
    private var player: AVAudioPlayer?

    func start(inCall: Bool) {
        guard player == nil else { return }
        if !inCall { try? AVAudioSession.sharedInstance().setCategory(.ambient) }
        guard let player = try? AVAudioPlayer(data: Self.wave) else { return }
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
