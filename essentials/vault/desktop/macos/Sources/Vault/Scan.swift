import AppKit
import CoreGraphics
import ScreenCaptureKit
import Vision
import VaultText

enum ScanOutcome {
    case found(String, OtpAuth)
    case problem(String)
    case denied
}

@MainActor
enum ScreenScan {
    static let privacySettings = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture")

    static func oneTimeCode() async -> ScanOutcome {
        guard CGPreflightScreenCaptureAccess() else {
            CGRequestScreenCaptureAccess()
            return .denied
        }
        let payloads: [String]
        do {
            payloads = try await capture()
        } catch {
            return CGPreflightScreenCaptureAccess() ? .problem(tr("scan.failed", ["reason": error.localizedDescription])) : .denied
        }
        return outcome(payloads, none: tr("scan.noCode"), other: tr("scan.notOneTimeCode"))
    }

    static func clipboardCode() async -> ScanOutcome {
        guard let image = NSImage(pasteboard: .general)?.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
            return .problem(tr("scan.noClipboardImage"))
        }
        let payloads = (try? await Task.detached { try codes(in: image) }.value) ?? []
        return outcome(payloads, none: tr("scan.noClipboardCode"), other: tr("scan.clipboardNotOneTimeCode"))
    }

    private static func outcome(_ payloads: [String], none: String, other: String) -> ScanOutcome {
        let links = payloads.filter { $0.lowercased().hasPrefix("otpauth://") }
        guard let url = links.first(where: { $0.lowercased().hasPrefix("otpauth://totp/") }) ?? links.first else {
            return .problem(payloads.isEmpty ? none : other)
        }
        do {
            return .found(url, try parseOtpauth(url: url))
        } catch let error as OtpAuthError {
            return .problem(shown(error.message))
        } catch {
            return .problem(error.localizedDescription)
        }
    }

    private static func capture() async throws -> [String] {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        let own = content.applications.filter { $0.processID == ProcessInfo.processInfo.processIdentifier }
        var payloads: [String] = []
        for display in content.displays {
            let scale = NSScreen.screens.first {
                ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == display.displayID
            }?.backingScaleFactor ?? 2
            let configuration = SCStreamConfiguration()
            configuration.width = Int(CGFloat(display.width) * scale)
            configuration.height = Int(CGFloat(display.height) * scale)
            configuration.showsCursor = false
            let filter = SCContentFilter(display: display, excludingApplications: own, exceptingWindows: [])
            let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: configuration)
            payloads += try await Task.detached { try codes(in: image) }.value
        }
        return payloads
    }

    nonisolated private static func codes(in image: CGImage) throws -> [String] {
        let request = VNDetectBarcodesRequest()
        request.symbologies = [.qr]
        try VNImageRequestHandler(cgImage: image).perform([request])
        return (request.results ?? []).compactMap(\.payloadStringValue)
    }
}

extension OtpAuthError {
    var message: String {
        switch self {
        case .Invalid(let message): message
        }
    }
}
