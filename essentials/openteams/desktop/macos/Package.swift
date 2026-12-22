// swift-tools-version:5.9
// Teams for macOS: SwiftUI and AppKit on the Rust engine (../engine), which build.sh builds
// as a universal static library and whose Swift bindings it generates into Sources/.
import Foundation
import PackageDescription

let here = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let engineLib = ProcessInfo.processInfo.environment["OPENTEAMS_ENGINE_LIB"]
    ?? here.appendingPathComponent("../engine/target/universal").standardized.path

/// The SDK the app is built with. SwiftPM's build system stamps the binary with the deployment
/// target as its SDK (14.0) unless told; macOS then draws the app as one built for macOS 14, in
/// the old look without the floating sidebar and glass toolbar. Naming the real SDK to the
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

let sdkFlags = sdkVersion().map { ["-Xlinker", "-platform_version", "-Xlinker", "macos", "-Xlinker", "14.0", "-Xlinker", $0] } ?? []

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
                // WebRTC in the engine registers Objective-C classes and categories the linker
                // would otherwise drop. The library is named here as well as in the module map:
                // the linker applies -ObjC only to libraries on its command line, not to ones a
                // module links on its own, and without it a call crashes on NSString(StdString).
                .unsafeFlags(["-L", engineLib, "-Xlinker", "-ObjC", "-lopenteams_engine"] + sdkFlags),
                .linkedFramework("Security"),
                .linkedFramework("SystemConfiguration"),
                .linkedFramework("CoreFoundation"),
            ] + [
                "Foundation", "AVFoundation", "AppKit", "AudioToolbox", "CoreAudio", "CoreGraphics", "CoreMedia",
                "CoreVideo", "IOKit", "IOSurface", "Metal", "MetalKit", "OpenGL", "QuartzCore", "ScreenCaptureKit",
                "VideoToolbox", "Vision", "Speech",
            ].map { LinkerSetting.linkedFramework($0) } + [LinkerSetting.linkedLibrary("c++")]
        ),
        .testTarget(
            name: "OpenTeamsTests",
            dependencies: ["OpenTeams"],
            linkerSettings: [.unsafeFlags(["-L", engineLib])]
        ),
    ]
)
