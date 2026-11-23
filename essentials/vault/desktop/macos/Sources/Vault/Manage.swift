import SwiftUI

private let symbols: [String: String] = [
    "lock": "lock", "briefcase": "briefcase", "building": "building.2", "code": "chevron.left.forwardslash.chevron.right",
    "globe": "globe", "home": "house", "mail": "envelope", "monitor": "desktopcomputer", "plane": "airplane", "star": "star",
    "chart": "chart.bar", "folder": "folder", "gift": "gift", "ship": "ferry", "map": "map",
]

private let tints: [String: Color] = [
    "gray": .gray, "red": .red, "orange": .orange, "amber": .yellow, "green": .green, "teal": .teal,
    "blue": .blue, "indigo": .indigo, "violet": .purple, "pink": .pink,
]

struct VaultPicture: View {
    let color: String
    let icon: String
    var size: CGFloat = 40

    var body: some View {
        RoundedRectangle(cornerRadius: size / 4, style: .continuous)
            .fill((tints[color] ?? .blue).gradient)
            .frame(width: size, height: size)
            .overlay(Image(systemName: symbols[icon] ?? "lock").font(.system(size: size * 0.45, weight: .semibold)).foregroundStyle(.white))
    }
}

struct PicturePicker: View {
    @Binding var color: String
    @Binding var icon: String

    var body: some View {
        Picker("Colour", selection: $color) {
            ForEach(vaultColors(), id: \.self) { c in
                Label(c.capitalized, systemImage: "circle.fill").foregroundStyle(tints[c] ?? .blue).tag(c)
            }
        }
        Picker("Picture", selection: $icon) {
            ForEach(vaultIcons(), id: \.self) { i in
                Label(i.capitalized, systemImage: symbols[i] ?? "lock").tag(i)
            }
        }
    }
}

struct NewVaultSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var color = vaultColors().randomElement() ?? "blue"
    @State private var icon = vaultIcons().randomElement() ?? "lock"

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 12) {
                VaultPicture(color: color, icon: icon)
                Text("New Vault").font(.title2.weight(.bold))
            }
            Text("Vault encrypts the name and picture on this Mac. You can share the vault with people in your workspace afterwards.")
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            Form {
                TextField("Name", text: $name)
                PicturePicker(color: $color, icon: $icon)
            }
            .formStyle(.grouped)
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }
                    .keyboardShortcut(.cancelAction)
                Button("Create Vault") {
                    model.engine.createVault(name: name, color: color, icon: icon)
                    dismiss()
                }
                .keyboardShortcut(.defaultAction)
                .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(24)
        .frame(width: 440)
    }
}

struct VaultSettingsSheet: View {
    @Environment(AppModel.self) private var model
    let view: ManageView
    @State private var name = ""
    @State private var color = ""
    @State private var icon = ""
    @State private var removing: MemberRow?

