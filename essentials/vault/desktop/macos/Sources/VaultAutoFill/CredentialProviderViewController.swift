import AppKit
import AuthenticationServices
import SwiftUI

final class CredentialProviderViewController: ASCredentialProviderViewController {
    private var model: FillModel?

    override func loadView() {
        view = NSView(frame: NSRect(x: 0, y: 0, width: 420, height: 300))
    }

    override func provideCredentialWithoutUserInteraction(for credentialRequest: any ASCredentialRequest) {
        if credentialRequest is ASPasskeyCredentialRequest { Log.info("passkey sign-in: needs user interaction") }
        cancel(.userInteractionRequired)
    }

    override func provideCredentialWithoutUserInteraction(for credentialIdentity: ASPasswordCredentialIdentity) {
        cancel(.userInteractionRequired)
    }

    override func prepareInterfaceToProvideCredential(for credentialRequest: any ASCredentialRequest) {
        if let request = credentialRequest as? ASPasskeyCredentialRequest {
            guard let identity = request.credentialIdentity as? ASPasskeyCredentialIdentity, let record = identity.recordIdentifier else {
                Log.error("passkey sign-in: no identity")
                cancel(.credentialIdentityNotFound)
                return
            }
            Log.info("passkey sign-in: suggestion")
            let ask = PasskeyAsk(rpId: identity.relyingPartyIdentifier, clientDataHash: request.clientDataHash, allowed: [identity.credentialID])
            start(.passkey(record, credentialId: identity.credentialID, user: identity.userName, ask: ask), want: .password)
            return
        }
        var want = Want.password
        if #available(macOS 15.0, *), credentialRequest.type == .oneTimeCode { want = .code }
        provide(credentialRequest.credentialIdentity, want: want)
    }

    override func prepareInterfaceToProvideCredential(for credentialIdentity: ASPasswordCredentialIdentity) {
        provide(credentialIdentity, want: .password)
    }

    override func prepareCredentialList(for serviceIdentifiers: [ASCredentialServiceIdentifier]) {
        start(.list(services(serviceIdentifiers)), want: .password)
    }

    override func prepareCredentialList(for serviceIdentifiers: [ASCredentialServiceIdentifier], requestParameters: ASPasskeyCredentialRequestParameters) {
        Log.info("passkey sign-in: picker, \(requestParameters.allowedCredentials.count) allowed credentials")
        let ask = PasskeyAsk(
            rpId: requestParameters.relyingPartyIdentifier,
            clientDataHash: requestParameters.clientDataHash,
            allowed: requestParameters.allowedCredentials
        )
        start(.passkeyList(services(serviceIdentifiers), ask), want: .password)
    }

    @available(macOS 15.0, *)
    override func prepareOneTimeCodeCredentialList(for serviceIdentifiers: [ASCredentialServiceIdentifier]) {
        start(.list(services(serviceIdentifiers)), want: .code)
    }

    override func prepareInterface(forPasskeyRegistration registrationRequest: any ASCredentialRequest) {
        guard let request = registrationRequest as? ASPasskeyCredentialRequest,
              let identity = request.credentialIdentity as? ASPasskeyCredentialIdentity
        else {
            Log.error("passkey registration: not a passkey request")
            cancel(.failed)
            return
        }
        let algorithms = request.supportedAlgorithms.map { Int64($0.rawValue) }
        guard algorithms.contains(-7) else {
            Log.error("passkey registration: no supported algorithm among \(algorithms.count)")
            cancel(.failed)
            return
        }
        var excluded: [Data] = []
        if #available(macOS 15.0, *) {
            excluded = request.excludedCredentials?.map(\.credentialID) ?? []
        }
        Log.info("passkey registration: \(algorithms.count) algorithms, \(excluded.count) excluded credentials")
        start(.register(PasskeyNew(
            rpId: identity.relyingPartyIdentifier,
            userName: identity.userName,
            userHandle: identity.userHandle,
            clientDataHash: request.clientDataHash,
            algorithms: algorithms,
            excluded: excluded
        )), want: .password)
    }

    private func provide(_ identity: any ASCredentialIdentity, want: Want) {
        guard let record = identity.recordIdentifier else {
            cancel(.credentialIdentityNotFound)
            return
        }
        start(.record(record, user: identity.user, host: identity.serviceIdentifier.identifier), want: want)
    }

    private func services(_ identifiers: [ASCredentialServiceIdentifier]) -> [ServiceId] {
        identifiers.map { ServiceId(kind: $0.type == .URL ? .url : .domain, identifier: $0.identifier) }
    }

    private func start(_ request: FillRequest, want: Want) {
        let model = FillModel(request: request, want: want, finish: { [weak self] outcome in self?.finish(outcome) })
        self.model = model
        let hosting = NSHostingController(rootView: FillView(model: model))
        hosting.sizingOptions = []
        children.forEach { $0.removeFromParent() }
        view.subviews.forEach { $0.removeFromSuperview() }
        addChild(hosting)
        hosting.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(hosting.view)
        NSLayoutConstraint.activate([
            hosting.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            hosting.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            hosting.view.topAnchor.constraint(equalTo: view.topAnchor),
            hosting.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        preferredContentSize = NSSize(width: 420, height: 360)
        model.begin()
    }

    private func finish(_ outcome: Outcome) {
        switch outcome {
        case .password(let user, let password):
            extensionContext.completeRequest(withSelectedCredential: ASPasswordCredential(user: user, password: password), completionHandler: nil)
        case .code(let code):
            if #available(macOS 15.0, *) {
                extensionContext.completeOneTimeCodeRequest(using: ASOneTimeCodeCredential(code: code), completionHandler: nil)
            } else {
                cancel(.failed)
            }
        case .assertion(let signed, let rpId, let clientDataHash):
            Log.info("passkey sign-in: signed")
            extensionContext.completeAssertionRequest(using: ASPasskeyAssertionCredential(
                userHandle: signed.userHandle,
                relyingParty: rpId,
                signature: signed.signature,
                clientDataHash: clientDataHash,
                authenticatorData: signed.authenticatorData,
                credentialID: signed.credentialId
            ), completionHandler: nil)
        case .registration(let created, let new):
            registered(created, new)
        case .excluded:
            if #available(macOS 15.0, *) {
                cancel(.matchedExcludedCredential)
            } else {
                cancel(.failed)
            }
        case .cancelled:
            cancel(.userCanceled)
        case .missing:
            cancel(.credentialIdentityNotFound)
        }
        model = nil
    }

    private func registered(_ created: PasskeyRegistration, _ new: PasskeyNew) {
        CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), CFNotificationName(outboxNotification as CFString), nil, nil, true)
        let identity = ASPasskeyCredentialIdentity(
            relyingPartyIdentifier: new.rpId,
            userName: new.userName,
            credentialID: created.credentialId,
            userHandle: new.userHandle,
            recordIdentifier: created.record
        )
        let credential = ASPasskeyRegistrationCredential(
            relyingParty: new.rpId,
            clientDataHash: new.clientDataHash,
            credentialID: created.credentialId,
            attestationObject: created.attestationObject
        )
        ASCredentialIdentityStore.shared.saveCredentialIdentities([identity] as [any ASCredentialIdentity]) { saved, _ in
            Log.info("passkey registration: identity saved \(saved)")
            DispatchQueue.main.async {
                self.extensionContext.completeRegistrationRequest(using: credential, completionHandler: nil)
            }
        }
    }

    private func cancel(_ code: ASExtensionError.Code) {
        extensionContext.cancelRequest(withError: NSError(domain: ASExtensionErrorDomain, code: code.rawValue))
    }
}
