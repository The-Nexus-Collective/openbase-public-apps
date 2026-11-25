import AppKit
import Carbon.HIToolbox
import VaultText

enum HotKey: UInt32, CaseIterable {
    case quickAccess = 1
    case lock
    case showVault

    var preference: String {
        switch self {
        case .quickAccess: Preferences.shortcut
        case .lock: Preferences.lockShortcut
        case .showVault: Preferences.showVaultShortcut
        }
    }

    var standard: Shortcut? {
        switch self {
        case .quickAccess: Shortcut.standard
        case .lock: Shortcut(keyCode: UInt32(kVK_ANSI_L), modifiers: UInt32(shiftKey | cmdKey), key: "L")
        case .showVault: nil
        }
    }

    var label: String {
        switch self {
        case .quickAccess: tr("settings.quickAccessShortcut")
        case .lock: tr("settings.lockShortcut")
        case .showVault: tr("settings.showVaultShortcut")
        }
    }

    var saved: Shortcut? {
        guard let data = UserDefaults.standard.data(forKey: preference) else { return standard }
        if data.isEmpty { return nil }
        return (try? JSONDecoder().decode(Shortcut.self, from: data)) ?? standard
    }

    func save(_ shortcut: Shortcut?) {
        UserDefaults.standard.set(shortcut.flatMap { try? JSONEncoder().encode($0) } ?? Data(), forKey: preference)
    }
}

@MainActor
final class HotKeys {
    private var refs: [HotKey: EventHotKeyRef] = [:]
    private let pressed: @MainActor (HotKey) -> Void

    init(pressed: @escaping @MainActor (HotKey) -> Void) {
        self.pressed = pressed
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, event, data in
            guard let event, let data else { return noErr }
            var id = EventHotKeyID()
            let status = GetEventParameter(
                event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil,
                MemoryLayout<EventHotKeyID>.size, nil, &id
            )
            guard status == noErr, let key = HotKey(rawValue: id.id) else { return noErr }
            let keys = Unmanaged<HotKeys>.fromOpaque(data).takeUnretainedValue()
            MainActor.assumeIsolated { keys.pressed(key) }
            return noErr
        }, 1, &spec, Unmanaged.passUnretained(self).toOpaque(), nil)
    }

    func register(_ key: HotKey, _ shortcut: Shortcut?) -> Bool {
        if let ref = refs.removeValue(forKey: key) { UnregisterEventHotKey(ref) }
        guard let shortcut else { return true }
        var ref: EventHotKeyRef?
        let id = EventHotKeyID(signature: OSType(0x5641_4C54), id: key.rawValue)
        let status = RegisterEventHotKey(shortcut.keyCode, shortcut.modifiers, id, GetApplicationEventTarget(), 0, &ref)
        if let ref { refs[key] = ref }
        return status == noErr
    }
}
