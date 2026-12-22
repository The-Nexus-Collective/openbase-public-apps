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
                Text(notice)
                    .font(.callout)
                    .multilineTextAlignment(.center)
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
        .deviceAlert(model)
        .sheet(item: $model.planning) { PlanSheet(planning: $0).environment(model) }
        .sheet(isPresented: $model.showsNew) { NewMeetingSheet().environment(model) }
        .sheet(isPresented: $model.showsJoin) { JoinSheet().environment(model) }
        .sheet(isPresented: entering) {
            if let entering = model.entering { EnteringSheet(entering: entering).environment(model) }
        }
        .fullScreenCover(isPresented: $model.showsCall) { CallCover().environment(model) }
    }

    private var entering: Binding<Bool> {
        Binding(get: { !model.showsJoin && model.entering != nil }, set: { if !$0 { model.engine.cancelEnter() } })
    }
}

/// The meetings of every workspace, and the open one: side by side on the iPad, a stack on the
/// iPhone. A running call the person closed stays reachable in a bar.
struct MainView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.horizontalSizeClass) private var size
    @State private var column: NavigationSplitViewColumn = .sidebar

    var body: some View {
        NavigationSplitView(preferredCompactColumn: $column) {
            HomeScreen().callBar(size == .compact)
        } detail: {
            Group {
                if model.selected != nil {
                    RoomScreen()
                } else {
                    ContentUnavailableView(L("No meeting selected"), systemImage: "video")
                }
            }
            .callBar(true)
        }
        .onChange(of: model.selected) { _, key in
            model.open(key)
            column = key == nil ? .sidebar : .detail
        }
    }
}

private extension View {
    /// The running call's bar under the navigation bar, so it covers none of the bar's buttons.
    /// Side by side it goes over the meeting only, so it shows once.
    func callBar(_ shown: Bool) -> some View { modifier(CallBarInset(shown: shown)) }
}

private struct CallBarInset: ViewModifier {
    @Environment(AppModel.self) private var model
    let shown: Bool

    func body(content: Content) -> some View {
        content.safeAreaInset(edge: .top) {
            if shown, let meeting = model.meeting, !model.showsCall, meeting.phase == .live || meeting.phase == .reconnecting {
                CallBar(meeting: meeting).padding(.horizontal, 16).padding(.bottom, 6)
            }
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
            Text(L("Welcome to Meet"))
                .font(.title.weight(.semibold))
                .multilineTextAlignment(.center)
            Text(L("The meetings of all your workspaces in one place."))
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
