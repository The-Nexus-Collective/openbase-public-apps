// swift-tools-version:5.9
// Mail for macOS: SwiftUI on the Rust engine it shares with the iPhone and iPad app
// (../../ios/engine), which ../build.sh builds as a universal static library and whose Swift
// bindings it generates into Sources/. Sources/OpenMail/Shared is the iPhone app's shared folder
// (a link), so both apps draw the mail, the composer and the settings from the same code.
import Foundation
import PackageDescription

let here = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let engineLib = ProcessInfo.processInfo.environment["OPENMAIL_ENGINE_LIB"]
    ?? here.appendingPathComponent("../../ios/engine/target/universal").standardized.path

/// The SDK the app is built with, as Teams and Calendar name it. SwiftPM's build system stamps
/// the binary with the deployment target as its SDK (14.0) unless told; macOS then draws the app
/// as one built for macOS 14, in the old look without the floating sidebar and glass toolbar.
/// Naming the real SDK to the linker keeps 14 as the oldest system it runs on and lets it look
/// current on newer ones.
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

let sdkFlags = sdkVersion().map { ["-Xlinker", "-platform_version", "-Xlinker", "macos", "-Xlinker", "14.0", "-Xlinker", $0] } ?? []

let package = Package(
    name: "OpenMail",
    platforms: [.macOS(.v14)],
    targets: [
        .systemLibrary(name: "openmail_engineFFI", path: "Sources/openmail_engineFFI"),
        .executableTarget(
            name: "OpenMail",
            dependencies: ["openmail_engineFFI"],
            path: "Sources/OpenMail",
            linkerSettings: [
                .unsafeFlags(["-L", engineLib]),
                .unsafeFlags(sdkFlags),
                .linkedFramework("Security"),
                .linkedFramework("SystemConfiguration"),
                .linkedFramework("CoreFoundation"),
                .linkedFramework("AuthenticationServices"),
                .linkedFramework("WebKit"),
                .linkedLibrary("c++"),
            ]
        ),
        .testTarget(name: "OpenMailTests", dependencies: ["OpenMail"]),
    ]
)
