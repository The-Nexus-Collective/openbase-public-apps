import SwiftUI

/// The call over the whole screen while there is one.
struct CallCover: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if let meeting = model.meeting { CallScreen(meeting: meeting) }
    }
}

/// The call: before going in, while waiting to be let in, and in it with everyone's video.
struct CallScreen: View {
    @Environment(AppModel.self) private var model
    let meeting: MeetingView
    @State private var showsPeople = false
    @State private var showsChat = false
    @State private var confirmsEnd = false
    @State private var speaker = true

    var body: some View {
        NavigationStack {
            Group {
                switch meeting.phase {
                case .prejoin:
                    Prejoin(meeting: meeting)
                case .live, .reconnecting:
                    VStack(spacing: 0) {
                        if meeting.phase == .reconnecting {
                            Text(callState(meeting))
                                .font(.footnote)
                                .frame(maxWidth: .infinity)
                                .padding(8)
                                .background(Color.orange.opacity(0.85))
                        }
                        Stage(meeting: meeting)
                            .overlay(alignment: .bottom) { controls }
                    }
                default:
                    Waiting(meeting: meeting)
                }
            }
            .background(Color.black.ignoresSafeArea())
            .navigationTitle(meeting.phase == .prejoin ? callState(meeting) : meeting.title)
            .navigationBarTitleDisplayMode(.inline)
            .subtitle(meeting.phase == .live ? callState(meeting) : nil)
            .toolbar { toolbar }
            .deviceAlert(model)
            .confirmationDialog(L("End the meeting for everyone?"), isPresented: $confirmsEnd, titleVisibility: .visible) {
                Button(L("End for everyone"), role: .destructive) { model.engine.meetingEndForAll() }
            } message: {
                Text(meeting.title + "\n" + L("Everyone in it is disconnected."))
            }
            .onChange(of: meeting.phase) {
                if meeting.phase == .ended {
                    showsPeople = false
                    showsChat = false
                    confirmsEnd = false
                }
            }
            .sheet(isPresented: $showsPeople) { PeopleSheet().environment(model) }
            .sheet(isPresented: $showsChat) { ChatSheet().environment(model) }
            .overlay(alignment: .bottomLeading) { Reactions(reactions: meeting.reactions) }
        }
        .preferredColorScheme(.dark)
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            if meeting.phase != .live && meeting.phase != .reconnecting {
                CloseButton { model.engine.leaveMeeting() }
            } else {
                Button { model.showsCall = false } label: { Image(systemName: "chevron.down") }
                    .accessibilityLabel(L("Minimize"))
            }
        }
        if meeting.phase == .live || meeting.phase == .reconnecting {
            ToolbarItemGroup(placement: .topBarTrailing) {
                if let capture = meeting.captureLabel {
                    Image(systemName: meeting.recording == .on ? "record.circle" : "waveform")
                        .foregroundStyle(.red)
                        .accessibilityLabel(capture)
                }
                Button { showsChat = true } label: {
                    Image(systemName: "bubble.left.and.bubble.right")
                        .overlay(alignment: .topTrailing) { badge(meeting.unread) }
                }
                .accessibilityLabel(L("Chat"))
                Button { showsPeople = true } label: {
                    Image(systemName: "person.2")
                        .overlay(alignment: .topTrailing) { badge(UInt32(meeting.lobby.count)) }
                }
                .accessibilityLabel(L("People"))
            }
        }
    }

    @ViewBuilder
    private func badge(_ count: UInt32) -> some View {
        if count > 0 {
            Text(count.formatted())
                .font(.caption2.bold())
                .foregroundStyle(.white)
                .padding(.horizontal, 5)
                .background(Color.red, in: Capsule())
                .offset(x: 8, y: -8)
        }
    }

    private var controls: some View {
        HStack(spacing: 10) {
            round(meeting.microphone ? "mic.fill" : "mic.slash.fill", meeting.microphone ? L("Mute") : L("Unmute"), off: !meeting.microphone) {
                model.toggleMicrophone(meeting)
            }
            round(meeting.camera ? "video.fill" : "video.slash.fill", meeting.camera ? L("Turn camera off") : L("Turn camera on"), off: !meeting.camera) {
                model.toggleCamera(meeting)
            }
            round(speaker ? "speaker.wave.3.fill" : "speaker.fill", speaker ? L("Earpiece") : L("Loudspeaker")) {
                speaker.toggle()
                CallAudio.shared.speaker(speaker)
            }
            more
            round("phone.down.fill", L("Leave"), fill: .red) { model.engine.leaveMeeting() }
        }
        .padding(10)
        .floating(Capsule())
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
        .frame(maxWidth: .infinity)
    }

    private var more: some View {
        Menu {
            Button { model.engine.meetingHand(raised: !meeting.hand) } label: {
                Label(meeting.hand ? L("Lower hand") : L("Raise hand"), systemImage: "hand.raised")
            }
            Menu {
                ForEach(meetingReactions(), id: \.self) { emoji in
                    Button(emoji) { model.engine.meetingReact(emoji: emoji) }
                }
            } label: {
                Label(L("React"), systemImage: "face.smiling")
            }
            if meeting.camera, Camera.shared.otherDevice != nil {
                Button(L("Switch camera")) { Camera.shared.deviceID = Camera.shared.otherDevice?.uniqueID }
            }
            if meeting.moderator && meeting.transcript && meeting.recording != .on && meeting.roomKey != nil {
                Button(L("Stop transcription")) { model.engine.meetingStopTranscript() }
            }
            if meeting.moderator && meeting.recording != .off {
                Button { model.engine.meetingRecord(on: meeting.recording != .on) } label: {
                    Label(meeting.recording == .on ? L("Stop recording") : L("Start recording"), systemImage: "record.circle")
                }
            }
            if meeting.moderator {
                Button(role: .destructive) { confirmsEnd = true } label: {
                    Label(L("End for everyone"), systemImage: "xmark.circle")
                }
            }
        } label: {
            Image(systemName: meeting.hand ? "hand.raised.fill" : "ellipsis")
                .font(.title3)
                .frame(width: 56, height: 56)
                .background(meeting.hand ? Color.yellow : Color.white.opacity(0.18), in: Circle())
                .foregroundStyle(meeting.hand ? Color.black : Color.white)
        }
        .accessibilityLabel(L("More"))
    }

    /// A round control: white while what it turns on is off, as the phone's own calls show it.
    private func round(_ symbol: String, _ label: String, off: Bool = false, fill: Color? = nil, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.title3)
                .frame(width: 56, height: 56)
                .background(fill ?? (off ? Color.white : Color.white.opacity(0.18)), in: Circle())
                .foregroundStyle(off ? Color.black : Color.white)
        }
        .accessibilityLabel(label)
    }
}

/// Who is in the call, over the call.
struct PeopleSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            if let meeting = model.meeting {
                PeopleList(meeting: meeting)
                    .navigationTitle(L("People"))
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) { Button(L("Done")) { dismiss() } }
                    }
            }
        }
    }
}

/// The chat of the call, over the call.
struct ChatSheet: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ChatPanel()
                .navigationTitle(L("Chat"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) { Button(L("Done")) { dismiss() } }
                }
        }
    }
}

private extension View {
    /// The call's controls float on clear glass where the system has it.
    @ViewBuilder func floating(_ shape: some Shape) -> some View {
        if #available(iOS 26, *) {
            glassEffect(.regular, in: shape)
        } else {
            background(.ultraThinMaterial, in: shape)
        }
    }

    /// How the call stands, under its title where the system shows one.
    @ViewBuilder func subtitle(_ text: String?) -> some View {
        if #available(iOS 26, *), let text {
            navigationSubtitle(text)
        } else {
            self
        }
    }
}
