import AppKit
import Carbon.HIToolbox
import Observation
import SwiftUI
import VaultText

final class QuickPanel: NSPanel {
    var onKey: ((NSEvent) -> Bool)?

    override var canBecomeKey: Bool { true }

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        if onKey?(event) == true { return true }
        return super.performKeyEquivalent(with: event)
    }

    override func sendEvent(_ event: NSEvent) {
        if event.type == .keyDown, onKey?(event) == true { return }
        super.sendEvent(event)
    }
}

struct QuickField: Identifiable {
    let id: Int
    let field: Field
    let label: String
    let value: String
}

@Observable
@MainActor
final class QuickAccess: NSObject, NSWindowDelegate {
    @ObservationIgnored private let model: AppModel
    @ObservationIgnored private var panel: QuickPanel?
    @ObservationIgnored private var pending: String?
    @ObservationIgnored private var serial = 0
    @ObservationIgnored private var prompted = false
    var query = ""
    var selection = 0
    var focus = 0
    var detail = false
    var detailSelection = 0
    var message: String?
    var unlocking: WorkspaceView?
    var password = ""

    init(model: AppModel) {
        self.model = model
        super.init()
    }

    var visible: Bool { panel?.isVisible == true }

    var showsRecent: Bool { query.trimmingCharacters(in: .whitespaces).isEmpty && !model.quick.recent.isEmpty }

    var recentCount: Int { showsRecent ? model.quick.recent.count : 0 }

    var rows: [QuickRow] {
        guard showsRecent else { return model.quick.items }
        let recent = model.quick.recent
        return recent + model.quick.items.filter { row in !recent.contains { $0.workspace == row.workspace && $0.vault == row.vault && $0.id == row.id } }
    }

    var selected: QuickRow? {
        let rows = rows
        return rows.indices.contains(selection) ? rows[selection] : nil
    }

    var selectedKey: String {
        selected.map { "\($0.workspace)/\($0.vault)/\($0.id)" } ?? ""
    }

    var item: ItemView? {
        guard let row = selected, let picked = model.quick.selected,
              picked.workspace == row.workspace, picked.item.vault == row.vault, picked.item.id == row.id else { return nil }
        return picked.item
    }

    var fields: [QuickField] {
        guard let item else { return [] }
        var list: [(Field, String, String)] = []
        if let username = item.username { list.append((.username, tr("quick.username"), username)) }
        if item.hasPassword { list.append((.password, tr("quick.password"), "••••••••")) }
        if item.hasTotp { list.append((.totp, tr("quick.oneTimeCode"), "••• •••")) }
        for section in item.sections {
            for field in section.fields {
                list.append((.concealed(section: section.index, field: field.index), shown(field.label.isEmpty ? section.title : field.label), field.value.map { fieldDisplay(kind: field.kind, value: $0) } ?? "••••••••"))
            }
        }
        return list.enumerated().map { QuickField(id: $0.offset, field: $0.element.0, label: $0.element.1, value: $0.element.2) }
    }

    var primary: Field {
        guard let item else { return .password }
        if let primary = item.primary { return primary }
        if item.hasPassword { return .password }
        if item.hasTotp { return .totp }
        return item.username == nil ? .password : .username
    }

    static func name(_ field: Field) -> String {
        switch field {
        case .username: tr("quick.username")
        case .password: tr("quick.password")
        case .totp: tr("quick.oneTimeCode")
        case .concealed: tr("quick.field")
        }
    }

    static func copyHint(_ field: Field) -> String {
        switch field {
        case .username: tr("quick.hintCopyUsername")
        case .password: tr("quick.hintCopyPassword")
        case .totp: tr("quick.hintCopyCode")
        case .concealed: tr("quick.hintCopyField")
        }
    }

    func toggle() {
        if visible { hide() } else { show() }
    }

    func show() {
        let panel = self.panel ?? makePanel()
        self.panel = panel
        query = ""
        selection = 0
        detail = false
        message = nil
        pending = nil
        unlocking = nil
        password = ""
        focus += 1
        model.engine.quickSearch(query: "")
        if let screen = NSScreen.main {
            let frame = screen.visibleFrame
            panel.setFrameOrigin(NSPoint(x: frame.midX - panel.frame.width / 2, y: frame.maxY - frame.height / 4 - panel.frame.height / 2))
        }
        panel.makeKeyAndOrderFront(nil)
    }

