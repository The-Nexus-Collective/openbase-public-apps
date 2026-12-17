using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.UI.Dispatching;
using uniffi.openmail_engine;
using MailList = uniffi.openmail_engine.ListView;

namespace MailApp;

internal enum MailAction
{
    Reply,
    ReplyAll,
    Forward,
    Archive,
    Trash,
    Unread,
    Flag,
    Spam,
}

/// Which account a mail lies in and, with several workspaces, its workspace and that one's colour.
internal sealed record MailOrigin(string Text, string? Workspace = null, uint Tint = 0);

/// A word at the foot of the window; with the key of a sent mail it can still take back.
internal sealed record Notice(string Text, string? Unsend, int Seconds);

/// The engine's views on the UI thread, and what only the window keeps: the conversations picked
/// in the list, the mail open in the reader, the place before a search. The engine tells which
/// views changed; only those are read again and handed to whoever draws them.
internal sealed class Model
{
    public Engine Engine { get; }
    public bool Demo { get; }

    public AccountView Account { get; private set; }
    public MailboxesView Boxes { get; private set; }
    public MailList Listing { get; private set; }
    public MessageView? Message { get; private set; }
    public SuggestionView[] Suggestions { get; private set; } = [];
    public SettingsView Settings { get; private set; }
    public DriveView? Drive { get; private set; }
    /// What the Drive folder picker saves.
    public DriveItem? DriveItem { get; private set; }
    /// The place the list showed before a search, to go back to when the search is cleared.
    public Place BeforeSearch { get; set; } = new Place.AllInboxes();

    public event Action? AccountChanged;
    public event Action? BoxesChanged;
    public event Action? ListingChanged;
    public event Action? MessageChanged;
    public event Action? SuggestionsChanged;
    public event Action? SettingsChanged;
    public event Action? DriveChanged;
    /// The picked conversations or the open mail changed.
    public event Action? SelectionChanged;
    public event Action<Notice>? Noticed;
    /// A composer should open with this draft.
    public event Action<ComposeDraft>? ComposeRequested;

    private readonly Bridge bridge;
    private HashSet<string> picked = [];
    private MessageRef? selected;
    private string? onlyWorkspace = Store.Get("workspace");
    /// Set when the window closes: changes the engine queued before then are dropped.
    private bool closed;

    public Model(DispatcherQueue ui)
    {
        var args = Environment.GetCommandLineArgs();
        Demo = args.Contains("--demo") || Environment.GetEnvironmentVariable("OPENBASE_DEMO") == "1";
        Words.Use();
        var origin = Environment.GetEnvironmentVariable("OPENBASE_ORIGIN");
        Engine = new Engine(new Config(Store.Folder(Demo), Demo, string.IsNullOrEmpty(origin) ? null : origin));
        Account = Engine.Account();
        Boxes = Engine.Mailboxes();
        Listing = Engine.List();
        Message = Engine.Message();
        Settings = Engine.Settings();
        bridge = new Bridge(ui, this);
        Engine.Listen(bridge);
    }

    /// Sends what waits to be taken back and lets the engine go; nothing calls it afterwards.
    public void Close()
    {
        if (closed) return;
        closed = true;
        Engine.Flush();
        Engine.Dispose();
    }

    public bool Closed => closed;

    private void Refresh(Topic[] topics)
    {
        if (closed) return;
        foreach (var topic in topics)
        {
            switch (topic)
            {
                case Topic.Account: Account = Engine.Account(); AccountChanged?.Invoke(); break;
                case Topic.Mailboxes: Boxes = Engine.Mailboxes(); BoxesChanged?.Invoke(); break;
                case Topic.List:
                    var before = Listing.Place;
                    Listing = Engine.List();
                    if (before != Listing.Place) picked.Clear();
                    else picked.IntersectWith(Listing.Items.Select(r => r.Id));
                    ListingChanged?.Invoke();
                    break;
                case Topic.Message:
                    Message = Engine.Message();
                    if (selected != Message?.Reference)
                    {
                        selected = Message?.Reference;
                        if (selected != null) PickRowOf(selected);
                        SelectionChanged?.Invoke();
                    }
                    MessageChanged?.Invoke();
                    break;
                case Topic.Notice:
                    if (Engine.TakeNotice() is string text) Say(text);
                    break;
                case Topic.Suggestions: Suggestions = Engine.Suggestions(); SuggestionsChanged?.Invoke(); break;
                case Topic.Compose:
                    if (Engine.TakeCompose() is ComposeDraft draft) ComposeRequested?.Invoke(draft);
                    break;
                case Topic.Settings: Settings = Engine.Settings(); SettingsChanged?.Invoke(); break;
                case Topic.Drive: Drive = Engine.Drive(); DriveChanged?.Invoke(); break;
            }
        }
    }

    public void Say(string text, string? unsend = null, int seconds = 4) => Noticed?.Invoke(new Notice(text, unsend, seconds));

    public bool Ready => Account.Phase == Phase.Ready;

    // Lists and the picked mail

