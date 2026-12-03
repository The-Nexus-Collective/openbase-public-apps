import SwiftUI

/// The lists that join every workspace first, then each workspace with its mail accounts and
/// their folders.
struct MailboxesScreen: View {
    @Environment(AppModel.self) private var model
    @State private var signingOut = false
    @State private var settings = false

    var body: some View {
        @Bindable var model = model
        List(selection: $model.place) {
            Section {
                row(L("All inboxes"), "tray.2", count: model.mailboxes.inboxUnread).tag(Place.allInboxes)
                row(L("Unread"), "envelope.badge", count: 0).tag(Place.allUnread)
                row(L("Flagged"), "flag", count: 0).tag(Place.allFlagged)
            }
            ForEach(model.mailboxes.sections, id: \.workspace) { section in
                Section {
                    switch section.state {
                    case .unavailable:
                        Text(L("OpenMail is not set up in this workspace.")).font(.footnote).foregroundStyle(.secondary)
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
                    Text(model.account.email)
                    Button { settings = true } label: { Label(L("Settings"), systemImage: "gearshape") }
                    Button(L("Sign out"), role: .destructive) { signingOut = true }
                } label: {
                    Image(systemName: "person.crop.circle")
                }
                .accessibilityLabel(L("Account"))
            }
        }
        .confirmationDialog(L("Sign out of OpenBase.one on this device?"), isPresented: $signingOut, titleVisibility: .visible) {
            Button(L("Sign out"), role: .destructive) { model.engine.signOut() }
        }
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

/// One mail account: its inbox right away, its other folders folded in.
private struct AccountRows: View {
    let account: MailAccountView
    @State private var expanded = false

    var body: some View {
        if let inbox = account.folders.first(where: { $0.role == .inbox }) {
            folderRow(inbox, title: account.name, symbol: account.shared ? "person.2" : "tray")
        }
        DisclosureGroup(isExpanded: $expanded) {
            ForEach(account.folders.filter { $0.role != .inbox }, id: \.id) { folder in
                folderRow(folder, title: folder.name, symbol: folder.role.symbol)
            }
        } label: {
            Text(account.address).font(.footnote).foregroundStyle(.secondary)
        }
    }

    private func folderRow(_ folder: FolderView, title: String, symbol: String) -> some View {
        Label {
            HStack {
                Text(title).lineLimit(1)
                Spacer()
                if folder.unseen > 0 { Text("\(folder.unseen)").foregroundStyle(.secondary).monospacedDigit() }
            }
        } icon: {
            Image(systemName: symbol)
        }
        .tag(Place.folder(workspace: folder.workspace, folder: folder.id))
    }
}

extension FolderRole {
    var symbol: String {
        switch self {
        case .inbox: "tray"
        case .drafts: "doc"
        case .sent: "paperplane"
        case .archive: "archivebox"
        case .junk: "xmark.bin"
        case .trash: "trash"
        case .other: "folder"
        }
    }
}
