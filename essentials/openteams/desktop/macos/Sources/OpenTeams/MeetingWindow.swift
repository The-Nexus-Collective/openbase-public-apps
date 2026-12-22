import AppKit
import SwiftUI

/// The meeting's window: before going in, while waiting to be let in, in the meeting, and after.
struct MeetingRoot: View {
    @Environment(MeetingModel.self) private var meet
    @Environment(AppModel.self) private var model

    var body: some View {
        ZStack(alignment: .bottom) {
            Color(white: 0.08).ignoresSafeArea()
            if let view = meet.view {
                switch view.phase {
                case .prejoin: PrejoinPane(view: view)
                case .joining, .connecting: WaitingPane(view: view, title: L("You will be in the meeting in a moment …"), detail: nil)
                case .asking: WaitingPane(view: view, title: L("Someone will let you in shortly …"), detail: L("The meeting is checking whether you may join."))
                case .waiting: WaitingPane(view: view, title: L("You are in the lobby"), detail: L("As soon as someone in the meeting lets you in, you are in."))
                case .declined: DeclinedPane(view: view)
                case .live, .reconnecting: LivePane(view: view)
                case .ended: EndedPane(view: view)
                }
            }
            if let notice = model.notice {
                NoticeToast(text: notice)
                    .padding(.bottom, 96)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .foregroundStyle(.white)
        .environment(\.colorScheme, .dark)
        .frame(minWidth: meetingWindowMinimum.width, minHeight: meetingWindowMinimum.height)
    }
}

/// The smallest meeting window: the control bar, without the meeting's name, still fits.
let meetingWindowMinimum = NSSize(width: 720, height: 440)

// MARK: Before and after

struct PrejoinPane: View {
    @Environment(MeetingModel.self) private var meet
    let view: MeetingView

    var body: some View {
        @Bindable var meet = meet
        HStack(alignment: .center, spacing: 36) {
            ZStack {
                RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color(white: 0.16))
                if meet.cameraOn && meet.cameraLive {
                    VideoTile(source: .own, engine: meet.engine, camera: meet.camera, mirrored: true)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                } else {
                    VStack(spacing: 10) {
                        Image(systemName: meet.cameraOn ? "video" : "video.slash").font(.system(size: 34, weight: .light))
                        Text(meet.cameraOn ? L("The camera is starting …") : L("Your camera is off")).foregroundStyle(.secondary)
                    }
                    // Centred in the room above the buttons laid over the bottom.
                    .padding(.bottom, 54)
                }
            }
            .aspectRatio(16 / 9, contentMode: .fit)
            // Wide enough that its buttons stay clear of the camera's state.
            .frame(minWidth: 320, maxWidth: 560)
            .overlay(alignment: .bottom) {
                HStack(spacing: 12) {
                    RoundButton(symbol: meet.microphone ? "mic.fill" : "mic.slash.fill", on: meet.microphone, help: L("Microphone")) { meet.microphone.toggle() }
                    RoundButton(symbol: meet.cameraOn ? "video.fill" : "video.slash.fill", on: meet.cameraOn, help: L("Camera")) { meet.cameraOn.toggle() }
                    RoundButton(symbol: "person.and.background.dotted", on: meet.blur, help: L("Blur background")) { meet.blur.toggle() }
                }
                .padding(.bottom, 14)
            }
            VStack(alignment: .leading, spacing: 18) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(view.title).font(.system(size: 26, weight: .semibold)).lineLimit(2)
                    Text(view.workspace).foregroundStyle(.secondary)
                }
                Form {
                    Picker(L("Microphone"), selection: $meet.microphoneDevice) {
                        Text(L("As set in the system")).tag(String?.none)
                        ForEach(meet.choices(meet.microphones, chosen: meet.microphoneDevice), id: \.id) { Text($0.name).tag(Optional($0.id)) }
                    }
                    Picker(L("Speaker"), selection: $meet.speakerDevice) {
                        Text(L("As set in the system")).tag(String?.none)
                        ForEach(meet.choices(meet.speakers, chosen: meet.speakerDevice), id: \.id) { Text($0.name).tag(Optional($0.id)) }
                    }
                    Picker(L("Camera"), selection: $meet.cameraDevice) {
                        Text(L("As set in the system")).tag(String?.none)
                        ForEach(meet.cameras) { Text($0.name).tag(Optional($0.id)) }
                    }
                }
                .formStyle(.columns)
                .frame(maxWidth: 360)
                if view.recording == .on { RecordingLine(transcript: view.transcript) }
                HStack(spacing: 10) {
                    Button { meet.join() } label: { Text(L("Join now")).frame(minWidth: 150) }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.large)
                        .keyboardShortcut(.defaultAction)
                    Button(L("Cancel")) { meet.leave() }
                        .controlSize(.large)
                        .keyboardShortcut(.cancelAction)
                }
            }
            .frame(minWidth: 260, maxWidth: 360, alignment: .leading)
        }
        .padding(40)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onAppear { meet.loadDevices() }
    }
}

