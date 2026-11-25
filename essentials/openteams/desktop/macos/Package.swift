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
                // WebRTC in the engine registers Objective-C classes and categories the linker
                // would otherwise drop. The library is named here as well as in the module map:
                // the linker applies -ObjC only to libraries on its command line, not to ones a
                // module links on its own, and without it a call crashes on NSString(StdString).
                .unsafeFlags(["-L", engineLib, "-Xlinker", "-ObjC", "-lopenteams_engine"]),
                .linkedFramework("Security"),
                .linkedFramework("SystemConfiguration"),
                .linkedFramework("CoreFoundation"),
            ] + [
                "Foundation", "AVFoundation", "AppKit", "AudioToolbox", "CoreAudio", "CoreGraphics", "CoreMedia",
                "CoreVideo", "IOKit", "IOSurface", "Metal", "MetalKit", "OpenGL", "QuartzCore", "ScreenCaptureKit",
                "VideoToolbox", "Vision", "Speech",
            ].map { LinkerSetting.linkedFramework($0) } + [LinkerSetting.linkedLibrary("c++")]
        ),
    ]
)
