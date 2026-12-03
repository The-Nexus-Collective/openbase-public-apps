import SwiftUI
import VaultText

private let symbols: [String: String] = [
    "lock": "lock", "briefcase": "briefcase", "building": "building.2", "code": "chevron.left.forwardslash.chevron.right",
    "globe": "globe", "home": "house", "mail": "envelope", "monitor": "desktopcomputer", "plane": "airplane", "star": "star",
    "chart": "chart.bar", "folder": "folder", "gift": "gift", "ship": "ferry", "map": "map",
]

private let tints: [String: Color] = [
    "gray": .gray, "red": .red, "orange": .orange, "amber": .yellow, "green": .green, "teal": .teal,
    "blue": .blue, "indigo": .indigo, "violet": .purple, "pink": .pink,
]

private func colorName(_ color: String) -> String {
    switch color {
    case "gray": return tr("manage.colorGray")
    case "red": return tr("manage.colorRed")
    case "orange": return tr("manage.colorOrange")
    case "amber": return tr("manage.colorAmber")
    case "green": return tr("manage.colorGreen")
    case "teal": return tr("manage.colorTeal")
    case "blue": return tr("manage.colorBlue")
    case "indigo": return tr("manage.colorIndigo")
    case "violet": return tr("manage.colorViolet")
    case "pink": return tr("manage.colorPink")
    default: return color.capitalized
    }
}

private func iconName(_ icon: String) -> String {
    switch icon {
    case "lock": return tr("manage.iconLock")
    case "briefcase": return tr("manage.iconBriefcase")
    case "building": return tr("manage.iconBuilding")
    case "code": return tr("manage.iconCode")
    case "globe": return tr("manage.iconGlobe")
    case "home": return tr("manage.iconHome")
    case "mail": return tr("manage.iconMail")
    case "monitor": return tr("manage.iconMonitor")
    case "plane": return tr("manage.iconPlane")
    case "star": return tr("manage.iconStar")
    case "chart": return tr("manage.iconChart")
    case "folder": return tr("manage.iconFolder")
    case "gift": return tr("manage.iconGift")
    case "ship": return tr("manage.iconShip")
    case "map": return tr("manage.iconMap")
    default: return icon.capitalized
    }
}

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
        Picker(tr("manage.colour"), selection: $color) {
            ForEach(vaultColors(), id: \.self) { c in
                Label(colorName(c), systemImage: "circle.fill").foregroundStyle(tints[c] ?? .blue).tag(c)
            }
        }
        Picker(tr("manage.picture"), selection: $icon) {
            ForEach(vaultIcons(), id: \.self) { i in
                Label(iconName(i), systemImage: symbols[i] ?? "lock").tag(i)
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
                Text(tr("manage.newVault")).font(.title2.weight(.bold))
            }
            Text(tr("manage.newVaultHint"))
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            Form {
                TextField(tr("manage.name"), text: $name)
                PicturePicker(color: $color, icon: $icon)
            }
            .formStyle(.grouped)
            HStack {
                Spacer()
                Button(tr("cancel")) { dismiss() }
                    .keyboardShortcut(.cancelAction)
                Button(tr("manage.createVault")) {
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
                    Text(shown(view.name)).font(.title2.weight(.bold)).lineLimit(1)
                    Text(view.shared ? tr("manage.peopleOfLimit", ["count": view.members.count]) : tr("manage.personalNeverShared"))
                        .foregroundStyle(.secondary)
                }
                Spacer()
                if view.busy { ProgressView().controlSize(.small) }
            }
            .padding(20)
            Divider()
            Form {
                if let problem = view.problem {
                    Section { Label(shown(problem), systemImage: "exclamationmark.triangle").foregroundStyle(.red) }
                }
                RotationSection(view: view)
                if view.owner && settled {
                    Section(tr("manage.nameAndPicture")) {
                        TextField(tr("manage.name"), text: $name)
                        PicturePicker(color: $color, icon: $icon)
                        HStack {
                            Spacer()
                            Button(tr("save")) { model.engine.relabelVault(name: name, color: color, icon: icon) }
                                .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty
                                    || (name == view.name && color == view.picture.color && icon == view.picture.icon))
                        }
                    }
                }
                if view.shared {
                    Section(tr("manage.people")) {
                        ForEach(view.members, id: \.id) { member in
                            HStack {
                                Image(systemName: "person.crop.circle").foregroundStyle(.secondary)
                                Text(member.me ? tr("manage.memberYou", ["name": shown(member.name)]) : shown(member.name)).lineLimit(1)
                                Spacer()
                                if view.owner && member.role != .owner {
                                    Picker(tr("manage.access"), selection: Binding(
                                        get: { member.role },
                                        set: { model.engine.changeMemberRole(person: member.id, role: $0) }
                                    )) {
                                        Text(tr("manage.canView")).tag(MemberRole.viewer)
                                        Text(tr("manage.canEdit")).tag(MemberRole.editor)
                                    }
                                    .labelsHidden()
                                    .fixedSize()
                                    .disabled(!settled || view.busy)
                                    Button(tr("remove"), role: .destructive) { removing = member }
                                        .buttonStyle(.borderless)
                                        .disabled(!settled || view.busy)
                                } else {
                                    Text(role(member.role)).foregroundStyle(.secondary)
                                }
                            }
                        }
                        if view.owner && !settled {
                            Label(tr("manage.membersPaused"), systemImage: "pause.circle")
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
                Button(tr("done")) { model.engine.manageVault(vault: nil) }
                    .keyboardShortcut(.defaultAction)
                    .disabled(view.rotationIsRunning)
            }
            .padding(16)
        }
        .frame(width: 520, height: 600)
        .interactiveDismissDisabled(view.rotationIsRunning)
        .onAppear(perform: reset)
        .onChange(of: view.name) { _, _ in reset() }
        .onChange(of: view.picture) { _, _ in reset() }
        .confirmationDialog(removing.map { tr("manage.removeNamed", ["name": shown($0.name)]) } ?? tr("manage.removeThisPerson"), isPresented: Binding(
            get: { removing != nil },
            set: { if !$0 { removing = nil } }
        ), titleVisibility: .visible) {
            Button(tr("manage.removeAccess"), role: .destructive) {
                if let person = removing?.id { model.engine.removeMember(person: person) }
                removing = nil
            }
        } message: {
            Text(tr("manage.removeExplain"))
        }
    }

    private func reset() {
        name = view.name
        color = view.picture.color
        icon = view.picture.icon
    }

    private func role(_ role: MemberRole) -> String {
        switch role {
        case .owner: return tr("manage.owner")
        case .editor: return tr("manage.canEdit")
        case .viewer: return tr("manage.canView")
        }
    }
}

