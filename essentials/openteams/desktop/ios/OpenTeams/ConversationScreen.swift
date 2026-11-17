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
                if let conv { TitleView(conv: conv, thread: thread, me: model.account.person?.id) { members = true } }
            }
            if !thread, let conv {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button { model.engine.startMeeting() } label: { Image(systemName: "video") }
                        .accessibilityLabel("Besprechung starten")
                    Menu {
                        Button { members = true } label: { Label("Mitglieder", systemImage: "person.2") }
                        if let row = model.rows.first(where: { $0.id == conv.channel }) {
                            Button { model.engine.star(channel: row.id, starred: !row.starred) } label: {
                                Label(row.starred ? "Markierung entfernen" : "Markieren", systemImage: "star")
                            }
                            Button { model.engine.mute(channel: row.id, muted: !row.muted) } label: {
                                Label(row.muted ? "Stummschaltung aufheben" : "Stummschalten", systemImage: "bell.slash")
                            }
                        }
                        if !conv.direct && conv.member {
                            Divider()
                            Button(role: .destructive) { model.engine.leave(channel: conv.channel) } label: {
                                Label("Kanal verlassen", systemImage: "rectangle.portrait.and.arrow.right")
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
        .sheet(isPresented: $members) {
            if let conv { MembersSheet(conv: conv).environment(model) }
        }
    }
}

private struct TitleView: View {
    let conv: ConversationView
    let thread: Bool
    let me: String?
    let tap: () -> Void

    var body: some View {
        Button(action: tap) {
            HStack(spacing: 8) {
                if !thread, let person = other {
                    Avatar(person: person, size: 28)
                        .overlay(alignment: .bottomTrailing) { Presence(online: person.online, size: 10) }
                }
                VStack(alignment: other != nil && !thread ? .leading : .center, spacing: 0) {
                    Text(thread ? "Thread" : conv.heading)
                        .font(.headline)
                        .lineLimit(1)
                    Text(subtitle)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: 230)
        }
        .buttonStyle(.plain)
        .accessibilityHint("Zeigt die Mitglieder")
    }

    /// The other person of a direct message.
    private var other: PersonView? {
        guard conv.kind == .direct else { return nil }
        return conv.people.first { $0.id != me } ?? conv.people.first
    }

    private var subtitle: String {
        if thread { return conv.heading }
        if let person = other { return person.online ? "Aktiv" : "Abwesend" }
        return conv.members == 1 ? "1 Mitglied" : "\(conv.members) Mitglieder"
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
                    Section("Thema") { Text(conv.topic) }
                }
                Section(conv.members == 1 ? "1 Mitglied" : "\(conv.members) Mitglieder") {
                    ForEach(conv.people, id: \.id) { person in
                        HStack(spacing: 12) {
                            Avatar(person: person, size: 32)
                            Text(person.name)
                            Spacer()
                            Circle().fill(person.online ? Color.green : Color.secondary.opacity(0.4)).frame(width: 8, height: 8)
                        }
                    }
                }
            }
            .navigationTitle(conv.heading)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Fertig") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }
}
