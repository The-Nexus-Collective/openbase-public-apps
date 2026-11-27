import SwiftUI

/// The whole call over the app: before going in, while waiting to be let in, in it, and after.
struct CallScreen: View {
    @Environment(CallModel.self) private var call
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var call = call
        ZStack(alignment: .bottom) {
            Color(white: 0.06).ignoresSafeArea()
            if let view = call.view {
                switch view.phase {
                case .prejoin: PrejoinPane(view: view)
                case .joining, .connecting: WaitingPane(view: view, title: view.huddle ? L("Connecting …") : L("You will be in the meeting in a moment …"), detail: nil)
                case .asking: WaitingPane(view: view, title: L("Someone will let you in shortly …"), detail: L("The meeting is checking whether you may join."))
                case .waiting: WaitingPane(view: view, title: L("You are in the lobby"), detail: L("As soon as someone in the meeting lets you in, you are in."))
                case .declined: DeclinedPane()
                case .live, .reconnecting: LivePane(view: view)
                case .ended: EndedPane(view: view)
                }
            }
            if let notice = model.notice {
                NoticeToast(text: notice)
                    .padding(.bottom, 110)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .foregroundStyle(.white)
        .environment(\.colorScheme, .dark)
        .sheet(item: $call.panel) { panel in
            CallPanelHost(panel: panel)
                .environment(call)
                .environment(\.colorScheme, .dark)
                .presentationBackground(Color(white: 0.11))
        }
    }
}

/// A panel over the call that follows the call as it changes.
private struct CallPanelHost: View {
    @Environment(CallModel.self) private var call
    let panel: CallPanel

    var body: some View {
        if let view = call.view {
            switch panel {
            case .chat: CallChat(view: view)
            case .people: CallPeople(view: view)
            }
        }
    }
}

// MARK: Before and after

private struct PrejoinPane: View {
    @Environment(CallModel.self) private var call
    let view: MeetingView

    var body: some View {
        @Bindable var call = call
        VStack(spacing: 18) {
            HStack {
                Button { call.leave() } label: { Image(systemName: "xmark").font(.headline).frame(width: 44, height: 44) }
                    .accessibilityLabel(L("Cancel"))
                Spacer()
            }
            VStack(spacing: 4) {
                Text(view.title).font(.title2.weight(.semibold)).multilineTextAlignment(.center).lineLimit(2)
                Text(view.workspace).foregroundStyle(.secondary)
            }
            ZStack {
                RoundedRectangle(cornerRadius: 20, style: .continuous).fill(Color(white: 0.16))
                if call.cameraOn && call.cameraLive {
                    VideoTile(source: .own, engine: call.engine, camera: call.camera, mirrored: call.front)
                        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                } else {
                    VStack(spacing: 10) {
                        Image(systemName: call.cameraOn ? "video" : "video.slash").font(.system(size: 34, weight: .light))
                        Text(call.cameraOn ? L("The camera is starting …") : L("Your camera is off")).foregroundStyle(.secondary)
                    }
                    .padding(.bottom, 60)
                }
            }
            .frame(maxWidth: 420, maxHeight: .infinity)
            .overlay(alignment: .bottom) {
                HStack(spacing: 14) {
                    RoundButton(symbol: call.microphone ? "mic.fill" : "mic.slash.fill", on: call.microphone, label: L("Microphone")) { call.microphone.toggle() }
                    RoundButton(symbol: call.cameraOn ? "video.fill" : "video.slash.fill", on: call.cameraOn, label: L("Camera")) { call.cameraOn.toggle() }
                    RoundButton(symbol: "arrow.triangle.2.circlepath.camera", label: L("Switch camera")) { call.front.toggle() }
                    RoundButton(symbol: "person.and.background.dotted", accent: call.blur, label: L("Blur background")) { call.blur.toggle() }
                }
                .padding(.bottom, 16)
            }
            if view.recording == .on { RecordingLine(transcript: view.transcript) }
            Button { call.join() } label: {
                Text(L("Join now")).font(.headline).frame(maxWidth: .infinity).frame(height: 50)
            }
            .buttonStyle(.borderedProminent)
            .buttonBorderShape(.roundedRectangle(radius: 14))
            .frame(maxWidth: 420)
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 12)
    }
}

private struct WaitingPane: View {
    @Environment(CallModel.self) private var call
    let view: MeetingView
    let title: String
    let detail: String?

