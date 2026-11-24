import AppKit
import AuthenticationServices
import SwiftUI

final class CredentialProviderViewController: ASCredentialProviderViewController {
    private var model: FillModel?
    private var sizing: NSKeyValueObservation?

    override func loadView() {
        view = NSView(frame: NSRect(x: 0, y: 0, width: 420, height: 300))
    }

    override func provideCredentialWithoutUserInteraction(for credentialRequest: any ASCredentialRequest) {
        cancel(.userInteractionRequired)
    }

    override func provideCredentialWithoutUserInteraction(for credentialIdentity: ASPasswordCredentialIdentity) {
        cancel(.userInteractionRequired)
    }

    override func prepareInterfaceToProvideCredential(for credentialRequest: any ASCredentialRequest) {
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

    @available(macOS 15.0, *)
    override func prepareOneTimeCodeCredentialList(for serviceIdentifiers: [ASCredentialServiceIdentifier]) {
        start(.list(services(serviceIdentifiers)), want: .code)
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
        hosting.sizingOptions = [.preferredContentSize, .intrinsicContentSize]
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
        sizing = hosting.observe(\.preferredContentSize, options: [.initial, .new]) { [weak self] hosting, _ in
            self?.preferredContentSize = hosting.preferredContentSize
        }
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
        case .cancelled:
            cancel(.userCanceled)
        case .missing:
            cancel(.credentialIdentityNotFound)
        }
        sizing = nil
        model = nil
    }

    private func cancel(_ code: ASExtensionError.Code) {
        extensionContext.cancelRequest(withError: NSError(domain: ASExtensionErrorDomain, code: code.rawValue))
    }
}