struct WaitingPane: View {
    @Environment(MeetingModel.self) private var meet
    let view: MeetingView
    let title: String
    let detail: String?

    var body: some View {
        VStack(spacing: 14) {
            ProgressView().controlSize(.large)
            Text(title).font(.title2.weight(.semibold))
            if let detail { Text(detail).foregroundStyle(.secondary).multilineTextAlignment(.center) }
            Text(view.title).font(.callout).foregroundStyle(.tertiary)
            Button(L("Cancel")) { meet.leave() }.padding(.top, 8).keyboardShortcut(.cancelAction)
        }
        .padding(40)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

struct DeclinedPane: View {
    @Environment(MeetingModel.self) private var meet
    let view: MeetingView

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "hand.raised.slash").font(.system(size: 38, weight: .light))
            Text(L("You were not let in")).font(.title2.weight(.semibold))
            Text(L("Ask again, or contact someone in the meeting.")).foregroundStyle(.secondary)
            HStack {
                Button(L("Ask again")) { meet.engine.askMeetingAgain() }.buttonStyle(.borderedProminent)
                Button(L("Close")) { meet.leave() }.keyboardShortcut(.cancelAction)
            }
            .controlSize(.large)
            .padding(.top, 6)
        }
        .padding(40)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

struct EndedPane: View {
    @Environment(MeetingModel.self) private var meet
    let view: MeetingView

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "phone.down.circle").font(.system(size: 40, weight: .light))
            Text(view.ended ?? L("The meeting has ended.")).font(.title2.weight(.semibold)).multilineTextAlignment(.center)
            Button(L("Close")) { meet.leave() }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
                .keyboardShortcut(.defaultAction)
        }
        .padding(40)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// MARK: In the meeting

struct LivePane: View {
    @Environment(MeetingModel.self) private var meet
    let view: MeetingView
    @State private var since = Date()

    var body: some View {
        @Bindable var meet = meet
        return VStack(spacing: 0) {
            MeetingBanners(view: view)
            HStack(spacing: 0) {
                // Captions have a band of their own below the videos: over them they hid the
                // names of the filmstrip and the bottom row of the gallery.
                VStack(spacing: 0) {
                    ZStack(alignment: .bottom) {
                        MeetingStage(view: view)
                            .padding(12)
                        ReactionsOverlay(reactions: view.reactions)
                            .padding(.bottom, 20)
                            .allowsHitTesting(false)
                    }
                    if view.captions {
                        CaptionsOverlay(lines: view.lines)
                            .frame(maxWidth: .infinity)
                            .frame(height: 96, alignment: .bottom)
                            .clipped()
                            .padding(.horizontal, 12)
                            .padding(.bottom, 12)
                            .allowsHitTesting(false)
                    }
                }
                if let panel = meet.panel {
                    Divider()
                    Group {
                        switch panel {
                        case .chat: ChatPanel(view: view)
                        case .people: PeoplePanel(view: view)
                        }
                    }
                    .frame(width: 320)
                    .background(Color(white: 0.11))
                    .transition(.move(edge: .trailing))
                }
            }
            ControlBar(view: view)
        }
        .padding(.top, 28)
        .overlay(alignment: .top) { MeetingTitle(title: view.title, recording: view.recording == .on, since: since) }
        .sheet(isPresented: $meet.choosingScreen) { ScreenChooser() }
    }
}

/// Which meeting this window is, in its title bar: the name, whether it is recorded, and how long
/// the person has been in it.
struct MeetingTitle: View {
    let title: String
    let recording: Bool
    let since: Date

