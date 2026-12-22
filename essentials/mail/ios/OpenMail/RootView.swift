import QuickLook
import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        ZStack {
            switch model.account.phase {
            case .starting:
                Color(uiColor: .systemBackground).ignoresSafeArea()
            case .signedOut, .signingIn:
                SignInView().transition(.opacity)
            case .ready:
                MainView().transition(.opacity)
            }
        }
        .notice(model, bottom: 72)
        .alert(L("Delete forever"), isPresented: Binding(
            get: { !model.pendingDeletion.isEmpty },
            set: { if !$0 { model.pendingDeletion = [] } }
        ), presenting: model.pendingDeletion) { references in
            Button(L("Delete forever"), role: .destructive) { model.engine.trash(references: references) }
            Button(L("Cancel"), role: .cancel) {}
        } message: { references in
            Text(L("%@ selected", references.count.formatted()) + "\n" + L("This action cannot be undone."))
        }
        .animation(.snappy(duration: 0.25), value: model.account.phase)
        .quickLookPreview($model.preview)
        .sheet(item: $model.composing) { ComposerView(draft: $0, model: model).environment(model) }
        .sheet(isPresented: Binding(get: { model.drive != nil }, set: { if !$0 { model.engine.closeDrive() } })) {
            DriveFolderPicker().environment(model)
        }
    }
}

/// Mailboxes, the list and the mail: three columns on the iPad, a stack on the iPhone that
/// opens on all inboxes, as Mail does.
struct MainView: View {
    @Environment(AppModel.self) private var model
    @State private var column: NavigationSplitViewColumn = .content

    var body: some View {
        @Bindable var model = model
        NavigationSplitView(preferredCompactColumn: $column) {
            MailboxesScreen()
        } content: {
            ListScreen()
        } detail: {
            if model.selected != nil {
                ReaderScreen()
            } else {
                ContentUnavailableView(L("No mail selected"), systemImage: "envelope")
            }
        }
        .onChange(of: model.place) { _, place in
            if let place { model.show(place) }
        }
        .modifier(ReadingLayout(pane: model.settings.readingPane))
        .onChange(of: model.selected) { _, reference in
            model.open(reference)
            if reference == nil {
                column = .content
            } else if model.selected == reference {
                column = .detail
            }
        }
    }
}

/// The list beside the mail, or the mail over the whole width with the list on demand.
private struct ReadingLayout: ViewModifier {
    let pane: ReadingPane

    func body(content: Content) -> some View {
        switch pane {
        case .split: content.navigationSplitViewStyle(.balanced)
        case .list: content.navigationSplitViewStyle(.prominentDetail)
        }
    }
}

struct SignInView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(spacing: 18) {
            Spacer()
            Image("Logo")
                .resizable()
                .frame(width: 96, height: 96)
                .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                .shadow(color: .black.opacity(0.12), radius: 12, y: 4)
            Text(L("Welcome to Mail"))
                .font(.title.weight(.semibold))
                .multilineTextAlignment(.center)
            Text(L("The mail of all your workspaces in one place."))
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            if let problem = model.account.problem {
                Text(problem).foregroundStyle(.red).multilineTextAlignment(.center)
            }
            Spacer()
            if model.account.phase == .signingIn {
                HStack(spacing: 10) {
                    ProgressView()
                    Text(L("Signing in …")).foregroundStyle(.secondary)
                }
                .frame(height: 50)
            } else {
                Button {
                    model.signIn()
                } label: {
                    Text(L("Sign in with OpenBase.one"))
                        .font(.headline)
                        .frame(maxWidth: .infinity)
                        .frame(height: 50)
                }
                .buttonStyle(.borderedProminent)
                .buttonBorderShape(.roundedRectangle(radius: 14))
            }
        }
        .padding(.horizontal, 28)
        .padding(.bottom, 24)
        .frame(maxWidth: 480)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(uiColor: .systemBackground))
    }
}
