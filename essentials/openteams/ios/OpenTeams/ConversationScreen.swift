import SwiftUI

/// One conversation (or the thread open in it): the title bar in SwiftUI, the messages and the
/// composer in UIKit, which keeps the keyboard and the list in step frame by frame.
struct ConversationScreen: View {
    @Environment(AppModel.self) private var model
    let thread: Bool
    @State private var members = false
    /// A meeting reaches everyone in the conversation at once, so the person confirms it first.
    @State private var meeting = false
    @State private var scheduling = false
    @State private var searching = false

    var body: some View {
        @Bindable var model = model
        let conv = thread ? model.thread : model.conversation
        Group {
            if let conv {
                MessagesView(conv: conv, thread: thread)
                    .ignoresSafeArea(.container, edges: .bottom)
                    .ignoresSafeArea(.keyboard)
            } else {
                Color(uiColor: .systemBackground)
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .toolbar {
            ToolbarItem(placement: .principal) {
                if let conv { TitleView(conv: conv, me: model.account.person?.id) { members = true } }
            }
            if !thread, let conv, model.call.view == nil, conv.canHuddle, !conv.huddle.isEmpty {
                ToolbarItem(placement: .topBarTrailing) {
                    JoinHuddle(people: conv.huddle) {
                        model.engine.openHuddle(channel: conv.channel, microphoneDevice: nil, speakerDevice: nil)
                    }
                }
            }
            if !thread, let conv {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    if model.call.view == nil && conv.canHuddle && conv.huddle.isEmpty {
                        Button { model.engine.openHuddle(channel: conv.channel, microphoneDevice: nil, speakerDevice: nil) } label: {
                            Image(systemName: "headphones")
                        }
                        .accessibilityLabel(L("Start a huddle"))
                    }
                    if model.call.view == nil {
                        Button { meeting = true } label: { Image(systemName: "video") }
                            .accessibilityLabel(L("Start meeting"))
                    }
                    Menu {
                        if model.assistant.available {
                            Button { model.engine.toggleAssistantBeside() } label: {
                                Label(L("Ask %@ about this conversation", model.assistant.name), systemImage: "sparkle")
                            }
                            Divider()
                        }
                        Button { searching = true } label: { Label(L("Search"), systemImage: "magnifyingglass") }
                        Button { scheduling = true } label: { Label(L("Schedule meeting"), systemImage: "calendar.badge.plus") }
                        Button { members = true } label: { Label(L("Members"), systemImage: "person.2") }
                        if let row = model.rows.first(where: { $0.id == conv.channel }) {
                            Button { model.engine.star(channel: row.id, starred: !row.starred) } label: {
                                Label(row.starred ? L("Unstar") : L("Star"), systemImage: "star")
                            }
                            Button { model.engine.mute(channel: row.id, muted: !row.muted) } label: {
                                Label(row.muted ? L("Unmute") : L("Mute"), systemImage: "bell.slash")
                            }
                        }
                        if !conv.direct && conv.member {
                            Divider()
                            Button(role: .destructive) { model.engine.leave(channel: conv.channel) } label: {
                                Label(L("Leave channel"), systemImage: "rectangle.portrait.and.arrow.right")
                            }
                        }
                    } label: {
                        Image(systemName: "ellipsis.circle")
                    }
                }
            }
        }
        .navigationDestination(isPresented: thread ? .constant(false) : $model.threadOpen) {
            ConversationScreen(thread: true)
        }
        .sheet(isPresented: thread ? .constant(false) : $model.assistantBeside) {
            AssistantSheet().environment(model)
        }
        .confirmationDialog(
            L("Start a meeting?"),
            isPresented: $meeting,
            titleVisibility: .visible
        ) {
            Button(L("Start meeting")) { model.engine.startMeeting() }
        } message: {
            Text(L("Everyone in this conversation gets a link to join."))
        }
        .sheet(isPresented: $searching) {
            SearchSheet(inTab: false, initialChannel: conv?.channel).environment(model)
        }
        .sheet(isPresented: $scheduling) {
            if let conv { ScheduleMeeting(conv: conv).environment(model) }
        }
        .sheet(isPresented: $members) {
            if let conv { MembersSheet(conv: conv).environment(model) }
        }
        .onReceive(NotificationCenter.default.publisher(for: .tourMembers)) { _ in if !thread { members.toggle() } }
        .sheet(item: Binding(get: { thread ? nil : conv?.form }, set: { if $0 == nil, let open = conv?.form { model.engine.closeForm(form: open.id) } })) { form in
            SlackFormSheet(form: form).environment(model)
        }
    }
}

/// A huddle going on: a green "Join" in the title bar. Not a Button: the bar redraws a button as
/// its bare symbol, without the word and the colour, so it would look like starting one.
private struct JoinHuddle: View {
    let people: [PersonView]
    let join: () -> Void

