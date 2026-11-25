import AppKit
import SwiftUI

enum PasskeyOutbox {
    static let notification = "one.openbase.vault.passkeys"

    static func listen() {
        CFNotificationCenterAddObserver(
            CFNotificationCenterGetDarwinNotifyCenter(),
            nil,
            { _, _, _, _, _ in
                DispatchQueue.main.async {
                    MainActor.assumeIsolated {
                        Log.info("passkeys: outbox changed")
                        AppModel.shared?.engine.uploadOutbox()
                    }
                }
            },
            notification as CFString,
            nil,
            .deliverImmediately
        )
    }
}

struct UnsyncedBanner: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let unsynced = model.screen.unsynced
        if !unsynced.isEmpty {
            HStack(spacing: 8) {
                Image(systemName: unsynced.contains { $0.problem != nil } ? "exclamationmark.triangle" : "arrow.triangle.2.circlepath")
                    .foregroundStyle(unsynced.contains { $0.problem != nil } ? .orange : .secondary)
                Text(unsynced.count == 1 ? "1 passkey not synced yet" : "\(unsynced.count) passkeys not synced yet")
                    .font(.callout)
                    .lineLimit(1)
                Spacer(minLength: 4)
                Button("Details…") { model.unsyncedShown = true }
                    .buttonStyle(.borderless)
                    .popover(isPresented: Binding(get: { model.unsyncedShown }, set: { model.unsyncedShown = $0 }), arrowEdge: .bottom) { UnsyncedList() }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(.bar)
            .overlay(alignment: .bottom) { Divider() }
        }
    }
}

struct UnsyncedList: View {
    @Environment(AppModel.self) private var model
    @State private var discarding: UnsyncedPasskey?

    private var targets: [VaultRow] {
        model.screen.vaults.filter { $0.editable && $0.status == .open }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Passkeys not synced yet").font(.headline)
            Text("You created these passkeys in AutoFill. They work on this Mac and reach your other devices once Vault saves them.")
                .font(.caption)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            ForEach(model.screen.unsynced, id: \.id) { passkey in
                Divider()
                row(passkey)
            }
        }
        .padding(14)
        .frame(width: 360)
        .confirmationDialog(
            "Delete this passkey?",
            isPresented: Binding(get: { discarding != nil }, set: { if !$0 { discarding = nil } }),
            titleVisibility: .visible,
            presenting: discarding
        ) { passkey in
            Button("Delete Passkey", role: .destructive) {
                Log.info("passkeys: discard unsynced")
                model.engine.discardUnsyncedPasskey(id: passkey.id)
            }
        } message: { _ in
            Text("Vault removes it from this Mac. The site still lists it: remove it in your account settings there too.")
        }
    }

    private func row(_ passkey: UnsyncedPasskey) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Label(passkey.site.isEmpty ? "Passkey" : passkey.site, systemImage: "person.badge.key")
            Text([passkey.userName, passkey.vault].filter { !$0.isEmpty }.joined(separator: " · "))
                .font(.caption)
                .foregroundStyle(.secondary)
            if let problem = passkey.problem {
                Text(problem).font(.caption).foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true)
                HStack {
                    let others = targets.filter { $0.name != passkey.vault }
                    if !passkey.site.isEmpty && !others.isEmpty {
                        Menu("Save to Another Vault") {
                            ForEach(others, id: \.id) { vault in
                                Button(vault.name) {
                                    Log.info("passkeys: save unsynced to another vault")
                                    model.engine.saveUnsyncedPasskey(id: passkey.id, vault: vault.id)
                                }
                            }
                        }
                        .fixedSize()
                    }
                    Button("Delete…", role: .destructive) { discarding = passkey }
                }
                .controlSize(.small)
            }
        }
    }
}
