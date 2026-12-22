using Microsoft.UI.Dispatching;
using uniffi.openteams_engine;

namespace OpenTeams;

/// The engine's views on the UI thread. The engine tells which views changed; only those are
/// read again and handed to whoever draws them.
internal sealed class Model
{
    public static Model Current { get; private set; } = null!;

    public Engine Engine { get; }
    public bool Demo { get; }

    public AccountView Account { get; private set; }
    public SidebarView Sidebar { get; private set; }
    public ConversationView? Conversation { get; private set; }
    public ConversationView? Thread { get; private set; }
    public MeetingView? Meeting { get; private set; }
    public SearchView Search { get; private set; }
    public BrowseView[] Browse { get; private set; } = [];
    public PersonView[] Found { get; private set; } = [];
    public AssistantView Assistant { get; private set; }
    /// The person's notifications in the workspace in front: Slack's Activity.
    public ActivityView Activity { get; private set; }
    public ThreadsView Threads { get; private set; }
    public SavedView Saved { get; private set; }
    /// The image shown over the window, if any.
    public ImageViewing? Viewing { get; private set; }

    public event Action? AccountChanged;
    public event Action? SidebarChanged;
    public event Action? ConversationChanged;
    public event Action? ThreadChanged;
    public event Action? SearchChanged;
    public event Action? BrowseChanged;
    public event Action? PeopleChanged;
    public event Action? AssistantChanged;
    public event Action? MeetingChanged;
    public event Action? ActivityChanged;
    public event Action? ListsChanged;
    public event Action? ViewingChanged;
    /// A draft the assistant wrote, for the composer of the conversation or thread.
    public event Action<AssistantDraft>? DraftReady;
    public event Action<string>? Notice;
    public event Action<AlertView[]>? Alerts;
    /// Brings the window to the front.
    public Action? Activate;
    /// The person asked to edit this message in place (↑ in the empty composer).
    public event Action<string>? EditRequested;

    private readonly Bridge bridge;

    public Model(DispatcherQueue ui)
    {
        Current = this;
        var args = Environment.GetCommandLineArgs();
        Demo = args.Contains("--demo") || Environment.GetEnvironmentVariable("OPENTEAMS_DEMO") == "1";
        var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OpenTeams");
        Directory.CreateDirectory(dir);
        Words.Use();
        Engine = new Engine(new Config(dir, Demo, Environment.GetEnvironmentVariable("OPENBASE_ORIGIN")));
        Account = Engine.Account();
        Sidebar = Engine.Sidebar();
        Search = Engine.SearchResults();
        Assistant = Engine.Assistant();
        Activity = Engine.Activity();
        Threads = Engine.Threads();
        Saved = Engine.Saved();
        bridge = new Bridge(ui, this);
        Engine.Listen(bridge);
    }

    public void Refresh(Topic[] topics)
    {
        foreach (var topic in topics)
        {
            switch (topic)
            {
                case Topic.Account: Account = Engine.Account(); AccountChanged?.Invoke(); break;
                case Topic.Sidebar: Sidebar = Engine.Sidebar(); SidebarChanged?.Invoke(); break;
                case Topic.Conversation: Conversation = Engine.Conversation(); ConversationChanged?.Invoke(); break;
                case Topic.Thread: Thread = Engine.Thread(); ThreadChanged?.Invoke(); break;
                case Topic.Search: Search = Engine.SearchResults(); SearchChanged?.Invoke(); break;
                case Topic.Browse: Browse = Engine.BrowseResults(); BrowseChanged?.Invoke(); break;
                case Topic.People: Found = Engine.FoundPeople(); PeopleChanged?.Invoke(); break;
                case Topic.Alert:
                    var alerts = Engine.TakeAlerts();
                    if (alerts.Length > 0) Alerts?.Invoke(alerts);
                    break;
                case Topic.Assistant:
                    Assistant = Engine.Assistant();
                    AssistantChanged?.Invoke();
                    if (Engine.TakeAssistantDraft() is AssistantDraft draft) DraftReady?.Invoke(draft);
                    break;
                case Topic.Meeting: Meeting = Engine.Meeting(); MeetingChanged?.Invoke(); break;
                case Topic.Activity: Activity = Engine.Activity(); ActivityChanged?.Invoke(); break;
                case Topic.Threads: Threads = Engine.Threads(); ListsChanged?.Invoke(); break;
                case Topic.Saved: Saved = Engine.Saved(); ListsChanged?.Invoke(); break;
                case Topic.Notice:
                    var text = Engine.TakeNotice();
                    if (text != null) Notice?.Invoke(text);
                    break;
            }
        }
    }

