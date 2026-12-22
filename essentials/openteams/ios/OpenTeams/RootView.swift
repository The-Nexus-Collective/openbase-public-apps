import QuickLook
import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var model
    @AppStorage(Appearance.key) private var appearance = Appearance.automatic

    var body: some View {
        @Bindable var model = model
        @Bindable var call = model.call
        ZStack(alignment: .top) {
            switch model.account.phase {
            case .starting:
                Color(uiColor: .systemBackground).ignoresSafeArea()
            case .signedOut, .signingIn:
                SignInView().transition(.opacity)
            case .ready:
                // A plain stack, not a safe-area inset: an inset around the tab view sends the
                // message list's collection view into a layout loop.
                VStack(spacing: 0) {
                    if let view = call.view, !call.open {
                        CallBar(view: view)
                            .padding(.horizontal, 12)
                            .padding(.bottom, 6)
                    }
                    MainView()
                }
                .transition(.opacity)
            }
            if let ring = model.ring, model.account.phase == .ready {
                RingCard(ring: ring, workspaces: model.account.workspaces.count)
                    .padding(.horizontal, 12)
                    .transition(.move(edge: .top).combined(with: .opacity))
                    .zIndex(3)
            }
            if let banner = model.banner, call.view == nil, !call.open, model.ring == nil, !model.searching {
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
        .animation(.snappy(duration: 0.25), value: model.ring)
        .quickLookPreview($model.preview)
        .fullScreenCover(isPresented: Binding(get: { model.viewing != nil }, set: { if !$0 { model.viewing = nil } })) {
            ImageViewerScreen().environment(model).presentationBackground(.clear)
        }
        .sheet(item: $model.profile) { ProfileSheet(profile: $0).environment(model) }
        .sheet(item: $model.reacted) { ReactedSheet(reacted: $0) }
        .sheet(isPresented: $model.editingStatus) { StatusSheet().environment(model) }
        .fullScreenCover(isPresented: $model.catchingUp) { CatchUpScreen().environment(model) }
        .fullScreenCover(isPresented: $call.open) { CallScreen().environment(model).environment(call) }
        // A call answered while catching up (on the phone's call screen) takes the screen.
        .onChange(of: call.open) { _, open in if open { model.catchingUp = false } }
        .task { Tour.run(model) }
        .onAppear {
            appearance.apply()
            if model.account.phase != .starting { Metrics.firstFrame() }
        }
        .onChange(of: appearance) { _, new in new.apply() }
    }
}

extension ProfileView: Identifiable {
    public var id: String { person.id }
}

/// Who someone is: their picture, their role in the workspace, how they are reachable, the
/// status they wrote, and the way into the direct conversation with them.
struct ProfileSheet: View {
    @Environment(AppModel.self) private var model
    let profile: ProfileView

    var body: some View {
        VStack(spacing: 14) {
            Avatar(person: profile.person, size: 96)
            VStack(spacing: 4) {
                Text(profile.me ? "\(profile.person.name) (\(L("you")))" : profile.person.name)
                    .font(.title2.weight(.semibold))
                    .multilineTextAlignment(.center)
                if !profile.role.isEmpty { Text(profile.role).foregroundStyle(.secondary) }
                HStack(spacing: 6) {
                    Circle().fill(profile.person.online ? Color.green : Color.secondary.opacity(0.4)).frame(width: 8, height: 8)
                    Text(profile.availability).foregroundStyle(.secondary)
                }
                .accessibilityElement(children: .combine)
            }
            if !profile.status.isEmpty {
                Text(profile.status).multilineTextAlignment(.center)
            }
            HStack(spacing: 10) {
                Button { model.message(profile.person.id) } label: {
                    Label(L("Message"), systemImage: "bubble.left")
                        .font(.headline)
                        .frame(maxWidth: .infinity)
                        .frame(height: 50)
                }
                .primaryButton()
                if !profile.me {
                    Button {
                        model.profile = nil
                        model.engine.huddleWith(person: profile.person.id, microphoneDevice: nil, speakerDevice: nil)
                    } label: {
                        Label(L("Huddle"), systemImage: "headphones")
                            .font(.headline)
                            .frame(maxWidth: .infinity)
                            .frame(height: 50)
                    }
                    .buttonStyle(.bordered)
                }
            }
            .buttonBorderShape(.roundedRectangle(radius: 14))
            .padding(.top, 6)
            if !profile.me {
                if profile.blocked {
                    Text(L("Blocked: you don't see their messages and get no notifications from them."))
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                }
                Button(profile.blocked ? L("Unblock") : L("Block"), role: profile.blocked ? nil : .destructive) {
                    model.engine.block(person: profile.person.id, blocked: !profile.blocked)
                }
                .font(.callout)
            }
        }
        .padding(.horizontal, 24)
        .padding(.top, 28)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .presentationDetents([.medium])
        .presentationDragIndicator(.visible)
        // The system's glass lets the messages behind show through the name and the status.
        .presentationBackground(Color(uiColor: .systemBackground))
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
                    .font(.body)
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
            Text(L("Welcome to Teams"))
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
                    Text(L("Sign in with OpenBase.one"))
                        .font(.headline)
                        .frame(maxWidth: .infinity)
                        .frame(height: 50)
                }
                .primaryButton()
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
