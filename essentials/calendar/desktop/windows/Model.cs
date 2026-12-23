using Microsoft.UI.Dispatching;
using uniffi.calendar_engine;
using CalendarView = uniffi.calendar_engine.CalendarView;

namespace CalendarApp;

/// The engine's views on the UI thread, and what the person looks at: the day, the selected
/// event, the workspace shown alone. The engine tells which views changed; only those are read
/// again and handed to whoever draws them.
internal sealed class Model
{
    public Engine Engine { get; }
    public bool Demo { get; }

    public AccountView Account { get; private set; }
    public CalendarsView Calendars { get; private set; }
    public EventsView Events { get; private set; }
    public EventView? Event { get; private set; }
    public SuggestionView[] Suggestions { get; private set; } = [];
    public AvailabilityView[] Availability { get; private set; } = [];
    public PrefsView Prefs { get; private set; }

    public event Action? AccountChanged;
    public event Action? CalendarsChanged;
    public event Action? EventsChanged;
    public event Action? EventChanged;
    public event Action? SuggestionsChanged;
    public event Action? AvailabilityChanged;
    public event Action? PrefsChanged;
    /// The day shown or the selected event changed.
    public event Action? PlaceChanged;
    public event Action<NoticeView>? Notice;
    /// The editor should open with this event.
    public event Action<EditorState>? EditRequested;

