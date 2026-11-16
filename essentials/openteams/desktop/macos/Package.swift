// swift-tools-version:5.9
// OpenTeams for macOS: SwiftUI and AppKit on the Rust engine (../engine), which build.sh builds
// as a universal static library and whose Swift bindings it generates into Sources/.
import Foundation
import PackageDescription

let here = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let engineLib = ProcessInfo.processInfo.environment["OPENTEAMS_ENGINE_LIB"]
    ?? here.appendingPathComponent("../engine/target/universal").standardized.path

let package = Package(
    name: "OpenTeams",
    platforms: [.macOS(.v14)],
    targets: [
        .systemLibrary(name: "openteams_engineFFI", path: "Sources/openteams_engineFFI"),
        .executableTarget(
            name: "OpenTeams",
            dependencies: ["openteams_engineFFI"],
            path: "Sources/OpenTeams",
            linkerSettings: [
                .unsafeFlags(["-L", engineLib]),
                .linkedFramework("Security"),
                .linkedFramework("SystemConfiguration"),
                .linkedFramework("CoreFoundation"),
            ]
        ),
    ]
)
