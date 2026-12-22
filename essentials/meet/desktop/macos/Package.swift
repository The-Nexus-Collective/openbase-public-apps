// swift-tools-version:5.9
// Meet for macOS: SwiftUI on the Rust engine it shares with the iPhone and iPad app
// (../../ios/engine, with LiveKit's WebRTC for the calls), which ../build.sh builds as a universal
// static library and whose Swift bindings it generates into Sources/. Sources/OpenMeet/Shared is
// the iPhone app's shared folder (a link), so both apps draw the meeting, the sheets and the call
// from the same code.
import Foundation
import PackageDescription

let here = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let engineLib = ProcessInfo.processInfo.environment["OPENMEET_ENGINE_LIB"]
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
    name: "OpenMeet",
    platforms: [.macOS(.v14)],
    targets: [
        .systemLibrary(name: "openmeet_engineFFI", path: "Sources/openmeet_engineFFI"),
        .executableTarget(
            name: "OpenMeet",
            dependencies: ["openmeet_engineFFI"],
            path: "Sources/OpenMeet",
            linkerSettings: [
                // WebRTC in the engine registers Objective-C classes and categories the linker
                // would otherwise drop. The library is named here as well as in the module map:
                // the linker applies -ObjC only to libraries on its command line (see Teams).
                .unsafeFlags(["-L", engineLib, "-Xlinker", "-ObjC", "-lopenmeet_engine"]),
                .unsafeFlags(sdkFlags),
                .linkedFramework("Security"),
                .linkedFramework("SystemConfiguration"),
                .linkedFramework("CoreFoundation"),
                .linkedFramework("AuthenticationServices"),
            ] + [
                "Foundation", "AVFoundation", "AppKit", "AudioToolbox", "CoreAudio", "CoreGraphics", "CoreMedia",
                "CoreVideo", "IOKit", "IOSurface", "Metal", "MetalKit", "OpenGL", "QuartzCore", "ScreenCaptureKit",
                "Speech", "VideoToolbox", "Vision", "AVKit", "CoreImage",
            ].map { LinkerSetting.linkedFramework($0) } + [LinkerSetting.linkedLibrary("c++")]
        ),
        .testTarget(name: "OpenMeetTests", dependencies: ["OpenMeet"]),
    ]
)