    var body: some View {
        VStack(spacing: 14) {
            ProgressView().controlSize(.large)
            Text(title).font(.title3.weight(.semibold)).multilineTextAlignment(.center)
            if let detail { Text(detail).foregroundStyle(.secondary).multilineTextAlignment(.center) }
            Text(view.title).font(.callout).foregroundStyle(.tertiary)
            Button(L("Cancel")) { call.leave() }.buttonStyle(.bordered).padding(.top, 8)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

private struct DeclinedPane: View {
    @Environment(CallModel.self) private var call

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "hand.raised.slash").font(.system(size: 38, weight: .light))
            Text(L("You were not let in")).font(.title3.weight(.semibold))
            Text(L("Ask again, or contact someone in the meeting.")).foregroundStyle(.secondary).multilineTextAlignment(.center)
            HStack {
                Button(L("Ask again")) { call.engine.askMeetingAgain() }.buttonStyle(.borderedProminent)
                Button(L("Close")) { call.leave() }.buttonStyle(.bordered)
            }
            .controlSize(.large)
            .padding(.top, 6)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

private struct EndedPane: View {
    @Environment(CallModel.self) private var call
    let view: MeetingView

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "phone.down.circle").font(.system(size: 40, weight: .light))
            Text(CallModel.state(of: view)).font(.title3.weight(.semibold)).multilineTextAlignment(.center)
            Button(L("Close")) { call.leave() }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// MARK: In the call

private struct LivePane: View {
    @Environment(CallModel.self) private var call
    let view: MeetingView
    @State private var since = Date()

    var body: some View {
        VStack(spacing: 0) {
            CallHeader(view: view, since: since)
            CallBanners(view: view)
            ZStack(alignment: .bottom) {
                CallStage(view: view).padding(10)
                ReactionsOverlay(reactions: view.reactions)
                    .padding(.bottom, 20)
                    .allowsHitTesting(false)
            }
            if view.captions {
                CaptionsBand(lines: view.lines)
                    .frame(maxWidth: .infinity)
                    .frame(height: 84, alignment: .bottom)
                    .clipped()
                    .padding(.horizontal, 10)
                    .padding(.bottom, 8)
                    .allowsHitTesting(false)
            }
            ControlBar(view: view)
        }
    }
}

/// What the call is, how long the person has been in it, and the way back to the app.
private struct CallHeader: View {
    @Environment(CallModel.self) private var call
    let view: MeetingView
    let since: Date

    var body: some View {
        HStack(spacing: 8) {
            Button { call.open = false } label: { Image(systemName: "chevron.down").font(.headline).frame(width: 44, height: 44) }
                .accessibilityLabel(L("Minimize"))
            VStack(spacing: 1) {
                HStack(spacing: 6) {
                    if view.recording == .on { Circle().fill(.red).frame(width: 7, height: 7).accessibilityLabel(L("This meeting is being recorded.")) }
                    Text(view.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                }
                TimelineView(.periodic(from: since, by: 1)) { context in
                    let seconds = max(0, Int(context.date.timeIntervalSince(since)))
                    Text(Duration.seconds(seconds).formatted(.time(pattern: seconds >= 3600 ? .hourMinuteSecond : .minuteSecond)))
                        .font(.caption).monospacedDigit().foregroundStyle(.secondary)
                }
            }
            .frame(maxWidth: .infinity)
            Button { call.panel = .people } label: {
                Image(systemName: "person.2").font(.headline).frame(width: 44, height: 44)
                    .overlay(alignment: .topTrailing) {
                        if view.moderator && !view.lobby.isEmpty { Circle().fill(.orange).frame(width: 10, height: 10).offset(x: -6, y: 8) }
                    }
            }
            .accessibilityLabel(L("People"))
        }
        .padding(.horizontal, 6)
    }
}

private struct CallBanners: View {
    @Environment(CallModel.self) private var call
    let view: MeetingView

    var body: some View {
        VStack(spacing: 6) {
            if view.recording == .on {
                RecordingLine(transcript: view.transcript).frame(maxWidth: .infinity).padding(.vertical, 6).background(Color.red.opacity(0.18))
            }
            if view.phase == .reconnecting {
                BannerLine(symbol: "wifi.exclamationmark", text: L("The connection is gone – you will be back in the meeting in a moment."), busy: true)
            }
            if view.elsewhere {
                BannerLine(symbol: "laptopcomputer.and.iphone", text: L("You are also in this meeting on another device."))
            }
            if view.moderator, let first = view.lobby.first {
                HStack(spacing: 10) {
                    Image(systemName: "person.badge.clock")
                    Text(view.lobby.count == 1 ? L("%@ is waiting in the lobby.", first.name) : L(count: view.lobby.count, "%@ people are waiting in the lobby."))
                        .font(.callout)
                    Spacer()
                    if view.lobby.count == 1 {
                        Button(L("Let in")) { call.engine.meetingAdmit(guest: first.id, admit: true) }.buttonStyle(.borderedProminent)
                        Button { call.engine.meetingAdmit(guest: first.id, admit: false) } label: { Image(systemName: "xmark") }
                            .buttonStyle(.bordered)
                            .accessibilityLabel(L("Decline"))
                    } else {
                        Button(L("Show")) { call.panel = .people }.buttonStyle(.borderedProminent)
                    }
                }
                .controlSize(.small)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(Color.accentColor.opacity(0.22), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .padding(.horizontal, 10)
            }
        }
        .animation(.snappy(duration: 0.2), value: view.lobby)
    }
}

private struct RecordingLine: View {
    let transcript: Bool

    var body: some View {
        HStack(spacing: 8) {
            Circle().fill(.red).frame(width: 9, height: 9)
            Text(transcript ? L("This meeting is being recorded and transcribed.") : L("This meeting is being recorded."))
                .font(.footnote.weight(.medium))
        }
        .accessibilityElement(children: .combine)
    }
}

private struct BannerLine: View {
    let symbol: String
    let text: String
    var busy = false

    var body: some View {
        HStack(spacing: 8) {
            if busy { ProgressView().controlSize(.small) } else { Image(systemName: symbol) }
            Text(text).font(.footnote)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 6)
        .background(.white.opacity(0.08), in: Capsule())
        .padding(.horizontal, 10)
    }
}

/// The people and shared screens, in the chosen layout; a shared screen always takes the stage.
private struct CallStage: View {
    @Environment(CallModel.self) private var call
    let view: MeetingView

    var body: some View {
        if let stage = view.stage {
            let sharer = view.people.first { $0.screen == stage }
            VStack(spacing: 8) {
                ZStack(alignment: .bottomLeading) {
                    RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.black)
                    VideoTile(source: .remote(stage), engine: call.engine, camera: call.camera, fit: true)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    if let sharer {
                        NameLabel(text: L("%@ is sharing the screen", sharer.name), muted: false).padding(8)
                    }
                }
                Filmstrip(view: view, people: view.people)
            }
        } else if call.layout == .speaker && view.people.count > 1 {
            let main = view.people.first { $0.identity == view.speaker } ?? view.people.first { !$0.own } ?? view.people[0]
            VStack(spacing: 8) {
                PersonTile(person: main, view: view, big: true)
                Filmstrip(view: view, people: view.people.filter { $0.identity != main.identity })
            }
        } else {
            Gallery(view: view)
        }
    }
}

/// Everyone in tiles that fill the screen however it is held; past a phone's worth they scroll.
private struct Gallery: View {
    let view: MeetingView
    private let gap: CGFloat = 8

    var body: some View {
        GeometryReader { geometry in
            let count = max(view.people.count, 1)
            let portrait = geometry.size.height >= geometry.size.width
            let columns = portrait ? (count <= 2 ? 1 : count <= 6 ? 2 : 3) : (count <= 1 ? 1 : count <= 4 ? 2 : count <= 9 ? 3 : 4)
            let shownRows = portrait ? (count <= 2 ? count : min(Int((Double(count) / Double(columns)).rounded(.up)), 4)) : min(Int((Double(count) / Double(columns)).rounded(.up)), 3)
            let width = (geometry.size.width - gap * CGFloat(columns - 1)) / CGFloat(columns)
            let height = max((geometry.size.height - gap * CGFloat(shownRows - 1)) / CGFloat(max(shownRows, 1)), 80)
            ScrollView {
                LazyVGrid(columns: Array(repeating: GridItem(.fixed(max(width, 1)), spacing: gap), count: columns), spacing: gap) {
                    ForEach(view.people, id: \.identity) { person in
                        PersonTile(person: person, view: view).frame(height: height)
                    }
                }
            }
            .scrollDisabled(Int((Double(count) / Double(columns)).rounded(.up)) <= shownRows)
            .scrollIndicators(.hidden)
        }
        .animation(.snappy(duration: 0.25), value: view.people.map(\.identity))
    }
}

private struct Filmstrip: View {
    let view: MeetingView
    let people: [MeetingPersonView]

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(people, id: \.identity) { person in
                    PersonTile(person: person, view: view).frame(width: 120, height: 150)
                }
            }
        }
        .frame(height: 150)
    }
}

private struct PersonTile: View {
    @Environment(CallModel.self) private var call
    let person: MeetingPersonView
    let view: MeetingView
    var big = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        ZStack(alignment: .bottomLeading) {
            shape.fill(Color(rgb: person.color).opacity(0.28))
            if let key = person.camera {
                VideoTile(source: person.own ? .own : .remote(key), engine: call.engine, camera: call.camera, mirrored: person.own && call.front)
                    .clipShape(shape)
            } else {
                GeometryReader { g in
                    let size = min(min(g.size.width, g.size.height) * (big ? 0.38 : 0.46), 120)
                    CallAvatar(person: person, size: size).position(x: g.size.width / 2, y: g.size.height / 2)
                }
            }
            HStack(spacing: 6) {
                NameLabel(text: person.own ? L("%@ (you)", person.name) : person.name, muted: !person.microphone)
                if person.quality == "poor" || person.quality == "lost" {
                    Image(systemName: "wifi.exclamationmark").font(.caption).padding(5).background(.black.opacity(0.55), in: Circle())
                        .accessibilityLabel(person.quality == "lost" ? L("No connection") : L("Weak connection"))
                }
            }
            .padding(8)
        }
        .overlay(shape.strokeBorder(person.speaking ? Color.green : .clear, lineWidth: 3))
        .overlay(alignment: .topTrailing) {
            if person.hand { Text("✋").font(.system(size: big ? 30 : 22)).padding(8).transition(.scale.combined(with: .opacity)) }
        }
        .animation(.easeOut(duration: 0.15), value: person.speaking)
        .animation(.snappy, value: person.hand)
        .contextMenu { ModerationMenu(person: person, view: view) }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(person.name + (person.microphone ? "" : L(", muted")) + (person.hand ? L(", hand raised") : ""))
    }
}

private struct CallAvatar: View {
    let person: MeetingPersonView
    var size: CGFloat