    public void Show(Place place)
    {
        if (place == Listing.Place) return;
        Selected = null;
        Engine.Show(place);
    }

    /// The conversations picked in the list, by row id.
    public IReadOnlySet<string> Picked => picked;

    /// The list's selection changed: one conversation opens in the reader, a draft in the composer.
    public void Pick(IEnumerable<string> ids)
    {
        var next = ids.ToHashSet();
        if (next.SetEquals(picked)) return;
        picked = next;
        var rows = PickedRows();
        if (picked.Count == 1 && rows.Count == 1)
        {
            var row = rows[0];
            if (row.Draft) Open(row.Reference);
            else if (selected == null || !row.Members.Contains(selected)) Selected = row.Reference;
        }
        else if (selected != null)
        {
            Selected = null;
        }
        SelectionChanged?.Invoke();
    }

    /// The mail open in the reader; a mail opened elsewhere (the conversation, Newer and Older)
    /// picks its row.
    public MessageRef? Selected
    {
        get => selected;
        set
        {
            if (selected == value) return;
            selected = value;
            Open(value);
            if (value != null) PickRowOf(value);
            SelectionChanged?.Invoke();
        }
    }

    private void PickRowOf(MessageRef reference)
    {
        var row = Listing.Items.FirstOrDefault(r => r.Members.Contains(reference));
        if (row != null && !picked.Contains(row.Id)) picked = [row.Id];
    }

    /// Opens a mail in the reader; a draft opens in the composer instead.
    private void Open(MessageRef? reference)
    {
        if (reference != null)
        {
            if (Listing.Items.Any(r => r.Draft && r.Reference == reference))
            {
                selected = Message?.Reference;
                Engine.OpenDraft(reference);
            }
            else if (reference != Message?.Reference)
            {
                Engine.Open(reference);
            }
        }
        else if (Message != null)
        {
            Engine.CloseMessage();
        }
    }

    /// The open mail, once the engine has it for the selection.
    public MessageView? OpenMessage => Message != null && selected != null ? Message : null;

    /// The picked rows, in the list's order.
    public List<MailRow> PickedRows() => Listing.Items.Where(r => picked.Contains(r.Id)).ToList();

    /// What the commands act on: every mail of the picked conversations, or the open mail.
    public MessageRef[] Targets()
    {
        var members = PickedRows().SelectMany(r => r.Members).ToArray();
        if (members.Length > 0) return members;
        return Message is MessageView m ? [m.Reference] : [];
    }

    public bool Flagged()
    {
        var rows = PickedRows();
        return rows.Count == 0 ? Message?.Flagged == true : rows.All(r => r.Flagged);
    }

    public bool Junk() => Listing.Role == FolderRole.Junk || (PickedRows().Count == 0 && Message?.Role == FolderRole.Junk);

    /// Acts on the picked conversations, or on the open mail.
    public void Act(MailAction action)
    {
        var references = Targets();
        if (references.Length == 0) return;
        switch (action)
        {
            case MailAction.Reply: Compose(ComposeMode.Reply); break;
            case MailAction.ReplyAll: Compose(ComposeMode.ReplyAll); break;
            case MailAction.Forward: Compose(ComposeMode.Forward); break;
            case MailAction.Archive: Engine.Archive(references); break;
            case MailAction.Trash: Engine.Trash(references); break;
            case MailAction.Unread: Engine.SetSeen(references, false); break;
            case MailAction.Flag: Engine.SetFlagged(references, !Flagged()); break;
            case MailAction.Spam:
                if (Junk()) Engine.MoveToInbox(references);
                else Engine.ReportSpam(references);
                break;
        }
    }

    /// The folders the mail can move to: those of its one mail account.
    public FolderView[] FoldersFor(MessageRef[] references)
    {
        var accounts = references.Select(r => r.Workspace + "/" + r.Mailbox.Split(':')[0]).Distinct().Count();
        return accounts == 1 ? Folders(references[0]) : [];
    }

    /// The folders of the mail's account the person can move it to.
    public FolderView[] Folders(MessageRef reference)
    {
        var account = reference.Mailbox.Split(':')[0];
        var accounts = Boxes.Sections.FirstOrDefault(s => s.Workspace == reference.Workspace)?.Accounts ?? [];
        var owner = accounts.FirstOrDefault(a => a.Folders.Any(f => f.Id == reference.Mailbox)) ?? accounts.FirstOrDefault(a => a.Id == account);
        return (owner?.Folders ?? []).Where(f => f.Id != reference.Mailbox && f.Role != FolderRole.Drafts && f.Role != FolderRole.Trash).ToArray();
    }

    /// Where the open mail's conversation stands in the list.
    public (int Index, int Count)? Position
    {
        get
        {
            if (Message is not MessageView m) return null;
            var items = Listing.Items;
            var index = Array.FindIndex(items, r => r.Members.Contains(m.Reference));
            return index < 0 ? null : (index, items.Length);
        }
    }