    var body: some View {
        HStack(spacing: 6) {
            if recording { Circle().fill(.red).frame(width: 7, height: 7).accessibilityLabel(L("This meeting is being recorded.")) }
            Text(title).fontWeight(.semibold).lineLimit(1)
            TimelineView(.periodic(from: since, by: 1)) { context in
                let seconds = max(0, Int(context.date.timeIntervalSince(since)))
                Text(Duration.seconds(seconds).formatted(.time(pattern: seconds >= 3600 ? .hourMinuteSecond : .minuteSecond)))
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
            }
        }
        .font(.system(size: 12))
        .frame(height: 28)
        .padding(.horizontal, 90)
        .allowsHitTesting(false)
    }
}

struct MeetingBanners: View {
    @Environment(MeetingModel.self) private var meet
    let view: MeetingView

    var body: some View {
        VStack(spacing: 6) {
            if view.recording == .on { RecordingLine(transcript: view.transcript).frame(maxWidth: .infinity).padding(.vertical, 6).background(Color.red.opacity(0.18)) }
            if view.phase == .reconnecting {
                BannerLine(symbol: "wifi.exclamationmark", text: L("The connection is gone – you will be back in the meeting in a moment."), busy: true)
            }
            if view.elsewhere {
                BannerLine(symbol: "laptopcomputer.and.iphone", text: L("You are also in this meeting on another device."))
            }
            if view.moderator, let first = view.lobby.first, meet.panel != .people {
                HStack(spacing: 10) {
                    Image(systemName: "person.badge.clock")
                    Text(view.lobby.count == 1 ? L("%@ is waiting in the lobby.", first.name) : L(count: view.lobby.count, "%@ people are waiting in the lobby."))
                    Spacer()
                    if view.lobby.count == 1 {
                        Button(L("Let in")) { meet.engine.meetingAdmit(guest: first.id, admit: true) }.buttonStyle(.borderedProminent)
                        Button(L("Decline")) { meet.engine.meetingAdmit(guest: first.id, admit: false) }
                    } else {
                        Button(L("Show")) { meet.toggle(.people) }.buttonStyle(.borderedProminent)
                    }
                }
                .controlSize(.small)
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(Color.accentColor.opacity(0.22), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .padding(.horizontal, 12)
            }
        }
        .animation(.snappy(duration: 0.2), value: view.lobby)
    }
}

struct RecordingLine: View {
    let transcript: Bool

    var body: some View {
        HStack(spacing: 8) {
            Circle().fill(.red).frame(width: 9, height: 9)
            Text(transcript ? L("This meeting is being recorded and transcribed.") : L("This meeting is being recorded."))
                .font(.callout.weight(.medium))
        }
        .accessibilityElement(children: .combine)
    }
}

struct BannerLine: View {
    let symbol: String
    let text: String
    var busy = false

    var body: some View {
        HStack(spacing: 8) {
            if busy { ProgressView().controlSize(.small) } else { Image(systemName: symbol) }
            Text(text).font(.callout)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 6)
        .background(.white.opacity(0.08), in: Capsule())
    }
}

/// The people and shared screens, in the chosen layout; a shared screen always takes the stage.
struct MeetingStage: View {
    @Environment(MeetingModel.self) private var meet
    let view: MeetingView

    var body: some View {
        if let stage = view.stage {
            let sharer = view.people.first { $0.screen == stage }
            VStack(spacing: 10) {
                ZStack(alignment: .bottomLeading) {
                    RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color.black)
                    VideoTile(source: .remote(stage), engine: meet.engine, camera: meet.camera, fit: true)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    if let sharer {
                        NameLabel(text: sharer.own ? L("You are sharing your screen") : L("%@ is sharing the screen", sharer.name), muted: false, hand: false)
                            .padding(10)
                    }
                }
                Filmstrip(view: view, people: view.people)
            }
        } else if meet.layout == .speaker && view.people.count > 1 {
            let main = view.people.first { $0.identity == view.speaker } ?? view.people.first { !$0.own } ?? view.people[0]
            VStack(spacing: 10) {
                PersonTile(person: main, moderator: view.moderator, big: true)
                Filmstrip(view: view, people: view.people.filter { $0.identity != main.identity })
            }
        } else {
            Gallery(view: view)
        }
    }
}

struct Gallery: View {
    let view: MeetingView
    private static let most = 25

