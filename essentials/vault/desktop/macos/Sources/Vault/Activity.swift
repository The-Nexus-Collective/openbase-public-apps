import AppKit
import SwiftUI
import VaultText

struct ActivityEntry: Identifiable, Sendable {
    enum Kind: Sendable {
        case ssh
        case cli
    }

    let id = UUID()
    let at = Date()
    let kind: Kind
    let app: String
    let request: String
    let allowed: Bool
}

@MainActor
extension AppModel {
    static let activityLimit = 500

    func record(_ entry: ActivityEntry) {
        guard Preferences.recordsActivity else { return }
        activity.append(entry)
        if activity.count > Self.activityLimit { activity.removeFirst(activity.count - Self.activityLimit) }
    }

    func setRecordsActivity(_ on: Bool) {
        if !on { activity.removeAll() }
    }
}

struct ActivitySheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(tr("activity.title")).font(.headline)
            if model.activity.isEmpty {
                Text(tr("activity.empty"))
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, minHeight: 200)
            } else {
                Table(model.activity.reversed()) {
                    TableColumn(tr("activity.time")) {
                        Text($0.at.formatted(Date.FormatStyle(date: .abbreviated, time: .standard).locale(Language.shared.locale)))
                    }
                        .width(min: 130, ideal: 150)
                    TableColumn(tr("activity.application")) { Text($0.app) }
                        .width(min: 90, ideal: 120)
                    TableColumn(tr("activity.request")) { entry in
                        Text(entry.kind == .ssh ? tr("activity.ssh", ["key": entry.request]) : entry.request)
                            .lineLimit(1)
                            .truncationMode(.middle)
                            .help(entry.request)
                    }
                    TableColumn(tr("activity.result")) { Text($0.allowed ? tr("activity.allowed") : tr("activity.denied")) }
                        .width(min: 70, ideal: 80)
                }
                .frame(minHeight: 260)
            }
            HStack {
                Button(tr("activity.clear")) { model.activity.removeAll() }.disabled(model.activity.isEmpty)
                Spacer()
                Button(tr("done")) { dismiss() }.keyboardShortcut(.defaultAction)
            }
        }
        .padding(20)
        .frame(width: 680)
    }
}
