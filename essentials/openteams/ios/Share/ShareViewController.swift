import Observation
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// "Teilen" from any app: what was shared goes into a conversation the person picks. The
/// extension opens the same store as the app; files go up in the system's background session,
/// so they arrive even when the extension is long closed, and the app sends the message once
/// they are there if the extension could not wait.
final class ShareViewController: UIViewController {
    private var model: ShareModel?

    override func viewDidLoad() {
        super.viewDidLoad()
        let model = ShareModel(context: extensionContext)
        self.model = model
        let host = UIHostingController(rootView: ShareView().environment(model))
        addChild(host)
        host.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(host.view)
        NSLayoutConstraint.activate([
            host.view.topAnchor.constraint(equalTo: view.topAnchor),
            host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
        host.didMove(toParent: self)
    }
}

@Observable
@MainActor
final class ShareModel {
    enum Stage: Equatable {
        case reading, ready, sending, failed(String)
    }

    let engine: Engine
    @ObservationIgnored private let context: NSExtensionContext?
    @ObservationIgnored private let bridge = ShareBridge()
    var account: AccountView
    var sidebar: SidebarView
    var text = ""
    var files: [NewFile] = []
    var stage = Stage.reading
    var chosen: String?

    init(context: NSExtensionContext?) {
        self.context = context
        engine = Host.engine(demo: Host.demo)
        account = engine.account()
        sidebar = engine.sidebar()
        bridge.model = self
        engine.listen(listener: bridge)
        if !Host.demo { Uploads.shared.attach(engine) }
        engine.setFocused(focused: false)
        Task { await read() }
    }

    func refresh(_ topics: [Topic]) {
        for topic in topics {
            switch topic {
            case .account:
                let next = engine.account()
                if next != account { account = next }
            case .sidebar:
                let next = engine.sidebar()
                if next != sidebar { sidebar = next }
            default: break
            }
        }
    }

    var rows: [RowView] {
        var seen = Set<String>()
        return sidebar.sections.flatMap(\.rows).filter { seen.insert($0.id).inserted }
    }

    private func read() async {
        let items = context?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
        var texts: [String] = []
        for item in items {
            if let body = item.attributedContentText?.string.trimmingCharacters(in: .whitespacesAndNewlines), !body.isEmpty {
                texts.append(body)
            }
            for provider in item.attachments ?? [] {
                if let file = await Self.file(provider) {
                    files.append(file)
                } else if let url = await Self.webURL(provider) {
                    if !texts.contains(where: { $0.contains(url) }) { texts.append(url) }
                } else if let plain = await Self.plainText(provider), !texts.contains(plain) {
                    texts.append(plain)
                }
            }
        }
        text = texts.joined(separator: "\n")
        stage = .ready
    }

    private static func file(_ provider: NSItemProvider) async -> NewFile? {
        let fileTypes = provider.registeredTypeIdentifiers.compactMap { UTType($0) }.filter { type in
            !type.conforms(to: .url) && !type.conforms(to: .text)
        }
        guard let type = fileTypes.first(where: { $0.conforms(to: .image) || $0.conforms(to: .movie) }) ?? fileTypes.first(where: { $0.conforms(to: .data) }) else {
            return nil
        }
        let suggested = provider.suggestedName
        return await withCheckedContinuation { cont in
            provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                guard let url else {
                    cont.resume(returning: nil)
                    return
                }
                let name = suggested.map { url.pathExtension.isEmpty ? $0 : $0 + "." + url.pathExtension } ?? url.lastPathComponent
                cont.resume(returning: Host.adopt(url, name: name, demo: Host.demo))
            }
        }
    }

    private static func webURL(_ provider: NSItemProvider) async -> String? {
        guard provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) else { return nil }
        return await withCheckedContinuation { cont in
            _ = provider.loadObject(ofClass: URL.self) { url, _ in
                cont.resume(returning: url.flatMap { $0.isFileURL ? nil : $0.absoluteString })
            }
        }
    }