    var body: some View {
        GeometryReader { geometry in
            let shown = Array(view.people.prefix(Self.most))
            let count = max(shown.count, 1)
            let columns = count <= 1 ? 1 : count <= 4 ? 2 : count <= 9 ? 3 : count <= 16 ? 4 : 5
            let rows = Int((Double(count) / Double(columns)).rounded(.up))
            let gap: CGFloat = 10
            let width = min(
                (geometry.size.width - gap * CGFloat(columns - 1)) / CGFloat(columns),
                ((geometry.size.height - gap * CGFloat(rows - 1)) / CGFloat(rows)) * 16 / 9)
            let height = width * 9 / 16
            VStack(spacing: gap) {
                ForEach(0..<rows, id: \.self) { row in
                    HStack(spacing: gap) {
                        ForEach(shown[(row * columns)..<min(shown.count, (row + 1) * columns)], id: \.identity) { person in
                            PersonTile(person: person, moderator: view.moderator)
                                .frame(width: max(width, 1), height: max(height, 1))
                        }
                    }
                }
            }
            .frame(width: geometry.size.width, height: geometry.size.height)
            .overlay(alignment: .bottomTrailing) {
                if view.people.count > Self.most {
                    Text(L("+%@ more", String(view.people.count - Self.most))).font(.callout.weight(.semibold)).padding(8).background(.black.opacity(0.5), in: Capsule())
                }
            }
        }
        .animation(.snappy(duration: 0.25), value: view.people.map(\.identity))
    }
}

struct Filmstrip: View {
    let view: MeetingView
    let people: [MeetingPersonView]

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(people, id: \.identity) { person in
                    PersonTile(person: person, moderator: view.moderator).frame(width: 190, height: 107)
                }
            }
        }
        .frame(height: 107)
    }
}

struct PersonTile: View {
    @Environment(MeetingModel.self) private var meet
    let person: MeetingPersonView
    /// Only this of the meeting, so a change elsewhere in it does not draw every tile again.
    let moderator: Bool
    var big = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
        ZStack(alignment: .bottomLeading) {
            shape.fill(Color(rgb: person.color).opacity(0.28))
            if let key = person.camera {
                VideoTile(source: person.own ? .own : .remote(key), engine: meet.engine, camera: meet.camera, mirrored: person.own)
                    .clipShape(shape)
            } else {
                GeometryReader { g in
                    let size = min(g.size.width, g.size.height) * (big ? 0.34 : 0.42)
                    MeetingAvatar(person: person, size: size).position(x: g.size.width / 2, y: g.size.height / 2)
                }
            }
            HStack(spacing: 6) {
                NameLabel(text: person.own ? L("%@ (you)", person.name) : person.name, muted: !person.microphone, hand: person.hand)
                if person.quality == "poor" || person.quality == "lost" {
                    Image(systemName: "wifi.exclamationmark").font(.caption).padding(5).background(.black.opacity(0.55), in: Circle())
                        .help(person.quality == "lost" ? L("No connection") : L("Weak connection"))
                }
            }
            .padding(8)
        }
        .overlay(shape.strokeBorder(person.speaking ? Color.green : .clear, lineWidth: 3))
        .overlay(alignment: .topTrailing) {
            if person.hand {
                Text("✋").font(.system(size: big ? 30 : 20)).padding(8).transition(.scale.combined(with: .opacity))
            }
        }
        .animation(.easeOut(duration: 0.15), value: person.speaking)
        .animation(.snappy, value: person.hand)
        .contextMenu { ModerationMenu(person: person, moderator: moderator) }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(person.name + (person.microphone ? "" : L(", muted")) + (person.hand ? L(", hand raised") : ""))
    }
}

struct MeetingAvatar: View {
    let person: MeetingPersonView
    var size: CGFloat

    var body: some View {
        let photo = person.image.flatMap(Previews.image)
        Circle()
            .fill(Color(rgb: person.color).gradient)
            .frame(width: size, height: size)
            .overlay {
                if let photo {
                    Image(nsImage: photo).resizable().scaledToFill().frame(width: size, height: size).clipShape(Circle())
                } else if person.kind == .phone {
                    Image(systemName: "phone.fill").font(.system(size: size * 0.38)).foregroundStyle(.white)
                } else {
                    Text(person.initials).font(.system(size: size * 0.38, weight: .semibold)).foregroundStyle(.white)
                }
            }
    }
}

struct NameLabel: View {
    let text: String
    let muted: Bool
    let hand: Bool

    var body: some View {
        HStack(spacing: 5) {
            if muted { Image(systemName: "mic.slash.fill").foregroundStyle(.red) }
            Text(text).lineLimit(1)
        }
        .font(.system(size: 12, weight: .medium))
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(.black.opacity(0.55), in: Capsule())
    }
}

