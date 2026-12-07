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
                        controls
                    }
                default:
                    Waiting(meeting: meeting)
                }
            }
            .background(Color(white: 0.08).ignoresSafeArea())
            .navigationTitle(meeting.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.visible, for: .navigationBar)
            .toolbar { toolbar }
            .sheet(isPresented: $showsPeople) { PeopleSheet().environment(model) }
            .sheet(isPresented: $showsChat) { ChatSheet().environment(model) }
            .overlay(alignment: .bottomLeading) { Reactions(reactions: meeting.reactions) }
        }
        .preferredColorScheme(.dark)
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            Button { model.showsCall = false } label: { Image(systemName: "chevron.down") }
                .accessibilityLabel(L("Minimize"))
        }
        if meeting.phase == .live || meeting.phase == .reconnecting {
            ToolbarItemGroup(placement: .topBarTrailing) {
                if meeting.recording == .on {
                    Image(systemName: "record.circle").foregroundStyle(.red).accessibilityLabel(L("Recording"))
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
        HStack(spacing: 16) {
            round(meeting.microphone ? "mic.fill" : "mic.slash.fill", meeting.microphone ? L("Mute") : L("Unmute"), tint: meeting.microphone ? nil : .red) {
                model.engine.meetingMicrophone(on: !meeting.microphone)
            }
            round(meeting.camera ? "video.fill" : "video.slash.fill", meeting.camera ? L("Turn camera off") : L("Turn camera on"), tint: meeting.camera ? nil : .red) {
                model.engine.meetingCamera(on: !meeting.camera)
            }
            round(speaker ? "speaker.wave.3.fill" : "speaker.fill", speaker ? L("Earpiece") : L("Loudspeaker"), tint: nil) {
                speaker.toggle()
                CallAudio.shared.speaker(speaker)
            }
            more
            round("phone.down.fill", L("Leave"), tint: .red) { model.engine.leaveMeeting() }
        }
        .padding(.vertical, 14)
        .frame(maxWidth: .infinity)
        .background(.bar)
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
            if meeting.moderator && meeting.recording != .off {
                Button { model.engine.meetingRecord(on: meeting.recording != .on) } label: {
                    Label(meeting.recording == .on ? L("Stop recording") : L("Start recording"), systemImage: "record.circle")
                }
            }
            if meeting.moderator {
                Button(role: .destructive) { model.engine.meetingEndForAll() } label: {
                    Label(L("End for everyone"), systemImage: "xmark.circle")
                }
            }
        } label: {
            Image(systemName: meeting.hand ? "hand.raised.fill" : "ellipsis")
                .font(.title3)
                .frame(width: 54, height: 54)
                .background(meeting.hand ? Color.yellow : Color.secondary.opacity(0.25), in: Circle())
                .foregroundStyle(meeting.hand ? Color.black : Color.primary)
        }
        .accessibilityLabel(L("More"))
    }

    private func round(_ symbol: String, _ label: String, tint: Color?, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.title3)
                .frame(width: 54, height: 54)
                .background(tint ?? Color.secondary.opacity(0.25), in: Circle())
                .foregroundStyle(tint == nil ? Color.primary : Color.white)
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
