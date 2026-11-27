import SwiftUI

/// One conversation (or the thread open in it): the title bar in SwiftUI, the messages and the
/// composer in UIKit, which keeps the keyboard and the list in step frame by frame.
struct ConversationScreen: View {
    @Environment(AppModel.self) private var model
    let thread: Bool
    @State private var members = false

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
                if let conv { TitleView(conv: conv, parent: thread ? model.conversation : nil, me: model.account.person?.id) { members = true } }
            }
            if !thread, let conv {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    if conv.canHuddle {
                        Button { model.engine.openHuddle(channel: conv.channel, microphoneDevice: nil, speakerDevice: nil) } label: {
                            if conv.huddle.isEmpty {
                                Image(systemName: "headphones")
                            } else {
                                Label(L("Join"), systemImage: "headphones").labelStyle(.titleAndIcon).foregroundStyle(.green)
                            }
                        }
                        .accessibilityLabel(conv.huddle.isEmpty ? L("Start a huddle") : L("Join the huddle with %@", conv.huddle.map(\.name).formatted(.list(type: .and))))
                    }
                    Button { model.engine.startMeeting() } label: { Image(systemName: "video") }
                        .accessibilityLabel(L("Start meeting"))
                    Menu {
                        if model.assistant.available {
                            Button { model.engine.toggleAssistantBeside() } label: {
                                Label(L("Ask %@ about this conversation", model.assistant.name), systemImage: "sparkle")
                            }
                            Divider()
                        }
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
        .sheet(isPresented: $members) {
            if let conv { MembersSheet(conv: conv).environment(model) }
        }
        .sheet(item: Binding(get: { thread ? nil : conv?.form }, set: { if $0 == nil, let open = conv?.form { model.engine.closeForm(form: open.id) } })) { form in
            SlackFormSheet(form: form).environment(model)
        }
    }
}

/// The title beside the back button, lead-aligned for every kind so a short and a long name
/// start in the same place. A thread names the conversation it belongs to.
private struct TitleView: View {
    let conv: ConversationView
    /// The conversation a thread belongs to; nil outside a thread.
    let parent: ConversationView?
    let me: String?
    let tap: () -> Void

    private var thread: Bool { parent != nil }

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
        if let parent { return parent.headingText }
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
        NavigationStack {
            List {
                if !conv.topic.isEmpty {
                    Section(L("Topic")) { Text(conv.topic) }
                }
                Section(L(count: Int(conv.members), "%@ members")) {
                    ForEach(conv.people, id: \.id) { person in
                        HStack(spacing: 12) {
                            Avatar(person: person, size: 32)
                            Text(person.name)
                            StatusEmoji(person: person)
                            Spacer()
                            Circle().fill(person.online ? Color.green : Color.secondary.opacity(0.4)).frame(width: 8, height: 8)
                        }
                    }
                }
            }
            .navigationTitle(conv.heading)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(L("Done")) { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }
}
