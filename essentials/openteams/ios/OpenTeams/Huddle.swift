import AVFoundation
import SwiftUI

/// The phone's sound while a huddle runs: speech in and out, Bluetooth and the loudspeaker
/// allowed, and kept going when the screen locks (background audio). Off again once it ended.
@MainActor
final class HuddleAudio {
    static let shared = HuddleAudio()
    private var on = false

    func follow(_ meeting: MeetingView?) {
        let wanted = meeting.map { $0.phase != .ended && $0.phase != .declined } ?? false
        guard wanted != on else { return }
        on = wanted
        let session = AVAudioSession.sharedInstance()
        do {
            if wanted {
                try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth, .allowBluetoothA2DP, .defaultToSpeaker])
                try session.setActive(true)
            } else {
                try session.setActive(false, options: .notifyOthersOnDeactivation)
            }
        } catch {
            NSLog("OpenTeams huddle audio: \(error.localizedDescription)")
        }
    }

    /// The loudspeaker, or the earpiece held to the ear.
    func speaker(_ on: Bool) {
        try? AVAudioSession.sharedInstance().overrideOutputAudioPort(on ? .speaker : .none)
    }
}

/// While a huddle runs: a bar above the app with who is in it, the microphone and leaving; a tap
/// opens the whole huddle.
struct HuddleBar: View {
    @Environment(AppModel.self) private var model
    let meeting: MeetingView
    let open: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            Button(action: open) {
                HStack(spacing: 8) {
                    Image(systemName: "headphones").foregroundStyle(.green)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(meeting.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                        Text(HuddleScreen.state(of: meeting)).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(L("Opens the huddle"))
            Button { model.engine.meetingMicrophone(on: !meeting.microphone) } label: {
                Image(systemName: meeting.microphone ? "mic.fill" : "mic.slash.fill")
                    .frame(width: 36, height: 36)
                    .background(meeting.microphone ? Color.secondary.opacity(0.18) : Color.red.opacity(0.9), in: Circle())
                    .foregroundStyle(meeting.microphone ? Color.primary : Color.white)
            }
            .accessibilityLabel(meeting.microphone ? L("Mute") : L("Unmute"))
            Button { model.engine.leaveMeeting() } label: {
                Image(systemName: "phone.down.fill")
                    .frame(width: 36, height: 36)
                    .background(Color.red, in: Circle())
                    .foregroundStyle(.white)
            }
            .accessibilityLabel(L("Leave"))
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .shadow(color: .black.opacity(0.15), radius: 8, y: 2)
    }
}

/// The whole huddle while there is one.
struct HuddleCover: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if let meeting = model.meeting { HuddleScreen(meeting: meeting) }
    }
}

/// The whole huddle: everyone in it with who speaks, the microphone, the loudspeaker and leaving.
struct HuddleScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let meeting: MeetingView
    @State private var speaker = true

    static func state(of m: MeetingView) -> String {
        switch m.phase {
        case .prejoin, .joining, .asking, .waiting, .connecting: return L("Connecting …")
        case .reconnecting: return L("Connection lost – connecting again …")
        case .declined, .ended: return m.ended ?? L("The huddle ended")
        case .live: return L(count: m.people.count, "%@ in the huddle")
        }
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 96), spacing: 18)], spacing: 22) {
                        ForEach(meeting.people, id: \.identity) { Face(person: $0) }
                    }
                    .padding(20)
                }
                Text(Self.state(of: meeting)).font(.footnote).foregroundStyle(.secondary).padding(.bottom, 12)
                controls
            }
            .navigationTitle(meeting.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { dismiss() } label: { Image(systemName: "chevron.down") }
                        .accessibilityLabel(L("Minimize"))
                }
            }
        }
        .onChange(of: meeting.phase) { _, phase in
            if phase == .ended && meeting.ended == nil { dismiss() }
        }
    }

    private var controls: some View {
        HStack(spacing: 28) {
            round(meeting.microphone ? "mic.fill" : "mic.slash.fill", meeting.microphone ? L("Mute") : L("Unmute"), tint: meeting.microphone ? nil : .red) {
                model.engine.meetingMicrophone(on: !meeting.microphone)
            }
            round(speaker ? "speaker.wave.3.fill" : "speaker.fill", speaker ? L("Earpiece") : L("Loudspeaker"), tint: nil) {
                speaker.toggle()
                HuddleAudio.shared.speaker(speaker)
            }
            if meeting.phase == .ended || meeting.phase == .declined {
                round("xmark", L("Close"), tint: .secondary) { model.engine.leaveMeeting() }
            } else {
                round("phone.down.fill", L("Leave"), tint: .red) { model.engine.leaveMeeting() }
            }
        }
        .padding(.vertical, 18)
        .frame(maxWidth: .infinity)
        .background(.bar)
    }

    private func round(_ symbol: String, _ label: String, tint: Color?, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.title2)
                .frame(width: 62, height: 62)
                .background(tint ?? Color.secondary.opacity(0.18), in: Circle())
                .foregroundStyle(tint == nil ? Color.primary : Color.white)
        }
        .accessibilityLabel(label)
    }
}

/// Someone in the huddle: their picture with a ring while they speak, their name, a muted mark.
private struct Face: View {
    let person: MeetingPersonView

    var body: some View {
        VStack(spacing: 6) {
            Avatar(person: PersonView(person), size: 72)
                .overlay(RoundedRectangle(cornerRadius: 72 * 0.28, style: .continuous).strokeBorder(Color.green, lineWidth: person.speaking ? 3 : 0))
                .overlay(alignment: .bottomTrailing) {
                    if !person.microphone {
                        Image(systemName: "mic.slash.fill").font(.caption2).foregroundStyle(.white)
                            .padding(4).background(Color.red, in: Circle()).offset(x: 4, y: 4)
                    }
                }
            Text(person.own ? "\(person.name) (\(L("you")))" : person.name).font(.caption).lineLimit(1)
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(person.speaking ? L("Speaking") : person.microphone ? "" : L("Muted"))
    }
}

extension PersonView {
    /// Someone in a call drawn like anyone else: their picture, or their initials on their colour.
    init(_ p: MeetingPersonView) {
        self.init(id: p.identity, name: p.name, initials: p.initials, color: p.color, online: false, image: p.image, statusEmoji: "")
    }
}