/// What a moderator may do with someone else; only shown to moderators.
struct ModerationMenu: View {
    @Environment(MeetingModel.self) private var meet
    let person: MeetingPersonView
    let moderator: Bool

    var body: some View {
        if moderator && !person.own {
            if person.microphone { Button(L("Mute")) { meet.engine.meetingMute(identity: person.identity, source: "microphone") } }
            if person.camera != nil { Button(L("Turn off camera")) { meet.engine.meetingMute(identity: person.identity, source: "camera") } }
            if person.screen != nil { Button(L("Stop screen sharing")) { meet.engine.meetingMute(identity: person.identity, source: "screen") } }
            if person.hand { Button(L("Lower hand")) { meet.engine.meetingLowerHand(identity: person.identity) } }
            Divider()
            Button(L("Remove from the meeting"), role: .destructive) { meet.engine.meetingRemove(identity: person.identity) }
        }
    }
}

struct CaptionsOverlay: View {
    let lines: [CaptionView]

    var body: some View {
        if !lines.isEmpty { box }
    }

    private var box: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(lines.suffix(3).enumerated()), id: \.offset) { _, line in
                (Text(line.name + ": ").fontWeight(.semibold) + Text(line.text))
                    .opacity(line.finalText ? 1 : 0.85)
            }
        }
        .font(.system(size: 17))
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .frame(maxWidth: 760, alignment: .leading)
        .background(.black.opacity(0.72), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

struct ReactionsOverlay: View {
    let reactions: [MeetingReactionView]

    var body: some View {
        HStack(spacing: 14) {
            ForEach(reactions.suffix(8), id: \.id) { reaction in
                FloatingReaction(reaction: reaction)
            }
        }
        .frame(height: 120, alignment: .bottom)
    }
}

struct FloatingReaction: View {
    let reaction: MeetingReactionView
    @State private var risen = false

    var body: some View {
        VStack(spacing: 2) {
            Text(reaction.emoji).font(.system(size: 40))
            Text(reaction.name).font(.caption2.weight(.semibold)).padding(.horizontal, 6).padding(.vertical, 2).background(.black.opacity(0.5), in: Capsule())
        }
        .offset(y: risen ? -60 : 0)
        .opacity(risen ? 0.0 : 1)
        .onAppear {
            withAnimation(Motion.reduced ? .linear(duration: 0.01).delay(3) : .easeOut(duration: 3.2)) { risen = true }
        }
    }
}

// MARK: Controls

struct ControlBar: View {
    @Environment(MeetingModel.self) private var meet
    let view: MeetingView
    @State private var reacting = false
    @State private var info = false

    var body: some View {
        // A narrow window drops the meeting's name, so the buttons and Leave stay in the window.
        ViewThatFits(in: .horizontal) {
            bar(named: true)
            bar(named: false)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(Color(white: 0.06))
    }

    private func bar(named: Bool) -> some View {
        @Bindable var meet = meet
        return HStack(spacing: 10) {
            if named {
                VStack(alignment: .leading, spacing: 2) {
                    Text(view.title).font(.callout.weight(.semibold)).lineLimit(1)
                    HStack(spacing: 5) {
                        if view.recording == .on { Circle().fill(.red).frame(width: 7, height: 7) }
                        Text(L("%@ in the meeting", String(view.people.count))).font(.caption).foregroundStyle(.secondary)
                    }
                }
                .frame(width: 190, alignment: .leading)
            }
            Spacer(minLength: 8)
            HStack(spacing: 0) {
                RoundButton(symbol: view.microphone ? "mic.fill" : "mic.slash.fill", on: view.microphone, help: L("Microphone (⇧⌘M)")) { meet.toggleMicrophone() }
                DeviceMenu {
                    Picker(L("Microphone"), selection: $meet.microphoneDevice) {
                        Text(L("As set in the system")).tag(String?.none)
                        ForEach(meet.choices(meet.microphones, chosen: meet.microphoneDevice), id: \.id) { Text($0.name).tag(Optional($0.id)) }
                    }
                    Picker(L("Speaker"), selection: $meet.speakerDevice) {
                        Text(L("As set in the system")).tag(String?.none)
                        ForEach(meet.choices(meet.speakers, chosen: meet.speakerDevice), id: \.id) { Text($0.name).tag(Optional($0.id)) }
                    }
                }
            }
            .background(.white.opacity(0.06), in: Capsule())
            HStack(spacing: 0) {
                RoundButton(symbol: view.camera ? "video.fill" : "video.slash.fill", on: view.camera, help: L("Camera (⇧⌘O)")) { meet.toggleCamera() }
                DeviceMenu {
                    Picker(L("Camera"), selection: $meet.cameraDevice) {
                        Text(L("As set in the system")).tag(String?.none)
                        ForEach(meet.cameras) { Text($0.name).tag(Optional($0.id)) }
                    }
                    Toggle(L("Blur background"), isOn: $meet.blur)
                }
            }
            .background(.white.opacity(0.06), in: Capsule())
            RoundButton(icon: MonitorUpIcon(), accent: view.screen, help: view.screen ? L("Stop sharing (⇧⌘E)") : L("Share screen (⇧⌘E)")) { meet.toggleScreen() }
            RoundButton(symbol: "hand.raised.fill", on: true, accent: view.hand, help: view.hand ? L("Lower hand (⇧⌘K)") : L("Raise hand (⇧⌘K)")) { meet.toggleHand() }
            RoundButton(symbol: "face.smiling", on: true, help: L("React")) { reacting.toggle() }
                .popover(isPresented: $reacting, arrowEdge: .top) {
                    HStack(spacing: 4) {
                        ForEach(meetingReactions(), id: \.self) { emoji in
                            Button { meet.engine.meetingReact(emoji: emoji); reacting = false } label: { Text(emoji).font(.system(size: 26)).frame(width: 40, height: 40) }
                                .buttonStyle(.plain)
                        }
                    }
                    .padding(8)
                }
            RoundButton(symbol: "captions.bubble", on: true, accent: view.captions, help: view.captions ? L("Turn off captions (⇧⌘A)") : L("Turn on captions (⇧⌘A)")) { meet.toggleCaptions() }
            Spacer(minLength: 8)
            HStack(spacing: 6) {
                RoundButton(symbol: view.huddle ? "bubble.left" : "bubble.left.and.bubble.right", on: true, accent: meet.panel == .chat, help: view.huddle ? L("Thread") : L("Chat")) { meet.chat() }
                    .overlay(alignment: .topTrailing) {
                        if view.unread > 0 && meet.panel != .chat && !view.huddle {
                            Text("\(min(view.unread, 99))").font(.caption2.weight(.bold)).padding(.horizontal, 5).padding(.vertical, 1).background(.red, in: Capsule()).offset(x: 4, y: -4)
                        }
                    }
                RoundButton(symbol: "person.2", on: true, accent: meet.panel == .people, help: L("People (⇧⌘P)")) { meet.toggle(.people) }
                    .overlay(alignment: .topTrailing) {
                        if view.moderator && !view.lobby.isEmpty {
                            Circle().fill(.orange).frame(width: 10, height: 10).offset(x: 2, y: -2)
                        }
                    }
                Menu {
                    Picker(L("View"), selection: $meet.layout) {
                        ForEach(MeetingLayout.allCases) { Label($0.title, systemImage: $0.symbol).tag($0) }
                    }
                    .pickerStyle(.inline)
                    Divider()
                    Button(L("Copy guest link")) { meet.invite() }
                    if view.dialIn != nil || view.link != nil { Button(L("Dial-in and link …")) { info = true } }
                    if view.moderator && view.recording != .off {
                        Divider()
                        Button(view.recording == .on ? L("Stop recording") : L("Start recording")) { meet.engine.meetingRecord(on: view.recording != .on) }
                    }
                    Divider()
                    Button(L("Mini window")) { meet.showMini() }
                } label: {
                    // Drawn in the label like a RoundButton: a borderless menu ignores the label's frame and sets the dots off the circle.
                    Image(systemName: "ellipsis")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(.white)
                        .frame(width: 40, height: 40)
                        .background(.white.opacity(0.1), in: Circle())
                        .contentShape(Circle())
                }
                .menuStyle(.button)
                .buttonStyle(.plain)
                .menuIndicator(.hidden)
                .fixedSize()
                .popover(isPresented: $info, arrowEdge: .top) { MeetingInfo(view: view) }
                LeaveButton(moderator: view.moderator)
            }
            .frame(width: named ? 250 : nil, alignment: .trailing)
        }
    }
}

struct LeaveButton: View {
    @Environment(MeetingModel.self) private var meet
    let moderator: Bool

    // Drawn by hand: a macOS Menu ignores the red tint, so the moderator's split button came out gray.
    var body: some View {
        HStack(spacing: 0) {
            Button { meet.leave() } label: {
                Label(L("Leave"), systemImage: "phone.down.fill")
                    .font(.callout.weight(.semibold))
                    .padding(.leading, 14)
                    .padding(.trailing, moderator ? 8 : 14)
                    .frame(height: 40)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(L("Leave (⇧⌘H)"))
            if moderator {
                Rectangle().fill(.white.opacity(0.35)).frame(width: 1, height: 18)
                Menu {
                    Button(L("End for everyone"), role: .destructive) { meet.engine.meetingEndForAll() }
                } label: {
                    Image(systemName: "chevron.up")
                        .font(.system(size: 10, weight: .bold))
                        .frame(width: 28, height: 40)
                        .contentShape(Rectangle())
                }
                .menuStyle(.button)
                .buttonStyle(.plain)
                .menuIndicator(.hidden)
                .fixedSize()
            }
        }
        .foregroundStyle(.white)
        .background(Color.red, in: Capsule())
    }
}

struct RoundButton<Icon: View>: View {
    let icon: Icon
    var on = true
    var accent = false
    let help: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            icon
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(on ? Color.white : Color.red)
                .frame(width: 40, height: 40)
                .background(accent ? Color.accentColor.opacity(0.85) : (on ? Color.white.opacity(0.1) : Color.white.opacity(0.92)), in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .help(help)
        .accessibilityLabel(help)
    }
}

extension RoundButton where Icon == Image {
    init(symbol: String, on: Bool = true, accent: Bool = false, help: String, action: @escaping () -> Void) {
        self.init(icon: Image(systemName: symbol), on: on, accent: accent, help: help, action: action)
    }
}

struct DeviceMenu<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        // Shares a capsule with its round button, so the two read as one split control.
        Menu(content: content) {
            Image(systemName: "chevron.up")
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(.white.opacity(0.8))
                .frame(width: 24, height: 40)
                .contentShape(Rectangle())
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
        .fixedSize()
        .help(L("Devices"))
    }
}

struct MeetingInfo: View {
    let view: MeetingView

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let link = view.link {
                Text(L("Link")).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                HStack {
                    Text(link).textSelection(.enabled).lineLimit(1).truncationMode(.middle)
                    Button(L("Copy")) {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(link, forType: .string)
                    }
                }
            }
            if let dialIn = view.dialIn {
                Text(L("By phone")).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                ForEach(dialIn.numbers, id: \.self) { Text($0).textSelection(.enabled).monospacedDigit() }
                Text(L("PIN: %@", dialIn.pin)).textSelection(.enabled).monospacedDigit()
            }
        }
        .padding(16)
        .frame(width: 320, alignment: .leading)
    }
}