    private readonly Bridge bridge;
    private DateTime day = Days.Today;
    private string? selected;
    private string? onlyWorkspace = Store.Get("workspace");
    /// The workspaces there were when the person went to add one: a new one brings back the
    /// combined view, so its calendars are not hidden behind the workspace shown alone.
    private HashSet<string>? adding;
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
        Calendars = Engine.Calendars();
        Events = Engine.Events();
        Event = Engine.Event();
        Prefs = Engine.Prefs();
        bridge = new Bridge(ui, this);
        Engine.Listen(bridge);
    }

    public void Close()
    {
        closed = true;
        Engine.Dispose();
    }

    private void Refresh(Topic[] topics)
    {
        if (closed) return;
        foreach (var topic in topics)
        {
            switch (topic)
            {
                case Topic.Account:
                    Account = Engine.Account();
                    if (adding is { } before && Account.Workspaces.Any(w => !before.Contains(w.Id)))
                    {
                        adding = null;
                        if (onlyWorkspace != null) ShownWorkspace = null;
                    }
                    AccountChanged?.Invoke();
                    break;
                case Topic.Calendars:
                    Calendars = Engine.Calendars();
                    if (OpenEvent()?.Row is EventRow row && Calendars.Sections.SelectMany(s => s.Calendars)
                        .Any(c => c.Hidden && c.Workspace == row.Workspace && c.Id == row.Calendar))
                        Selected = null;
                    CalendarsChanged?.Invoke();
                    break;
                case Topic.Events: Events = Engine.Events(); EventsChanged?.Invoke(); break;
                case Topic.Event:
                    Event = Engine.Event();
                    if (selected != Event?.Row.Key)
                    {
                        selected = Event?.Row.Key;
                        PlaceChanged?.Invoke();
                    }
                    EventChanged?.Invoke();
                    break;
                case Topic.Notice:
                    if (Engine.TakeNotice() is NoticeView notice) Notice?.Invoke(notice);
                    break;
                case Topic.Suggestions: Suggestions = Engine.Suggestions(); SuggestionsChanged?.Invoke(); break;
                case Topic.Jump:
                    if (Engine.TakeJump() is long seconds) Go(Days.Of(seconds));
                    break;
                case Topic.Availability: Availability = Engine.Availability(); AvailabilityChanged?.Invoke(); break;
                case Topic.Meeting:
                    if (Engine.TakeMeeting() is MeetingHandoff meeting) _ = Open(meeting);
                    break;
                case Topic.Prefs: Prefs = Engine.Prefs(); PrefsChanged?.Invoke(); break;
            }
        }
    }

    public void Say(string text) => Notice?.Invoke(new NoticeView(text, false));

    // Days

    /// The day the window shows around.
    public DateTime Day => day;

    /// Shows the day, loading the weeks around it when they are not loaded yet.
    public void Go(DateTime to)
    {
        var target = Days.Start(to);
        day = target;
        var from = Days.Of(Events.From);
        var until = Days.Of(Events.To);
        if (target < Days.Add(3, from) || Days.Add(10, target) > until)
        {
            Engine.SetRange(Days.Seconds(Days.Add(-14, target)), Days.Seconds(Days.Add(42, target)));
        }
        PlaceChanged?.Invoke();
    }

    /// Makes sure the events from one day to another are loaded, with some weeks around them.
    public void Load(DateTime from, DateTime to)
    {
        if (from < Days.Of(Events.From) || to > Days.Of(Events.To))
        {
            Engine.SetRange(Days.Seconds(Days.Add(-14, from)), Days.Seconds(Days.Add(28, to)));
        }
    }

    /// The events of a day that show, all-day ones first, then by start.
    public List<EventRow> Rows(DateTime on)
    {
        var key = Days.Key(on);
        var start = Days.Seconds(Days.Start(on));
        var end = Days.Seconds(Days.Add(1, on));
        return Events.Items
            .Where(r => Shows(r) && (r.AllDay
                ? string.CompareOrdinal(r.StartDay, key) <= 0 && string.CompareOrdinal(key, r.EndDay) < 0
                : r.Start < end && r.End > start))
            .OrderBy(r => r.AllDay ? 0 : 1)
            .ThenBy(r => r.Start)
            .ToList();
    }

    public string? Holiday(DateTime on)
    {
        var key = Days.Key(on);
        return Events.Holidays.FirstOrDefault(h => h.Day == key)?.Name;
    }

    // Events

    /// The event open in the inspector.
    public string? Selected
    {
        get => selected;
        set
        {
            if (selected == value) return;
            selected = value;
            if (value != null)
            {
                if (value != Event?.Row.Key) Engine.Open(value);
            }
            else if (Event != null)
            {
                Engine.Close();
            }
            PlaceChanged?.Invoke();
        }
    }

    /// The open event, once the engine has it for the selection.
    public EventView? OpenEvent() => Event is EventView ev && ev.Row.Key == selected ? ev : null;

    public string WorkspaceName(string id) => Account.Workspaces.FirstOrDefault(w => w.Id == id)?.Name ?? id;

    /// The workspaces Calendar can show.
    public WorkspaceView[] Workspaces => Account.Workspaces.Where(w => w.State != SpaceState.Unavailable).ToArray();

    /// The workspace whose events show alone, while the account still has it; none shows every workspace.
    public string? ShownWorkspace
    {
        get => onlyWorkspace != null && Workspaces.Any(w => w.Id == onlyWorkspace) ? onlyWorkspace : null;
        set
        {
            onlyWorkspace = value;
            Store.Set("workspace", value);
            Selected = null;
            AccountChanged?.Invoke();
            CalendarsChanged?.Invoke();
            EventsChanged?.Invoke();
        }
    }

    public bool Shows(EventRow row) => ShownWorkspace is not string only || only == row.Workspace;

    public bool MultipleWorkspaces => Workspaces.Length > 1;

    /// The event's calendar, with its workspace when there are several.
    public string CalendarText(EventRow row) => MultipleWorkspaces ? L("%1$@ · %2$@", row.CalendarName, WorkspaceName(row.Workspace)) : row.CalendarName;

    public string CalendarLabel(CalendarView c) => MultipleWorkspaces ? L("%1$@ · %2$@", c.Name, WorkspaceName(c.Workspace)) : c.Name;

    /// The calendars a new event can go into: the visible ones first.
    public CalendarView[] Writable() => Engine.Writable();

    /// A new event at the time given, or else in the next hour of today or at 9 on another day.
    public void Create(DateTime? at = null)
    {
        if (NewEvent(at) is EditorState state) EditRequested?.Invoke(state);
    }

    /// What a new event starts as; none, with a word to the person, when no calendar takes one.
    public EditorState? NewEvent(DateTime? at = null)
    {
        var writable = Writable();
        var calendar = writable.FirstOrDefault(c => c.Workspace == ShownWorkspace) ?? writable.FirstOrDefault();
        if (calendar == null)
        {
            Say(L("There is no calendar to add the event to."));
            return null;
        }
        var start = at ?? (Days.Key(day) == Days.Key(DateTime.Now) ? day.AddHours(DateTime.Now.Hour + 1) : day.AddHours(9));
        return new EditorState(calendar, start, Prefs);
    }

    public void Edit(EventView ev) => EditRequested?.Invoke(new EditorState(ev));

    /// A copy of the event as a new one: in its calendar when the person may write there.
    public void Duplicate(EventView ev)
    {
        var writable = Writable();
        var calendar = writable.FirstOrDefault(c => c.Workspace == ev.Row.Workspace && c.Id == ev.Row.Calendar && ev.Row.Editable)
            ?? writable.FirstOrDefault(c => c.Workspace == ev.Row.Workspace)
            ?? writable.FirstOrDefault();
        if (calendar == null)
        {
            Say(L("There is no calendar to add the event to."));
            return;
        }
        EditRequested?.Invoke(new EditorState(ev, calendar));
    }

    public void Save(EditorState state, Scope scope) => Engine.Save(state.Draft(scope));

    /// Shows the one calendar and hides every other, of every workspace; none shows them all.
    public void ShowOnly(CalendarView? kept)
    {
        foreach (var c in Calendars.Sections.SelectMany(s => s.Calendars))
        {
            var hidden = kept != null && !(kept.Workspace == c.Workspace && kept.Id == c.Id);
            if (c.Hidden != hidden) Engine.SetHidden(c.Workspace, c.Id, hidden);
        }
    }

    // Video meetings

    /// The event's own video meeting and any meeting of Meet go to Meet; any other meeting link
    /// opens as it is.
    public void JoinMeeting(EventRow row)
    {
        if (row.OwnVideo) Engine.JoinMeeting(row.Key);
        else if (row.Meeting is string link && Uri.TryCreate(link, UriKind.Absolute, out var uri)) _ = Launch(uri);
    }

    /// Meet joins the meeting where it is on the computer; else the browser does.
    private async Task Open(MeetingHandoff meeting)
    {
        var query = meeting.Code is string code
            ? $"join?workspace={Uri.EscapeDataString(meeting.Workspace)}&code={Uri.EscapeDataString(code)}"
            : $"meeting?workspace={Uri.EscapeDataString(meeting.Workspace)}&app={Uri.EscapeDataString(meeting.App)}&collection={Uri.EscapeDataString(meeting.Collection)}&record={Uri.EscapeDataString(meeting.Record)}&title={Uri.EscapeDataString(meeting.Title)}";
        if (meeting.Fallback is string fallbackLink) query += "&link=" + Uri.EscapeDataString(fallbackLink);
        var meet = new Uri("openmeet://" + query);
        try
        {
            var support = await Windows.System.Launcher.QueryUriSupportAsync(meet, Windows.System.LaunchQuerySupportType.Uri);
            if (support == Windows.System.LaunchQuerySupportStatus.Available && await Windows.System.Launcher.LaunchUriAsync(meet)) return;
        }
        catch (Exception e) when (e is UnauthorizedAccessException or System.Runtime.InteropServices.COMException or ArgumentException)
        {
        }
        if (meeting.Fallback is string fallback && Uri.TryCreate(fallback, UriKind.Absolute, out var uri)) await Launch(uri);
        else Say(L("Install Meet to join the video meeting."));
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

    /// The browser signs in to one more workspace, as anyone; its calendars join the ones there are.
    public void AddWorkspace()
    {
        if (Demo) return;
        adding = Account.Workspaces.Select(w => w.Id).ToHashSet();
        Engine.AddWorkspaceWithBrowser();
    }

    /// Hears the engine on its thread and hands over to the UI thread.
    private sealed class Bridge(DispatcherQueue ui, Model model) : Listener
    {
        public void Changed(Topic[] topics) => ui.TryEnqueue(() => model.Refresh(topics));
    }
}
