import SwiftUI

/// The workspaces at the window's edge, as in OpenTeams: every workspace together or one alone,
/// and your picture at the foot, which opens the account.
struct Rail: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board

    var body: some View {
        @Bindable var board = board
        let spaces = model.workspaces
        VStack(spacing: 10) {
            if spaces.count > 1 {
                RailTile(name: L("All workspaces"), color: Color.secondary, selected: model.shownWorkspace == nil) {
                    Image(systemName: "square.grid.2x2.fill").font(.system(size: 16, weight: .semibold))
                } pick: {
                    model.onlyWorkspace = nil
                }
            }
            ForEach(spaces, id: \.id) { space in
                RailTile(name: space.name, color: Self.color(of: space.id), selected: spaces.count == 1 || model.shownWorkspace == space.id) {
                    Text(Self.initials(of: space.name)).font(.system(size: 15, weight: .bold))
                } pick: {
                    model.onlyWorkspace = space.id
                }
            }
            Spacer()
            Button {
                board.accountShown = true
            } label: {
                Circle()
                    .fill(Self.color(of: model.account.email).gradient)
                    .frame(width: 32, height: 32)
                    .overlay(Text(Self.initials(of: model.account.name)).font(.system(size: 12, weight: .semibold)).foregroundStyle(.white))
            }
            .buttonStyle(Springy())
            .help(model.account.name)
            .accessibilityLabel(L("Account"))
            .popover(isPresented: $board.accountShown, arrowEdge: .trailing) {
                AccountPopover()
            }
        }
        .padding(.top, 12)
        .padding(.bottom, 14)
        .frame(width: 68)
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

/// A workspace in the rail, or all of them: a rounded square with a ring while it is shown.
private struct RailTile<Mark: View>: View {
    let name: String
    let color: Color
    let selected: Bool
    @ViewBuilder let mark: () -> Mark
    let pick: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: pick) {
            RoundedRectangle(cornerRadius: selected ? 12 : 14, style: .continuous)
                .fill(color.gradient)
                .frame(width: 40, height: 40)
                .overlay(mark().foregroundStyle(.white))
                .overlay(
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .strokeBorder(Color.primary.opacity(selected ? 0.85 : 0), lineWidth: 2)
                        .padding(-4)
                )
                .scaleEffect(hover && !selected ? 1.06 : 1)
                .frame(width: 48, height: 48)
                .contentShape(Rectangle())
        }
        .buttonStyle(Springy())
        .onHover { hover = $0 }
        .animation(.snappy(duration: 0.18), value: hover)
        .animation(.snappy(duration: 0.18), value: selected)
        .help(name)
        .accessibilityLabel(name)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// Who is signed in, with the settings and signing out.
private struct AccountPopover: View {
    @Environment(AppModel.self) private var model
    @Environment(Board.self) private var board

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                Circle()
                    .fill(Rail.color(of: model.account.email).gradient)
                    .frame(width: 40, height: 40)
                    .overlay(Text(Rail.initials(of: model.account.name)).font(.system(size: 15, weight: .semibold)).foregroundStyle(.white))
                VStack(alignment: .leading, spacing: 2) {
                    Text(model.account.name).font(.headline)
                    if !model.account.email.isEmpty {
                        Text(model.account.email).font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            Divider()
            SettingsLink {
                Text(L("Settings"))
            }
            .buttonStyle(.link)
            .simultaneousGesture(TapGesture().onEnded { board.accountShown = false })
            if !model.demo {
                Button(L("Sign out")) {
                    board.accountShown = false
                    model.engine.signOut()
                }
                .buttonStyle(.link)
            }
        }
        .padding(16)
        .frame(minWidth: 220, alignment: .leading)
    }
}

/// A press that gives a little, as in OpenTeams.
struct Springy: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.88 : 1)
            .animation(.spring(response: 0.22, dampingFraction: 0.55), value: configuration.isPressed)
    }
}
