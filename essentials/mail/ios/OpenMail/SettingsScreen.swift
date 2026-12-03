import SwiftUI

/// The person's OpenMail settings, as on the web: how long a sent mail can be taken back, how
/// the list and the reader look, and per workspace the signature, recognising bookings and the
/// mailboxes they can use.
struct SettingsScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let settings = model.settings
        NavigationStack {
            Form {
                Section {
                    Picker(L("Undo send"), selection: preference(\.undoSeconds)) {
                        Text(L("Off")).tag(UInt32(0))
                        ForEach([UInt32(5), 10, 20, 30], id: \.self) { seconds in
                            Text(L("%@ seconds", "\(seconds)")).tag(seconds)
                        }
                    }
                } footer: {
                    Text(L("How long you can take a mail back after sending it."))
                }
                Section {
                    Picker(L("List density"), selection: preference(\.density)) {
                        Text(L("Default")).tag(Density.comfortable)
                        Text(L("Compact")).tag(Density.compact)
                    }
                    if UIDevice.current.userInterfaceIdiom == .pad {
                        Picker(L("Reading layout"), selection: preference(\.readingPane)) {
                            Text(L("Split view")).tag(ReadingPane.split)
                            Text(L("Full-width list")).tag(ReadingPane.list)
                        }
                    }
                } footer: {
                    if UIDevice.current.userInterfaceIdiom == .pad {
                        Text(L("Read conversations right beside the list, or open each conversation across the full width."))
                    }
                }
                ForEach(settings.workspaces, id: \.workspace) { workspace in
                    WorkspaceSettings(workspace: workspace, accounts: accounts(of: workspace.workspace))
                }
            }
            .navigationTitle(L("Settings"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button(L("Done")) { dismiss() } }
            }
        }
    }

    private func accounts(of workspace: String) -> [MailAccountView] {
        model.mailboxes.sections.first { $0.workspace == workspace }?.accounts ?? []
    }

    /// Undo, density and the layout change together, the same in every workspace.
    private func preference<T>(_ key: WritableKeyPath<SettingsView, T>) -> Binding<T> {
        Binding(get: { model.settings[keyPath: key] }, set: { value in
            var next = model.settings
            next[keyPath: key] = value
            model.engine.setPreferences(undoSeconds: next.undoSeconds, density: next.density, readingPane: next.readingPane)
        })
    }
}

private struct WorkspaceSettings: View {
    @Environment(AppModel.self) private var model
    let workspace: WorkspaceSettingsView
    let accounts: [MailAccountView]
    @State private var signature = ""
    /// The signature as the engine last had it; text that differs is the person's own edit.
    @State private var known = ""
    @State private var saving: Task<Void, Never>?

    var body: some View {
        Section {
            VStack(alignment: .leading, spacing: 4) {
                Text(L("Signature")).font(.subheadline.weight(.medium))
                TextEditor(text: $signature)
                    .frame(minHeight: 80)
                    .accessibilityLabel(L("Signature"))
            }
            Toggle(L("Recognise bookings with AI"), isOn: Binding(get: { workspace.detectBookings }, set: { on in
                model.engine.setWorkspaceSettings(workspace: workspace.workspace, signature: signature, detectBookings: on)
            }))
            ForEach(accounts, id: \.id) { account in
                LabeledContent {
                    if !account.canSend { Text(L("read only")).foregroundStyle(.secondary) }
                } label: {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(account.shared ? account.name : L("Your mailbox"))
                        Text(account.address).font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
        } header: {
            Text(workspace.name)
        } footer: {
            Text(L("The signature is added below every new mail you write. Flights, trains, hotels, rental cars, tables and tickets from confirmations show as a card above the mail."))
        }
        .onAppear {
            signature = workspace.signature
            known = workspace.signature
        }
        .onChange(of: workspace.signature) { _, saved in
            if signature == known { signature = saved }
            known = saved
        }
        .onChange(of: signature) { _, text in
            guard text != workspace.signature else { return }
            saving?.cancel()
            saving = Task { @MainActor in
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled else { return }
                saving = nil
                model.engine.setWorkspaceSettings(workspace: workspace.workspace, signature: text, detectBookings: workspace.detectBookings)
            }
        }
        .onDisappear {
            guard let pending = saving else { return }
            pending.cancel()
            saving = nil
            if signature != workspace.signature {
                model.engine.setWorkspaceSettings(workspace: workspace.workspace, signature: signature, detectBookings: workspace.detectBookings)
            }
        }
    }
}

/// Where in Drive something of the open mail is saved: the person's own files and their folders.
struct DriveFolderPicker: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        NavigationStack {
            Group {
                if let drive = model.drive {
                    List {
                        if drive.loading {
                            ProgressView().frame(maxWidth: .infinity)
                        } else if let error = drive.error {
                            Text(error).foregroundStyle(.secondary)
                        } else if drive.folders.isEmpty {
                            Text(L("No folders here")).foregroundStyle(.secondary)
                        }
                        ForEach(drive.folders, id: \.id) { folder in
                            Button { model.engine.browseDrive(folder: folder.id) } label: {
                                Label(folder.name, systemImage: "folder")
                            }
                            .foregroundStyle(.primary)
                        }
                    }
                    .navigationTitle(drive.path.last?.name ?? L("My files"))
                    .toolbar {
                        if drive.folder != nil {
                            ToolbarItem(placement: .topBarLeading) {
                                Button {
                                    model.engine.browseDrive(folder: drive.path.dropLast().last?.id)
                                } label: {
                                    Label(L("Back"), systemImage: "chevron.backward")
                                }
                            }
                        }
                        ToolbarItem(placement: .bottomBar) {
                            Button(L("Save here")) {
                                if let item = model.driveItem { model.engine.saveToDrive(item: item, folder: drive.folder) }
                            }
                            .buttonStyle(.borderedProminent)
                            .disabled(drive.loading || !drive.writable || model.driveItem == nil)
                        }
                    }
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(L("Cancel")) { model.engine.closeDrive() } }
            }
        }
        .presentationDetents([.medium, .large])
    }
}
