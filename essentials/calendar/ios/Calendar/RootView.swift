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
        .overlay(alignment: .bottom) {
            if let notice = model.notice {
                HStack(spacing: 14) {
                    Text(notice.text)
                        .font(.callout)
                        .multilineTextAlignment(.center)
                    if notice.undo {
                        Button(L("Undo")) { model.undo() }
                            .font(.callout.weight(.semibold))
                    }
                }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(.regularMaterial, in: Capsule())
                    .shadow(color: .black.opacity(0.15), radius: 12, y: 4)
                    .padding(.horizontal, 24)
                    .padding(.bottom, 72)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.snappy(duration: 0.25), value: model.account.phase)
        .sheet(item: $model.editing) { EditorView(state: $0).environment(model) }
        .sheet(isPresented: $model.showsCalendars) { CalendarsSheet().environment(model) }
    }
}

/// The agenda of every workspace, and the event: side by side on the iPad, a stack on the iPhone.
struct MainView: View {
    @Environment(AppModel.self) private var model
    @State private var column: NavigationSplitViewColumn = .sidebar

    var body: some View {
        @Bindable var model = model
        NavigationSplitView(preferredCompactColumn: $column) {
            AgendaScreen()
        } detail: {
            if model.selected != nil {
                EventScreen()
            } else {
                ContentUnavailableView(L("No event selected"), systemImage: "calendar")
            }
        }
        .onChange(of: model.selected) { _, key in
            model.open(key)
            column = key == nil ? .sidebar : .detail
        }
        // Back on the iPhone: the Day view has no list selection that clears itself.
        .onChange(of: column) { _, now in
            if now == .sidebar && model.selected != nil { model.selected = nil }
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
            Text(L("Welcome to Calendar"))
                .font(.title.weight(.semibold))
                .multilineTextAlignment(.center)
            Text(L("The calendars of all your workspaces in one place."))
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
