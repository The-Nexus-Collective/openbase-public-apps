import AppKit
import SwiftUI
import VaultText

enum ItemHost: Hashable {
    case main
    case window(String)

    var isMain: Bool { self == .main }
}

struct SecretRequest {
    let host: ItemHost
    let vault: String
    let item: String
    let field: Field
    let use: (String) -> Void
}

struct HeldReveal {
    let host: ItemHost
    let vault: String
    let item: String
    let fields: [Field]
    let shown: Bool
}

struct ItemLink: Equatable {
    static let scheme = "vault"

    let workspace: String
    let vault: String
    let item: String
    var switched = false
    var told = false

    init(workspace: String, vault: String, item: String) {
        self.workspace = workspace
        self.vault = vault
        self.item = item
    }

    init?(url: URL) {
        guard url.scheme?.lowercased() == Self.scheme, url.host?.lowercased() == "open",
              let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
        else { return nil }
        let value = { (name: String) in query.first { $0.name == name }?.value.flatMap { $0.isEmpty ? nil : $0 } }
        guard let workspace = value("w"), let vault = value("v"), let item = value("i") else { return nil }
        self.init(workspace: workspace, vault: vault, item: item)
    }

    var url: URL? {
        var parts = URLComponents()
        parts.scheme = Self.scheme
        parts.host = "open"
        parts.queryItems = [URLQueryItem(name: "w", value: workspace), URLQueryItem(name: "v", value: vault), URLQueryItem(name: "i", value: item)]
        return parts.url
    }
}

extension ItemView {
    func value(of field: Field) -> String? {
        switch field {
        case .username: return username
        case .password: return password
        case .totp: return oneTime?.code
        case .concealed(let section, let index):
            guard let found = sections.first(where: { $0.index == section })?.fields.first(where: { $0.index == index }) else { return nil }
            return found.kind == "otp" ? found.oneTime?.code : found.value
        }
    }

    func isCode(_ field: Field) -> Bool {
        switch field {
        case .totp: return true
        case .concealed(let section, let index):
            return sections.first { $0.index == section }?.fields.first { $0.index == index }?.kind == "otp"
        case .username, .password: return false
        }
    }
}

extension AppModel {
    func itemView(_ host: ItemHost, vault: String, item: String) -> ItemView? {
        switch host {
        case .main:
            guard screen.state == .unlocked, let open = screen.item, open.vault == vault, open.id == item else { return nil }
            return open
        case .window(let workspace):
            return windows.first { $0.workspace == workspace && $0.item.vault == vault && $0.item.id == item }?.item
        }
    }

    func copyField(_ field: Field, of item: ItemView, in host: ItemHost) {
        switch host {
        case .main: engine.copy(vault: item.vault, item: item.id, field: field)
        case .window(let workspace): engine.quickCopy(workspace: workspace, vault: item.vault, item: item.id, field: field)
        }
    }

    func reveal(_ field: Field, _ shown: Bool, of item: ItemView, in host: ItemHost) {
        switch host {
        case .main: engine.reveal(field: field, shown: shown)
        case .window(let workspace): engine.revealInWindow(workspace: workspace, vault: item.vault, item: item.id, field: field, shown: shown)
        }
    }

    func withSecret(_ field: Field, of item: ItemView, in host: ItemHost, use: @escaping (String) -> Void) {
        if let value = item.value(of: field) {
            use(value)
            return
        }
        secretWanted = SecretRequest(host: host, vault: item.vault, item: item.id, field: field, use: use)
        reveal(field, true, of: item, in: host)
    }

    func deliverSecret() {
        guard let wanted = secretWanted else { return }
        guard let item = itemView(wanted.host, vault: wanted.vault, item: wanted.item) else {
            secretWanted = nil
            return
        }
        guard let value = item.value(of: wanted.field) else { return }
        secretWanted = nil
        wanted.use(value)
        reveal(wanted.field, false, of: item, in: wanted.host)
    }

    func largeType(_ field: Field, label: String, of item: ItemView, in host: ItemHost) {
        if item.isCode(field) {
            let (vault, id) = (item.vault, item.id)
            let first = item.value(of: field) ?? ""
            largeTypePanel.show(label: label, first: first) { [weak self] in
                self?.itemView(host, vault: vault, item: id)?.value(of: field) ?? first
            }
            return
        }
        withSecret(field, of: item, in: host) { [weak self] value in self?.largeType(text: value, label: label) }
    }

