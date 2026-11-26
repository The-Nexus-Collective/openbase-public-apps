import AppKit
import SwiftUI
import UniformTypeIdentifiers
import VaultText

private let maxExportBytes = 50 * 1024 * 1024

@MainActor
func chooseExportFile(model: AppModel, includeArchived: Bool) {
    let panel = NSOpenPanel()
    panel.title = tr("import.chooseExport")
    panel.allowedContentTypes = [UTType(filenameExtension: "1pux") ?? .data, .commaSeparatedText, .json]
    panel.allowsMultipleSelection = false
    panel.canChooseDirectories = false
    guard panel.runModal() == .OK, let url = panel.url else { return }
    let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
    guard size <= maxExportBytes else {
        model.say(tr("importFileTooLarge"))
        return
    }
    guard var data = try? Data(contentsOf: url) else {
        model.say(tr("import.unreadable"))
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
                Text(tr("import.title")).font(.title2.weight(.bold))
                Spacer()
                if model.importing?.running == true { ProgressView().controlSize(.small) }
            }
            .padding(20)
            Divider()
            Form {
                if let problem = model.importing?.problem {
                    Section { Label(shown(problem), systemImage: "exclamationmark.triangle").foregroundStyle(.red) }
                }
                if let progress = model.importing?.progress {
                    Section { Text(shown(progress)) }
                }
                if let view = model.importing, !view.sources.isEmpty {
                    SourcesSection(view: view)
                } else if let view = model.importing, !view.reports.isEmpty {
                    ReportSection(view: view)
                } else {
                    Section {
                        Text(tr("import.howTo"))
                            .fixedSize(horizontal: false, vertical: true)
                        Toggle(tr("import.includeArchived"), isOn: $includeArchived)
                            .toggleStyle(.checkbox)
                        HStack {
                            Spacer()
                            Button(tr("import.chooseFile")) { chooseExportFile(model: model, includeArchived: includeArchived) }
                        }
                    }
                }
            }
            .formStyle(.grouped)
            Divider()
            HStack {
                if let view = model.importing, !view.sources.isEmpty, !view.running {
                    Button(tr("import.import")) { model.engine.startImport() }
                        .keyboardShortcut(.defaultAction)
                        .disabled(!view.sources.contains { $0.items > 0 })
                }
                Spacer()
                Button(model.importing?.reports.isEmpty == false && model.importing?.sources.isEmpty == true ? tr("done") : tr("cancel")) {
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
        Section(tr("import.vaultsInExport")) {
            ForEach(Array(view.sources.enumerated()), id: \.offset) { index, source in
                VStack(alignment: .leading, spacing: 6) {
                    Text(shown(source.name)).font(.headline)
                    Text(source.skipped > 0 ? tr("import.toImportLeftOut", count: Int(source.items), ["skipped": source.skipped]) : tr("import.toImport", count: Int(source.items)))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Picker(tr("import.into"), selection: Binding<String?>(
                        get: { source.target },
                        set: { model.engine.setImportTarget(index: UInt32(index), target: $0) }
                    )) {
                        Text(tr("import.newVaultNamed", ["name": shown(source.name)])).tag(String?.none)
                        ForEach(view.targets, id: \.id) { target in
                            Text(shown(target.name)).tag(String?.some(target.id))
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
                    Text(tr("import.sharedNotImported"))
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                ForEach(Array(report.skipped.enumerated()), id: \.offset) { _, skipped in
                    LabeledContent(shown(skipped.title), value: shown(skipped.reason))
                }
            } header: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(shown(report.name))
                    Text(report.already > 0 ? tr("import.importedAlready", ["imported": report.imported, "already": report.already]) : tr("import.imported", ["imported": report.imported]))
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
