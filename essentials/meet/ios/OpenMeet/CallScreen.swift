import SwiftUI

/// While a call runs and its screen is closed: a bar above the app with the meeting, the
/// microphone and leaving; a tap opens the call again.
struct CallBar: View {
    @Environment(AppModel.self) private var model
    let meeting: MeetingView

    var body: some View {
        HStack(spacing: 10) {
            Button { model.showsCall = true } label: {
                HStack(spacing: 8) {
                    Image(systemName: "video.fill").foregroundStyle(.green)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(meeting.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                        Text(CallScreen.state(of: meeting)).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(L("Opens the call"))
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

    static func state(of m: MeetingView) -> String {
        switch m.phase {
        case .prejoin: return L("Ready to join")
        case .joining, .connecting: return L("Connecting …")
        case .asking, .waiting: return L("Waiting for a host to let you in …")
        case .reconnecting: return L("Connection lost – connecting again …")
        case .declined: return m.ended ?? L("A host did not let you in.")
        case .ended: return m.ended ?? L("The meeting ended.")
        case .live: return L("In the call: %@", m.people.count.formatted())
        }
    }

    var body: some View {
        NavigationStack {
            Group {
                switch meeting.phase {
                case .prejoin:
                    Prejoin(meeting: meeting)
                case .live, .reconnecting:
                    VStack(spacing: 0) {
                        if meeting.phase == .reconnecting {
                            Text(Self.state(of: meeting))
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

/// Before going in: the person picks microphone and camera.
private struct Prejoin: View {
    @Environment(AppModel.self) private var model
    let meeting: MeetingView
    @State private var microphone = true
    @State private var camera = true

    var body: some View {
        VStack(spacing: 22) {
            Spacer()
            Image(systemName: "video.circle.fill").font(.system(size: 72)).foregroundStyle(.green)
            Text(meeting.title).font(.title2.weight(.semibold)).multilineTextAlignment(.center)
            Text(meeting.workspace).foregroundStyle(.secondary)
            if !meeting.people.isEmpty {
                Text(L("In the call: %@", meeting.people.map(\.name).formatted(.list(type: .and))))
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
            VStack(spacing: 0) {
                Toggle(isOn: $microphone) { Label(L("Microphone"), systemImage: "mic") }.padding(14)
                Divider()
                Toggle(isOn: $camera) { Label(L("Camera"), systemImage: "video") }.padding(14)
            }
            .background(Color.secondary.opacity(0.15), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            Spacer()
            Button {
                model.engine.joinMeeting(choice: JoinChoice(microphone: microphone, camera: camera, microphoneDevice: nil, speakerDevice: nil))
            } label: {
                Text(L("Join now")).font(.headline).frame(maxWidth: .infinity).frame(height: 50)
            }
            .buttonStyle(.borderedProminent)
            .buttonBorderShape(.roundedRectangle(radius: 14))
            Button(L("Cancel")) { model.engine.leaveMeeting() }
        }
        .padding(24)
        .frame(maxWidth: 480)
        .frame(maxWidth: .infinity)
    }
}

/// Connecting, waiting to be let in, turned away or ended.
private struct Waiting: View {
    @Environment(AppModel.self) private var model
    let meeting: MeetingView

    var body: some View {
        VStack(spacing: 18) {
            Spacer()
            switch meeting.phase {
            case .declined, .ended:
                Image(systemName: meeting.phase == .ended ? "checkmark.circle" : "hand.raised.slash").font(.system(size: 56)).foregroundStyle(.secondary)
            default:
                ProgressView().controlSize(.large)
            }
            Text(CallScreen.state(of: meeting)).multilineTextAlignment(.center).foregroundStyle(.secondary)
            Spacer()
            if meeting.phase == .declined {
                Button(L("Ask again")) { model.engine.askMeetingAgain() }.buttonStyle(.borderedProminent)
            }
            Button(meeting.phase == .ended || meeting.phase == .declined ? L("Close") : L("Cancel")) { model.engine.leaveMeeting() }
                .buttonStyle(.bordered)
        }
        .padding(24)
        .frame(maxWidth: .infinity)
    }
}

/// Everyone in the call: a shared screen large on top, then a tile for each person.
private struct Stage: View {
    let meeting: MeetingView

    var body: some View {
        let sharing = meeting.people.first { $0.screen != nil }
        VStack(spacing: 8) {
            if let sharing, let screen = sharing.screen {
                VideoTile(key: screen, fill: false)
                    .frame(maxHeight: .infinity)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .accessibilityLabel(L("%@ is sharing the screen", sharing.name))
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(meeting.people, id: \.identity) { Tile(person: $0).frame(width: 120, height: 150) }
                    }
                }
                .frame(height: 150)
            } else {
                ScrollView {
                    LazyVGrid(columns: columns, spacing: 8) {
                        ForEach(meeting.people, id: \.identity) { Tile(person: $0).aspectRatio(0.75, contentMode: .fit) }
                    }
                }
            }
        }
        .padding(8)
    }

    private var columns: [GridItem] {
        let count = meeting.people.count <= 1 ? 1 : 2
        return Array(repeating: GridItem(.flexible(), spacing: 8), count: count)
    }
}

/// Someone in the call: their camera or their initials, their name, a muted mark and a raised
/// hand; a ring while they speak.
private struct Tile: View {
    let person: MeetingPersonView

    var body: some View {
        ZStack {
            if let camera = person.camera {
                VideoTile(key: camera)
            } else {
                Color(rgb: person.color).opacity(0.35)
                Text(person.initials)
                    .font(.title.weight(.semibold))
                    .frame(width: 72, height: 72)
                    .background(Color(rgb: person.color), in: Circle())
                    .foregroundStyle(.white)
            }
        }
        .overlay(alignment: .bottomLeading) {
            HStack(spacing: 4) {
                if !person.microphone { Image(systemName: "mic.slash.fill").foregroundStyle(.red) }
                Text(person.own ? L("%@ (you)", person.name) : person.name).lineLimit(1)
            }
            .font(.caption)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(.black.opacity(0.55), in: Capsule())
            .padding(6)
        }
        .overlay(alignment: .topTrailing) {
            if person.hand {
                Image(systemName: "hand.raised.fill").foregroundStyle(.yellow).padding(8)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.green, lineWidth: person.speaking ? 3 : 0))
        .accessibilityElement(children: .combine)
        .accessibilityValue(person.hand ? L("Hand raised") : person.speaking ? L("Speaking") : person.microphone ? "" : L("Muted"))
    }
}

/// Reactions float up for a moment.
private struct Reactions: View {
    let reactions: [MeetingReactionView]

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(reactions, id: \.id) { reaction in
                HStack(spacing: 6) {
                    Text(reaction.emoji).font(.title)
                    Text(reaction.name).font(.caption).foregroundStyle(.secondary)
                }
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .padding(.leading, 16)
        .padding(.bottom, 96)
        .animation(.snappy, value: reactions.map(\.id))
        .allowsHitTesting(false)
    }
}

/// Who is in the call and who waits in the lobby; moderators let guests in, mute and remove.
struct PeopleSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            if let meeting = model.meeting {
                List {
                    if !meeting.lobby.isEmpty {
                        Section(L("Waiting to come in")) {
                            ForEach(meeting.lobby, id: \.id) { guest in
                                HStack {
                                    Text(guest.name)
                                    Spacer()
                                    if meeting.moderator {
                                        Button(L("Decline")) { model.engine.meetingAdmit(guest: guest.id, admit: false) }.buttonStyle(.bordered)
                                        Button(L("Let in")) { model.engine.meetingAdmit(guest: guest.id, admit: true) }.buttonStyle(.borderedProminent)
                                    }
                                }
                            }
                        }
                    }
                    Section(L("In the call: %@", meeting.people.count.formatted())) {
                        ForEach(meeting.people, id: \.identity) { person in
                            HStack(spacing: 10) {
                                Text(person.initials)
                                    .font(.caption.weight(.semibold))
                                    .frame(width: 32, height: 32)
                                    .background(Color(rgb: person.color), in: Circle())
                                    .foregroundStyle(.white)
                                VStack(alignment: .leading) {
                                    Text(person.own ? L("%@ (you)", person.name) : person.name)
                                    if person.kind == .guest { Text(L("Guest")).font(.caption).foregroundStyle(.secondary) }
                                    if person.kind == .phone { Text(L("By phone")).font(.caption).foregroundStyle(.secondary) }
                                }
                                Spacer()
                                if person.hand { Image(systemName: "hand.raised.fill").foregroundStyle(.yellow) }
                                Image(systemName: person.microphone ? "mic" : "mic.slash").foregroundStyle(.secondary)
                            }
                            .swipeActions {
                                if meeting.moderator && !person.own {
                                    Button(L("Remove"), role: .destructive) { model.engine.meetingRemove(identity: person.identity) }
                                    if person.microphone {
                                        Button(L("Mute")) { model.engine.meetingMute(identity: person.identity, source: "microphone") }.tint(.orange)
                                    }
                                }
                            }
                        }
                    }
                    Section(L("Invite")) {
                        if let link = meeting.link, let url = URL(string: link) {
                            ShareLink(item: url) { Label(L("Share the meeting link"), systemImage: "link") }
                        }
                        if let link = meeting.guestLink, let url = URL(string: link) {
                            ShareLink(item: url) { Label(L("Share the guest link"), systemImage: "person.badge.plus") }
                        } else if meeting.moderator {
                            Button { model.engine.meetingInvite() } label: { Label(L("Create a guest link"), systemImage: "person.badge.plus") }
                        }
                        if let dialIn = meeting.dialIn {
                            DialInRows(dialIn: dialIn)
                        }
                    }
                }
                .navigationTitle(L("People"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) { Button(L("Done")) { dismiss() } }
                }
            }
        }
    }
}

/// The phone numbers and the PIN to dial in by phone.
struct DialInRows: View {
    let dialIn: DialInView

    var body: some View {
        ForEach(dialIn.numbers, id: \.self) { number in
            if let url = URL(string: "tel:" + number.filter { $0.isNumber || $0 == "+" }) {
                Link(destination: url) { Label(number, systemImage: "phone") }
            }
        }
        LabeledContent(L("PIN"), value: dialIn.pin)
    }
}

/// The chat of the call. While it shows, what comes in counts as read.
struct ChatSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                ScrollViewReader { reader in
                    List(model.meeting?.chat ?? [], id: \.id) { line in
                        VStack(alignment: line.own ? .trailing : .leading, spacing: 2) {
                            Text(L("%1$@, %2$@", line.own ? L("You") : line.name, line.time)).font(.caption).foregroundStyle(.secondary)
                            Text(line.text)
                        }
                        .frame(maxWidth: .infinity, alignment: line.own ? .trailing : .leading)
                        .id(line.id)
                        .listRowSeparator(.hidden)
                    }
                    .listStyle(.plain)
                    .overlay {
                        if model.meeting?.chat.isEmpty ?? true {
                            ContentUnavailableView(L("No messages yet"), systemImage: "bubble.left.and.bubble.right")
                        }
                    }
                    .onChange(of: model.meeting?.chat.last?.id) { _, last in
                        if let last { withAnimation { reader.scrollTo(last, anchor: .bottom) } }
                    }
                }
                HStack {
                    TextField(L("Message"), text: $text, axis: .vertical)
                        .textFieldStyle(.roundedBorder)
                        .lineLimit(1...4)
                    Button {
                        let message = text.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !message.isEmpty else { return }
                        model.engine.meetingChat(text: message)
                        text = ""
                    } label: {
                        Image(systemName: "paperplane.fill")
                    }
                    .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .accessibilityLabel(L("Send"))
                }
                .padding(10)
                .background(.bar)
            }
            .navigationTitle(L("Chat"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button(L("Done")) { dismiss() } }
            }
        }
        .onAppear { model.engine.meetingChatOpen(open: true) }
        .onDisappear { model.engine.meetingChatOpen(open: false) }
    }
}