    func hide() {
        if let request = model.touchIDSetup.target, request.source == .quickAccess { model.declineTouchID(request, later: true) }
        serial += 1
        pending = nil
        unlocking = nil
        password = ""
        panel?.orderOut(nil)
        model.engine.quickSearch(query: nil)
    }

    func search(_ text: String) {
        selection = 0
        detail = false
        message = nil
        model.engine.quickSearch(query: text)
    }

    func select(_ index: Int) {
        guard index != selection else { return }
        selection = index
        detail = false
        message = nil
    }

    func loadSelected() {
        guard let row = selected else { return }
        model.engine.quickSelect(workspace: row.workspace, vault: row.vault, item: row.id)
    }

    func copy(_ field: Field, label: String? = nil) {
        guard let row = selected else { return }
        pending = label ?? Self.name(field)
        message = nil
        model.engine.quickCopy(workspace: row.workspace, vault: row.vault, item: row.id, field: field)
    }

    func copied(seconds: Int) -> Bool {
        guard let label = pending, visible else { return false }
        pending = nil
        message = seconds > 0 ? tr("quick.copiedClears", ["label": label, "seconds": seconds]) : tr("quick.copied", ["label": label])
        serial += 1
        let current = serial
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(900))
            if self.serial == current { self.hide() }
        }
        return true
    }

    func tell(_ text: String) {
        guard visible else { return }
        pending = nil
        message = text
    }

    func showDetail(_ shown: Bool) {
        guard selected != nil else { return }
        detail = shown
        detailSelection = 0
    }

    func open() {
        guard let row = selected else { return }
        hide()
        model.openItemWindow(vault: row.vault, item: row.id, workspace: row.workspace)
    }

    func unlock(_ workspace: WorkspaceView) {
        model.changeWorkspace(to: workspace.id) { [weak self] in
            guard let self else { return }
            if !visible { show() }
            unlocking = workspace
            password = ""
            message = nil
            prompted = false
            promptTouchId()
        }
    }

    var unlockReady: Bool {
        guard let unlocking else { return false }
        return model.account.current == unlocking.id
    }

    var unlockBusy: Bool { unlockReady && (model.screen.state == .unlocking || model.hardwareKeyPending) }

    var canTouchId: Bool { unlockReady && model.screen.touchId && model.screen.quickUnlock && model.screen.passwordDue == nil }

    func promptTouchId() {
        guard !prompted, unlockReady, model.biometrics, canTouchId, model.screen.state == .locked else { return }
        prompted = true
        model.engine.quickUnlock()
    }

    func unlockWithHardwareKey() {
        guard unlockReady, !unlockBusy else { return }
        model.unlockWithHardwareKey(window: panel, stillCurrent: { [weak self] in self?.visible == true && self?.unlockReady == true },
                                    completion: model.manualCompletion(.quickAccess))
    }

    func submitUnlock() {
        guard unlockReady, !password.isEmpty, !unlockBusy else { return }
        model.unlockManually(password: password, from: .quickAccess)
        password = ""
    }

    func lockedChanged() {
        let locked = model.quick.locked
        if let unlocking, !locked.contains(where: { $0.id == unlocking.id }) {
            self.unlocking = nil
            password = ""
            focus += 1
            if visible { panel?.makeKeyAndOrderFront(nil) }
            return
        }
        guard unlocking == nil, visible, !locked.isEmpty, locked.count == model.account.workspaces.count else { return }
        if let first = locked.first(where: { $0.id == model.account.current }) ?? locked.first { unlock(first) }
    }

    private func move(_ delta: Int) {
        if detail {
            detailSelection = min(max(detailSelection + delta, 0), max(fields.count - 1, 0))
        } else {
            select(min(max(selection + delta, 0), max(rows.count - 1, 0)))
        }
    }

    private func enter() {
        if detail, fields.indices.contains(detailSelection) {
            let field = fields[detailSelection]
            copy(field.field, label: field.label)
        } else {
            let primary = primary
            copy(primary, label: fields.first { $0.field == primary }?.label)
        }
    }

    private func key(_ event: NSEvent) -> Bool {
        let modifiers = event.modifierFlags.intersection(.deviceIndependentFlagsMask).subtracting([.numericPad, .function, .capsLock])
        let code = Int(event.keyCode)
        if unlocking != nil {
            guard code == kVK_Escape, modifiers.isEmpty else { return false }
            hide()
            return true
        }
        if modifiers.contains(.command) {
            let letter = event.charactersIgnoringModifiers?.lowercased()
            switch (modifiers.subtracting(.command), letter, code) {
            case ([], "c", _): copy(.username)
            case ([.shift], "c", _): copy(.password)
            case ([.option], "c", _), ([], "t", _): copy(.totp)
            case ([], "o", _): open()
            case ([], _, kVK_RightArrow) where !detail && selected != nil: showDetail(true)
            case ([], _, kVK_LeftArrow) where detail: showDetail(false)
            default: return false
            }
            return true
        }
        switch (modifiers, code) {
        case ([], kVK_Escape): if detail { showDetail(false) } else { hide() }
        case ([], kVK_DownArrow): move(1)
        case ([], kVK_UpArrow): move(-1)
        case ([], kVK_Tab): showDetail(true)
        case ([.shift], kVK_Tab): showDetail(false)
        case ([], kVK_Return), ([], kVK_ANSI_KeypadEnter): enter()
        default: return false
        }
        return true
    }

    private func makePanel() -> QuickPanel {
        let panel = QuickPanel(
            contentRect: NSRect(x: 0, y: 0, width: 640, height: 440),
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
        guard visible, unlocking == nil, model.touchIDSetup.target?.source != .quickAccess else { return }
        hide()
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
                TextField(tr("quick.search"), text: $quick.query)
                    .textFieldStyle(.plain)
                    .font(.title2)
                    .focused($focused)
                    .disabled(quick.unlocking != nil)
                    .onChange(of: quick.query) { _, text in quick.search(text) }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
            Divider()
            if let workspace = quick.unlocking {
                QuickUnlockView(workspace: workspace)
            } else {
                results
            }
            Divider()
            footer
        }
        .frame(minWidth: 640, maxWidth: .infinity, minHeight: 440, maxHeight: .infinity)
        .background(.regularMaterial)
        .ignoresSafeArea()
        .onAppear { focused = true }
        .modifier(TouchIDConfirmation(source: .quickAccess))
        .onChange(of: quick.focus) { focused = true }
        .onChange(of: quick.selectedKey, initial: true) { quick.loadSelected() }
        .onChange(of: model.quick.locked, initial: true) { quick.lockedChanged() }
    }

    private var results: some View {
        let rows = quick.rows
        let recent = quick.recentCount
        return ScrollViewReader { proxy in
            List {
                ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                    if recent > 0 && (index == 0 || index == recent) {
                        Text(index == 0 ? tr("quick.recent") : tr("quick.allItems"))
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .listRowSeparator(.hidden)
                    }
                    QuickRowView(row: row, selected: index == quick.selection, workspaces: model.account.workspaces.count)
                        .id(index)
                        .contentShape(Rectangle())
                        .onTapGesture(count: 2) {
                            quick.select(index)
                            quick.copy(quick.primary)
                        }
                        .onTapGesture { quick.select(index) }
                    if index == quick.selection && quick.detail {
                        QuickDetailView()
                            .id("detail")
                            .listRowSeparator(.hidden)
                    }
                }
                ForEach(model.quick.locked, id: \.id) { workspace in
                    Button { quick.unlock(workspace) } label: {
                        Label(tr("quick.unlockWorkspace", ["workspace": workspace.name]), systemImage: "lock")
                    }
                    .buttonStyle(.link)
                    .listRowSeparator(.hidden)
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .onChange(of: quick.selection) { _, index in proxy.scrollTo(index) }
            .onChange(of: quick.detail) { _, shown in if shown { withAnimation { proxy.scrollTo("detail") } } }
            .overlay {
                if rows.isEmpty && model.quick.locked.isEmpty {
                    VStack(spacing: 6) {
                        Image(systemName: quick.query.isEmpty ? "tray" : "magnifyingglass")
                            .font(.title)
                        Text(quick.query.isEmpty ? tr("quick.empty") : tr("quick.noMatches", ["query": quick.query]))
                    }
                    .foregroundStyle(.secondary)
                }
            }
        }
    }

    private var footer: some View {
        HStack(spacing: 14) {
            if let message = quick.message {
                Text(message)
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                Spacer()
            } else if quick.unlocking != nil {
                Text(tr("quick.hintUnlock"))
                Spacer()
                Text(tr("quick.hintEscClose"))
            } else if quick.detail {
                Text(tr("quick.hintField"))
                Text(tr("quick.hintCopyField"))
                Text(tr("quick.hintShiftTabBack"))
                Text(tr("quick.hintOpen"))
                Spacer()
                Text(tr("quick.hintEscBack"))
            } else {
                Text(QuickAccess.copyHint(quick.primary))
                Text(tr("quick.hintUsername"))
                Text(tr("quick.hintPassword"))
                Text(tr("quick.hintCode"))
                Text(tr("quick.hintDetails"))
                Text(tr("quick.hintOpen"))
                Spacer()
                Text(tr("quick.hintEscClose"))
            }
        }
        .font(.caption)
        .foregroundStyle(.secondary)
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
    }
}