    var body: some View {
        if person.kind == .phone && person.image == nil {
            Circle().fill(Color(rgb: person.color).gradient).frame(width: size, height: size)
                .overlay(Image(systemName: "phone.fill").font(.system(size: size * 0.38)).foregroundStyle(.white))
        } else {
            Avatar(person: PersonView(person), size: size)
        }
    }
}

private struct NameLabel: View {
    let text: String
    let muted: Bool

    var body: some View {
        HStack(spacing: 5) {
            if muted { Image(systemName: "mic.slash.fill").foregroundStyle(.red) }
            Text(text).lineLimit(1)
        }
        .font(.caption.weight(.medium))
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(.black.opacity(0.55), in: Capsule())
    }
}

/// What a moderator may do with someone else; only shown to moderators.
private struct ModerationMenu: View {
    @Environment(CallModel.self) private var call
    let person: MeetingPersonView
    let view: MeetingView

    var body: some View {
        if view.moderator && !person.own {
            if person.microphone { Button { call.engine.meetingMute(identity: person.identity, source: "microphone") } label: { Label(L("Mute"), systemImage: "mic.slash") } }
            if person.camera != nil { Button { call.engine.meetingMute(identity: person.identity, source: "camera") } label: { Label(L("Turn off camera"), systemImage: "video.slash") } }
            if person.screen != nil { Button { call.engine.meetingMute(identity: person.identity, source: "screen") } label: { Label(L("Stop screen sharing"), systemImage: "rectangle.on.rectangle.slash") } }
            if person.hand { Button { call.engine.meetingLowerHand(identity: person.identity) } label: { Label(L("Lower hand"), systemImage: "hand.raised.slash") } }
            Divider()
            Button(role: .destructive) { call.engine.meetingRemove(identity: person.identity) } label: { Label(L("Remove from the meeting"), systemImage: "person.fill.xmark") }
        }
    }
}

private struct CaptionsBand: View {
    let lines: [CaptionView]

