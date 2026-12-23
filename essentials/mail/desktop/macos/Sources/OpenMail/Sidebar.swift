import SwiftUI

/// The inbox, unread and starred mail, then the sent, drafts, archive, spam and trash folders of
/// the workspace in front, or of all together, as Finder lists Recents; then each workspace shown
/// with its mail accounts, each account's inbox a row whose other folders fold out beneath it.
struct Sidebar: View {
    @Environment(AppModel.self) private var model
    /// The workspaces folded away, and the accounts whose folders are shown.
    @AppStorage("sidebar.folded") private var foldedText = ""
    @State private var open: Set<String> = []

    var body: some View {
        @Bindable var model = model
        List(selection: $model.place) {
            Section {
                Label(model.mailboxes.inboxTitle, systemImage: model.workspace == nil ? "tray.2" : "tray").badge(Int(model.mailboxes.inboxUnread)).tag(Place.allInboxes)
                Label(L("Unread"), systemImage: "envelope.badge").badge(Int(model.mailboxes.inboxUnread)).tag(Place.allUnread)
                Label(L("Starred"), systemImage: "star").tag(Place.allFlagged)
                ForEach(model.mailboxes.joined, id: \.role) { joined in
                    Label(joined.title, systemImage: joined.role.symbol).badge(Int(joined.count)).tag(Place.allOf(role: joined.role))
                }
            }
            ForEach(model.mailboxes.sections, id: \.workspace) { section in
                Section(isExpanded: expanded(section.workspace)) {
                    switch section.state {
                    case .unavailable:
                        note(L("Mail is not set up in this workspace."))
                    case .failed where section.accounts.isEmpty:
                        note(L("Could not load the mailboxes."))
                    case .loading where section.accounts.isEmpty:
                        ProgressView().controlSize(.small).frame(maxWidth: .infinity)
                    default:
                        ForEach(section.accounts, id: \.id) { account in
                            rows(account)
                        }
                    }
                } header: {
                    Text(section.name)
                }
            }
        }
        .listStyle(.sidebar)
        .onAppear {
            // An account that is the only one opens with its folders shown.
            let accounts = model.mailboxes.sections.flatMap(\.accounts)
            if open.isEmpty, accounts.count == 1, let only = accounts.first { open = [key(only)] }
        }
    }

