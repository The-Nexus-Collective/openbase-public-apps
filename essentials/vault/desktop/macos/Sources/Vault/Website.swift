import Foundation

/// A saved bare host opens over HTTPS. Explicit HTTP links stay HTTP.
func savedWebsite(_ input: String) -> URL? {
    let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty,
          !text.unicodeScalars.contains(where: { $0.value <= 32 || $0.value == 127 || $0.value == 92 })
    else { return nil }

    let explicitWeb = text.range(of: #"^https?://"#, options: [.regularExpression, .caseInsensitive]) != nil
    let hasScheme = text.range(of: #"^[a-z][a-z0-9+.-]*:"#, options: [.regularExpression, .caseInsensitive]) != nil
    let hostWithPort = text.range(of: #"^(?:localhost|[^:/?#]+\.[^:/?#]+):\d+(?:[/?#]|$)"#, options: [.regularExpression, .caseInsensitive]) != nil
    guard !hasScheme || explicitWeb || hostWithPort else { return nil }

    let bare = String(text.drop(while: { $0 == "/" }))
    guard let parts = URLComponents(string: explicitWeb ? text : "https://\(bare)"),
          ["http", "https"].contains(parts.scheme?.lowercased() ?? ""),
          let host = parts.host, !host.isEmpty,
          parts.user == nil, parts.password == nil,
          parts.port.map({ (0 ... 65535).contains($0) }) ?? true
    else { return nil }
    return parts.url
}