private extension ManageView {
    var rotationIsRunning: Bool {
        if case .pending(_, _, let running) = rotation { return running }
        return false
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
            Section(tr("manage.rotationNeeded")) {
                if view.owner {
                    Text(tr("manage.rotationNeededOwner"))
                        .fixedSize(horizontal: false, vertical: true)
                    if view.rotationKeys.isEmpty {
                        Button(tr("manage.rotateKeyEllipsis")) {
                            compared = false
                            model.engine.prepareRotation()
                        }
                        .disabled(view.busy)
                    } else {
                        Text(tr("manage.compareFingerprints"))
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                        ForEach(view.rotationKeys, id: \.person) { key in
                            LabeledContent(shown(key.name)) {
                                VStack(alignment: .trailing, spacing: 2) {
                                    Text(formatFingerprint(key.fingerprint)).font(.caption.monospaced()).textSelection(.enabled)
                                    if key.verified { Text(tr("manage.verifiedOnMac")).font(.caption2).foregroundStyle(.secondary) }
                                }
                            }
                        }
                        Toggle(tr("manage.comparedAll"), isOn: $compared)
                            .toggleStyle(.checkbox)
                        HStack {
                            Spacer()
                            Button(tr("manage.rotateKey")) { model.engine.startRotation() }
                                .disabled(!compared || view.busy)
                        }
                    }
                } else {
                    Text(tr("manage.rotationNeededMember"))
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        case .pending(let done, let total, let running):
            Section(tr("manage.rotating")) {
                ProgressView(value: Double(done), total: Double(max(total, 1))) {
                    Text(tr("manage.reencrypted", ["done": done, "total": total]))
                }
                if view.owner && !running {
                    Text(tr("manage.rotationInterrupted"))
                        .foregroundStyle(.secondary)
                    HStack {
                        if done == 0 {
                            Button(tr("manage.cancelRotation"), role: .destructive) { model.engine.abortRotation() }
                                .disabled(view.busy)
                        }
                        Spacer()
                        Button(tr("manage.continueRotation")) { model.engine.continueRotation() }
                            .disabled(view.busy)
                    }
                } else if !view.owner {
                    Text(tr("manage.pausedUntilOwner")).foregroundStyle(.secondary)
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
        Section(tr("manage.addSomeone")) {
            if let candidate = view.candidate {
                LabeledContent(tr("manage.person"), value: shown(candidate.name))
                LabeledContent(tr("manage.fingerprint")) {
                    Text(formatFingerprint(candidate.fingerprint)).font(.caption.monospaced()).textSelection(.enabled)
                }
                if candidate.verified {
                    Label(tr("manage.verifiedBefore"), systemImage: "checkmark.shield").foregroundStyle(.secondary)
                } else {
                    Toggle(tr("manage.comparedWith", ["name": shown(candidate.name)]), isOn: $compared)
                        .toggleStyle(.checkbox)
                }
                Picker(tr("manage.access"), selection: $role) {
                    Text(tr("manage.canView")).tag(MemberRole.viewer)
                    Text(tr("manage.canEdit")).tag(MemberRole.editor)
                }
                HStack {
                    Button(tr("manage.chooseSomeoneElse")) {
                        compared = false
                        model.engine.manageVault(vault: view.vault)
                    }
                    Spacer()
                    Button(tr("manage.giveAccess")) {
                        model.engine.addMember(role: role)
                        compared = false
                        query = ""
                    }
                    .disabled(!(candidate.verified || compared) || view.busy)
                }
            } else {
                TextField(tr("manage.name"), text: $query, prompt: Text(tr("manage.searchPeople")))
                    .onSubmit { model.engine.findPeople(query: query) }
                ForEach(view.found, id: \.id) { person in
                    Button {
                        compared = false
                        model.engine.checkPerson(person: person.id)
                    } label: {
                        Label(shown(person.name), systemImage: "person.crop.circle.badge.plus")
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
                set: { shown in
                    if !shown && model.manage?.rotationIsRunning != true { model.engine.manageVault(vault: nil) }
                }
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
                        Label(tr("manage.vaultSettings"), systemImage: "person.2.badge.gearshape")
                    }
                    .help(tr("manage.vaultSettingsHelp"))
                    .disabled(!model.canManage)
                }
            }
    }
}

struct VaultMenu: View {
    @Environment(AppModel.self) private var model
    let row: VaultRow

    var body: some View {
        Button(tr("manage.vaultSettingsEllipsis")) { model.engine.manageVault(vault: row.id) }
            .disabled(row.status != .open)
        Button(tr("manage.newVaultEllipsis")) { model.creatingVault = true }
    }
}

struct NewVaultButton: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Button { model.creatingVault = true } label: {
            Label(tr("manage.newVault"), systemImage: "plus")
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
