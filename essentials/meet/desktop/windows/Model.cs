using Microsoft.UI.Dispatching;
using uniffi.openmeet_engine;

namespace MeetApp;

/// The engine's views on the UI thread, and what the person looks at: the open meeting, the
/// workspace shown alone, the search. The engine tells which views changed; only those are read
/// again and handed to whoever draws them.
internal sealed class Model
{
    public Engine Engine { get; }
    public bool Demo { get; }
    /// Calls run in the program; otherwise a meeting opens at its link in the browser.
    public bool CallsHere { get; }

    public AccountView Account { get; private set; }
    public HomeView Home { get; private set; }
    public RoomView? Room { get; private set; }
    public EnterView? Entering { get; private set; }
    public MeetingView? Meeting { get; private set; }
    /// Since when the person is in the call, for the time the call window and the sidebar show.
    public DateTime? InCallSince { get; private set; }
    /// Set when the program closes: changes the engine queued before then are dropped.
    public bool Closed { get; private set; }

    public event Action? AccountChanged;
    public event Action? HomeChanged;
    public event Action? RoomChanged;
    public event Action? EnteringChanged;
    public event Action? MeetingChanged;
    /// The meeting open in the detail changed.
    public event Action? SelectionChanged;
    /// The call window should show.
    public event Action? CallRequested;
    /// Something to tell the person, with the meeting just deleted when that can be undone.
    public event Action<string, string?>? Notice;

    private readonly Bridge bridge;
    private string? selected;
    private string? onlyWorkspace = Store.Get("workspace");
    private string query = "";

    public Model(DispatcherQueue ui)
    {
        var args = Environment.GetCommandLineArgs();
        Demo = args.Contains("--demo") || Environment.GetEnvironmentVariable("OPENBASE_DEMO") == "1";
        Words.Use();
        var origin = Environment.GetEnvironmentVariable("OPENBASE_ORIGIN");
        Engine = new Engine(new Config(Store.Folder(Demo), Demo, string.IsNullOrEmpty(origin) ? null : origin));
        CallsHere = Engine.MeetingsHere();
        Account = Engine.Account();
        Home = Engine.Home();
        Room = Engine.Room();
        Entering = Engine.Entering();
        Meeting = Engine.Meeting();
        bridge = new Bridge(ui, this);
        Engine.Listen(bridge);
    }

    public void Close()
    {
        if (Closed) return;
        Closed = true;
        Engine.Dispose();
    }

    private void Refresh(Topic[] topics)
    {
        if (Closed) return;
        foreach (var topic in topics)
        {
            switch (topic)
            {
                case Topic.Account: Account = Engine.Account(); AccountChanged?.Invoke(); break;
                case Topic.Home: Home = Engine.Home(); HomeChanged?.Invoke(); break;
                case Topic.Room:
                    Room = Engine.Room();
                    if (selected != Room?.Key)
                    {
                        selected = Room?.Key;
                        SelectionChanged?.Invoke();
                    }
                    RoomChanged?.Invoke();
                    break;
                case Topic.Entering: Entering = Engine.Entering(); EnteringChanged?.Invoke(); break;
                case Topic.Meeting:
                    var before = Meeting;
                    Meeting = Engine.Meeting();
                    if (Meeting != null && before != null && Meeting.HandsRaised > before.HandsRaised) HandSound.Play();
                    InCallSince = Meeting?.Phase is MeetingPhase.Live or MeetingPhase.Reconnecting ? InCallSince ?? DateTime.Now : null;
                    MeetingChanged?.Invoke();
                    if (Meeting != null && before == null) CallRequested?.Invoke();
                    break;
                case Topic.Notice:
                    if (Engine.TakeNotice() is string text) Notice?.Invoke(text, Engine.TakeRemoved());
                    break;
            }
        }
    }

    public void Say(string text) => Notice?.Invoke(text, null);

    /// The engine's calls that wait for the server, off the UI thread: the answer, or why it was
    /// refused in words the person can read.
    public async Task<(T? Answer, string? Problem)> Ask<T>(Func<Engine, T> work)
    {
        try
        {
            return (await Task.Run(() => work(Engine)), null);
        }
        catch (Exception e) when (e is Failed or ObjectDisposedException)
        {
            return (default, e.Message);
        }
    }

    public async Task<string?> Do(Action<Engine> work) => (await Ask(engine =>
    {
        work(engine);
        return true;
    })).Problem;

