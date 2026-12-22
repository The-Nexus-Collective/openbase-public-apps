import SwiftUI

/// You and the shown workspaces at the foot of the sidebar, as in Teams and Calendar. Its
/// system menu picks every workspace together or one alone, names the workspaces that cannot be
/// reached, and holds signing out.
struct AccountButton: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let spaces = model.workspaces
        let shown = model.shownWorkspace.flatMap { id in spaces.first { $0.id == id } } ?? (spaces.count == 1 ? spaces.first : nil)
        let unavailable = model.account.workspaces.filter { $0.state != .ready }
        Menu {
            if spaces.count > 1 {
                Picker(L("Workspaces"), selection: Binding(
                    get: { model.shownWorkspace ?? "" },
                    set: { model.onlyWorkspace = $0.isEmpty ? nil : $0 }
                )) {
                    Text(L("All workspaces")).tag("")
                    ForEach(spaces, id: \.id) { space in
                        Text(space.name).tag(space.id)
                    }
                }
                .pickerStyle(.inline)
            }
            if !unavailable.isEmpty {
                Divider()
                ForEach(unavailable, id: \.id) { workspace in
                    Label(workspace.name, systemImage: "exclamationmark.triangle")
                }
                .disabled(true)
            }
            Divider()
            SettingsLink { Text(L("Settings …")) }
            if !model.demo {
                Button(L("Sign out")) { model.engine.signOut() }
            }
        } label: {
            HStack(spacing: 9) {
                Circle()
                    .fill(Self.color(of: model.account.email).gradient)
                    .frame(width: 28, height: 28)
                    .overlay(Text(Self.initials(of: model.account.name)).font(.system(size: 11, weight: .semibold)).foregroundStyle(.white))
                VStack(alignment: .leading, spacing: 1) {
                    Text(model.account.name).fontWeight(.semibold).lineLimit(1)
                    if let shown {
                        HStack(spacing: 4) {
                            WorkspaceMark(color: Self.color(of: shown.id)) {
                                Text(Self.initials(of: shown.name)).font(.system(size: 6, weight: .bold))
                            }
                            Text(shown.name).lineLimit(1)
                        }
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    } else if spaces.count > 1 {
                        HStack(spacing: 4) {
                            WorkspaceMark(color: .secondary) {
                                Image(systemName: "square.grid.2x2.fill").font(.system(size: 6, weight: .bold))
                            }
                            Text(L("All workspaces")).lineLimit(1)
                        }
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    }
                }
                Spacer(minLength: 4)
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
        .help(model.account.name)
        .accessibilityLabel(L("You and your workspaces"))
        .accessibilityValue(L("%1$@ · %2$@", model.account.name, shown?.name ?? (spaces.count > 1 ? L("All workspaces") : "")))
    }

    private static let colors: [Color] = [
        Color(red: 0.12, green: 0.44, blue: 0.92), Color(red: 0.49, green: 0.23, blue: 0.93),
        Color(red: 0.18, green: 0.55, blue: 0.34), Color(red: 0.82, green: 0.33, blue: 0.13),
        Color(red: 0.0, green: 0.52, blue: 0.56), Color(red: 0.75, green: 0.18, blue: 0.42),
    ]

    /// The same colour for the same workspace or person on every start.
    static func color(of id: String) -> Color {
        colors[Int(id.unicodeScalars.reduce(UInt32(0)) { $0 &* 31 &+ $1.value } % UInt32(colors.count))]
    }

    static func initials(of name: String) -> String {
        let words = name.split(whereSeparator: \.isWhitespace).filter { $0.first?.isLetter == true }
        let letters = words.prefix(2).compactMap(\.first).map { String($0).uppercased() }.joined()
        return letters.isEmpty ? "?" : letters
    }
}

/// A workspace's small coloured square, or the grey one for all of them.
private struct WorkspaceMark<Mark: View>: View {
    let color: Color
    @ViewBuilder let mark: () -> Mark

    var body: some View {
        RoundedRectangle(cornerRadius: 3.5, style: .continuous)
            .fill(color.gradient)
            .frame(width: 13, height: 13)
            .overlay(mark().foregroundStyle(.white))
            .accessibilityHidden(true)
    }
}