    func largeType(text: String, label: String) {
        largeTypePanel.show(label: label, first: text) { text }
    }

    func showAlways() {
        var current: [(ItemHost, ItemView)] = windows.map { (.window($0.workspace), $0.item) }
        if screen.state == .unlocked, let item = screen.item { current.append((.main, item)) }
        let key = { (host: ItemHost, item: ItemView) in "\(host)/\(item.vault)/\(item.id)/\(item.modified ?? "")" }
        autoShown.formIntersection(current.map(key))
        guard Preferences.alwaysShowsSecrets else { return }
        for (host, item) in current where !autoShown.contains(key(host, item)) {
            autoShown.insert(key(host, item))
            for field in item.secretFields where item.value(of: field) == nil {
                reveal(field, true, of: item, in: host)
            }
        }
    }

    func alwaysShowChanged(_ on: Bool) {
        autoShown = []
        if on {
            showAlways()
            return
        }
        var current: [(ItemHost, ItemView)] = windows.map { (.window($0.workspace), $0.item) }
        if screen.state == .unlocked, let item = screen.item { current.append((.main, item)) }
        for (host, item) in current {
            for field in item.secretFields where item.value(of: field) != nil {
                reveal(field, false, of: item, in: host)
            }
        }
    }

    func modifiersChanged(_ flags: NSEvent.ModifierFlags) {
        let option = flags.intersection([.command, .option, .control, .shift]) == .option
        if option, held == nil, Preferences.holdsOptionToReveal, let found = keyItem(in: NSApp.keyWindow) {
            let (host, item) = found
            let show = !item.anySecretShown
            let fields = item.secretFields.filter { (item.value(of: $0) != nil) != show }
            held = HeldReveal(host: host, vault: item.vault, item: item.id, fields: fields, shown: show)
            for field in fields { reveal(field, show, of: item, in: host) }
        } else if !option, let held {
            self.held = nil
            guard let item = itemView(held.host, vault: held.vault, item: held.item) else { return }
            for field in held.fields { reveal(field, !held.shown, of: item, in: held.host) }
        }
    }

    func keyItem(in window: NSWindow?) -> (ItemHost, ItemView)? {
        guard let window, window.attachedSheet == nil else { return nil }
        if window == mainWindow {
            guard screen.state == .unlocked, screen.editor == nil, watch == nil, trash == nil,
                  pickedRows.count <= 1, let item = screen.item,
                  picked.isEmpty || pickedRows.contains(where: { $0.vault == item.vault && $0.id == item.id })
            else { return nil }
            return (.main, item)
        }
        guard let key = focusedWindow, let found = itemView(.window(key.workspace), vault: key.vault, item: key.item) else { return nil }
        return (.window(key.workspace), found)
    }

    func copyLink(vault: String, item: String, workspace: String? = nil) {
        guard let workspace = workspace ?? account.current,
              let link = ItemLink(workspace: workspace, vault: vault, item: item).url?.absoluteString
        else { return }
        let board = NSPasteboard.general
        board.clearContents()
        board.setString(link, forType: .string)
        say(tr("notice.linkCopied"))
    }

    func openPendingItemLink() {
        guard var link = pendingItemLink, account.phase == .ready else { return }
        guard account.workspaces.contains(where: { $0.id == link.workspace }) else {
            pendingItemLink = nil
            say(tr("linkNotFound"))
            return
        }
        if account.current != link.workspace {
            if !link.switched {
                pendingItemLink = nil
                link.switched = true
                changeWorkspace(to: link.workspace) { [weak self] in self?.pendingItemLink = link }
            }
            return
        }
        guard screen.state == .unlocked else {
            if !link.told, screen.state == .locked {
                link.told = true
                pendingItemLink = link
                say(tr("notice.unlockToOpenLink"))
            }
            return
        }
        pendingItemLink = nil
        watch = nil
        picked = []
        engine.openLink(vault: link.vault, item: link.item)
    }

    func openItemWindow(vault: String, item: String, workspace: String? = nil) {
        guard let workspace = workspace ?? account.current else { return }
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
        openMain?(id: ItemWindowKey.scene, value: ItemWindowKey(workspace: workspace, vault: vault, item: item))
    }
}