    private var settled: Bool { view.rotation == .settled }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                VaultPicture(color: view.picture.color, icon: view.picture.icon)
                VStack(alignment: .leading, spacing: 2) {
                    Text(view.name).font(.title2.weight(.bold)).lineLimit(1)
                    Text(view.shared ? "\(view.members.count) of 20 people" : "Personal vault, never shared")
                        .foregroundStyle(.secondary)
                }
                Spacer()
                if view.busy { ProgressView().controlSize(.small) }
            }
            .padding(20)
            Divider()
            Form {
                if let problem = view.problem {
                    Section { Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(.red) }
                }
                RotationSection(view: view)
                if view.owner && settled {
                    Section("Name and picture") {
                        TextField("Name", text: $name)
                        PicturePicker(color: $color, icon: $icon)
                        HStack {
                            Spacer()
                            Button("Save") { model.engine.relabelVault(name: name, color: color, icon: icon) }
                                .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty
                                    || (name == view.name && color == view.picture.color && icon == view.picture.icon))
                        }
                    }
                }
                if view.shared {
                    Section("People") {
                        ForEach(view.members, id: \.id) { member in
                            HStack {
                                Image(systemName: "person.crop.circle").foregroundStyle(.secondary)
                                Text(member.me ? "\(member.name) (you)" : member.name).lineLimit(1)
                                Spacer()
                                if view.owner && member.role != .owner {
                                    Picker("Access", selection: Binding(
                                        get: { member.role },
                                        set: { model.engine.changeMemberRole(person: member.id, role: $0) }
                                    )) {
                                        Text("Can view").tag(MemberRole.viewer)
                                        Text("Can edit").tag(MemberRole.editor)
                                    }
                                    .labelsHidden()
                                    .fixedSize()
                                    .disabled(!settled || view.busy)
                                    Button("Remove", role: .destructive) { removing = member }
                                        .buttonStyle(.borderless)
                                        .disabled(!settled || view.busy)
                                } else {
                                    Text(role(member.role)).foregroundStyle(.secondary)
                                }
                            }
                        }
                        if view.owner && !settled {
                            Label("Removing people and changing roles is paused until the vault key rotation finishes.", systemImage: "pause.circle")
                                .foregroundStyle(.secondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    if view.owner && settled && view.members.count < 20 {
                        AddPersonSection(view: view)
                    }
                }
            }
            .formStyle(.grouped)
            Divider()
            HStack {
                Spacer()
                Button("Done") { model.engine.manageVault(vault: nil) }
                    .keyboardShortcut(.defaultAction)
            }
            .padding(16)
        }
        .frame(width: 520, height: 600)
        .onAppear(perform: reset)
        .onChange(of: view.name) { _, _ in reset() }
        .onChange(of: view.picture) { _, _ in reset() }
        .confirmationDialog("Remove \(removing?.name ?? "this person")?", isPresented: Binding(
            get: { removing != nil },
            set: { if !$0 { removing = nil } }
        ), titleVisibility: .visible) {
            Button("Remove Access", role: .destructive) {
                if let person = removing?.id { model.engine.removeMember(person: person) }
                removing = nil
            }
        } message: {
            Text("They lose access right away. Changes to the vault are paused until you rotate its key, so they can't read anything added later. Secrets they already copied can't be recalled.")
        }
    }

    private func reset() {
        name = view.name
        color = view.picture.color
        icon = view.picture.icon
    }

    private func role(_ role: MemberRole) -> String {
        switch role {
        case .owner: return "Owner"
        case .editor: return "Can edit"
        case .viewer: return "Can view"
        }
    }
}

struct RotationSection: View {
    @Environment(AppModel.self) private var model
    let view: ManageView
    @State private var compared = false

