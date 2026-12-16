// swift-tools-version:5.9
import Foundation
import PackageDescription

let here = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let engineLib = ProcessInfo.processInfo.environment["VAULT_ENGINE_LIB"]
    ?? here.appendingPathComponent("../engine/target/universal").standardized.path

/// The SDK the app is built with. SwiftPM's build system stamps the binary with the deployment
/// target as its SDK (14.0) unless told; macOS then draws the app as one built for macOS 14, in
/// the old look without the floating glass sidebar and toolbar. Naming the real SDK to the
/// linker keeps 14 as the oldest system it runs on and lets it look current on newer ones.
func sdkVersion() -> String? {
    let xcrun = Process()
    xcrun.executableURL = URL(fileURLWithPath: "/usr/bin/xcrun")
    xcrun.arguments = ["--sdk", "macosx", "--show-sdk-version"]
    let out = Pipe()
    xcrun.standardOutput = out
    guard (try? xcrun.run()) != nil else { return nil }
    xcrun.waitUntilExit()
    let text = String(data: out.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
        .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return xcrun.terminationStatus == 0 && !text.isEmpty ? text : nil
}

let sdk = sdkVersion()
let sdkParts = sdk?.split(separator: ".").compactMap { Int($0) } ?? []
let nativeSecurityKeys = (sdkParts.first ?? 0) > 26 || (sdkParts.first == 26 && sdkParts.dropFirst().first ?? 0 >= 4)
let sdkFlags = sdk.map { ["-Xlinker", "-platform_version", "-Xlinker", "macos", "-Xlinker", "14.0", "-Xlinker", $0] } ?? []

/// The desktop SDK's SwiftUI package (the account menu every OpenBase.one Mac app draws alike):
/// where OPENBASE_DESKTOP_SDK says, else in the OpenBase.one repository this app lies in.
let desktopSDK = ProcessInfo.processInfo.environment["OPENBASE_DESKTOP_SDK"]
    ?? here.appendingPathComponent("../../../../desktop").standardized.path

let package = Package(
    name: "Vault",
    platforms: [.macOS(.v14)],
    dependencies: [.package(path: "\(desktopSDK)/swiftui")],
    targets: [
        .systemLibrary(name: "vault_engineFFI", path: "Sources/vault_engineFFI"),
        .target(name: "VaultText", path: "Sources/VaultText"),
        .target(name: "VaultHardwareKey", path: "Sources/VaultHardwareKey",
                swiftSettings: nativeSecurityKeys ? [.define("VAULT_NATIVE_SECURITY_KEY")] : [],
                linkerSettings: [
            .linkedFramework("Security"),
            .linkedFramework("AuthenticationServices"),
        ]),
        .executableTarget(
            name: "Vault",
            dependencies: ["vault_engineFFI", "VaultText", "VaultHardwareKey", .product(name: "OpenbaseDesktopUI", package: "swiftui")],
            path: "Sources/Vault",
            linkerSettings: [
                .unsafeFlags(["-L", engineLib] + sdkFlags),
                .linkedFramework("Security"),
                .linkedFramework("SystemConfiguration"),
                .linkedFramework("CoreFoundation"),
                .linkedFramework("LocalAuthentication"),
                .linkedFramework("AuthenticationServices"),
            ]
        ),
        .executableTarget(
            name: "VaultAutoFill",
            dependencies: ["vault_engineFFI", "VaultText", "VaultHardwareKey"],
            path: "Sources/VaultAutoFill",
            linkerSettings: [
                .unsafeFlags(["-L", engineLib, "-Xlinker", "-e", "-Xlinker", "_NSExtensionMain"] + sdkFlags),
                .linkedFramework("Security"),
                .linkedFramework("SystemConfiguration"),
                .linkedFramework("CoreFoundation"),
                .linkedFramework("LocalAuthentication"),
                .linkedFramework("AuthenticationServices"),
            ]
        ),
    ]
)
