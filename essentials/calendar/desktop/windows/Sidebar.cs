using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using uniffi.calendar_engine;
using CalendarView = uniffi.calendar_engine.CalendarView;

namespace CalendarApp;

/// A month to pick a day from, the calendars to show or hide, and you with your workspaces at the
/// foot, as on the Mac.
internal sealed class Sidebar
{
    private readonly Model model;
    private readonly Board board;
    private readonly Dialogs dialogs;
    private readonly StackPanel month = new() { Spacing = 2 };
    private readonly StackPanel calendars = new() { Spacing = 1 };
    private readonly Button account = new()
    {
        HorizontalAlignment = HorizontalAlignment.Stretch,
        HorizontalContentAlignment = HorizontalAlignment.Stretch,
        Background = Ui.Clear,
        BorderThickness = new Thickness(0),
        Padding = new Thickness(8, 6, 8, 6),
        Margin = new Thickness(8, 4, 8, 10),
    };
    /// The month the small calendar looks at, apart from the days shown; none follows the day.
    private DateTime? looking;

    public Grid View { get; } = new() { Width = 256 };

    public Sidebar(Model model, Board board, Dialogs dialogs)
    {
        this.model = model;
        this.board = board;
        this.dialogs = dialogs;
        View.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        View.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        var stack = new StackPanel { Spacing = 16, Padding = new Thickness(12, 4, 12, 12) };
        var create = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        create.Children.Add(Ui.Icon("\uE710", 12));
        create.Children.Add(new TextBlock { Text = L("New event"), FontWeight = FontWeights.SemiBold });
        var add = new Button
        {
            Content = create,
            Height = 36,
            HorizontalAlignment = HorizontalAlignment.Stretch,
            Style = (Style)Application.Current.Resources["AccentButtonStyle"],
        };
        add.Click += (_, _) => model.Create();
        stack.Children.Add(add);
        stack.Children.Add(month);
        stack.Children.Add(calendars);
        View.Children.Add(new ScrollViewer { Content = stack });
        Grid.SetRow(account, 1);
        View.Children.Add(account);
        ToolTipService.SetToolTip(account, L("You and your workspaces"));
    }

    public void Render()
    {
        Month();
        Calendars();
        Account();
    }

