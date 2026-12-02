/// The caller serializes access. Removing a browser transfers its live
/// connections to the caller so they can be shut down before returning.
struct BrowserConnections<Connection: AnyObject> {
    private var connections: [ObjectIdentifier: (browser: String, connection: Connection)] = [:]

    var approved: [Connection] { connections.values.map(\.connection) }

    mutating func add(_ connection: Connection, browser: String) {
        connections[ObjectIdentifier(connection)] = (browser, connection)
    }

    func contains(_ connection: Connection) -> Bool {
        connections[ObjectIdentifier(connection)] != nil
    }

    mutating func remove(_ connection: Connection) {
        connections.removeValue(forKey: ObjectIdentifier(connection))
    }

    mutating func revoke(_ browser: String) -> [Connection] {
        let revoked = connections.filter { $0.value.browser == browser }
        for id in revoked.keys { connections.removeValue(forKey: id) }
        return revoked.values.map(\.connection)
    }
}