    var body: some View {
        if !lines.isEmpty {
            VStack(alignment: .leading, spacing: 3) {
                ForEach(Array(lines.suffix(3).enumerated()), id: \.offset) { _, line in
                    (Text(line.name + ": ").fontWeight(.semibold) + Text(line.text))
                        .opacity(line.finalText ? 1 : 0.85)
                }
            }
            .font(.callout)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.black.opacity(0.72), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .accessibilityElement(children: .combine)
        }
    }
}

private struct ReactionsOverlay: View {
    let reactions: [MeetingReactionView]

    var body: some View {
        HStack(spacing: 12) {
            ForEach(reactions.suffix(6), id: \.id) { FloatingReaction(reaction: $0) }
        }
        .frame(height: 120, alignment: .bottom)
    }
}

private struct FloatingReaction: View {
    let reaction: MeetingReactionView
    @State private var risen = false

    var body: some View {
        VStack(spacing: 2) {
            Text(reaction.emoji).font(.system(size: 38))
            Text(reaction.name).font(.caption2.weight(.semibold)).padding(.horizontal, 6).padding(.vertical, 2).background(.black.opacity(0.5), in: Capsule())
        }
        .offset(y: risen ? -60 : 0)
        .opacity(risen ? 0 : 1)
        .onAppear {
            withAnimation(UIAccessibility.isReduceMotionEnabled ? .linear(duration: 0.01).delay(3) : .easeOut(duration: 3.2)) { risen = true }
        }
    }
}

// MARK: Controls

/// The microphone, the camera, the loudspeaker, the chat, everything else, and leaving.
private struct ControlBar: View {
    @Environment(CallModel.self) private var call
    let view: MeetingView
    @State private var info = false

