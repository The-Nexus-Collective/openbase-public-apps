import SwiftUI

/// The inbox, unread and starred mail, then the sent, drafts, archive, spam and trash folders of
/// the workspace in front, then its mail accounts and their folders; or the same of all workspaces
/// together. The menu at the top switches between the workspaces and adds one.
struct MailboxesScreen: View {
    @Environment(AppModel.self) private var model
    @State private var signingOut = false
    @State private var leaving: WorkspaceView?
    @State private var settings = false

    var body: some View {
        @Bindable var model = model
        List(selection: $model.place) {
            Section {
                row(model.mailboxes.inboxTitle, model.workspace == nil ? "tray.2" : "tray", count: model.mailboxes.inboxUnread).tag(Place.allInboxes)
                row(L("Unread"), "envelope.badge", count: model.mailboxes.inboxUnread).tag(Place.allUnread)
                row(L("Starred"), "star", count: 0).tag(Place.allFlagged)
                ForEach(model.mailboxes.joined, id: \.role) { joined in
                    row(joined.title, joined.role.symbol, count: joined.count).tag(Place.allOf(role: joined.role))
                }
            }
            ForEach(model.mailboxes.sections, id: \.workspace) { section in
                Section {
                    switch section.state {
                    case .unavailable:
                        Text(L("Mail is not set up in this workspace.")).font(.footnote).foregroundStyle(.secondary)
                    case .failed where section.accounts.isEmpty:
                        Text(L("Could not load the mailboxes.")).font(.footnote).foregroundStyle(.secondary)
                    case .loading where section.accounts.isEmpty:
                        ProgressView().frame(maxWidth: .infinity)
                    default:
                        ForEach(section.accounts, id: \.id) { account in
                            AccountRows(account: account)
                        }
                    }
                } header: {
                    Text(section.name)
                }
            }
        }
        .listStyle(.sidebar)
        .navigationTitle(L("Mailboxes"))
        .refreshable { model.engine.wake() }
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Menu {
                    WorkspacePicker()
                    if !model.demo {
                        Button { model.addWorkspace() } label: { Label(L("Add workspace"), systemImage: "plus") }
                    }
                    Section(model.account.email) {
                        Button { settings = true } label: { Label(L("Settings"), systemImage: "gearshape") }
                        if !model.demo, model.workspaces.count > 1, let current = model.workspace {
                            Button(L("Sign out of %@", current.name), role: .destructive) { leaving = current }
                        }
                        Button(model.demo ? L("Reset demo") : L("Sign out"), role: .destructive) { signingOut = true }
                    }
                } label: {
                    Image(systemName: "person.crop.circle")
                        .overlay(alignment: .topTrailing) {
                            if model.unreadElsewhere > 0 { Circle().fill(.red).frame(width: 8, height: 8).offset(x: 2, y: -2) }
                        }
                }
                .accessibilityLabel(L("You and your workspaces"))
                .accessibilityValue(model.unreadElsewhere > 0 ? L("New in your other workspaces") : "")
            }
        }
        .confirmationDialog(model.demo ? L("Reset sample mail and settings?") : L("Sign out of OpenBase.one on this device?"), isPresented: $signingOut, titleVisibility: .visible) {
            Button(model.demo ? L("Reset demo") : L("Sign out"), role: .destructive) {
                if model.demo {
                    model.notice = nil
                    model.engine.restartDemo()
                } else {
                    model.engine.signOut()
                }
            }
        }
        .leavingWorkspace($leaving, model)
        .sheet(isPresented: $settings) { SettingsScreen().environment(model) }
    }

    private func row(_ title: String, _ symbol: String, count: UInt32) -> some View {
        Label {
            HStack {
                Text(title)
                Spacer()
                if count > 0 { Text("\(count)").foregroundStyle(.secondary).monospacedDigit() }
            }
        } icon: {
            Image(systemName: symbol)
        }
    }
}

/// The workspaces to switch between, then the mail of all together. Nothing with a single one.
struct WorkspacePicker: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if model.workspaces.count > 1 {
            Picker(L("Workspaces"), selection: Binding(
                get: { model.workspace?.id },
                set: { model.engine.selectWorkspace(id: $0) }
            )) {
                ForEach(model.workspaces, id: \.id) { w in
                    Text(w.unread > 0 && w.id != model.workspace?.id ? "\(w.name)   \(w.unread)" : w.name).tag(Optional(w.id))
                }
                Text(L("All workspaces")).tag(String?.none)
            }
            .pickerStyle(.inline)
        }
    }
}

/// One mail account: its inbox right away, named with its address, its other folders folded in
/// behind the chevron on the same row.
private struct AccountRows: View {
    let account: MailAccountView
    @State private var expanded = false

    var body: some View {
        let others = account.folders.filter { $0.role != .inbox }
        if let inbox = account.folders.first(where: { $0.role == .inbox }) {
            Label {
                HStack {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(account.name).lineLimit(1)
                        Text(account.address).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Spacer()
                    count(inbox.unseen)
                    if !others.isEmpty {
                        Button { withAnimation { expanded.toggle() } } label: {
                            Image(systemName: "chevron.right")
                                .font(.footnote.weight(.semibold))
                                .rotationEffect(.degrees(expanded ? 90 : 0))
                                .frame(width: 32, height: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.borderless)
                        .tint(.secondary)
                        .accessibilityLabel(expanded ? L("Hide folders") : L("Show folders"))
                    }
                }
            } icon: {
                Image(systemName: account.shared ? "person.2" : "tray")
            }
            .tag(Place.folder(workspace: inbox.workspace, folder: inbox.id))
        }
        if expanded {
            ForEach(others, id: \.id) { folder in
                Label {
                    HStack {
                        Text(folder.name).lineLimit(1)
                        Spacer()
                        count(folder.unseen)
                    }
                } icon: {
                    Image(systemName: folder.role.symbol)
                }
                .padding(.leading, 24)
                .tag(Place.folder(workspace: folder.workspace, folder: folder.id))
            }
        }
    }

    @ViewBuilder
    private func count(_ unseen: UInt32) -> some View {
        if unseen > 0 { Text("\(unseen)").foregroundStyle(.secondary).monospacedDigit() }
    }
}
