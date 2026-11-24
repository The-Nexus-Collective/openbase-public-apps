import AppKit
import SwiftUI

struct FillView: View {
    @ObservedObject var model: FillModel

    var body: some View {
        Group {
            switch model.stage {
            case .unlock, .working:
                UnlockSheet(model: model)
            case .picking:
                PickerSheet(model: model)
            }
        }
        .frame(minWidth: 360, idealWidth: 420, maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }
}

struct UnlockSheet: View {
    @ObservedObject var model: FillModel
    @State private var password = ""
    @FocusState private var focused: Bool

    private var busy: Bool { model.stage == .working }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                Image(systemName: "lock.shield.fill")
                    .font(.system(size: 26))
                    .foregroundStyle(.tint)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Fill from Vault").font(.headline)
                    Text(model.subject).font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
                }
                Spacer(minLength: 8)
                if model.accounts.count > 1, case .list = model.request {
                    Picker("Workspace", selection: $model.workspace) {
                        ForEach(model.accounts, id: \.workspace) { Text($0.name).tag(Optional($0.workspace)) }
                    }
                    .labelsHidden()
                    .fixedSize()
                    .disabled(busy)
                } else if let account = model.account {
                    Text(account.name).font(.caption.weight(.medium)).lineLimit(1)
                }
            }
            if model.account != nil {
                SecureField("Master password", text: $password)
                    .textFieldStyle(.roundedBorder)
                    .focused($focused)
                    .disabled(busy)
                    .onSubmit(unlock)
            }
            if let problem = model.problem {
                Text(problem)
                    .font(.caption)
                    .foregroundStyle(.red)
                    .lineLimit(2)
            }
            HStack(spacing: 8) {
                if busy { ProgressView().controlSize(.small) }
                Spacer()
                Button("Cancel") { model.cancel() }
                    .keyboardShortcut(.cancelAction)
                if model.account?.touchId == true {
                    Button { model.unlockWithTouchId() } label: {
                        Label("Touch ID", systemImage: "touchid")
                    }
                    .disabled(busy)
                }
                if model.account != nil {
                    Button("Unlock", action: unlock)
                        .keyboardShortcut(.defaultAction)
                        .disabled(password.isEmpty || busy)
                }
            }
        }
        .padding(16)
        .onAppear { focused = true }
    }

    private func unlock() {
        guard !password.isEmpty, !busy else { return }
        model.unlockWithPassword(password)
        password = ""
    }
}

struct PickerSheet: View {
    @ObservedObject var model: FillModel
    @FocusState private var searching: Bool

    private var suggested: [FillRow] { model.rows.filter(\.matched) }
    private var others: [FillRow] { model.rows.filter { !$0.matched } }

    var body: some View {
        VStack(spacing: 0) {
            TextField("Search logins", text: $model.query)
                .textFieldStyle(.roundedBorder)
                .focused($searching)
                .onSubmit { model.fill() }
                .padding(12)
            Divider()
            if model.rows.isEmpty {
                ContentUnavailableView(
                    model.query.isEmpty ? "No logins" : "No matches",
                    systemImage: "magnifyingglass",
                    description: Text(model.want == .code ? "No login here has a one-time password." : "Search by title, username or website.")
                )
                .frame(minHeight: 80, maxHeight: .infinity)
            } else {
                List(selection: $model.chosen) {
                    if !suggested.isEmpty {
                        Section("Suggested") { rows(suggested) }
                    }
                    if !others.isEmpty {
                        Section(suggested.isEmpty ? "Logins" : "Other logins") { rows(others) }
                    }
                }
                .listStyle(.inset)
                .contextMenu(forSelectionType: String.self, menu: { _ in }, primaryAction: { ids in model.fill(ids.first) })
                .frame(minHeight: 80, maxHeight: .infinity)
            }
            Divider()
            HStack {
                Button("Cancel") { model.cancel() }
                    .keyboardShortcut(.cancelAction)
                Spacer()
                Button("Fill") { model.fill() }
                    .keyboardShortcut(.defaultAction)
                    .disabled(model.chosen == nil)
            }
            .padding(12)
        }
        .onAppear { searching = true }
    }

    private func rows(_ rows: [FillRow]) -> some View {
        ForEach(rows, id: \.record) { row in
            VStack(alignment: .leading, spacing: 2) {
                Text(row.title).lineLimit(1)
                Text([row.username, row.host].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            .tag(row.record)
        }
    }
}