// MARK: Panels

struct ChatPanel: View {
    @Environment(MeetingModel.self) private var meet
    let view: MeetingView
    @State private var draft = ""
    @FocusState private var focused: Bool

    var body: some View {
        VStack(spacing: 0) {
            PanelHeader(title: L("Chat")) { meet.toggle(.chat) }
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
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 7)
                                    .background(line.own ? Color.accentColor.opacity(0.55) : Color.white.opacity(0.09), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                            }
                            .frame(maxWidth: .infinity, alignment: line.own ? .trailing : .leading)
                            .id(line.id)
                        }
                    }
                    .padding(12)
                }
                .onChange(of: view.chat.count) {
                    if let last = view.chat.last { withAnimation { proxy.scrollTo(last.id, anchor: .bottom) } }
                }
                .onAppear { if let last = view.chat.last { proxy.scrollTo(last.id, anchor: .bottom) } }
            }
            Divider()
            HStack(alignment: .bottom, spacing: 8) {
                TextField(L("Message to everyone"), text: $draft, axis: .vertical)
                    .textFieldStyle(.plain)
                    .lineLimit(1...5)
                    .focused($focused)
                    .onSubmit(send)
                Button(action: send) { Image(systemName: "paperplane.fill") }
                    .buttonStyle(.borderless)
                    .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(12)
        }
        .onAppear {
            meet.engine.meetingChatOpen(open: true)
            focused = true
        }
        .onDisappear { meet.engine.meetingChatOpen(open: false) }
    }

    private func send() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        meet.engine.meetingChat(text: String(text.prefix(2000)))
        draft = ""
    }
}

