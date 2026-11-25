import Foundation
import Observation

@Observable
public final class Language: @unchecked Sendable {
    public static let shared = Language()
    public static let supported = ["en", "de", "pl", "nb"]

    public private(set) var code: String
    @ObservationIgnored public private(set) var locale: Locale
    public private(set) var table: [String: String]
    @ObservationIgnored private let english: [String: String]

    private init() {
        english = Language.load("en")
        code = "en"
        locale = Language.locale(for: "en")
        table = english
    }

    public static var system: String {
        let global = CFPreferencesCopyAppValue("AppleLanguages" as CFString, kCFPreferencesAnyApplication) as? [String]
        return pick(global ?? Locale.preferredLanguages) ?? "en"
    }

    public static func pick(_ tags: [String]) -> String? {
        for tag in tags {
            let primary = tag.split(whereSeparator: { $0 == "-" || $0 == "_" }).first.map { $0.lowercased() } ?? ""
            let code = primary == "no" || primary == "nn" ? "nb" : primary
            if supported.contains(code) { return code }
        }
        return nil
    }

    public func use(_ wanted: String) {
        let next = Language.supported.contains(wanted) ? wanted : "en"
        guard next != code else { return }
        table = next == "en" ? english : Language.load(next)
        locale = Language.locale(for: next)
        code = next
    }

    public func text(_ key: String) -> String {
        table[key] ?? english[key] ?? key
    }

    private static func locale(for code: String) -> Locale {
        Locale(languageComponents: Locale.Language.Components(languageCode: Locale.LanguageCode(code), region: Locale.current.region))
    }

    private static func load(_ code: String) -> [String: String] {
        guard let url = Bundle.main.url(forResource: "Localizable", withExtension: "strings", subdirectory: nil, localization: code) else { return [:] }
        return NSDictionary(contentsOf: url) as? [String: String] ?? [:]
    }
}

public func tr(_ key: String, _ values: [String: Any] = [:]) -> String {
    fill(Language.shared.text(key), values)
}

public func tr(_ key: String, count: Int, _ values: [String: Any] = [:]) -> String {
    let language = Language.shared
    let exact = language.text("\(key).\(count)")
    let template = exact != "\(key).\(count)" ? exact : language.text("\(key).\(plural(count, language.code))")
    var all = values
    all["n"] = count
    return fill(template, all)
}

public func plural(_ count: Int, _ code: String) -> String {
    guard code == "pl" else { return count == 1 ? "one" : "other" }
    if count == 1 { return "one" }
    let ten = count % 10
    let hundred = count % 100
    return (2...4).contains(ten) && !(12...14).contains(hundred) ? "few" : "many"
}

public func shown(_ text: String) -> String {
    guard text.hasPrefix("\u{1}"),
          let data = text.dropFirst().data(using: .utf8),
          let message = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let key = message["k"] as? String
    else { return text }
    let values = (message["a"] as? [String: String] ?? [:]).mapValues { shown($0) as Any }
    return tr(key, values)
}

private func fill(_ template: String, _ values: [String: Any]) -> String {
    guard !values.isEmpty, template.contains("{") else { return template }
    var out = template
    for (name, value) in values {
        let text: String
        switch value {
        case let number as Int: text = number.formatted(.number.locale(Language.shared.locale))
        case let number as UInt64: text = number.formatted(.number.locale(Language.shared.locale))
        case let number as UInt32: text = Int(number).formatted(.number.locale(Language.shared.locale))
        default: text = String(describing: value)
        }
        out = out.replacingOccurrences(of: "{\(name)}", with: text)
    }
    return out
}