    @ViewBuilder
    private func rows(_ account: MailAccountView) -> some View {
        let others = account.folders.filter { $0.role != .inbox }
        let shown = open.contains(key(account))
        if let inbox = account.folders.first(where: { $0.role == .inbox }) {
            Label {
                HStack(spacing: 4) {
                    Text(account.name).lineLimit(1)
                    Spacer(minLength: 4)
                    if !others.isEmpty {
                        Button {
                            if shown { open.remove(key(account)) } else { open.insert(key(account)) }
                        } label: {
                            Image(systemName: "chevron.right")
                                .font(.caption2.weight(.semibold))
                                .rotationEffect(.degrees(shown ? 90 : 0))
                                .frame(width: 16, height: 16)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(.secondary)
                        .accessibilityLabel(shown ? L("Hide folders") : L("Show folders"))
                    }
                }
            } icon: {
                Image(systemName: account.shared ? "person.2" : "tray")
            }
            .badge(Int(inbox.unseen))
            .help(account.address)
            .tag(Place.folder(workspace: inbox.workspace, folder: inbox.id))
        }
        if shown {
            ForEach(others, id: \.id) { folder in
                Label(folder.name, systemImage: folder.role.symbol)
                    .lineLimit(1)
                    .badge(Int(folder.unseen))
                    .padding(.leading, 18)
                    .tag(Place.folder(workspace: folder.workspace, folder: folder.id))
            }
        }
    }

    private func key(_ account: MailAccountView) -> String { "\(account.workspace)/\(account.id)" }

    private func note(_ text: String) -> some View {
        Text(text).font(.callout).foregroundStyle(.secondary)
    }

    private func expanded(_ workspace: String) -> Binding<Bool> {
        Binding(
            get: { !foldedText.split(separator: "\n").contains(Substring(workspace)) },
            set: { show in
                var folded = Set(foldedText.split(separator: "\n").map(String.init))
                if show { folded.remove(workspace) } else { folded.insert(workspace) }
                foldedText = folded.sorted().joined(separator: "\n")
            }
        )
    }
}

/// You at the foot of the sidebar, as in Teams and Calendar, with the workspace in front. Its menu
/// switches between the workspaces, adds one, and holds the settings and signing out.
struct AccountButton: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openSettings) private var openSettings
    @State private var signingOut = false
    @State private var leaving: WorkspaceView?

    var body: some View {
        let workspaces = model.workspaces
        let elsewhere = model.unreadElsewhere
        Menu {
            if workspaces.count > 1 {
                Picker(L("Workspaces"), selection: Binding(
                    get: { model.workspace?.id },
                    set: { model.engine.selectWorkspace(id: $0) }
                )) {
                    ForEach(workspaces, id: \.id) { w in
                        Text(w.unread > 0 && w.id != model.workspace?.id ? "\(w.name)   \(w.unread)" : w.name).tag(Optional(w.id))
                    }
                    Divider()
                    Text(L("All workspaces")).tag(String?.none)
                }
                .pickerStyle(.inline)
            }
            if !model.demo {
                Button(L("Add workspace")) { model.addWorkspace() }
            }
            Section(model.account.email) {
                Button(L("Settings")) { openSettings() }
                if !model.demo {
                    if workspaces.count > 1, let current = model.workspace {
                        Button(L("Sign out of %@", current.name)) { leaving = current }
                    }
                    Button(L("Sign out")) { signingOut = true }
                }
            }
        } label: {
            HStack(spacing: 9) {
                Circle()
                    .fill(Self.color(of: model.account.email).gradient)
                    .frame(width: 28, height: 28)
                    .overlay(Text(Self.initials(of: model.account.name)).font(.system(size: 11, weight: .semibold)).foregroundStyle(.white))
                VStack(alignment: .leading, spacing: 1) {
                    Text(model.account.name).fontWeight(.semibold).lineLimit(1)
                    Text(line).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 4)
                if elsewhere > 0 {
                    Text(elsewhere > 99 ? "99+" : "\(elsewhere)")
                        .font(.caption.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(.white)
                        .padding(.horizontal, 5)
                        .frame(minWidth: 17, minHeight: 17)
                        .background(.tint, in: Capsule())
                        .help(L("New in your other workspaces"))
                }
                Image(systemName: "chevron.up.chevron.down")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
            }
            .padding(.horizontal, 8)
            .frame(maxWidth: .infinity, minHeight: 44)
            .contentShape(Rectangle())
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
        .help(model.account.email)
        .accessibilityLabel(L("You and your workspaces"))
        .accessibilityValue("\(model.account.name), \(line)")
        .confirmationDialog(L("Sign out of OpenBase.one on this device?"), isPresented: $signingOut, titleVisibility: .visible) {
            Button(L("Sign out"), role: .destructive) { model.engine.signOut() }
        }
        .leavingWorkspace($leaving, model)
    }

    /// Below the name: the workspace in front, or that all are; with a single one, the address.
    private var line: String {
        model.workspaces.count > 1 ? model.workspace?.name ?? L("All workspaces") : model.account.email
    }

    private static let colors: [Color] = [
        Color(red: 0.12, green: 0.44, blue: 0.92), Color(red: 0.49, green: 0.23, blue: 0.93),
        Color(red: 0.18, green: 0.55, blue: 0.34), Color(red: 0.82, green: 0.33, blue: 0.13),
        Color(red: 0.0, green: 0.52, blue: 0.56), Color(red: 0.75, green: 0.18, blue: 0.42),
    ]

    /// The same colour for the same person on every start.
    static func color(of id: String) -> Color {
        colors[Int(id.unicodeScalars.reduce(UInt32(0)) { $0 &* 31 &+ $1.value } % UInt32(colors.count))]
    }

    static func initials(of name: String) -> String {
        let words = name.split(whereSeparator: \.isWhitespace).filter { $0.first?.isLetter == true }
        let letters = words.prefix(2).compactMap(\.first).map { String($0).uppercased() }.joined()
        return letters.isEmpty ? "?" : letters
    }
}