    var body: some View {
        @Bindable var call = call
        HStack(spacing: 0) {
            RoundButton(symbol: view.microphone ? "mic.fill" : "mic.slash.fill", on: view.microphone, label: view.microphone ? L("Mute") : L("Unmute")) { call.toggleMicrophone() }
            Spacer(minLength: 4)
            RoundButton(symbol: view.camera ? "video.fill" : "video.slash.fill", on: view.camera, label: view.camera ? L("Turn off camera") : L("Turn on camera")) { call.toggleCamera() }
            Spacer(minLength: 4)
            RoundButton(symbol: call.loudspeaker ? "speaker.wave.3.fill" : "speaker.fill", accent: call.loudspeaker, label: call.loudspeaker ? L("Earpiece") : L("Loudspeaker")) { call.toggleLoudspeaker() }
            Spacer(minLength: 4)
            RoundButton(symbol: "bubble.left.and.bubble.right", label: L("Chat")) { call.panel = .chat }
                .overlay(alignment: .topTrailing) {
                    if view.unread > 0 {
                        Text("\(min(view.unread, 99))").font(.caption2.weight(.bold)).padding(.horizontal, 5).padding(.vertical, 1).background(.red, in: Capsule()).offset(x: 4, y: -4)
                    }
                }
            Spacer(minLength: 4)
            Menu {
                Button { call.toggleHand() } label: { Label(view.hand ? L("Lower hand") : L("Raise hand"), systemImage: "hand.raised") }
                Menu {
                    ForEach(meetingReactions(), id: \.self) { emoji in
                        Button(emoji) { call.engine.meetingReact(emoji: emoji) }
                    }
                } label: { Label(L("React"), systemImage: "face.smiling") }
                Button { call.toggleCaptions() } label: { Label(view.captions ? L("Turn off captions") : L("Turn on captions"), systemImage: "captions.bubble") }
                Divider()
                if view.camera {
                    Button { call.front.toggle() } label: { Label(L("Switch camera"), systemImage: "arrow.triangle.2.circlepath.camera") }
                }
                Toggle(isOn: $call.blur) { Label(L("Blur background"), systemImage: "person.and.background.dotted") }
                Picker(selection: $call.layout) {
                    ForEach(CallLayout.allCases) { Label($0.title, systemImage: $0.symbol).tag($0) }
                } label: { Label(L("View"), systemImage: "rectangle.3.group") }
                Divider()
                Button { call.invite() } label: { Label(L("Copy guest link"), systemImage: "link") }
                if view.dialIn != nil || view.link != nil {
                    Button { info = true } label: { Label(L("Dial-in and link …"), systemImage: "phone") }
                }
                if view.moderator && view.recording != .off {
                    Button { call.engine.meetingRecord(on: view.recording != .on) } label: {
                        Label(view.recording == .on ? L("Stop recording") : L("Start recording"), systemImage: "record.circle")
                    }
                }
                if view.moderator {
                    Divider()
                    Button(role: .destructive) { call.engine.meetingEndForAll() } label: { Label(L("End for everyone"), systemImage: "xmark.circle") }
                }
            } label: {
                RoundIcon(symbol: view.hand ? "hand.raised.fill" : "ellipsis", on: true, accent: view.hand || view.captions)
            }
            .accessibilityLabel(L("More"))
            Spacer(minLength: 4)
            RoundButton(symbol: "phone.down.fill", fill: .red, label: L("Leave")) { call.leave() }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(Color(white: 0.04))
        .sheet(isPresented: $info) { CallInfo(view: view).environment(\.colorScheme, .dark) }
    }
}

private struct RoundIcon: View {
    let symbol: String
    var on = true
    var accent = false
    var fill: Color?

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: 19, weight: .semibold))
            .foregroundStyle(on ? Color.white : Color.red)
            .frame(width: 50, height: 50)
            .background(fill ?? (accent ? Color.accentColor.opacity(0.85) : (on ? Color.white.opacity(0.12) : Color.white.opacity(0.92))), in: Circle())
            .contentShape(Circle())
    }
}

