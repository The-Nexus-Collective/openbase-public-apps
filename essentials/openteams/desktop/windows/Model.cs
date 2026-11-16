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
    public SearchView Search { get; private set; }
    public BrowseView[] Browse { get; private set; } = [];
    public PersonView[] Found { get; private set; } = [];

    public event Action? AccountChanged;
    public event Action? SidebarChanged;
    public event Action? ConversationChanged;
    public event Action? ThreadChanged;
    public event Action? SearchChanged;
    public event Action? BrowseChanged;
    public event Action? PeopleChanged;
    public event Action<string>? Notice;

    private readonly Bridge bridge;

    public Model(DispatcherQueue ui)
    {
        Current = this;
        var args = Environment.GetCommandLineArgs();
        Demo = args.Contains("--demo") || Environment.GetEnvironmentVariable("OPENTEAMS_DEMO") == "1";
        var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OpenTeams");
        Directory.CreateDirectory(dir);
        Engine = new Engine(new Config(dir, Demo, Environment.GetEnvironmentVariable("OPENBASE_ORIGIN")));
        Account = Engine.Account();
        Sidebar = Engine.Sidebar();
        Search = Engine.SearchResults();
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
                case Topic.Notice:
                    var text = Engine.TakeNotice();
                    if (text != null) Notice?.Invoke(text);
                    break;
            }
        }
    }

    public void Say(string text) => Notice?.Invoke(text);

    /// Hears the engine on its thread and hands over to the UI thread.
    private sealed class Bridge(DispatcherQueue ui, Model model) : Listener
    {
        public void Changed(Topic[] topics) => ui.TryEnqueue(() => model.Refresh(topics));

        public void OpenUrl(string url) => ui.TryEnqueue(() =>
        {
            if (Uri.TryCreate(url, UriKind.Absolute, out var uri)) _ = Windows.System.Launcher.LaunchUriAsync(uri);
        });
    }
}

internal static class Views
{
    public static bool Pending(this MessageView m) => m.Delivery is not Delivery.Delivered;

    /// The text as the composer holds it (mentions and links in the app's markup), for editing.
    public static string Raw(this MessageView m) => string.Concat(m.Spans.Select(s => s.Kind switch
    {
        SpanKind.Bold => $"**{s.Text}**",
        SpanKind.Code => $"`{s.Text}`",
        SpanKind.Mention or SpanKind.MentionMe => $"@[{s.Text.TrimStart('@')}](person:{s.Target})",
        SpanKind.Link => s.Text == s.Target ? s.Target : $"[{s.Text}]({s.Target})",
        SpanKind.Break => "\n",
        _ => s.Text,
    }));

    /// What a message row draws, as one string: rows whose signature did not change are kept.
    public static string Signature(this MessageView m) => string.Join('\u0001',
        m.Id, m.Author.Name, m.Bot, m.Time, m.Day, m.UnreadAbove, m.Compact, m.Edited, m.Deleted, m.Pinned, m.Marked,
        m.Replies, m.LastReply, m.Delivery, m.Files.Length, m.Links.Length, m.EchoOf, m.MeetingUrl,
        string.Concat(m.Spans.Select(s => $"{(int)s.Kind}:{s.Text}:{s.Target}|")),
        string.Concat(m.Reactions.Select(r => $"{r.Emoji}:{r.Count}:{r.Mine}|")),
        string.Concat(m.Repliers.Select(p => p.Initials)));
}