    /// How the person goes into the calls of this meeting's workspace.
    public JoinPreferences Preferences(MeetingView meeting) =>
        Account.Workspaces.FirstOrDefault(w => w.Id == meeting.WorkspaceId)?.Preferences ?? new JoinPreferences(true, true, false, false);

    // Meetings

    /// The meeting open in the detail.
    public string? Selected
    {
        get => selected;
        set
        {
            if (selected == value) return;
            selected = value;
            if (value != null)
            {
                if (value != Room?.Key) Engine.Open(value);
            }
            else if (Room != null)
            {
                Engine.Close();
            }
            SelectionChanged?.Invoke();
        }
    }

    /// The open meeting, once the engine has it for the selection.
    public RoomView? OpenRoom() => Room is RoomView room && room.Key == selected ? room : null;

    /// Goes into a meeting's call, or back to the call when the person is in it already.
    public void Join(string key)
    {
        Engine.StartMeeting(key);
        if (Meeting != null) CallRequested?.Invoke();
    }

    /// Goes into the call with what the person chose; none leaves the system's device.
    public void EnterCall(bool microphone, bool camera, string? microphoneDevice, string? speakerDevice) =>
        Engine.JoinMeeting(new JoinChoice(microphone, camera, microphoneDevice, speakerDevice));

    /// A link another program opened (Calendar's video meetings): the engine waits for the
    /// sign-in when it has to.
    public void OpenLink(string link) => Engine.OpenLink(link);

    /// The workspaces Meet can show.
    public WorkspaceView[] Workspaces => Account.Workspaces.Where(w => w.State == SpaceState.Ready).ToArray();

    /// The workspace whose meetings show alone, while the account still has it; none shows every workspace.
    public string? ShownWorkspace
    {
        get => onlyWorkspace != null && Workspaces.Any(w => w.Id == onlyWorkspace) ? onlyWorkspace : null;
        set
        {
            onlyWorkspace = value;
            Store.Set("workspace", value);
            if (value != null && Room is RoomView open && open.Workspace != value) Selected = null;
            AccountChanged?.Invoke();
            HomeChanged?.Invoke();
        }
    }

    public bool MultipleWorkspaces => Account.Workspaces.Count(w => w.State != SpaceState.Unavailable) > 1;

    public string WorkspaceName(string id) => Account.Workspaces.FirstOrDefault(w => w.Id == id)?.Name ?? id;

    private bool Shows(string workspace) => ShownWorkspace is not string only || only == workspace;

    /// What the search box holds; the lists show only what matches it.
    public string Query
    {
        get => query;
        set
        {
            if (query == value) return;
            query = value;
            HomeChanged?.Invoke();
        }
    }

    public bool Matches(string title)
    {
        var words = query.Trim();
        return words.Length == 0 || title.Contains(words, StringComparison.CurrentCultureIgnoreCase);
    }

    public MeetingRowView[] Meetings => Home.Meetings.Where(m => Shows(m.Workspace) && Matches(m.Title.Length > 0 ? m.Title : m.Code)).ToArray();

    public UpcomingView[] Upcoming => Home.Upcoming.Where(u => Shows(u.Workspace) && Matches(u.Title)).ToArray();

    /// A video meeting from the person's calendars: their own opens, an invitation joins by its
    /// code, one the Calendar app holds joins here through it, any other link opens outside.
    public void Go(UpcomingView item)
    {
        if (item.Meeting is string key) Selected = key;
        else if (item.Code is string code) Engine.Enter(item.Workspace, code, false);
        else if (item.Url != null || item.CalendarCall) Engine.JoinUpcoming(item.Key);
    }

    public static async Task Launch(Uri uri)
    {
        try
        {
            await Windows.System.Launcher.LaunchUriAsync(uri);
        }
        catch (Exception e) when (e is UnauthorizedAccessException or System.Runtime.InteropServices.COMException or ArgumentException)
        {
        }
    }

    // Sign-in

    /// The browser signs in and comes back to the engine on this computer.
    public void SignIn()
    {
        if (!Demo) Engine.SignInWithBrowser();
    }

    /// Hears the engine on its thread and hands over to the UI thread.
    private sealed class Bridge(DispatcherQueue ui, Model model) : Listener
    {
        public void Changed(Topic[] topics) => ui.TryEnqueue(() => model.Refresh(topics));

        public void OpenUrl(string url) => ui.TryEnqueue(() =>
        {
            if (!model.Closed) Ui.Open(url);
        });
    }
}
