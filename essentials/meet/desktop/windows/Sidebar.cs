using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using uniffi.openmeet_engine;

namespace MeetApp;

/// The left pane on Mica: new meeting and join, a running call whose window is closed, the
/// meetings by day, and you with the shown workspaces at the foot.
internal sealed class Sidebar
{
    private readonly Model model;
    private readonly Dialogs dialogs;
    private readonly Grid callHost = new() { Margin = new Thickness(12, 0, 12, 8) };
    private readonly StackPanel list = new() { Padding = new Thickness(8, 0, 8, 12) };
    private readonly Grid empty = new() { Padding = new Thickness(24) };
    private readonly ProgressRing loading = new() { Width = 16, Height = 16, IsActive = false, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 4, 0, 4) };
    private readonly Button account = new()
    {
        HorizontalAlignment = HorizontalAlignment.Stretch,
        HorizontalContentAlignment = HorizontalAlignment.Stretch,
        Background = Ui.Clear,
        BorderThickness = new Thickness(0),
        Padding = new Thickness(8, 6, 8, 6),
        Margin = new Thickness(8, 4, 8, 10),
    };
    private readonly Dictionary<string, (Button Row, Border Pill)> rows = [];
    private TextBlock? callTime;

    /// Whether the call's own window shows; the card stands in for it while it does not.
    public bool CallShown { get; set; }

    public event Action? ShowCall;

    public Grid View { get; } = new() { Width = 300 };

    public Sidebar(Model model, Dialogs dialogs)
    {
        this.model = model;
        this.dialogs = dialogs;
        View.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        View.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        View.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        View.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        var top = new StackPanel { Spacing = 8, Margin = new Thickness(12, 4, 12, 12) };
        var create = Ui.TextButton("\uE710", L("New meeting"), () => _ = dialogs.NewMeeting(model), accent: true);
        var join = Ui.TextButton("\uE765", L("Join with a code"), () => _ = dialogs.Join(model));
        foreach (var b in new[] { create, join })
        {
            b.Height = 36;
            b.HorizontalAlignment = HorizontalAlignment.Stretch;
        }
        ToolTipService.SetToolTip(create, L("New meeting"));
        ToolTipService.SetToolTip(join, L("Join with a code"));
        top.Children.Add(create);
        top.Children.Add(join);
        var more = new Grid { ColumnSpacing = 8 };
        more.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        more.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        var plan = Ui.TextButton("\uE787", L("Schedule"), () => _ = dialogs.Plan(model));
        var recordings = Ui.TextButton("\uE8B2", L("Recordings"), () => _ = dialogs.Recordings(model));
        ToolTipService.SetToolTip(plan, L("Schedule a meeting"));
        ToolTipService.SetToolTip(recordings, L("Recordings"));
        plan.HorizontalAlignment = HorizontalAlignment.Stretch;
        recordings.HorizontalAlignment = HorizontalAlignment.Stretch;
        Grid.SetColumn(recordings, 1);
        more.Children.Add(plan);
        more.Children.Add(recordings);
        top.Children.Add(more);
        View.Children.Add(top);

        Grid.SetRow(callHost, 1);
        View.Children.Add(callHost);

        var body = new Grid();
        var scroll = new ScrollViewer { Content = list };
        body.Children.Add(scroll);
        body.Children.Add(empty);
        Grid.SetRow(body, 2);
        View.Children.Add(body);

        Grid.SetRow(account, 3);
        View.Children.Add(account);
        ToolTipService.SetToolTip(account, L("You and your workspaces"));
    }

    public void Render()
    {
        Call();
        Meetings();
        Account();
    }

    // The running call

    /// A running call whose window is closed: its name and time, the microphone and camera,
    /// bringing the window back and leaving.
    public void Call()
    {
        callHost.Children.Clear();
        callTime = null;
        if (model.Meeting is not MeetingView m || CallShown) return;
        var live = m.Phase is MeetingPhase.Live or MeetingPhase.Reconnecting;
        var card = new StackPanel { Spacing = 10, Padding = new Thickness(12) };
        var head = new Grid { ColumnSpacing = 8 };
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        head.Children.Add(Ui.Dot(live ? Ui.Red : Ui.Orange));
        var title = Ui.Label(m.Title, 14, bold: true);
        Grid.SetColumn(title, 1);
        head.Children.Add(title);
        callTime = new TextBlock { FontSize = 12, VerticalAlignment = VerticalAlignment.Center, Foreground = Ui.Secondary };
        Tick();
        Grid.SetColumn(callTime, 2);
        head.Children.Add(callTime);
        card.Children.Add(head);
        if (!live) card.Children.Add(Ui.Label(Texts.CallState(m), 12, Ui.Secondary, wrap: true));

        var buttons = new Grid { ColumnSpacing = 6 };
        buttons.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        buttons.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        buttons.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        buttons.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        if (live)
        {
            var mic = Switch("\uE720", m.Microphone, m.Microphone ? L("Mute") : L("Unmute"), () => model.Engine.MeetingMicrophone(!m.Microphone));
            var cam = Switch("\uE714", m.Camera, m.Camera ? L("Turn camera off") : L("Turn camera on"), () => model.Engine.MeetingCamera(!m.Camera));
            Grid.SetColumn(cam, 1);
            buttons.Children.Add(mic);
            buttons.Children.Add(cam);
        }
        var show = new Button { Content = L("Show the call"), HorizontalAlignment = HorizontalAlignment.Stretch };
        AutomationProperties.SetHelpText(show, L("Opens the call"));
        show.Click += (_, _) => ShowCall?.Invoke();
        Grid.SetColumn(show, 2);
        buttons.Children.Add(show);
        var leave = Ui.Filled(Ui.Icon("\uE778", 14), Ui.Red, () => model.Engine.LeaveMeeting());
        Ui.Tip(leave, L("Leave"));
        Grid.SetColumn(leave, 3);
        buttons.Children.Add(leave);
        card.Children.Add(buttons);

        callHost.Children.Add(new Border
        {
            Background = Ui.Card,
            BorderBrush = Ui.Stroke,
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(8),
            Child = card,
        });
        AutomationProperties.SetName(callHost, m.Title);
    }

    /// The time of the call, every second.
    public void Tick()
    {
        if (callTime != null) callTime.Text = model.InCallSince is DateTime since ? Texts.Running(since) : "";
    }

    /// A microphone or camera button, red and crossed out while it is off.
    private static Button Switch(string glyph, bool on, string tip, Action click)
    {
        var face = new Grid { Width = 16, Height = 16 };
        face.Children.Add(Ui.Icon(glyph, 14));
        if (!on) face.Children.Add(new Microsoft.UI.Xaml.Shapes.Line { X1 = 1, Y1 = 1, X2 = 15, Y2 = 15, Stroke = Ui.Of(Microsoft.UI.Colors.White), StrokeThickness = 1.5 });
        var b = on ? new Button { Content = face } : Ui.Filled(face, Ui.Red, click);
        if (on) b.Click += (_, _) => click();
        Ui.Tip(b, tip);
        return b;
    }

    // The meetings

    private enum Group { Today, Tomorrow, Later, Earlier }

    private sealed record Entry(Group Group, double Order, MeetingRowView? Row, UpcomingView? Item);

    /// The meetings of the shown workspaces that match the search, by the day they are on:
    /// running ones first today, then by their time; those without a time last, latest first.
    private List<Entry> Entries()
    {
        var today = DateTime.Today;
        Group Of(long seconds)
        {
            var days = (int)Math.Round((Texts.Local(seconds).Date - today).TotalDays);
            return days switch { < 0 => Group.Earlier, 0 => Group.Today, 1 => Group.Tomorrow, _ => Group.Later };
        }
        var entries = new List<Entry>();
        var meetings = model.Meetings;
        foreach (var m in meetings)
        {
            if (m.Live) entries.Add(new Entry(Group.Today, double.MinValue, m, null));
            else if (m.Start is long start) entries.Add(new Entry(Of(start), Of(start) == Group.Earlier ? -start : start, m, null));
            else entries.Add(new Entry(Texts.Local(m.Recent).Date == today ? Group.Today : Group.Earlier, -m.Recent, m, null));
        }
        var keys = meetings.Select(m => m.Key).ToHashSet();
        foreach (var u in model.Upcoming.Where(u => u.Meeting is not string key || !keys.Contains(key)))
        {
            entries.Add(new Entry(Of(u.Start), u.Start, null, u));
        }
        return entries.OrderBy(e => e.Group).ThenBy(e => e.Order).ToList();
    }

    /// The meeting rows in the order they show, for the arrow keys.
    public List<string> Keys() => Entries().Where(e => e.Row != null).Select(e => e.Row!.Key).ToList();

    public void Meetings()
    {
        list.Children.Clear();
        rows.Clear();
        empty.Children.Clear();
        loading.IsActive = model.Home.Loading;
        if (model.Home.Loading) list.Children.Add(loading);
        var entries = Entries();
        Group? shown = null;
        foreach (var e in entries)
        {
            if (e.Group != shown)
            {
                shown = e.Group;
                var heading = Ui.Heading(e.Group switch
                {
                    Group.Today => L("Today"),
                    Group.Tomorrow => L("Tomorrow"),
                    Group.Later => L("Later"),
                    _ => L("Earlier"),
                });
                heading.Margin = new Thickness(12, 12, 0, 4);
                list.Children.Add(heading);
            }
            list.Children.Add(e.Row is MeetingRowView row ? Row(row, e.Group) : Upcoming(e.Item!, e.Group));
        }
        empty.Visibility = entries.Count == 0 && !model.Home.Loading ? Visibility.Visible : Visibility.Collapsed;
        if (entries.Count > 0 || model.Home.Loading) return;
        var message = new StackPanel { Spacing = 8, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        if (model.Query.Trim().Length > 0)
        {
            message.Children.Add(Ui.Icon("\uE721", 24, Ui.Secondary));
            message.Children.Add(Ui.Label(L("No meetings found"), 14, bold: true));
        }
        else if (model.Home.Error is string error)
        {
            message.Children.Add(Ui.Icon("\uE7BA", 24, Ui.Secondary));
            message.Children.Add(Ui.Label(L("Could not load the meetings."), 14, bold: true, wrap: true));
            message.Children.Add(Ui.Label(error, 12, Ui.Secondary, wrap: true));
        }
        else
        {
            message.Children.Add(Ui.Icon("\uE714", 24, Ui.Secondary));
            message.Children.Add(Ui.Label(L("No meetings yet"), 14, bold: true));
            message.Children.Add(Ui.Label(L("Start a meeting or join one with its code."), 12, Ui.Secondary, wrap: true));
        }
        foreach (var child in message.Children.OfType<TextBlock>()) child.TextAlignment = TextAlignment.Center;
        foreach (var child in message.Children.OfType<FrameworkElement>()) child.HorizontalAlignment = HorizontalAlignment.Center;
        empty.Children.Add(message);
    }

    /// Marks the open meeting's row without drawing the list again, so the row keeps the focus.
    public void Select()
    {
        foreach (var (key, (row, pill)) in rows)
        {
            var selected = key == model.Selected;
            row.Background = selected ? Ui.Subtle : Ui.Clear;
            pill.Background = selected ? Ui.Accent : Ui.Clear;
        }
    }

    /// A row: the selection pill, the name and what is known of its time, the workspace at the end.
    private Button Line(string title, string detail, string? where, bool selected, bool live, UIElement? extra, string? glyph, string? key = null)
    {
        var grid = new Grid { ColumnSpacing = 10 };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(3) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var pill = new Border
        {
            Width = 3,
            Height = 16,
            CornerRadius = new CornerRadius(1.5),
            Background = selected ? Ui.Accent : Ui.Clear,
            VerticalAlignment = VerticalAlignment.Center,
        };
        grid.Children.Add(pill);
        var words = new StackPanel { Spacing = 1, VerticalAlignment = VerticalAlignment.Center };
        words.Children.Add(Ui.Label(title, 14, bold: true));
        var second = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        if (live) second.Children.Add(Ui.Dot(Ui.Live, 7));
        if (glyph != null) second.Children.Add(Ui.Icon(glyph, 11, Ui.Secondary));
        second.Children.Add(Ui.Label(detail, 12, Ui.Secondary));
        words.Children.Add(second);
        Grid.SetColumn(words, 1);
        grid.Children.Add(words);
        var end = new StackPanel { Spacing = 4, HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Center };
        if (where is { Length: > 0 })
        {
            var place = Ui.Label(where, 12, Ui.Secondary);
            place.MaxWidth = 90;
            place.HorizontalAlignment = HorizontalAlignment.Right;
            end.Children.Add(place);
        }
        if (extra != null) end.Children.Add(extra);
        Grid.SetColumn(end, 2);
        grid.Children.Add(end);
        var button = new Button
        {
            Content = grid,
            HorizontalAlignment = HorizontalAlignment.Stretch,
            HorizontalContentAlignment = HorizontalAlignment.Stretch,
            Background = selected ? Ui.Subtle : Ui.Clear,
            BorderThickness = new Thickness(0),
            Padding = new Thickness(4, 7, 10, 7),
            Margin = new Thickness(0, 1, 0, 1),
        };
        AutomationProperties.SetName(button, title);
        if (key != null) rows[key] = (button, pill);
        return button;
    }

    private Button Row(MeetingRowView row, Group group)
    {
        var parts = new List<string>();
        if (row.Live) parts.Add(L("In the call: %@", N(row.InCall)));
        else if (row.Start is long start && row.End is long end) parts.Add(group is Group.Today or Group.Tomorrow ? Texts.Times(start, end) : Texts.When(start, end));
        else parts.Add(row.Code);
        if (row.Role == Role.Host) parts.Add(L("Host"));
        if (row.Role == Role.Cohost) parts.Add(L("Co-host"));
        Button? join = null;
        if (row.Live)
        {
            join = Ui.Filled(L("Join"), Ui.Action, () => model.Join(row.Key));
            join.Padding = new Thickness(10, 2, 10, 3);
            join.FontSize = 12;
            join.HorizontalAlignment = HorizontalAlignment.Right;
        }
        var line = Line(row.Title.Length > 0 ? row.Title : row.Code, string.Join(" · ", parts), row.Origin, model.Selected == row.Key, row.Live, join, row.HasRecording ? "\uE8B2" : null, row.Key);
        line.Click += (_, _) => model.Selected = row.Key;
        return line;
    }

    private Button Upcoming(UpcomingView item, Group group)
    {
        var parts = new List<string>
        {
            item.AllDay ? Texts.When(item.Start, item.End, true) : group is Group.Today or Group.Tomorrow ? Texts.Times(item.Start, item.End) : Texts.When(item.Start, item.End),
        };
        if (item.Label is { Length: > 0 } label) parts.Add(label);
        var line = Line(item.Title, string.Join(" · ", parts), item.Origin, false, false, null, "\uE787");
        line.Click += (_, _) => model.Go(item);
        return line;
    }

    // You and the workspaces

    /// You and the shown workspace, as in Teams. Its menu picks every workspace together or one
    /// alone, names the workspaces that cannot be reached, and holds signing out.
    public void Account()
    {
        var spaces = model.Workspaces;
        var shown = model.ShownWorkspace is string id ? spaces.FirstOrDefault(s => s.Id == id) : spaces.Length == 1 ? spaces[0] : null;
        var line = new Grid { ColumnSpacing = 9 };
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        line.Children.Add(Ui.Badge(Ui.InitialsOf(model.Account.Name), Ui.ColorOf(model.Account.Email)));
        var who = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        who.Children.Add(Ui.Label(model.Account.Name, 14, bold: true));
        var where = shown?.Name ?? (spaces.Length > 1 ? L("All workspaces") : null);
        if (where != null) who.Children.Add(Ui.Label(where, 12, Ui.Secondary));
        Grid.SetColumn(who, 1);
        line.Children.Add(who);
        var chevron = Ui.Icon("\uE70E", 10, Ui.Secondary);
        Grid.SetColumn(chevron, 2);
        line.Children.Add(chevron);
        account.Content = line;
        AutomationProperties.SetName(account, L("You and your workspaces"));

        var menu = new MenuFlyout { Placement = FlyoutPlacementMode.TopEdgeAlignedLeft };
        if (spaces.Length > 1)
        {
            var all = new RadioMenuFlyoutItem { Text = L("All workspaces"), GroupName = "workspace", IsChecked = model.ShownWorkspace == null };
            all.Click += (_, _) => model.ShownWorkspace = null;
            menu.Items.Add(all);
            foreach (var space in spaces)
            {
                var item = new RadioMenuFlyoutItem { Text = space.Name, GroupName = "workspace", IsChecked = model.ShownWorkspace == space.Id };
                item.Click += (_, _) => model.ShownWorkspace = space.Id;
                menu.Items.Add(item);
            }
        }
        var unavailable = model.Account.Workspaces.Where(w => w.State != SpaceState.Ready).ToArray();
        if (unavailable.Length > 0)
        {
            if (menu.Items.Count > 0) menu.Items.Add(new MenuFlyoutSeparator());
            foreach (var w in unavailable) menu.Items.Add(new MenuFlyoutItem { Text = w.Name, Icon = Ui.Icon("\uE7BA"), IsEnabled = false });
        }
        if (menu.Items.Count > 0) menu.Items.Add(new MenuFlyoutSeparator());
        menu.Items.Add(Ui.Item(L("Settings …"), () => _ = dialogs.Settings(model), "\uE713"));
        if (!model.Demo)
        {
            menu.Items.Add(Ui.Item(L("Sign out"), () => model.Engine.SignOut(), "\uF3B1"));
        }
        account.Flyout = menu;
    }
}