    var body: some View {
        Label(L("Join"), systemImage: "headphones")
            .labelStyle(.titleAndIcon)
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 14)
            .frame(minHeight: 44)
            // A deep green: white words on the system's bright green fall under 4.5:1.
            .background(Color(red: 0.04, green: 0.47, blue: 0.22), in: Capsule())
            .contentShape(Capsule())
            .onTapGesture(perform: join)
            .accessibilityElement(children: .ignore)
            .accessibilityAddTraits(.isButton)
            .accessibilityLabel(L("Join the huddle with %@", people.map(\.name).formatted(.list(type: .and))))
            .accessibilityAction(.default, join)
    }
}

/// The title beside the back button, lead-aligned for every kind so a short and a long name
/// start in the same place. A thread names the conversation it belongs to.
private struct TitleView: View {
    let conv: ConversationView
    let me: String?
    let tap: () -> Void

    private var thread: Bool { conv.thread != nil }

    var body: some View {
        Button(action: tap) {
            HStack(spacing: 8) {
                if !thread, let person = other {
                    Avatar(person: person, size: 28)
                        .overlay(alignment: .bottomTrailing) { Presence(online: person.online, size: 10) }
                }
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 4) {
                        if thread { Text(L("Thread")) } else { conv.headingText }
                        if !thread, let person = other { StatusEmoji(person: person) }
                    }
                    .font(.headline)
                    .lineLimit(1)
                    subtitle
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(.plain)
        .accessibilityHint(L("Shows the members"))
    }

    /// The other person of a direct message.
    private var other: PersonView? {
        guard conv.kind == .direct else { return nil }
        return conv.people.first { $0.id != me } ?? conv.people.first
    }

    private var subtitle: Text {
        if thread { return Text(verbatim: conv.topic) }
        if let person = other { return Text(person.online ? L("Active") : L("Away")) }
        return Text(L(count: Int(conv.members), "%@ members"))
    }
}

struct MessagesView: UIViewControllerRepresentable {
    @Environment(AppModel.self) private var model
    let conv: ConversationView
    let thread: Bool

    func makeUIViewController(context: Context) -> MessagesController {
        let controller = MessagesController(model: model, thread: thread)
        controller.apply(conv)
        return controller
    }

    func updateUIViewController(_ controller: MessagesController, context: Context) {
        controller.apply(conv)
    }
}

struct MembersSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let conv: ConversationView

    var body: some View {
        let me = model.account.person?.id
        NavigationStack {
            List {
                Text(conv.heading).font(.headline).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                if !conv.topic.isEmpty {
                    Section(L("Topic")) { Text(conv.topic) }
                }
                if conv.canAddPeople {
                    Section {
                        NavigationLink { AddPeopleView(conv: conv) } label: {
                            Label(L("Add people"), systemImage: "person.badge.plus")
                        }
                    }
                }
                Section(L(count: Int(conv.members), "%@ members")) {
                    ForEach(conv.people, id: \.id) { person in
                        let admin = conv.admins.contains(person.id)
                        let manage = conv.canManageMembers && person.id != me
                        HStack(spacing: 12) {
                            Avatar(person: person, size: 32)
                            Text(person.name)
                            StatusEmoji(person: person)
                            Spacer()
                            if admin { Text(L("Admin")).font(.caption).foregroundStyle(.secondary) }
                            Circle().fill(person.online ? Color.green : Color.secondary.opacity(0.4)).frame(width: 8, height: 8)
                        }
                        .swipeActions {
                            if manage {
                                if conv.canRemoveMembers {
                                    Button(L("Remove"), role: .destructive) { remove(person) }
                                }
                                Button(admin ? L("Remove admin") : L("Make admin")) { setAdmin(person, !admin) }
                                    .tint(.gray)
                            }
                        }
                        .contextMenu {
                            if manage {
                                Button { setAdmin(person, !admin) } label: {
                                    Label(admin ? L("Remove admin") : L("Make admin"), systemImage: admin ? "person.badge.minus" : "person.badge.shield.checkmark")
                                }
                                if conv.canRemoveMembers {
                                    Button(role: .destructive) { remove(person) } label: {
                                        Label(L("Remove from channel"), systemImage: "person.crop.circle.badge.xmark")
                                    }
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle(L("Members"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(L("Done")) { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }

    private func setAdmin(_ person: PersonView, _ admin: Bool) {
        Haptics.pick()
        model.engine.setAdmin(channel: conv.channel, person: person.id, admin: admin)
    }

    private func remove(_ person: PersonView) {
        model.engine.removeMember(channel: conv.channel, person: person.id)
    }
}

/// Adds colleagues to a channel, from its members.
struct AddPeopleView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let conv: ConversationView
    @State private var chosen: [PersonView] = []

    var body: some View {
        PeoplePicker(chosen: $chosen, excluded: Set(conv.people.map(\.id)))
            .navigationTitle(L("Add people"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(L("Add")) {
                        Haptics.pick()
                        model.engine.addMembers(channel: conv.channel, people: chosen.map(\.id))
                        dismiss()
                    }
                    .disabled(chosen.isEmpty)
                }
            }
    }
}
