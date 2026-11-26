import SwiftUI

/// The calendars of every workspace, each to show or hide in the combined view.
struct CalendarsSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                ForEach(model.calendars.sections, id: \.workspace) { section in
                    Section {
                        switch section.state {
                        case .unavailable:
                            Text(L("OpenCal is not available in this workspace."))
                                .font(.callout)
                                .foregroundStyle(.secondary)
                        case .loading where section.calendars.isEmpty:
                            ProgressView()
                        case .failed where section.calendars.isEmpty:
                            Text(L("Could not load the calendars."))
                                .font(.callout)
                                .foregroundStyle(.secondary)
                        default:
                            ForEach(section.calendars, id: \.id) { calendar in
                                Toggle(isOn: Binding(
                                    get: { !calendar.hidden },
                                    set: { model.engine.setHidden(workspace: calendar.workspace, calendar: calendar.id, hidden: !$0) }
                                )) {
                                    HStack(spacing: 10) {
                                        Circle().fill(Color(hex: calendar.color)).frame(width: 12, height: 12)
                                        VStack(alignment: .leading, spacing: 1) {
                                            Text(calendar.name)
                                            if !calendar.own {
                                                Text(calendar.accountName)
                                                    .font(.caption)
                                                    .foregroundStyle(.secondary)
                                            }
                                        }
                                    }
                                }
                                .tint(Color(hex: calendar.color))
                            }
                        }
                    } header: {
                        Text(section.name)
                    }
                }
                Section {
                    Button(L("Sign out"), role: .destructive) {
                        dismiss()
                        model.engine.signOut()
                    }
                } footer: {
                    if !model.account.email.isEmpty {
                        Text(L("Signed in as %@", model.account.email))
                    }
                }
            }
            .navigationTitle(L("Calendars"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(L("Done")) { dismiss() }
                }
            }
        }
    }
}