struct QuickDetailView: View {
    @Environment(QuickAccess.self) private var quick

    var body: some View {
        let fields = quick.fields
        VStack(alignment: .leading, spacing: 2) {
            if fields.isEmpty {
                Text(quick.item == nil ? tr("quick.loading") : tr("quick.nothingToCopy"))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(.vertical, 4)
            }
            ForEach(fields) { field in
                let chosen = field.id == quick.detailSelection
                HStack(spacing: 10) {
                    Text(field.label)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .frame(width: 120, alignment: .leading)
                        .lineLimit(1)
                    Text(field.value)
                        .lineLimit(1)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: "doc.on.doc")
                        .foregroundStyle(.secondary)
                        .opacity(chosen ? 1 : 0)
                }
                .padding(.vertical, 4)
                .padding(.horizontal, 8)
                .background(chosen ? Color.accentColor.opacity(0.18) : .clear, in: RoundedRectangle(cornerRadius: 5))
                .contentShape(Rectangle())
                .onTapGesture {
                    quick.detailSelection = field.id
                    quick.copy(field.field, label: field.label)
                }
                .toolTip(tr("quick.copyField", ["label": field.label]))
            }
        }
        .padding(.leading, 34)
    }
}

struct QuickUnlockView: View {
    @Environment(AppModel.self) private var model
    @Environment(QuickAccess.self) private var quick
    let workspace: WorkspaceView
    @FocusState private var focused: Bool