private struct RoundButton: View {
    let symbol: String
    var on = true
    var accent = false
    var fill: Color?
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: action) { RoundIcon(symbol: symbol, on: on, accent: accent, fill: fill) }
            .buttonStyle(.plain)
            .accessibilityLabel(label)
    }
}

private struct CallInfo: View {
    let view: MeetingView

    var body: some View {
        NavigationStack {
            List {
                if let link = view.link {
                    Section(L("Link")) {
                        Text(link).textSelection(.enabled).lineLimit(2)
                        Button(L("Copy")) { UIPasteboard.general.string = link }
                    }
                }
                if let dialIn = view.dialIn {
                    Section(L("By phone")) {
                        ForEach(dialIn.numbers, id: \.self) { number in
                            if let url = URL(string: "tel:\(number.filter { $0.isNumber || $0 == "+" })") {
                                Link(number, destination: url).monospacedDigit()
                            } else {
                                Text(number).monospacedDigit()
                            }
                        }
                        Text(L("PIN: %@", dialIn.pin)).textSelection(.enabled).monospacedDigit()
                    }
                }
            }
            .navigationTitle(L("Dial-in and link …"))
            .navigationBarTitleDisplayMode(.inline)
        }
        .presentationDetents([.medium])
    }
}

// MARK: Panels

