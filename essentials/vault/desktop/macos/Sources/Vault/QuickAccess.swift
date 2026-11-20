import AppKit
import Carbon.HIToolbox
import Observation
import SwiftUI

final class QuickPanel: NSPanel {
    var onKey: ((NSEvent) -> Bool)?

    override var canBecomeKey: Bool { true }

    override func sendEvent(_ event: NSEvent) {
        if event.type == .keyDown, onKey?(event) == true { return }
        super.sendEvent(event)
    }
}

@Observable
@MainActor
final class QuickAccess: NSObject, NSWindowDelegate {
    @ObservationIgnored private let model: AppModel
    @ObservationIgnored private var panel: QuickPanel?
    @ObservationIgnored private var hotKey: EventHotKeyRef?
    var query = ""
    var selection = 0
    var focus = 0

    init(model: AppModel) {
        self.model = model
        super.init()
        register()
    }

    private func register() {
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, _, data in
            guard let data else { return noErr }
            let quick = Unmanaged<QuickAccess>.fromOpaque(data).takeUnretainedValue()
            MainActor.assumeIsolated { quick.toggle() }
            return noErr
        }, 1, &spec, Unmanaged.passUnretained(self).toOpaque(), nil)
        let id = EventHotKeyID(signature: OSType(0x5641_4C54), id: 1)
        RegisterEventHotKey(UInt32(kVK_Space), UInt32(optionKey | shiftKey), id, GetApplicationEventTarget(), 0, &hotKey)
    }

    var rows: [QuickRow] { model.quick.items }

    var selected: QuickRow? { rows.indices.contains(selection) ? rows[selection] : nil }

    func toggle() {
        if panel?.isVisible == true { hide() } else { show() }
    }

    func show() {
        let panel = self.panel ?? makePanel()
        self.panel = panel
        query = ""
        selection = 0
        focus += 1
        model.engine.quickSearch(query: "")
        if let screen = NSScreen.main {
            let frame = screen.visibleFrame
            panel.setFrameOrigin(NSPoint(x: frame.midX - panel.frame.width / 2, y: frame.maxY - frame.height / 4 - panel.frame.height / 2))
        }
        panel.makeKeyAndOrderFront(nil)
    }

    func hide() {
        panel?.orderOut(nil)
        model.engine.quickSearch(query: nil)
    }

    func search(_ text: String) {
        selection = 0
        model.engine.quickSearch(query: text)
    }

    func copy(_ field: Field) {
        guard let row = selected else { return }
        model.engine.quickCopy(workspace: row.workspace, vault: row.vault, item: row.id, field: field)
        hide()
    }

    func open() {
        guard let row = selected else { return }
        hide()
        if model.account.current != row.workspace { model.engine.selectWorkspace(id: row.workspace) }
        model.engine.selectVault(id: row.vault)
        model.engine.openItem(vault: row.vault, item: row.id)
        showMain()
    }

    func unlock(_ workspace: WorkspaceView) {
        hide()
        model.engine.selectWorkspace(id: workspace.id)
        showMain()
    }

    private func showMain() {
        NSApp.activate(ignoringOtherApps: true)
        guard let window = NSApp.windows.first(where: { !($0 is NSPanel) && $0.canBecomeMain }) else { return }
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
    }

    private func key(_ event: NSEvent) -> Bool {
        let modifiers = event.modifierFlags.intersection(.deviceIndependentFlagsMask).subtracting([.numericPad, .function])
        if modifiers == .command {
            switch event.charactersIgnoringModifiers?.lowercased() {
            case "c": copy(.username)
            case "t": copy(.totp)
            case "o": open()
            default: return false
            }
            return true
        }
        guard modifiers.isEmpty else { return false }
        switch Int(event.keyCode) {
        case kVK_Escape: hide()
        case kVK_DownArrow: selection = min(selection + 1, max(rows.count - 1, 0))
        case kVK_UpArrow: selection = max(selection - 1, 0)
        case kVK_Return, kVK_ANSI_KeypadEnter: copy(.password)
        default: return false
        }
        return true
    }

    private func makePanel() -> QuickPanel {
        let panel = QuickPanel(
            contentRect: NSRect(x: 0, y: 0, width: 640, height: 420),
            styleMask: [.nonactivatingPanel, .titled, .fullSizeContentView],
            backing: .buffered,
            defer: true
        )
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true
        panel.isMovableByWindowBackground = true
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        for button in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] {
            panel.standardWindowButton(button)?.isHidden = true
        }
        panel.delegate = self
        panel.onKey = { [weak self] event in self?.key(event) ?? false }
        panel.contentView = NSHostingView(rootView: QuickAccessView().environment(model).environment(self))
        return panel
    }

    func windowDidResignKey(_ notification: Notification) {
        if panel?.isVisible == true { hide() }
    }
}

struct QuickAccessView: View {
    @Environment(AppModel.self) private var model
    @Environment(QuickAccess.self) private var quick
    @FocusState private var focused: Bool

    var body: some View {
        @Bindable var quick = quick
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                TextField("Search Vault", text: $quick.query)
                    .textFieldStyle(.plain)
                    .font(.title3)
                    .focused($focused)
                    .onChange(of: quick.query) { _, text in quick.search(text) }
            }
            .padding(14)
            Divider()
            ScrollViewReader { proxy in
                List {
                    ForEach(Array(model.quick.items.enumerated()), id: \.offset) { index, row in
                        QuickRowView(row: row, selected: index == quick.selection)
                            .id(index)
                            .contentShape(Rectangle())
                            .onTapGesture(count: 2) { quick.selection = index; quick.copy(.password) }
                            .onTapGesture { quick.selection = index }
                    }
                    ForEach(model.quick.locked, id: \.id) { workspace in
                        Button { quick.unlock(workspace) } label: {
                            Label("Unlock \(workspace.name)", systemImage: "lock")
                        }
                        .buttonStyle(.link)
                    }
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
                .onChange(of: quick.selection) { _, index in proxy.scrollTo(index) }
                .overlay {
                    if model.quick.items.isEmpty && model.quick.locked.isEmpty {
                        Text(quick.query.isEmpty ? "No items" : "No matching items").foregroundStyle(.secondary)
                    }
                }
            }
            Divider()
            HStack(spacing: 14) {
                Text("↩ Copy password")
                Text("⌘C Username")
                Text("⌘T One-time code")
                Text("⌘O Open")
                Spacer()
                Text("esc Close")
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
        }
        .frame(width: 640, height: 420)
        .background(.regularMaterial)
        .onAppear { focused = true }
        .onChange(of: quick.focus) { focused = true }
    }
}

struct QuickRowView: View {
    let row: QuickRow
    let selected: Bool

    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(row.title).lineLimit(1)
                if !row.detail.isEmpty {
                    Text(row.detail).font(.caption).foregroundStyle(selected ? .white.opacity(0.85) : .secondary).lineLimit(1)
                }
            }
            Spacer()
            Text("\(row.workspaceName) · \(row.vaultName)")
                .font(.caption)
                .foregroundStyle(selected ? .white.opacity(0.85) : .secondary)
                .lineLimit(1)
        }
        .padding(.vertical, 4)
        .padding(.horizontal, 8)
        .foregroundStyle(selected ? .white : .primary)
        .background(selected ? Color.accentColor : .clear, in: RoundedRectangle(cornerRadius: 6))
        .listRowSeparator(.hidden)
    }
}