    public void Say(string text) => Notice?.Invoke(text);

    public const string AssistantNew = "assistant:new";
    public const string AssistantAll = "assistant:all";
    public const string ThreadsTag = "list:threads";
    public const string SavedTag = "list:saved";

    /// The sidebar's tag of the assistant (none) or of one of its chats.
    public static string AssistantTag(string? chat) => chat == null ? "assistant" : "assistant:chat:" + chat;

    /// What the sidebar shows selected.
    public string? Selection => Assistant.Place switch
    {
        AssistantPlace.Chat => Assistant.Chat.Id is string id ? AssistantTag(id) : AssistantNew,
        AssistantPlace.All => AssistantAll,
        _ => Sidebar.Showing switch
        {
            Showing.Threads => ThreadsTag,
            Showing.Saved => SavedTag,
            _ => Sidebar.Selected,
        },
    };

    public bool AssistantInMain => Assistant.Place is AssistantPlace.Chat or AssistantPlace.All;

    public void Select(string tag)
    {
        if (tag == ThreadsTag) Engine.Show(Showing.Threads);
        else if (tag == SavedTag) Engine.Show(Showing.Saved);
        else if (tag == AssistantNew) Engine.NewAssistantChat();
        else if (tag == AssistantAll) Engine.AllAssistantChats();
        else if (tag == AssistantTag(null)) Engine.OpenAssistant(null);
        else if (tag.StartsWith("assistant:chat:")) Engine.OpenAssistant(tag["assistant:chat:".Length..]);
        else Engine.Open(tag);
    }

    public void Edit(string message) => EditRequested?.Invoke(message);

    public void View(ImageViewing? viewing)
    {
        if (Viewing == viewing) return;
        Viewing = viewing;
        ViewingChanged?.Invoke();
    }

    /// The conversations of the sidebar in its order.
    public List<RowView> Rows => Sidebar.Sections.SelectMany(s => s.Rows).DistinctBy(r => r.Id).ToList();

    /// Opens the conversation `step` places below (or above) the open one; with `unread` the next
    /// with something new.
    public void Move(int step, bool unread = false)
    {
        var rows = Rows;
        if (rows.Count == 0) return;
        var i = rows.FindIndex(r => r.Id == Sidebar.Selected);
        for (var n = 0; n < rows.Count; n++)
        {
            i = ((i + step) % rows.Count + rows.Count) % rows.Count;
            if (!unread || rows[i].Unread > 0 || rows[i].Mentions > 0)
            {
                Engine.Open(rows[i].Id);
                return;
            }
        }
    }

    /// Hears the engine on its thread and hands over to the UI thread.
    private sealed class Bridge(DispatcherQueue ui, Model model) : Listener
    {
        public void Changed(Topic[] topics) => ui.TryEnqueue(() => model.Refresh(topics));

        public void OpenUrl(string url) => ui.TryEnqueue(() =>
        {
            if (Uri.TryCreate(url, UriKind.Absolute, out var uri)) _ = Windows.System.Launcher.LaunchUriAsync(uri);
        });

        public void OpenFile(string path) => ui.TryEnqueue(() =>
        {
            try
            {
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(path) { UseShellExecute = true });
            }
            catch (Exception e)
            {
                model.Say(L("The file could not be opened: %@", e.Message));
            }
        });
    }
}

internal static class Views
{
    public static bool Pending(this MessageView m) => m.Delivery is not Delivery.Delivered;

    /// What a message row draws, as one string: rows whose signature did not change are kept.

    public static string Signature(this MessageView m) => string.Join('\u0001',
        m.Id, m.Author.Name, m.Author.StatusEmoji, m.Bot, m.Time, m.Day, m.UnreadAbove, m.Compact, m.Edited, m.Deleted, m.Pinned, m.Saved, m.Marked,
        m.Replies, m.LastReply, m.Delivery, string.Concat(m.Files.Select(f => $"{f.Id}:{f.Preview}|")), m.Links.Length, m.EchoOf, m.Meeting, m.MeetingUrl,
        string.Concat(m.Spans.Select(s => $"{(int)s.Kind}:{s.Text}:{s.Target}|")),
        string.Concat(m.Reactions.Select(r => $"{r.Emoji}:{r.Count}:{r.Mine}|")),
        string.Concat(m.Repliers.Select(p => p.Initials)), Slack.Signature(m));
}