    var body: some View {
        switch view.rotation {
        case .settled:
            EmptyView()
        case .required:
            Section("Key rotation needed") {
                if view.owner {
                    Text("Someone was removed. Rotate the vault key so they can't read anything added later. Until then, nobody can change items here.")
                        .fixedSize(horizontal: false, vertical: true)
                    if view.rotationKeys.isEmpty {
                        Button("Rotate Key …") {
                            compared = false
                            model.engine.prepareRotation()
                        }
                        .disabled(view.busy)
                    } else {
                        Text("Compare each fingerprint with the person on a call or in person. The new key goes to exactly these people.")
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                        ForEach(view.rotationKeys, id: \.person) { key in
                            LabeledContent(key.name) {
                                VStack(alignment: .trailing, spacing: 2) {
                                    Text(formatFingerprint(key.fingerprint)).font(.caption.monospaced()).textSelection(.enabled)
                                    if key.verified { Text("Verified on this Mac").font(.caption2).foregroundStyle(.secondary) }
                                }
                            }
                        }
                        Toggle("I compared every fingerprint and they match", isOn: $compared)
                            .toggleStyle(.checkbox)
                        HStack {
                            Spacer()
                            Button("Rotate Key") { model.engine.startRotation() }
                                .disabled(!compared || view.busy)
                        }
                    }
                } else {
                    Text("Someone was removed from this vault. Changes are paused until the owner rotates its key.")
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        case .pending(let done, let total, let running):
            Section("Rotating the vault key") {
                ProgressView(value: Double(done), total: Double(max(total, 1))) {
                    Text("Re-encrypted \(done) of \(total) items")
                }
                if view.owner && !running {
                    Text("The rotation was interrupted. Continue it to re-enable changes.")
                        .foregroundStyle(.secondary)
                    HStack {
                        if done == 0 {
                            Button("Cancel Rotation", role: .destructive) { model.engine.abortRotation() }
                                .disabled(view.busy)
                        }
                        Spacer()
                        Button("Continue Rotation") { model.engine.continueRotation() }
                            .disabled(view.busy)
                    }
                } else if !view.owner {
                    Text("Changes are paused until the owner finishes the rotation.").foregroundStyle(.secondary)
                }
            }
        }
    }
}

struct AddPersonSection: View {
    @Environment(AppModel.self) private var model
    let view: ManageView
    @State private var query = ""
    @State private var role: MemberRole = .viewer
    @State private var compared = false

    var body: some View {
        Section("Add someone") {
            if let candidate = view.candidate {
                LabeledContent("Person", value: candidate.name)
                LabeledContent("Fingerprint") {
                    Text(formatFingerprint(candidate.fingerprint)).font(.caption.monospaced()).textSelection(.enabled)
                }
                if candidate.verified {
                    Label("You verified this key on this Mac before", systemImage: "checkmark.shield").foregroundStyle(.secondary)
                } else {
                    Toggle("I compared it with \(candidate.name) and it matches", isOn: $compared)
                        .toggleStyle(.checkbox)
                }
                Picker("Access", selection: $role) {
                    Text("Can view").tag(MemberRole.viewer)
                    Text("Can edit").tag(MemberRole.editor)
                }
                HStack {
                    Button("Choose Someone Else") {
                        compared = false
                        model.engine.manageVault(vault: view.vault)
                    }
                    Spacer()
                    Button("Give Access") {
                        model.engine.addMember(role: role)
                        compared = false
                        query = ""
                    }
                    .disabled(!(candidate.verified || compared) || view.busy)
                }
            } else {
                TextField("Name", text: $query, prompt: Text("Search people, then press Return"))
                    .onSubmit { model.engine.findPeople(query: query) }
                ForEach(view.found, id: \.id) { person in
                    Button {
                        compared = false
                        model.engine.checkPerson(person: person.id)
                    } label: {
                        Label(person.name, systemImage: "person.crop.circle.badge.plus")
                    }
                    .buttonStyle(.borderless)
                }
            }
        }
    }
}

struct VaultManagement: ViewModifier {
    @Environment(AppModel.self) private var model

    func body(content: Content) -> some View {
        @Bindable var model = model
        content
            .sheet(isPresented: Binding(
                get: { model.manage != nil },
                set: { shown in if !shown { model.engine.manageVault(vault: nil) } }
            )) {
                if let view = model.manage {
                    VaultSettingsSheet(view: view)
                }
            }
            .sheet(isPresented: $model.creatingVault) {
                NewVaultSheet()
            }
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button { model.engine.manageVault(vault: model.screen.selected) } label: {
                        Label("Vault Settings", systemImage: "person.2.badge.gearshape")
                    }
                    .help("Vault settings and people")
                    .disabled(!model.canManage)
                }
            }
    }
}

struct VaultMenu: View {
    @Environment(AppModel.self) private var model
    let row: VaultRow

    var body: some View {
        Button("Vault Settings …") { model.engine.manageVault(vault: row.id) }
            .disabled(row.status != .open)
        Button("New Vault …") { model.creatingVault = true }
    }
}

struct NewVaultButton: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Button { model.creatingVault = true } label: {
            Label("New Vault", systemImage: "plus")
        }
        .buttonStyle(.borderless)
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

extension View {
    func vaultManagement() -> some View {
        modifier(VaultManagement())
    }
}