    /// The month with the days shown marked and today in a circle. Its arrows look at other
    /// months without changing the days shown.
    public void Month()
    {
        month.Children.Clear();
        var first = looking ?? new DateTime(model.Day.Year, model.Day.Month, 1, 0, 0, 0, DateTimeKind.Local);
        var weeks = Days.Weeks(first, model.Prefs.WeekStart).ToList();
        while (weeks.Count < 6)
        {
            var last = weeks[^1][^1];
            weeks.Add(Enumerable.Range(1, 7).Select(i => Days.Add(i, last)).ToArray());
        }
        var shown = board.Span == Shown.Month ? [] : board.DaysShown.Select(Days.Key).ToHashSet();
        var today = Days.Key(DateTime.Now);

        var head = new Grid { Padding = new Thickness(6, 0, 0, 4) };
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var title = Ui.Label(Days.MonthYear(first), 14, bold: true);
        title.VerticalAlignment = VerticalAlignment.Center;
        head.Children.Add(title);
        var back = Ui.IconButton("\uE70E", L("Previous"), () => { looking = first.AddMonths(-1); Month(); }, 11);
        Grid.SetColumn(back, 1);
        head.Children.Add(back);
        var on = Ui.IconButton("\uE70D", L("Next"), () => { looking = first.AddMonths(1); Month(); }, 11);
        Grid.SetColumn(on, 2);
        head.Children.Add(on);
        month.Children.Add(head);

        var grid = new Grid();
        for (var i = 0; i < 7; i++) grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        for (var r = 0; r <= weeks.Count; r++) grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(r == 0 ? 20 : 28) });
        for (var i = 0; i < 7; i++)
        {
            var name = Ui.Label(Days.WeekdayNarrow(weeks[0][i]), 11, Ui.Secondary);
            name.HorizontalAlignment = HorizontalAlignment.Center;
            Grid.SetColumn(name, i);
            grid.Children.Add(name);
        }
        for (var w = 0; w < weeks.Count; w++)
        {
            var marked = weeks[w].Select(d => shown.Contains(Days.Key(d))).ToArray();
            for (var i = 0; i < 7; i++)
            {
                var day = weeks[w][i];
                var key = Days.Key(day);
                if (marked[i])
                {
                    var left = i == 0 || !marked[i - 1] ? 7 : 0;
                    var right = i == 6 || !marked[i + 1] ? 7 : 0;
                    var band = new Border
                    {
                        Background = Ui.Wash(((SolidColorBrush)Ui.Accent).Color, 0.12),
                        CornerRadius = new CornerRadius(left, right, right, left),
                        Margin = new Thickness(0, 2, 0, 2),
                    };
                    Grid.SetRow(band, w + 1);
                    Grid.SetColumn(band, i);
                    grid.Children.Add(band);
                }
                var isToday = key == today;
                var button = new Button
                {
                    Width = 26,
                    Height = 26,
                    Padding = new Thickness(0),
                    CornerRadius = new CornerRadius(13),
                    BorderThickness = new Thickness(0),
                    HorizontalAlignment = HorizontalAlignment.Center,
                    Background = isToday ? Ui.Accent : Ui.Clear,
                    Content = new TextBlock
                    {
                        Text = Days.Number(day),
                        FontSize = 12,
                        FontWeight = isToday ? FontWeights.Bold : FontWeights.Normal,
                        Foreground = isToday ? new SolidColorBrush(Colors.White) : day.Month == first.Month ? Ui.Primary : Ui.Secondary,
                    },
                };
                Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(button, Days.Long(day));
                button.Click += (_, _) =>
                {
                    looking = null;
                    model.Go(day);
                };
                Grid.SetRow(button, w + 1);
                Grid.SetColumn(button, i);
                grid.Children.Add(button);
            }
        }
        month.Children.Add(grid);
    }

    /// Follows the day shown again, after the arrows looked elsewhere.
    public void Follow() => looking = null;

    /// The calendars of the workspace shown alone, or of all of them.
    private void Calendars()
    {
        calendars.Children.Clear();
        var sections = model.Calendars.Sections.Where(s => model.ShownWorkspace is not string only || only == s.Workspace).ToArray();
        foreach (var section in sections)
        {
            var name = Ui.Label(section.Name, 12, Ui.Secondary, bold: true);
            name.Margin = new Thickness(6, calendars.Children.Count == 0 ? 0 : 10, 6, 4);
            calendars.Children.Add(name);
            if (section.State == SpaceState.Unavailable) Note(L("Calendar is not available in this workspace."));
            else if (section.State == SpaceState.Loading && section.Calendars.Length == 0) calendars.Children.Add(new ProgressRing { IsActive = true, Width = 16, Height = 16, Margin = new Thickness(6), HorizontalAlignment = HorizontalAlignment.Left });
            else if (section.State == SpaceState.Failed && section.Calendars.Length == 0) Note(L("Could not load the calendars."));
            else foreach (var c in section.Calendars) calendars.Children.Add(Calendar(c));
        }
        if (sections.SelectMany(s => s.Calendars).Any(c => c.Hidden))
        {
            var all = new HyperlinkButton { Content = L("Show all"), Margin = new Thickness(0, 8, 0, 0) };
            all.Click += (_, _) => model.ShowOnly(null);
            calendars.Children.Add(all);
        }
    }

    private void Note(string text)
    {
        var note = Ui.Label(text, 13, Ui.Secondary, wrap: true);
        note.Margin = new Thickness(6, 0, 6, 0);
        calendars.Children.Add(note);
    }

    /// A calendar with a box in its colour that shows it or hides it; the colour is in its menu.
    private UIElement Calendar(CalendarView c)
    {
        var color = new Tint(c.Color).Base;
        var box = new Border
        {
            Width = 16,
            Height = 16,
            CornerRadius = new CornerRadius(4),
            BorderBrush = Ui.Of(color),
            BorderThickness = new Thickness(1.5),
            Background = c.Hidden ? Ui.Clear : Ui.Of(color),
            Child = c.Hidden ? null : Ui.Icon("\uE73E", 9, new SolidColorBrush(Colors.White)),
        };
        var line = new Grid { ColumnSpacing = 10, Height = 32 };
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        line.Children.Add(box);
        var name = Ui.Label(c.Name);
        name.VerticalAlignment = VerticalAlignment.Center;
        Grid.SetColumn(name, 1);
        line.Children.Add(name);
        if (!c.Own)
        {
            var owner = Ui.Label(c.AccountName, 12, Ui.Secondary);
            owner.VerticalAlignment = VerticalAlignment.Center;
            owner.MaxWidth = 90;
            Grid.SetColumn(owner, 2);
            line.Children.Add(owner);
        }
        var toggle = new Microsoft.UI.Xaml.Controls.Primitives.ToggleButton
        {
            Content = line,
            IsChecked = !c.Hidden,
            HorizontalAlignment = HorizontalAlignment.Stretch,
            HorizontalContentAlignment = HorizontalAlignment.Stretch,
            Background = Ui.Clear,
            BorderThickness = new Thickness(0),
            Padding = new Thickness(6, 0, 6, 0),
        };
        // The box shows the state; the button stays plain when on.
        toggle.Resources["ToggleButtonBackgroundChecked"] = Ui.Clear;
        toggle.Resources["ToggleButtonBackgroundCheckedPointerOver"] = Ui.Subtle;
        toggle.Resources["ToggleButtonBackgroundCheckedPressed"] = Ui.Subtle;
        toggle.Resources["ToggleButtonForegroundChecked"] = Ui.Primary;
        toggle.Resources["ToggleButtonForegroundCheckedPointerOver"] = Ui.Primary;
        toggle.Resources["ToggleButtonForegroundCheckedPressed"] = Ui.Primary;
        toggle.Click += (_, _) => model.Engine.SetHidden(c.Workspace, c.Id, !c.Hidden);
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(toggle, c.Name);
        toggle.ContextFlyout = Menu(c);
        return toggle;
    }

    /// What a calendar's menu offers: it alone, and its colour.
    private MenuFlyout Menu(CalendarView c)
    {
        var menu = new MenuFlyout();
        menu.Items.Add(Ui.Item(L("Display this only"), () => model.ShowOnly(c), "\uE7B3"));
        var colours = new MenuFlyoutSubItem { Text = L("Colour"), Icon = Ui.Icon("\uE790") };
        var palette = model.Engine.Palette();
        for (var i = 0; i < palette.Length; i++)
        {
            var colour = palette[i];
            var item = new ToggleMenuFlyoutItem
            {
                Text = L("Colour %@", N(i + 1)),
                IsChecked = string.Equals(colour, c.Color, StringComparison.OrdinalIgnoreCase),
                Icon = new FontIcon { Glyph = "\uEA3B", Foreground = Ui.Of(new Tint(colour).Base) },
            };
            item.Click += (_, _) => model.Engine.SetColor(c.Workspace, c.Id, colour);
            colours.Items.Add(item);
        }
        menu.Items.Add(colours);
        return menu;
    }

    /// You and the shown workspace, as in Teams. Its menu picks every workspace together or one
    /// alone, and holds the settings and signing out.
    private void Account()
    {
        var spaces = model.Workspaces;
        var shown = model.ShownWorkspace is string id ? spaces.FirstOrDefault(s => s.Id == id) : spaces.Length == 1 ? spaces[0] : null;
        var line = new Grid { ColumnSpacing = 9 };
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        line.Children.Add(Ui.Initials(model.Account.Name, model.Account.Email));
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
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(account, L("You and your workspaces"));

        var menu = new MenuFlyout { Placement = Microsoft.UI.Xaml.Controls.Primitives.FlyoutPlacementMode.TopEdgeAlignedLeft };
        if (spaces.Length > 1)
        {
            var group = new RadioMenuFlyoutItem { Text = L("All workspaces"), GroupName = "workspace", IsChecked = model.ShownWorkspace == null };
            group.Click += (_, _) => model.ShownWorkspace = null;
            menu.Items.Add(group);
            for (var i = 0; i < spaces.Length; i++)
            {
                var space = spaces[i];
                var item = new RadioMenuFlyoutItem { Text = space.Name, GroupName = "workspace", IsChecked = model.ShownWorkspace == space.Id };
                item.Click += (_, _) => model.ShownWorkspace = space.Id;
                menu.Items.Add(item);
            }
            menu.Items.Add(new MenuFlyoutSeparator());
        }
        if (!model.Demo)
        {
            menu.Items.Add(Ui.Item(L("Add workspace"), model.AddWorkspace, "\uE710"));
            menu.Items.Add(new MenuFlyoutSeparator());
        }
        menu.Items.Add(Ui.Item(L("Settings"), () => _ = Settings(), "\uE713"));
        if (!model.Demo) menu.Items.Add(Ui.Item(L("Sign out"), () => model.Engine.SignOut(), "\uF3B1"));
        account.Flyout = menu;
    }

    /// The person's calendar settings, the same in every workspace and in the browser.
    public async Task Settings()
    {
        var prefs = model.Prefs;
        var panel = new StackPanel { Spacing = 14, Width = 400 };
        void Set(PrefsPatch patch) => model.Engine.SetPrefs(patch);

        var week = new ComboBox { Header = L("Start week on"), HorizontalAlignment = HorizontalAlignment.Stretch };
        foreach (var (start, index) in new[] { (WeekStart.Monday, 1), (WeekStart.Sunday, 0), (WeekStart.Saturday, 6) })
        {
            var item = Fields.Choice(Texts.WeekdayName(index), start);
            week.Items.Add(item);
            if (prefs.WeekStart == start) week.SelectedItem = item;
        }
        week.SelectionChanged += (_, _) =>
        {
            if (week.SelectedItem is ComboBoxItem { Tag: WeekStart start }) Set(new PrefsPatch(start, null, null, null, null));
        };
        panel.Children.Add(week);

        var declined = new ToggleSwitch { Header = L("Show declined events"), IsOn = prefs.Declined };
        declined.Toggled += (_, _) => Set(new PrefsPatch(null, null, null, declined.IsOn, null));
        panel.Children.Add(declined);

        var duration = new ComboBox { Header = L("Default event duration"), HorizontalAlignment = HorizontalAlignment.Stretch };
        foreach (var minutes in new uint[] { 15, 30, 45, 60, 90, 120 }.Append(prefs.Duration).Distinct().Order())
        {
            var item = Fields.Choice(Texts.Minutes(minutes), minutes);
            duration.Items.Add(item);
            if (minutes == prefs.Duration) duration.SelectedItem = item;
        }
        duration.SelectionChanged += (_, _) =>
        {
            if (duration.SelectedItem is ComboBoxItem { Tag: uint minutes }) Set(new PrefsPatch(null, minutes, null, null, null));
        };
        panel.Children.Add(duration);

        var reminder = new ComboBox { Header = L("Default notification"), HorizontalAlignment = HorizontalAlignment.Stretch };
        var current = prefs.Reminder is uint r ? (int)r : -1;
        foreach (var minutes in new[] { -1, 0, 5, 10, 15, 30, 60, 120, 1440 }.Append(current).Distinct().Order())
        {
            var item = Fields.Choice(minutes < 0 ? L("None") : Texts.ReminderText((uint)minutes), minutes);
            reminder.Items.Add(item);
            if (minutes == current) reminder.SelectedItem = item;
        }
        reminder.SelectionChanged += (_, _) =>
        {
            if (reminder.SelectedItem is ComboBoxItem { Tag: int minutes }) Set(new PrefsPatch(null, null, null, null, minutes));
        };
        panel.Children.Add(reminder);

        var video = new ToggleSwitch { Header = L("Events with guests get a video meeting automatically"), IsOn = prefs.Video };
        video.Toggled += (_, _) => Set(new PrefsPatch(null, null, video.IsOn, null, null));
        panel.Children.Add(video);
        panel.Children.Add(Ui.Label(L("Notifications arrive on your devices."), 12, Ui.Secondary, wrap: true));

        var zone = new StackPanel { Spacing = 2 };
        zone.Children.Add(Ui.Label(L("Time zone"), 13, Ui.Secondary));
        zone.Children.Add(Ui.Label(TimeZoneInfo.Local.DisplayName, wrap: true));
        panel.Children.Add(zone);

        await dialogs.Show(new ContentDialog
        {
            Title = L("Settings"),
            Content = new ScrollViewer { Content = panel, MaxHeight = 560 },
            CloseButtonText = L("Done"),
            DefaultButton = ContentDialogButton.Close,
        });
    }
}
