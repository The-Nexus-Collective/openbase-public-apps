import AppKit
import CoreGraphics
import ScreenCaptureKit
import Vision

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
            return CGPreflightScreenCaptureAccess() ? .problem("Vault could not read the screen: \(error.localizedDescription)") : .denied
        }
        let links = payloads.filter { $0.lowercased().hasPrefix("otpauth://") }
        guard let url = links.first(where: { $0.lowercased().hasPrefix("otpauth://totp/") }) ?? links.first else {
            return .problem(payloads.isEmpty
                ? "No QR code was found on screen. Show the QR code from the website, then try again."
                : "The QR code on screen is not a one-time password code.")
        }
        do {
            return .found(url, try parseOtpauth(url: url))
        } catch let error as OtpAuthError {
            return .problem(error.message)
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