    /// Opens the conversation above (-1) or below (+1) the open one in the list.
    public void Step(int by)
    {
        if (Position is not { } position) return;
        var next = position.Index + by;
        if (next < 0 || next >= Listing.Items.Length) return;
        var row = Listing.Items[next];
        if (!row.Draft) Selected = row.Reference;
    }

    /// Which account and workspace a mail lies in, for the lists and the reader that join several
    /// accounts; the engine's text stands when the mailboxes don't know the account yet.
    public MailOrigin? Origin(MessageRef reference, string text)
    {
        if (text.Length == 0) return null;
        var sections = Boxes.Sections;
        var index = Array.FindIndex(sections, s => s.Workspace == reference.Workspace);
        if (index < 0) return new MailOrigin(text);
        var section = sections[index];
        var account = reference.Mailbox.Split(':')[0];
        var owner = section.Accounts.FirstOrDefault(a => a.Folders.Any(f => f.Id == reference.Mailbox)) ?? section.Accounts.FirstOrDefault(a => a.Id == account);
        if (owner == null) return new MailOrigin(text);
        if (sections.Length < 2) return new MailOrigin(owner.Name);
        return new MailOrigin(owner.Name, section.Name, Ui.Tints[index % Ui.Tints.Length]);
    }

    public MailOrigin? Origin(MailRow row) => Origin(row.Reference, row.Origin);

    // Workspaces

    /// The workspaces Mail can show.
    public WorkspaceView[] Workspaces => Account.Workspaces.Where(w => w.State != SpaceState.Unavailable).ToArray();

    /// The workspace whose folders the sidebar shows alone, while the account still has it; none
    /// shows every workspace.
    public string? ShownWorkspace
    {
        get => onlyWorkspace != null && Workspaces.Any(w => w.Id == onlyWorkspace) ? onlyWorkspace : null;
        set
        {
            onlyWorkspace = value;
            Store.Set("workspace", value);
            AccountChanged?.Invoke();
            BoxesChanged?.Invoke();
        }
    }

    // Writing

    /// The addresses the person can send from.
    public SenderView[] Senders => Engine.Senders();

    public void Compose(ComposeMode mode)
    {
        if (Engine.Compose(mode) is ComposeDraft draft) ComposeRequested?.Invoke(draft);
    }

    public void Write(string address) => ComposeRequested?.Invoke(Engine.ComposeTo(address));

    /// Sends what a composer holds; while it waits to go out, the notice can take it back.
    public void Send(string session, OutgoingMail mail)
    {
        var key = Engine.SendMail(session, mail);
        var wait = Settings.UndoSeconds;
        if (wait > 0) Say(L("Sending …"), key, (int)wait);
    }

    /// The signature block below what is written from a workspace, as the engine starts it.
    public string SignatureBlock(string? workspace)
    {
        var signature = Settings.Workspaces.FirstOrDefault(w => w.Workspace == workspace)?.Signature.Trim() ?? "";
        return signature.Length == 0 ? "" : "\n\n-- \n" + signature;
    }

    public void SaveToDrive(DriveItem item)
    {
        DriveItem = item;
        Engine.BrowseDrive(null);
    }

    // Sign-in

    /// The browser signs in and comes back to the engine on this computer.
    public void SignIn()
    {
        if (!Demo) Engine.SignInWithBrowser();
    }

    // Files

    /// An attachment the person opened, saved by the engine: marked as come from the internet,
    /// it opens in the program Windows picks for it. Windows opens no program files this way;
    /// those, files no program takes and files that could not be marked show in Explorer.
    private async Task OpenFile(string path)
    {
        if (closed) return;
        try
        {
            File.WriteAllText(path + ":Zone.Identifier", "[ZoneTransfer]\r\nZoneId=3\r\n");
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or NotSupportedException or ArgumentException)
        {
            // Unmarked (a drive without alternate streams), Windows would not warn before it runs:
            // the file is shown in Explorer instead of opened.
            Reveal(path);
            return;
        }
        try
        {
            var file = await Windows.Storage.StorageFile.GetFileFromPathAsync(path);
            if (await Windows.System.Launcher.LaunchFileAsync(file)) return;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or COMException or ArgumentException)
        {
        }
        Reveal(path);
    }

    public static void Reveal(string path)
    {
        try
        {
            Process.Start(new ProcessStartInfo("explorer.exe", "/select,\"" + path + "\"") { UseShellExecute = false });
        }
        catch (Exception e) when (e is Win32Exception or InvalidOperationException)
        {
        }
    }

    public static async Task Launch(Uri uri)
    {
        try
        {
            await Windows.System.Launcher.LaunchUriAsync(uri);
        }
        catch (Exception e) when (e is UnauthorizedAccessException or COMException or ArgumentException)
        {
        }
    }

    /// Hears the engine on its thread and hands over to the UI thread.
    private sealed class Bridge(DispatcherQueue ui, Model model) : Listener
    {
        public void Changed(Topic[] topics) => ui.TryEnqueue(() => model.Refresh(topics));

        public void OpenFile(string path) => ui.TryEnqueue(() => _ = model.OpenFile(path));
    }
}