private struct CallChat: View {
    @Environment(CallModel.self) private var call
    @Environment(\.dismiss) private var dismiss
    let view: MeetingView
    @State private var draft = ""

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 10) {
                        if view.chat.isEmpty {
                            Text(L("Messages here are seen by everyone in the meeting while it lasts."))
                                .font(.callout).foregroundStyle(.secondary).padding(.top, 20)
                        }
                        ForEach(view.chat, id: \.id) { line in
                            VStack(alignment: line.own ? .trailing : .leading, spacing: 3) {
                                HStack(spacing: 6) {
                                    if !line.own { Text(line.name).font(.caption.weight(.semibold)) }
                                    Text(line.time).font(.caption2).foregroundStyle(.secondary)
                                }
                                Text(line.text)
                                    .textSelection(.enabled)
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 8)
                                    .background(line.own ? Color.accentColor.opacity(0.55) : Color.white.opacity(0.1), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                            }
                            .frame(maxWidth: .infinity, alignment: line.own ? .trailing : .leading)
                            .id(line.id)
                        }
                    }
                    .padding(14)
                }
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: view.chat.count) {
                    if let last = view.chat.last { withAnimation { proxy.scrollTo(last.id, anchor: .bottom) } }
                }
                .onAppear { if let last = view.chat.last { proxy.scrollTo(last.id, anchor: .bottom) } }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                HStack(alignment: .bottom, spacing: 8) {
                    TextField(L("Message to everyone"), text: $draft, axis: .vertical)
                        .lineLimit(1...5)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 9)
                        .background(Color.white.opacity(0.1), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                        .onSubmit(send)
                    Button(action: send) { Image(systemName: "arrow.up.circle.fill").font(.system(size: 32)) }
                        .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        .accessibilityLabel(L("Send"))
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(.bar)
            }
            .navigationTitle(L("Chat"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(L("Done")) { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
        .onAppear { call.engine.meetingChatOpen(open: true) }
        .onDisappear { call.engine.meetingChatOpen(open: false) }
    }

    private func send() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        call.engine.meetingChat(text: String(text.prefix(2000)))
        draft = ""
    }
}

private struct CallPeople: View {
    @Environment(CallModel.self) private var call
    @Environment(\.dismiss) private var dismiss
    let view: MeetingView

    var body: some View {
        NavigationStack {
            List {
                if view.moderator && !view.lobby.isEmpty {
                    Section(L("In the lobby")) {
                        ForEach(view.lobby, id: \.id) { guest in
                            HStack {
                                Text(guest.name)
                                Spacer()
                                Button(L("Let in")) { call.engine.meetingAdmit(guest: guest.id, admit: true) }.buttonStyle(.borderedProminent)
                                Button { call.engine.meetingAdmit(guest: guest.id, admit: false) } label: { Image(systemName: "xmark") }
                                    .buttonStyle(.bordered)
                                    .accessibilityLabel(L("Decline"))
                            }
                            .controlSize(.small)
                        }
                    }
                }
                let hands = view.people.filter(\.hand)
                if !hands.isEmpty {
                    Section(L("Hand raised")) {
                        ForEach(hands, id: \.identity) { PersonRow(person: $0, view: view) }
                    }
                }
                Section(L("In the meeting (%@)", String(view.people.count))) {
                    ForEach(view.people, id: \.identity) { PersonRow(person: $0, view: view) }
                }
                Section {
                    Button { call.invite() } label: { Label(L("Copy guest link"), systemImage: "link") }
                }
            }
            .navigationTitle(L("People"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(L("Done")) { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }
}

private struct PersonRow: View {
    let person: MeetingPersonView
    let view: MeetingView

    var body: some View {
        HStack(spacing: 10) {
            CallAvatar(person: person, size: 32)
            VStack(alignment: .leading, spacing: 1) {
                Text(person.own ? L("%@ (you)", person.name) : person.name).lineLimit(1)
                let role = [person.moderator ? L("Moderator") : nil, person.kind == .guest ? L("Guest") : nil, person.kind == .phone ? L("Phone") : nil].compactMap { $0 }
                if !role.isEmpty { Text(role.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary) }
            }
            Spacer()
            if person.hand { Text("✋") }
            if person.screen != nil { Image(systemName: "rectangle.on.rectangle").foregroundStyle(.secondary) }
            Image(systemName: person.microphone ? (person.speaking ? "waveform" : "mic") : "mic.slash")
                .foregroundStyle(person.microphone ? Color.secondary : Color.red)
            if view.moderator && !person.own {
                Menu { ModerationMenu(person: person, view: view) } label: { Image(systemName: "ellipsis").frame(width: 30, height: 30) }
                    .accessibilityLabel(L("More"))
            }
        }
        .contextMenu { ModerationMenu(person: person, view: view) }
    }
}