    private static func plainText(_ provider: NSItemProvider) async -> String? {
        guard provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) else { return nil }
        return await withCheckedContinuation { cont in
            _ = provider.loadObject(ofClass: String.self) { text, _ in
                cont.resume(returning: text?.trimmingCharacters(in: .whitespacesAndNewlines))
            }
        }
    }

    func send() {
        guard let chosen, let workspace = account.current else { return }
        stage = .sending
        engine.sendTo(workspace: workspace, channel: chosen, text: text.trimmingCharacters(in: .whitespacesAndNewlines), files: files)
        Task { @MainActor in
            let deadline = Date().addingTimeInterval(8)
            try? await Task.sleep(for: .milliseconds(300))
            while engine.unsent() > 0 && Date() < deadline {
                try? await Task.sleep(for: .milliseconds(200))
            }
            context?.completeRequest(returningItems: nil)
        }
    }

    func cancel() {
        for file in files { try? FileManager.default.removeItem(at: URL(fileURLWithPath: file.path).deletingLastPathComponent()) }
        context?.cancelRequest(withError: NSError(domain: NSCocoaErrorDomain, code: NSUserCancelledError))
    }
}

final class ShareBridge: Listener, @unchecked Sendable {
    weak var model: ShareModel?

    func changed(topics: [Topic]) {
        DispatchQueue.main.async { [weak self] in
            MainActor.assumeIsolated { self?.model?.refresh(topics) }
        }
    }

    func openUrl(url: String) {}
    func openFile(path: String) {}
}

struct ShareView: View {
    @Environment(ShareModel.self) private var model
    @State private var query = ""

    var body: some View {
        @Bindable var model = model
        NavigationStack {
            Group {
                switch model.account.phase {
                case .starting:
                    ProgressView()
                case .signedOut, .signingIn:
                    ContentUnavailableView(L("Not signed in"), systemImage: "person.crop.circle.badge.exclamationmark", description: Text(L("Sign in to the OpenTeams app first.")))
                case .ready:
                    list
                }
            }
            .navigationTitle("OpenTeams")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(L("Cancel")) { model.cancel() } }
                ToolbarItem(placement: .confirmationAction) {
                    if model.stage == .sending {
                        ProgressView()
                    } else {
                        Button(L("Send")) { model.send() }
                            .fontWeight(.semibold)
                            .disabled(model.chosen == nil || model.stage != .ready || (model.text.isEmpty && model.files.isEmpty))
                    }
                }
            }
        }
    }

    private var list: some View {
        @Bindable var model = model
        return List {
            Section {
                TextField(L("Message"), text: $model.text, axis: .vertical)
                    .lineLimit(2...6)
                if !model.files.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(model.files, id: \.path) { file in
                                DiskImage(path: file.path, pixels: 180) {
                                    Image(systemName: "doc").font(.title2).foregroundStyle(.secondary)
                                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                                        .background(Color(uiColor: .secondarySystemBackground))
                                }
                                .frame(width: 60, height: 60)
                                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                .accessibilityLabel(file.name)
                            }
                        }
                    }
                }
            }
            if model.account.workspaces.count > 1 {
                Section {
                    Picker(L("Workspace"), selection: Binding(get: { model.account.current ?? "" }, set: { id in
                        model.chosen = nil
                        model.engine.selectWorkspace(id: id)
                    })) {
                        ForEach(model.account.workspaces, id: \.id) { w in Text(w.name).tag(w.id) }
                    }
                }
            }
            Section(L("Send to")) {
                ForEach(filtered, id: \.id) { row in
                    Button {
                        model.chosen = row.id
                    } label: {
                        HStack(spacing: 10) {
                            icon(row).frame(width: 24)
                            Text(row.title).foregroundStyle(.primary).lineLimit(1)
                            Spacer()
                            if model.chosen == row.id { Image(systemName: "checkmark").foregroundStyle(Color.accentColor).fontWeight(.semibold) }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .searchable(text: $query, prompt: L("Search conversations"))
        .overlay {
            if !model.sidebar.loaded && model.rows.isEmpty { ProgressView() }
        }
    }

    private var filtered: [RowView] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return q.isEmpty ? model.rows : model.rows.filter { $0.title.lowercased().contains(q) }
    }

    @ViewBuilder private func icon(_ row: RowView) -> some View {
        switch row.kind {
        case .channel: Image(systemName: "number").foregroundStyle(.secondary)
        case .private: Image(systemName: "lock").foregroundStyle(.secondary)
        case .group: Image(systemName: "person.2").foregroundStyle(.secondary)
        case .direct:
            if let person = row.person { Avatar(person: person, size: 24) } else { Image(systemName: "person").foregroundStyle(.secondary) }
        }
    }
}
