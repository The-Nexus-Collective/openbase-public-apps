// swift-tools-version:5.9
import Foundation
import PackageDescription

let here = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let engineLib = ProcessInfo.processInfo.environment["VAULT_ENGINE_LIB"]
    ?? here.appendingPathComponent("../engine/target/universal").standardized.path

let package = Package(
    name: "Vault",
    platforms: [.macOS(.v14)],
    targets: [
        .systemLibrary(name: "vault_engineFFI", path: "Sources/vault_engineFFI"),
        .target(name: "VaultText", path: "Sources/VaultText"),
        .executableTarget(
            name: "Vault",
            dependencies: ["vault_engineFFI", "VaultText"],
            path: "Sources/Vault",
            linkerSettings: [
                .unsafeFlags(["-L", engineLib]),
                .linkedFramework("Security"),
                .linkedFramework("SystemConfiguration"),
                .linkedFramework("CoreFoundation"),
                .linkedFramework("LocalAuthentication"),
                .linkedFramework("AuthenticationServices"),
            ]
        ),
        .executableTarget(
            name: "VaultAutoFill",
            dependencies: ["vault_engineFFI", "VaultText"],
            path: "Sources/VaultAutoFill",
            linkerSettings: [
                .unsafeFlags(["-L", engineLib, "-Xlinker", "-e", "-Xlinker", "_NSExtensionMain"]),
                .linkedFramework("Security"),
                .linkedFramework("SystemConfiguration"),
                .linkedFramework("CoreFoundation"),
                .linkedFramework("LocalAuthentication"),
                .linkedFramework("AuthenticationServices"),
            ]
        ),
    ]
)
