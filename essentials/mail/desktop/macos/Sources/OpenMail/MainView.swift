import AppKit
import QuickLook
import SwiftUI

struct MacRoot: View {
    @Environment(AppModel.self) private var model
    @Environment(Desk.self) private var desk
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        @Bindable var model = model
        ZStack {
            switch model.account.phase {
            case .starting:
                Platform.background
            case .signedOut, .signingIn:
                SignInView()
            case .ready:
                MainView()
            }
        }
        .notice(model, bottom: 24)
        .quickLookPreview($model.preview)
        .sheet(isPresented: Binding(get: { model.drive != nil }, set: { if !$0 { model.engine.closeDrive() } })) {
            DriveFolderPicker().environment(model)
        }
        // What the engine hands over to write (a new mail, an answer, a draft opened again) opens
        // in a window of its own.
        .onChange(of: model.composing) { _, draft in
            guard let draft else { return }
            model.composing = nil
            openWindow(value: desk.adopt(draft, model))
        }
        .task { Tour.start(model: model, desk: desk) }
    }
}

/// The mailboxes, the list and the open mail side by side, as in Mail.
struct MainView: View {
    @Environment(AppModel.self) private var model
    @Environment(Desk.self) private var desk

    var body: some View {
        @Bindable var model = model
        @Bindable var desk = desk
        NavigationSplitView {
            Sidebar()
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    AccountButton().padding([.horizontal, .bottom], 8)
                }
                .navigationSplitViewColumnWidth(min: 220, ideal: 250, max: 340)
        } content: {
            MessageList()
                .navigationSplitViewColumnWidth(min: 300, ideal: 370, max: 560)
        } detail: {
            Reader()
        }
        .searchable(text: $desk.query, isPresented: $desk.searching, placement: .toolbar, prompt: L("Search"))
        .onSubmit(of: .search) {
            let text = desk.query.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty else { return }
            if case .search = model.list.place {} else { desk.beforeSearch = model.list.place }
            model.show(.search(query: text))
        }
        .onChange(of: desk.query) { _, text in
            if text.isEmpty, case .search = model.list.place { model.show(desk.beforeSearch) }
        }
        .onChange(of: model.place) { _, place in
            if let place { model.show(place) }
        }
        .onChange(of: desk.picked) { _, picked in
            let rows = desk.rows(model)
            if picked.count == 1, let row = rows.first {
                if row.draft {
                    // The reader closes: commands act on the highlighted draft, not on the mail read before.
                    model.selected = nil
                    model.engine.openDraft(reference: row.reference)
                } else if !row.members.contains(where: { $0 == model.selected }) {
                    model.selected = row.reference
                }
            } else if model.selected != nil {
                model.selected = nil
            }
        }
        .onChange(of: model.message?.reference) { old, _ in desk.didClose(old, model) }
        .onChange(of: model.selected) { _, reference in
            model.open(reference)
            guard let reference else { return }
            // A mail opened elsewhere (the conversation, Newer and Older) picks its row.
            if let row = model.list.items.first(where: { $0.members.contains(reference) }), !desk.picked.contains(row.id) {
                desk.picked = [row.id]
            }
        }
        .onChange(of: model.list.items.map(\.id)) { _, ids in
            if let selected = model.selected, let row = model.list.items.first(where: { $0.members.contains(selected) }),
               desk.picked.count <= 1 {
                desk.picked = [row.id]
            } else {
                desk.picked.formIntersection(ids)
            }
        }
        .onChange(of: model.list.place) { _, place in
            desk.picked = []
            if case .search = place { return }
            desk.query = ""
            desk.searching = false
        }
        .confirmationDialog(L("Delete forever"), isPresented: Binding(
            get: { !model.pendingDeletion.isEmpty },
            set: { if !$0 { model.pendingDeletion = [] } }
        ), presenting: model.pendingDeletion) { refs in
            Button(L("Delete forever"), role: .destructive) {
                model.engine.trash(references: refs)
                desk.advance(after: refs, model)
            }
            Button(L("Cancel"), role: .cancel) {}
        } message: { refs in
            Text(L("This action cannot be undone.") + (refs.count > 1 ? " " + L("%@ messages", refs.count.formatted()) : ""))
        }
    }
}

struct SignInView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(spacing: 16) {
            Image(nsImage: NSApp.applicationIconImage)
                .resizable()
                .frame(width: 96, height: 96)
            Text(L("Welcome to Mail"))
                .font(.largeTitle.weight(.semibold))
                .multilineTextAlignment(.center)
            Text(L("The mail of all your workspaces in one place."))
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            if let problem = model.account.problem {
                Text(problem).foregroundStyle(.red).multilineTextAlignment(.center)
            }
            if model.account.phase == .signingIn {
                HStack(spacing: 10) {
                    ProgressView().controlSize(.small)
                    Text(L("Signing in …")).foregroundStyle(.secondary)
                }
                .frame(height: 40)
            } else {
                Button(L("Sign in with OpenBase.one")) { model.signIn() }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                    .frame(height: 40)
            }
        }
        .padding(32)
        .frame(maxWidth: 440)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Platform.background)
    }
}

/// A gap between two groups of toolbar buttons; before macOS 26 they have no groups to part.
/// ToolbarSpacer exists only in the macOS 26 SDK (Swift 6.2).
struct ToolbarSpacing: ToolbarContent {
    var body: some ToolbarContent {
        #if compiler(>=6.2)
        if #available(macOS 26, *) {
            ToolbarSpacer(.fixed, placement: .primaryAction)
        }
        #endif
    }
}
