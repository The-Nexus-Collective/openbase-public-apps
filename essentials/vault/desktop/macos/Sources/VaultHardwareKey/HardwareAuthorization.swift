import AppKit

#if VAULT_NATIVE_SECURITY_KEY
import AuthenticationServices
import CryptoKit
import Security

@MainActor
public final class HardwareAuthorization: NSObject, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    private static let relyingParty = "app.openbase.one"
    private var continuation: CheckedContinuation<ASAuthorization, Error>?
    private var controller: ASAuthorizationController?
    private weak var window: NSWindow?

    public enum Failure: Error {
        case unavailable
        case busy
        case incompatible
    }

    public static var available: Bool {
        guard #available(macOS 26.4, *), let task = SecTaskCreateFromSelf(nil),
              let domains = SecTaskCopyValueForEntitlement(task, "com.apple.developer.associated-domains" as CFString, nil) as? [String]
        else { return false }
        return domains.contains("webcredentials:" + relyingParty)
    }

    private static func random() throws -> Data {
        var bytes = Data(count: 32)
        let result = bytes.withUnsafeMutableBytes { raw in
            guard let base = raw.baseAddress else { return errSecParam }
            return SecRandomCopyBytes(kSecRandomDefault, raw.count, base)
        }
        guard result == errSecSuccess else { throw Failure.unavailable }
        return bytes
    }

    public func register(window: NSWindow) async throws -> (id: Data, salt: Data, prf: Data) {
        guard #available(macOS 26.4, *), Self.available else { throw Failure.unavailable }
        let provider = ASAuthorizationSecurityKeyPublicKeyCredentialProvider(relyingPartyIdentifier: Self.relyingParty)
        let request = provider.createCredentialRegistrationRequest(challenge: try Self.random(), displayName: "Vault", name: "Vault", userID: try Self.random())
        request.credentialParameters = [ASAuthorizationPublicKeyCredentialParameters(algorithm: .ES256)]
        request.userVerificationPreference = .required
        request.prf = .checkForSupport
        let result = try await authenticate(request, window: window)
        guard let registration = result.credential as? ASAuthorizationSecurityKeyPublicKeyCredentialRegistration,
              registration.prf?.isSupported == true else { throw Failure.incompatible }
        let id = registration.credentialID
        let salt = try Self.random()
        let prf = try await assert(id: id, salt: salt, window: window)
        return (id, salt, prf)
    }

    public func assert(id: Data, salt: Data, window: NSWindow) async throws -> Data {
        guard #available(macOS 26.4, *), Self.available else { throw Failure.unavailable }
        let provider = ASAuthorizationSecurityKeyPublicKeyCredentialProvider(relyingPartyIdentifier: Self.relyingParty)
        let request = provider.createCredentialAssertionRequest(challenge: try Self.random())
        request.userVerificationPreference = .required
        request.allowedCredentials = [ASAuthorizationSecurityKeyPublicKeyCredentialDescriptor(credentialID: id, transports: [.usb, .nfc, .bluetooth])]
        request.prf = .inputValues(.init(saltInput1: salt))
        let result = try await authenticate(request, window: window)
        guard let assertion = result.credential as? ASAuthorizationSecurityKeyPublicKeyCredentialAssertion,
              assertion.credentialID == id, let secret = assertion.prf?.first else { throw Failure.incompatible }
        let rpHash = SHA256.hash(data: Data(Self.relyingParty.utf8))
        guard let authData = assertion.rawAuthenticatorData, authData.count >= 37, authData.prefix(32).elementsEqual(rpHash),
              authData[authData.startIndex + 32] & 0x05 == 0x05 else { throw Failure.incompatible }
        return secret.withUnsafeBytes { Data($0) }
    }

    private func authenticate(_ request: ASAuthorizationRequest, window: NSWindow) async throws -> ASAuthorization {
        guard continuation == nil else { throw Failure.busy }
        return try await withCheckedThrowingContinuation { continuation in
            self.continuation = continuation
            self.window = window
            let controller = ASAuthorizationController(authorizationRequests: [request])
            self.controller = controller
            controller.delegate = self
            controller.presentationContextProvider = self
            controller.performRequests()
        }
    }

    public func cancel() { controller?.cancel() }

    public func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        window ?? NSApp.keyWindow ?? ASPresentationAnchor()
    }

    public func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        finish(controller, .success(authorization))
    }

    public func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        finish(controller, .failure(error))
    }

    private func finish(_ controller: ASAuthorizationController, _ outcome: Result<ASAuthorization, Error>) {
        guard self.controller === controller else { return }
        let awaiting = continuation
        continuation = nil
        self.controller = nil
        window = nil
        awaiting?.resume(with: outcome)
    }

    public static func cancelled(_ error: Error) -> Bool {
        (error as? ASAuthorizationError)?.code == .canceled || error is CancellationError
    }
}

#else
@MainActor
public final class HardwareAuthorization {
    public enum Failure: Error { case unavailable }
    public static let available = false
    public init() {}
    public func register(window: NSWindow) async throws -> (id: Data, salt: Data, prf: Data) { throw Failure.unavailable }
    public func assert(id: Data, salt: Data, window: NSWindow) async throws -> Data { throw Failure.unavailable }
    public func cancel() {}
    public static func cancelled(_ error: Error) -> Bool { error is CancellationError }
}
#endif