    var body: some View {
        @Bindable var quick = quick
        VStack(spacing: 12) {
            Spacer()
            Image(systemName: "lock.fill")
                .font(.system(size: 32))
                .foregroundStyle(.secondary)
            Text(tr("quick.unlockWorkspace", ["workspace": workspace.name]))
                .font(.headline)
            SecureField(tr("quick.masterPassword"), text: $quick.password)
                .textFieldStyle(.roundedBorder)
                .frame(width: 260)
                .focused($focused)
                .disabled(!quick.unlockReady || quick.unlockBusy)
                .onSubmit { quick.submitUnlock() }
            if quick.unlockReady, let problem = model.screen.problem {
                Text(shown(problem))
                    .font(.callout)
                    .foregroundStyle(.red)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 360)
            }
            HStack(spacing: 12) {
                if quick.unlockBusy { ProgressView().controlSize(.small) }
                Button(tr("unlock")) { quick.submitUnlock() }
                    .disabled(quick.password.isEmpty || !quick.unlockReady || quick.unlockBusy)
                if quick.canTouchId {
                    Button { model.engine.quickUnlock() } label: {
                        Label(tr("quick.unlockTouchId"), systemImage: "touchid")
                    }
                    .disabled(quick.unlockBusy)
                }
                if quick.unlockReady && model.canUnlockWithSecurityKey {
                    Button { quick.unlockWithHardwareKey() } label: {
                        Label(tr("securityKey.unlock"), systemImage: "key")
                    }
                    .disabled(quick.unlockBusy)
                }
            }
            Spacer()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onAppear { focused = true }
        .onChange(of: quick.unlockReady) { _, ready in
            if ready { focused = true }
            quick.promptTouchId()
        }
        .onChange(of: model.screen.touchId) { quick.promptTouchId() }
        .onChange(of: model.screen.quickUnlock) { quick.promptTouchId() }
    }
}

struct QuickRowView: View {
    let row: QuickRow
    let selected: Bool
    let workspaces: Int

    var body: some View {
        HStack(spacing: 10) {
            ItemIcon(title: row.title, website: row.website, symbol: typeSymbol(category: row.category, symbol: row.symbol), size: 26)
            VStack(alignment: .leading, spacing: 2) {
                Text(shown(row.title)).lineLimit(1)
                if !row.detail.isEmpty {
                    Text(shown(row.detail)).font(.caption).foregroundStyle(selected ? .white.opacity(0.85) : .secondary).lineLimit(1)
                }
            }
            Spacer()
            Text(workspaces > 1 ? "\(row.workspaceName) · \(shown(row.vaultName))" : shown(row.vaultName))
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