struct PeoplePanel: View {
    @Environment(MeetingModel.self) private var meet
    let view: MeetingView

    var body: some View {
        VStack(spacing: 0) {
            PanelHeader(title: L("People")) { meet.toggle(.people) }
            List {
                if view.moderator && !view.lobby.isEmpty {
                    Section(L("In the lobby")) {
                        ForEach(view.lobby, id: \.id) { guest in
                            HStack {
                                Text(guest.name)
                                Spacer()
                                Button(L("Let in")) { meet.engine.meetingAdmit(guest: guest.id, admit: true) }.buttonStyle(.borderedProminent)
                                Button { meet.engine.meetingAdmit(guest: guest.id, admit: false) } label: { Image(systemName: "xmark") }
                                    .help(L("Decline"))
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
            }
            .listStyle(.sidebar)
            .scrollContentBackground(.hidden)
            Divider()
            Button { meet.invite() } label: { Label(L("Copy guest link"), systemImage: "link") }
                .buttonStyle(.borderless)
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

struct PersonRow: View {
    let person: MeetingPersonView
    let view: MeetingView

    var body: some View {
        HStack(spacing: 10) {
            MeetingAvatar(person: person, size: 28)
            VStack(alignment: .leading, spacing: 1) {
                Text(person.own ? L("%@ (you)", person.name) : person.name).lineLimit(1)
                let role = [person.moderator ? L("Moderator") : nil, person.kind == .guest ? L("Guest") : nil, person.kind == .phone ? L("Phone") : nil].compactMap { $0 }
                if !role.isEmpty { Text(role.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary) }
            }
            Spacer()
            if person.hand { Text("✋") }
            if person.screen != nil { MonitorUpIcon(size: 14).foregroundStyle(.secondary) }
            Image(systemName: person.microphone ? (person.speaking ? "waveform" : "mic") : "mic.slash")
                .foregroundStyle(person.microphone ? Color.secondary : Color.red)
            if view.moderator && !person.own {
                Menu { ModerationMenu(person: person, moderator: view.moderator) } label: { Image(systemName: "ellipsis") }
                    .menuStyle(.borderlessButton)
                    .menuIndicator(.hidden)
                    .fixedSize()
            }
        }
        .contextMenu { ModerationMenu(person: person, moderator: view.moderator) }
    }
}

struct PanelHeader: View {
    let title: String
    let close: () -> Void

    var body: some View {
        HStack {
            Text(title).font(.headline)
            Spacer()
            Button(action: close) { Image(systemName: "xmark") }.buttonStyle(.borderless).help(L("Close"))
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
    }
}

// MARK: Mini window

/// Above every window while the meeting's own is out of sight: who speaks, mute, camera, screen, leave.
struct MiniMeeting: View {
    @Environment(MeetingModel.self) private var meet

    var body: some View {
        ZStack(alignment: .bottom) {
            Color(white: 0.08)
            if let view = meet.view {
                let person = view.people.first { $0.identity == view.speaker } ?? view.people.first { !$0.own } ?? view.people.first
                if let stage = view.stage {
                    VideoTile(source: .remote(stage), engine: meet.engine, camera: meet.camera, fit: true)
                } else if let person {
                    PersonTile(person: person, moderator: view.moderator)
                }
                HStack(spacing: 8) {
                    RoundButton(symbol: view.microphone ? "mic.fill" : "mic.slash.fill", on: view.microphone, help: L("Microphone")) { meet.toggleMicrophone() }
                    RoundButton(symbol: view.camera ? "video.fill" : "video.slash.fill", on: view.camera, help: L("Camera")) { meet.toggleCamera() }
                    RoundButton(icon: MonitorUpIcon(), accent: view.screen, help: view.screen ? L("Stop screen sharing") : L("Share screen")) { meet.toggleScreen() }
                    RoundButton(symbol: "arrow.up.left.and.arrow.down.right", on: true, help: L("Back to the meeting")) { meet.front() }
                    RoundButton(symbol: "phone.down.fill", on: true, accent: false, help: L("Leave")) { meet.leave() }
                        .background(Color.red, in: Circle())
                }
                .padding(10)
                .scaleEffect(0.85)
            }
        }
        .environment(\.colorScheme, .dark)
        .foregroundStyle(.white)
        .onTapGesture(count: 2) { meet.front() }
    }
}
