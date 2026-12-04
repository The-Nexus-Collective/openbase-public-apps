// swift-tools-version:5.9
// OpenCal for macOS: SwiftUI on the Rust engine it shares with the iPhone and iPad app
// (../../ios/engine), which ../build.sh builds as a universal static library and whose Swift
// bindings it generates into Sources/. Sources/OpenCal/Shared is the iPhone app's shared folder
// (a link), so both apps draw the event, the editor and the settings from the same code.
import Foundation
import PackageDescription

let here = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let engineLib = ProcessInfo.processInfo.environment["OPENCAL_ENGINE_LIB"]
    ?? here.appendingPathComponent("../../ios/engine/target/universal").standardized.path

let package = Package(
    name: "OpenCal",
    platforms: [.macOS(.v14)],
    targets: [
        .systemLibrary(name: "opencal_engineFFI", path: "Sources/opencal_engineFFI"),
        .executableTarget(
            name: "OpenCal",
            dependencies: ["opencal_engineFFI"],
            path: "Sources/OpenCal",
            // The editor checks addresses with a regex literal, as Xcode builds the iPhone app.
            swiftSettings: [.enableUpcomingFeature("BareSlashRegexLiterals")],
            linkerSettings: [
                .unsafeFlags(["-L", engineLib]),
                .linkedFramework("Security"),
                .linkedFramework("SystemConfiguration"),
                .linkedFramework("CoreFoundation"),
                .linkedFramework("AuthenticationServices"),
                .linkedLibrary("c++"),
            ]
        ),
    ]
)
