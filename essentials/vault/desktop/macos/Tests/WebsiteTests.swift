import Foundation

// Compile alongside Sources/Vault/Website.swift; this does not launch a website.
@main
struct WebsiteTests {
    static func main() {
        precondition(savedWebsite("  login.example.com/sign-in  ")?.absoluteString == "https://login.example.com/sign-in")
        precondition(savedWebsite("http://localhost:4791/login")?.absoluteString == "http://localhost:4791/login")
        precondition(savedWebsite("localhost:4791/login")?.absoluteString == "https://localhost:4791/login")
        precondition(savedWebsite("https://example.com:8443/path")?.absoluteString == "https://example.com:8443/path")
        precondition(savedWebsite("mailto:hello@example.com") == nil)
        precondition(savedWebsite("https://user@example.com/") == nil)
        precondition(savedWebsite("") == nil)
    }
}
