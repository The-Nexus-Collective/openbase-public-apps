import AppKit
import ScreenCaptureKit
import SwiftUI

/// The web app's screen-share mark (Lucide's monitor-up), so the button reads the same everywhere.
struct MonitorUp: Shape {
    func path(in rect: CGRect) -> Path {
        let s = min(rect.width, rect.height) / 24
        let o = CGPoint(x: rect.midX - 12 * s, y: rect.midY - 12 * s)
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: o.x + x * s, y: o.y + y * s) }
        var path = Path()
        path.addRoundedRect(in: CGRect(origin: p(2, 3), size: CGSize(width: 20 * s, height: 14 * s)), cornerSize: CGSize(width: 2 * s, height: 2 * s))
        path.move(to: p(9, 10)); path.addLine(to: p(12, 7)); path.addLine(to: p(15, 10))
        path.move(to: p(12, 13)); path.addLine(to: p(12, 7))
        path.move(to: p(12, 17)); path.addLine(to: p(12, 21))
        path.move(to: p(8, 21)); path.addLine(to: p(16, 21))
        return path
    }
}

struct MonitorUpIcon: View {
    var size: CGFloat = 18

    var body: some View {
        MonitorUp()
            .stroke(style: StrokeStyle(lineWidth: size / 11, lineCap: .round, lineJoin: .round))
            .frame(width: size, height: size)
    }
}

/// One screen or window the person may share: what the engine can capture, with a picture of it
/// and the app it belongs to where the Mac lets the program see them.
struct ShareChoice: Identifiable {
    let window: Bool
    let source: UInt64
    let name: String
    let detail: String?
    let app: NSImage?
    var id: String { "\(window ? "w" : "s")\(source)" }
}

@Observable
@MainActor
final class ShareChoices {
    var screens: [ShareChoice] = []
    var windows: [ShareChoice] = []
    var pictures: [String: CGImage] = [:]
    var loaded = false

    func load(engine: Engine, demo: Bool) async {
        let (screenSources, windowSources) = await Task.detached {
            (engine.meetingScreenSources(window: false), engine.meetingScreenSources(window: true))
        }.value
        // Without the screen recording permission this fails: the choices still come, without pictures.
        let content = demo ? nil : try? await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        let own = ProcessInfo.processInfo.processIdentifier
        var shots: [(String, SCContentFilter, CGSize)] = []

        screens = screenSources.enumerated().map { index, source in
            let display = content?.displays.first { UInt64($0.displayID) == source.id }
            let choice = ShareChoice(window: false, source: source.id, name: source.title.isEmpty ? L("Screen %@", String(index + 1)) : source.title, detail: nil, app: nil)
            if let display { shots.append((choice.id, SCContentFilter(display: display, excludingWindows: []), display.frame.size)) }
            return choice
        }
        windows = windowSources.compactMap { source in
            let window = content?.windows.first { UInt64($0.windowID) == source.id }
            if content != nil {
                // Only windows in sight and big enough to show; never the program's own.
                guard let window, window.windowLayer == 0, window.frame.width >= 80, window.frame.height >= 60,
                      window.owningApplication?.processID != own else { return nil }
            }
            let app = window?.owningApplication
            let name = app?.applicationName ?? source.title
            let title = window?.title ?? source.title
            let choice = ShareChoice(
                window: true, source: source.id, name: name.isEmpty ? title : name,
                detail: title.isEmpty || title == name ? nil : title,
                app: app.flatMap { NSRunningApplication(processIdentifier: $0.processID)?.icon })
            if let window { shots.append((choice.id, SCContentFilter(desktopIndependentWindow: window), window.frame.size)) }
            return choice
        }
        loaded = true

        for (id, filter, size) in shots {
            let config = SCStreamConfiguration()
            let scale = min(480 / max(size.width, 1), 1)
            config.width = max(Int(size.width * scale), 2)
            config.height = max(Int(size.height * scale), 2)
            config.showsCursor = false
            if let image = try? await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config) {
                pictures[id] = image
            }
        }
    }
}

/// Before sharing, as in Google Meet: the whole screen or one window, each shown as it looks now.
struct ScreenChooser: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var choices = ShareChoices()
    @State private var windows = false
    @State private var chosen: String?

    private var shown: [ShareChoice] { windows ? choices.windows : choices.screens }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(L("What do you want to share?")).font(.title3.weight(.semibold))
            Picker("", selection: $windows) {
                Text(L("Entire screen")).tag(false)
                Text(L("Window")).tag(true)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .fixedSize()
            ScrollView {
                if !choices.loaded {
                    ProgressView().controlSize(.small).frame(maxWidth: .infinity, minHeight: 200)
                } else if shown.isEmpty {
                    VStack(spacing: 10) {
                        Text(windows ? L("No window to share is open.") : L("Meet may not record the screen yet – allow it in System Settings under Privacy."))
                            .multilineTextAlignment(.center)
                            .foregroundStyle(.secondary)
                        if !windows {
                            Button(L("Open System Settings")) {
                                if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") { NSWorkspace.shared.open(url) }
                            }
                        }
                    }
                    .frame(maxWidth: .infinity, minHeight: 200)
                    .padding(.horizontal, 40)
                } else {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 180, maximum: 260), spacing: 14)], spacing: 14) {
                        ForEach(shown) { choice in
                            ShareTile(choice: choice, picture: choices.pictures[choice.id], chosen: chosen == choice.id)
                                .onTapGesture(count: 2) { share(choice) }
                                .onTapGesture { chosen = choice.id }
                        }
                    }
                    .padding(4)
                }
            }
            .frame(minHeight: 300)
            HStack {
                Spacer()
                Button(L("Cancel")) { dismiss() }
                    .keyboardShortcut(.cancelAction)
                Button(L("Share")) { if let choice = shown.first(where: { $0.id == chosen }) { share(choice) } }
                    .keyboardShortcut(.defaultAction)
                    .disabled(!shown.contains { $0.id == chosen })
            }
        }
        .padding(20)
        .frame(width: 640, height: 500)
        .task { await choices.load(engine: model.engine, demo: model.demo); pickFirst() }
        .onChange(of: windows) { pickFirst() }
    }

    private func pickFirst() {
        if !shown.contains(where: { $0.id == chosen }) { chosen = shown.first?.id }
    }

    private func share(_ choice: ShareChoice) {
        model.engine.meetingShareScreen(window: choice.window, source: choice.source)
        dismiss()
    }
}

struct ShareTile: View {
    let choice: ShareChoice
    let picture: CGImage?
    let chosen: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ZStack {
                RoundedRectangle(cornerRadius: 8).fill(.white.opacity(0.06))
                if let picture {
                    Image(decorative: picture, scale: 1).resizable().aspectRatio(contentMode: .fit).padding(6)
                } else {
                    MonitorUpIcon(size: 28).foregroundStyle(.secondary)
                }
            }
            .aspectRatio(16 / 10, contentMode: .fit)
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(chosen ? Color.accentColor : .clear, lineWidth: 3))
            HStack(spacing: 6) {
                if let app = choice.app { Image(nsImage: app).resizable().frame(width: 16, height: 16) }
                Text(choice.name).font(.callout.weight(.medium)).lineLimit(1)
            }
            if let detail = choice.detail {
                Text(detail).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(chosen ? [.isButton, .isSelected] : .isButton)
    }
}
