// Compile alongside Sources/Vault/BrowserConnections.swift. No sockets or credentials.
@main
struct BrowserConnectionsTests {
    private final class Connection {}

    static func main() {
        var active = BrowserConnections<Connection>()
        let one = Connection(), two = Connection(), other = Connection()
        active.add(one, browser: "test-browser-one")
        active.add(two, browser: "test-browser-one")
        active.add(other, browser: "test-browser-two")
        precondition(active.contains(one) && active.contains(two) && active.contains(other))

        let disconnected = active.revoke("test-browser-one").map(ObjectIdentifier.init)
        precondition(Set(disconnected) == Set([ObjectIdentifier(one), ObjectIdentifier(two)]))
        precondition(active.approved.map(ObjectIdentifier.init) == [ObjectIdentifier(other)])
        precondition(active.revoke("test-browser-one").isEmpty)

        active.remove(one)
        precondition(active.contains(other))
        active.remove(other)
        precondition(active.approved.isEmpty)
    }
}
