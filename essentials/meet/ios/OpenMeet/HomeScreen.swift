import SwiftUI
import UIKit

/// The meetings of every workspace in one list: running ones, what the calendars hold next, and
/// the person's meetings.
struct HomeScreen: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        List(selection: $model.selected) {
            if !model.live.isEmpty {
                Section(L("Live now")) {
                    ForEach(model.live, id: \.key) { MeetingRow(row: $0).tag($0.key) }
                }
            }
            if !model.home.upcoming.isEmpty {
                Section(L("Coming up")) {
                    ForEach(model.home.upcoming, id: \.key) { UpcomingRow(item: $0) }
                }
            }
            if !model.others.isEmpty {
                Section(L("Your meetings")) {
                    ForEach(model.others, id: \.key) { MeetingRow(row: $0).tag($0.key) }
                }
            }
        }
        .listStyle(.insetGrouped)
        .overlay {
            if model.home.meetings.isEmpty && model.home.upcoming.isEmpty {
                if model.home.loading {
                    ProgressView()
                } else if let error = model.home.error {
                    ContentUnavailableView(L("Could not load the meetings."), systemImage: "exclamationmark.triangle", description: Text(error))
                } else {
                    ContentUnavailableView(L("No meetings yet"), systemImage: "video", description: Text(L("Start a meeting or join one with its code.")))
                }
            }
        }
        .refreshable { model.engine.refresh() }
        .navigationTitle("OpenMeet")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Section(model.account.name) {
                        ForEach(model.account.workspaces, id: \.id) { workspace in
                            Label(workspace.name, systemImage: workspace.state == .ready ? "building.2" : "exclamationmark.triangle")
                        }
                    }
                    Button(role: .destructive) { model.engine.signOut() } label: {
                        Label(L("Sign out"), systemImage: "rectangle.portrait.and.arrow.right")
                    }
                } label: {
                    Image(systemName: "person.crop.circle")
                }
                .accessibilityLabel(L("Account"))
            }
            ToolbarItemGroup(placement: .bottomBar) {
                Button { model.showsJoin = true } label: { Label(L("Join with a code"), systemImage: "keyboard") }
                    .labelStyle(.titleAndIcon)
                Spacer()
                Button { model.showsNew = true } label: { Label(L("New meeting"), systemImage: "video.badge.plus") }
                    .labelStyle(.titleAndIcon)
                    .buttonStyle(.borderedProminent)
                    .disabled(model.workspaces.isEmpty)
            }
        }
    }
}
