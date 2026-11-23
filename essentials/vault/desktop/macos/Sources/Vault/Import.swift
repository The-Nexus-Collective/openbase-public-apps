import AppKit
import SwiftUI
import UniformTypeIdentifiers

private let maxExportBytes = 50 * 1024 * 1024

@MainActor
func chooseOnePasswordExport(model: AppModel, includeArchived: Bool) {
    let panel = NSOpenPanel()
    panel.title = "Choose a 1Password export"
    panel.allowedContentTypes = [UTType(filenameExtension: "1pux") ?? .data]
    panel.allowsMultipleSelection = false
    panel.canChooseDirectories = false
    guard panel.runModal() == .OK, let url = panel.url else { return }
    let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
    guard size <= maxExportBytes else {
        model.say("This file is larger than 50 MB, which is too large to import here.")
        return
    }
    guard var data = try? Data(contentsOf: url) else {
        model.say("Vault could not read this file.")
        return
    }
    model.engine.importFile(bytes: data, includeArchived: includeArchived)
    data.resetBytes(in: 0..<data.count)
}

struct ImportSheet: View {
    @Environment(AppModel.self) private var model
    @State private var includeArchived = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Image(systemName: "square.and.arrow.down").font(.title2)
                Text("Import from 1Password").font(.title2.weight(.bold))
                Spacer()
                if model.importing?.running == true { ProgressView().controlSize(.small) }
            }
            .padding(20)
            Divider()
            Form {
                if let problem = model.importing?.problem {
                    Section { Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(.red) }
                }
                if let progress = model.importing?.progress {
                    Section { Text(progress) }
                }
                if let view = model.importing, !view.sources.isEmpty {
                    SourcesSection(view: view)
                } else if let view = model.importing, !view.reports.isEmpty {
                    ReportSection(view: view)
                } else {
                    Section {
                        Text("In 1Password, choose File ▸ Export and save a 1PUX file. Vault reads it on this Mac only, encrypts every item here and never uploads the file.")
                            .fixedSize(horizontal: false, vertical: true)
                        Toggle("Include archived items", isOn: $includeArchived)
                            .toggleStyle(.checkbox)
                        HStack {
                            Spacer()
                            Button("Choose File …") { chooseOnePasswordExport(model: model, includeArchived: includeArchived) }
                        }
                    }
                }
            }
            .formStyle(.grouped)
            Divider()
            HStack {
                if let view = model.importing, !view.sources.isEmpty, !view.running {
                    Button("Import") { model.engine.startImport() }
                        .keyboardShortcut(.defaultAction)
                        .disabled(!view.sources.contains { $0.items > 0 })
                }
                Spacer()
                Button(model.importing?.reports.isEmpty == false && model.importing?.sources.isEmpty == true ? "Done" : "Cancel") {
                    model.engine.closeImport()
                    model.importShown = false
                }
                .keyboardShortcut(.cancelAction)
                .disabled(model.importing?.running == true)
            }
            .padding(16)
        }
        .frame(width: 560, height: 560)
    }
}

private struct SourcesSection: View {
    @Environment(AppModel.self) private var model
    let view: ImportView

    var body: some View {
        Section("Vaults in the export") {
            ForEach(Array(view.sources.enumerated()), id: \.offset) { index, source in
                VStack(alignment: .leading, spacing: 6) {
                    Text(source.name).font(.headline)
                    Text(source.skipped > 0 ? "\(source.items) items to import, \(source.skipped) left out" : "\(source.items) items to import")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Picker("Import into", selection: Binding<String?>(
                        get: { source.target },
                        set: { model.engine.setImportTarget(index: UInt32(index), target: $0) }
                    )) {
                        Text("New vault “\(source.name)”").tag(String?.none)
                        ForEach(view.targets, id: \.id) { target in
                            Text(target.name).tag(String?.some(target.id))
                        }
                    }
                    .disabled(view.running || source.items == 0)
                }
                .padding(.vertical, 2)
            }
        }
    }
}

private struct ReportSection: View {
    let view: ImportView

    var body: some View {
        ForEach(Array(view.reports.enumerated()), id: \.offset) { _, report in
            Section {
                if report.shared {
                    Text("People with access in 1Password are not imported. Share the vault again in Vault Settings.")
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                ForEach(Array(report.skipped.enumerated()), id: \.offset) { _, skipped in
                    LabeledContent(skipped.title, value: skipped.reason)
                }
            } header: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(report.name)
                    Text(report.already > 0 ? "\(report.imported) imported, \(report.already) already there" : "\(report.imported) imported")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .textCase(nil)
                }
            }
        }
    }
}

struct VaultImport: ViewModifier {
    @Environment(AppModel.self) private var model

    func body(content: Content) -> some View {
        content.sheet(isPresented: Binding(
            get: { model.importShown || model.importing != nil },
            set: { shown in
                if !shown {
                    model.engine.closeImport()
                    model.importShown = false
                }
            }
        )) {
            ImportSheet()
        }
    }
}

extension View {
    func vaultImport() -> some View {
        modifier(VaultImport())
    }
}
