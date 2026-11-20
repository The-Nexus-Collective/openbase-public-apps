import Foundation

/// The app's words in the language macOS picked for it from the app's own (Localizable.strings,
/// keyed by the English text). Places are `%@`, or `%1$@` and `%2$@` where a language turns
/// them around; every value goes in as text.
func L(_ key: String, _ values: String...) -> String {
    let text = Bundle.main.localizedString(forKey: key, value: key, table: nil)
    return values.isEmpty ? text : String(format: text, arguments: values.map { $0 as CVarArg })
}

/// A word that changes with a count, as `key|one`, `key|few` and `key|other`, with the count
/// in the place `%@`. Only Polish uses `few`; the others keep it equal to `other`.
func L(count: Int, _ key: String) -> String {
    L("\(key)|\(pluralForm(count: UInt32(clamping: count)))", String(count))
}

/// The language the app speaks, as the engine is told to speak it too.
var appLanguage: String { Bundle.main.preferredLocalizations.first ?? "en" }
