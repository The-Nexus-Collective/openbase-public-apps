import QuickLook
import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        ZStack(alignment: .top) {
            switch model.account.phase {
            case .starting:
                Color(uiColor: .systemBackground).ignoresSafeArea()
            case .signedOut, .signingIn:
                SignInView().transition(.opacity)
            case .ready:
                MainView().transition(.opacity)
            }
            if let banner = model.banner {
                AlertBanner(alert: banner)
                    .padding(.horizontal, 12)
                    .transition(.move(edge: .top).combined(with: .opacity))
                    .zIndex(2)
            }
        }
        .overlay(alignment: .bottom) {
            if let notice = model.notice {
                NoticeToast(text: notice)
                    .padding(.bottom, 96)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.snappy(duration: 0.25), value: model.account.phase)
        .quickLookPreview($model.preview)
        .task { Tour.run(model) }
        .onAppear { if model.account.phase != .starting { Metrics.firstFrame() } }
    }
}

struct NoticeToast: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.callout)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(.regularMaterial, in: Capsule())
            .shadow(color: .black.opacity(0.15), radius: 12, y: 4)
            .padding(.horizontal, 24)
    }
}

/// A message from elsewhere while the app is in front; a tap opens it, a swipe up hides it.
struct AlertBanner: View {
    @Environment(AppModel.self) private var model
    let alert: AlertView

    var body: some View {
        Button { model.openBanner() } label: {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "bubble.left.and.text.bubble.right.fill")
                    .font(.system(size: 17))
                    .foregroundStyle(Color.accentColor)
                    .frame(width: 32, height: 32)
                    .background(Color.accentColor.opacity(0.14), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(alert.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                    Text(alert.body).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
                }
                Spacer(minLength: 0)
            }
            .padding(12)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .shadow(color: .black.opacity(0.18), radius: 16, y: 6)
        }
        .buttonStyle(.plain)
        .gesture(DragGesture(minimumDistance: 8).onEnded { value in
            if value.translation.height < -10 { withAnimation(.snappy) { model.banner = nil } }
        })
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
            Text(L("Welcome to OpenTeams"))
                .font(.title.weight(.semibold))
                .multilineTextAlignment(.center)
            Text(L("Channels, direct messages and threads of your workspace."))
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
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
                    Text(L("Sign in with Openbase"))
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
