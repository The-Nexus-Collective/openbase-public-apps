import AppKit
import SwiftUI
import UniformTypeIdentifiers
import VaultText

func exportVaults(_ engine: Engine, password: String, format: ExportFormat) async -> Result<ExportFile, ExportError> {
    await Task.detached {
        do {
            return .success(try engine.exportVaults(password: password, format: format))
        } catch let error as ExportError {
            return .failure(error)
        } catch {
            return .failure(.Refused(message: "\u{1}{\"k\":\"exportFailed\"}"))
        }
    }.value
}

extension ExportError {
    var message: String {
        switch self {
        case .Refused(let message): message
        }
    }
}

@MainActor
private func saveExport(_ data: Data, format: ExportFormat, stillUnlocked: () -> Bool) -> Bool? {
    let panel = NSSavePanel()
    panel.title = tr("export.saveTitle")
    let day = Date().formatted(.iso8601.year().month().day())
    let ext = format == .csv ? "csv" : "1pux"
    panel.nameFieldStringValue = "\(tr("export.fileName", ["date": day])).\(ext)"
    panel.allowedContentTypes = [format == .csv ? .commaSeparatedText : UTType(filenameExtension: "1pux") ?? .data]
    panel.canCreateDirectories = true
    guard panel.runModal() == .OK, let url = panel.url, stillUnlocked() else { return nil }
    do {
        try data.write(to: url)
        return true
    } catch {
        return false
    }
}

struct ExportSheet: View {
    @Environment(AppModel.self) private var model
    @State private var format = ExportFormat.onePux
    @State private var password = ""
    @State private var busy = false
    @State private var problem: String?
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Image(systemName: "square.and.arrow.up").font(.title2)
                Text(tr("export.title")).font(.title2.weight(.bold))
                Spacer()
                if busy { ProgressView().controlSize(.small) }
            }
            .padding(20)
            Divider()
            Form {
                Section {
                    Picker(tr("export.format"), selection: $format) {
                        Text(tr("export.formatOnePux")).tag(ExportFormat.onePux)
                        Text(tr("export.formatCsv")).tag(ExportFormat.csv)
                    }
                    .disabled(busy)
                    Text(format == .csv ? tr("export.csvHolds") : tr("export.onePuxHolds"))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Section {
                    Label(tr("export.warning"), systemImage: "exclamationmark.triangle")
                        .foregroundStyle(.orange)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Section {
                    Text(tr("export.prompt"))
                        .fixedSize(horizontal: false, vertical: true)
                    SecureField(tr("lock.masterPassword"), text: $password)
                        .focused($focused)
                        .disabled(busy)
                        .onSubmit(run)
                    if let problem {
                        Text(shown(problem)).foregroundStyle(.red)
                    }
                }
            }
            .formStyle(.grouped)
            Divider()
            HStack {
                Spacer()
                Button(tr("cancel")) { model.exportShown = false }
                    .keyboardShortcut(.cancelAction)
                    .disabled(busy)
                Button(tr("export.export"), action: run)
                    .keyboardShortcut(.defaultAction)
                    .disabled(password.isEmpty || busy)
            }
            .padding(16)
        }
        .frame(width: 520, height: 560)
        .onAppear { focused = true }
    }

    private func run() {
        guard !password.isEmpty, !busy else { return }
        busy = true
        problem = nil
        let typed = password
        let chosen = format
        let generation = model.engine.accessGeneration()
        password = ""
        Task { @MainActor in
            let result = await exportVaults(model.engine, password: typed, format: chosen)
            busy = false
            switch result {
            case .failure(let error):
                problem = error.message
                focused = true
            case .success(var file):
                defer { file.bytes.resetBytes(in: 0..<file.bytes.count) }
                guard model.engine.accessIsCurrent(generation: generation) else { return }
                let saved = saveExport(file.bytes, format: chosen) {
                    model.engine.accessIsCurrent(generation: generation)
                }
                switch saved {
                case nil:
                    focused = true
                case false?:
                    problem = tr("export.unwritable")
                case true?:
                    model.exportShown = false
                    let done = tr("export.saved", count: Int(file.items))
                    model.say(file.leftOut > 0 ? "\(done) \(tr("export.leftOut", count: Int(file.leftOut)))" : done)
                }
            }
        }
    }
}

extension View {
    func vaultExport(_ model: AppModel) -> some View {
        sheet(isPresented: Binding(get: { model.exportShown }, set: { model.exportShown = $0 })) { ExportSheet() }
    }
}
