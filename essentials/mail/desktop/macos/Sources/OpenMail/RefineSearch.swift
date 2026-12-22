import SwiftUI

struct RefineSearch: View {
    @Environment(AppModel.self) private var model
    @State private var sender = ""
    @State private var recipient = ""
    @State private var folder: SearchFolder?
    @State private var dated = false
    @State private var day = Date()
    @State private var expanded = false

    private var refinement: SearchRefinement {
        let span = dated ? Calendar.current.dateInterval(of: .day, for: day) : nil
        return SearchRefinement(
            sender: sender.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
            recipient: recipient.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
            folder: folder,
            start: span.map { Int64($0.start.timeIntervalSince1970) },
            end: span.map { Int64($0.end.timeIntervalSince1970) }
        )
    }

    var body: some View {
        VStack {
            HStack {
                Button { expanded.toggle() } label: {
                    Label(L("Refine results"), systemImage: expanded ? "chevron.down" : "chevron.right")
                }.buttonStyle(.plain)
                Spacer()
                if !sender.isEmpty || !recipient.isEmpty || folder != nil || dated {
                    Button(L("Clear")) {
                        sender = ""
                        recipient = ""
                        folder = nil
                        dated = false
                    }
                }
            }
            if expanded {
                TextField(L("From"), text: $sender)
                TextField(L("To"), text: $recipient)
                Picker(L("Folder"), selection: $folder) {
                    Text(L("All folders")).tag(nil as SearchFolder?)
                    ForEach(model.mailboxes.sections, id: \.workspace) { section in
                        ForEach(section.accounts, id: \.id) { account in
                            Section(section.name + " · " + account.name) {
                                ForEach(account.folders.filter { $0.role != .trash && $0.role != .junk }, id: \.id) { item in
                                    Text(item.name).tag(Optional(SearchFolder(workspace: item.workspace, id: item.id)))
                                }
                            }
                        }
                    }
                }
                HStack {
                    Toggle(L("Date"), isOn: $dated)
                    DatePicker(L("Date"), selection: $day, displayedComponents: .date).labelsHidden().disabled(!dated)
                }
            }
        }
        .padding(10)
        .background(.bar)
        .onChange(of: refinement) { _, value in model.engine.refineSearch(refinement: value) }
    }
}
