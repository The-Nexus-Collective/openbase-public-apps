import AppKit
import CoreImage
import CoreImage.CIFilterBuiltins
import SwiftUI
import UniformTypeIdentifiers
import VaultText

struct WifiCode: Identifiable {
    let id = UUID()
    let network: String
    let image: CGImage?

    init(network: String, payload: String) {
        self.network = network
        image = Self.render(payload)
    }

    static func render(_ payload: String) -> CGImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(payload.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 12, y: 12)) else { return nil }
        return CIContext().createCGImage(output, from: output.extent)
    }

    var png: Data? {
        image.flatMap { NSBitmapImageRep(cgImage: $0).representation(using: .png, properties: [:]) }
    }
}

struct WifiCodeSheet: View {
    @Environment(\.dismiss) private var dismiss
    let code: WifiCode

    var body: some View {
        VStack(spacing: 16) {
            Text(tr("wifi.title")).font(.title2.weight(.bold))
            if let image = code.image {
                Image(decorative: image, scale: 1)
                    .interpolation(.none)
                    .resizable()
                    .frame(width: 240, height: 240)
                    .padding(12)
                    .background(Color.white, in: RoundedRectangle(cornerRadius: 12))
                    .accessibilityLabel(tr("wifi.codeLabel", ["network": code.network]))
            }
            Text(code.network).font(.headline)
            Text(tr("wifi.scan")).font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            HStack {
                Button(tr("wifi.save")) { save() }
                    .disabled(code.png == nil)
                Button(tr("wifi.print")) { printCode() }
                    .disabled(code.image == nil)
                Spacer()
                Button(tr("done")) { dismiss() }.keyboardShortcut(.defaultAction)
            }
        }
        .padding(24)
        .frame(width: 380)
    }

    private func save() {
        guard let png = code.png else { return }
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.png]
        panel.nameFieldStringValue = "\(code.network).png"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            try png.write(to: url, options: .atomic)
        } catch {
            Log.error("wifi code save failed")
            AppModel.shared?.say(error.localizedDescription)
        }
    }

    private func printCode() {
        guard let image = code.image else { return }
        let view = NSImageView(frame: NSRect(x: 0, y: 0, width: 288, height: 288))
        view.image = NSImage(cgImage: image, size: NSSize(width: 288, height: 288))
        view.imageScaling = .scaleProportionallyUpOrDown
        let operation = NSPrintOperation(view: view)
        operation.printInfo.horizontalPagination = .fit
        operation.printInfo.verticalPagination = .fit
        operation.printInfo.isHorizontallyCentered = true
        operation.printInfo.isVerticallyCentered = true
        operation.run()
    }
}
