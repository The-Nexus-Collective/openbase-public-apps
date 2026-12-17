using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using uniffi.calendar_engine;
using CalendarView = uniffi.calendar_engine.CalendarView;

namespace CalendarApp;

/// The pickers the editor and the quick editor share.
internal static class Fields
{
    public static readonly uint[] TimedReminders = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080];
    public static readonly uint[] AllDayReminders = [0, 1440, 2880, 10080];

    public static ComboBoxItem Choice(string text, object tag) => new() { Content = text, Tag = tag };

    /// New events go into any calendar; a change stays in the workspace of the event, and an
    /// event with guests in its calendar. Guests need a calendar that sends invitations.
    public static List<CalendarView> Calendars(Model model, EditorState state, CalendarView[] all)
    {
        var fitting = state.IsNew ? all : all.Where(c => c.Workspace == state.Workspace).ToArray();
        return state.Guests.Count == 0
            ? fitting.ToList()
            : fitting.Where(c => c.CanSend || (c.Workspace == state.Workspace && c.Id == state.Calendar)).ToList();
    }

    /// The calendars the event can go into, and how to offer them again once guests change which.
    public static (ComboBox Box, Action Refill) CalendarBox(Model model, EditorState state, CalendarView[] all, Action changed)
    {
        var box = new ComboBox { Header = L("Calendar"), HorizontalAlignment = HorizontalAlignment.Stretch };
        void Fill()
        {
            box.Items.Clear();
            foreach (var c in Calendars(model, state, all))
            {
                var line = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
                line.Children.Add(Ui.Dot(new Tint(c.Color).Base));
                line.Children.Add(new TextBlock { Text = model.CalendarLabel(c) });
                var item = new ComboBoxItem { Content = line, Tag = c };
                box.Items.Add(item);
                if (c.Workspace == state.Workspace && c.Id == state.Calendar) box.SelectedItem = item;
            }
        }
        Fill();
        box.SelectionChanged += (_, _) =>
        {
            if (box.SelectedItem is not ComboBoxItem { Tag: CalendarView c }) return;
            if (c.Workspace == state.Workspace && c.Id == state.Calendar) return;
            state.Workspace = c.Workspace;
            state.Calendar = c.Id;
            changed();
        };
        return (box, Fill);
    }

    /// Never, the browser's choices for the start day, the current rule when it is none of them,
    /// and Custom … when the editor offers its own.
    public static (ComboBox Box, Action Refill) RepeatBox(EditorState state, Action? custom, Action changed)
    {
        var box = new ComboBox { Header = L("Repeat"), HorizontalAlignment = HorizontalAlignment.Stretch };
        var filling = false;
        void Fill()
        {
            filling = true;
            box.Items.Clear();
            var never = Choice(L("Never"), "never");
            box.Items.Add(never);
            box.SelectedItem = never;
            var presets = RepeatRule.Presets(state.Start);
            foreach (var rule in presets)
            {
                var item = Choice(Texts.RepeatText(rule, state.Start), rule);
                box.Items.Add(item);
                if (rule.Same(state.Rule)) box.SelectedItem = item;
            }
            if (state.Rule is RepeatRule current && !presets.Any(current.Same))
            {
                var item = Choice(Texts.RepeatText(current, state.Start), current);
                box.Items.Add(item);
                box.SelectedItem = item;
            }
            if (custom != null) box.Items.Add(Choice(L("Custom …"), "custom"));
            filling = false;
        }
        Fill();
        box.SelectionChanged += (_, _) =>
        {
            if (filling || box.SelectedItem is not ComboBoxItem item) return;
            switch (item.Tag)
            {
                case RepeatRule rule:
                    if (!rule.Same(state.Rule)) state.Rule = rule;
                    break;
                case "custom":
                    // The choices are filled again with the rule; not while this change is going on.
                    box.DispatcherQueue.TryEnqueue(() => custom?.Invoke());
                    return;
                default:
                    if (state.Rule != null) state.Rule = null;
                    break;
            }
            changed();
        };
        return (box, Fill);
    }

    /// One of the event's reminders; `single` offers none as well, for the quick editor's only one.
    public static ComboBox ReminderBox(EditorState state, int index, bool single)
    {
        var box = new ComboBox { Header = single ? L("Reminder") : null, HorizontalAlignment = HorizontalAlignment.Stretch, MinWidth = 200 };
        var current = index < state.Reminders.Count ? state.Reminders[index] : (uint?)null;
        var choices = (state.AllDay ? AllDayReminders : TimedReminders).ToHashSet();
        if (current is uint c) choices.Add(c);
        if (single)
        {
            var none = Choice(L("None"), -1L);
            box.Items.Add(none);
            box.SelectedItem = none;
        }
        foreach (var minutes in choices.Order())
        {
            var item = Choice(Texts.ReminderText(minutes), (long)minutes);
            box.Items.Add(item);
            if (current == minutes) box.SelectedItem = item;
        }
        box.SelectionChanged += (_, _) =>
        {
            if (box.SelectedItem is not ComboBoxItem { Tag: long minutes }) return;
            if (minutes < 0) state.Reminders.Clear();
            else if (index < state.Reminders.Count) state.Reminders[index] = (uint)minutes;
            else state.Reminders.Add((uint)minutes);
        };
        return box;
    }

    public static ComboBox ShowAsBox(EditorState state)
    {
        var box = new ComboBox { Header = L("Show as"), HorizontalAlignment = HorizontalAlignment.Stretch };
        box.Items.Add(Choice(L("Busy"), false));
        box.Items.Add(Choice(L("Free"), true));
        box.SelectedIndex = state.Transparent ? 1 : 0;
        box.SelectionChanged += (_, _) => state.Transparent = box.SelectedIndex == 1;
        return box;
    }
}

/// The whole event in a dialog: when, repetition, calendar, video, reminders, guests with their
/// free and busy times, and notes. An invitation opens it for the person's own reminders only.
internal sealed class Editor
{
    private readonly Model model;
    private readonly EditorState state;
    private readonly CalendarView[] all;
    private readonly bool readOnly;
    private readonly StackPanel view = new() { Spacing = 14, Width = 520 };
    private readonly CheckBox allDay = new() { Content = L("All day") };
    private readonly CalendarDatePicker startDay = new() { Header = L("Starts"), HorizontalAlignment = HorizontalAlignment.Stretch };
    private readonly TimePicker startTime = new() { Header = " ", MinWidth = 0 };
    private readonly CalendarDatePicker endDay = new() { Header = L("Ends"), HorizontalAlignment = HorizontalAlignment.Stretch };
    private readonly TimePicker endTime = new() { Header = " ", MinWidth = 0 };
    private readonly ComboBox repeat;
    private readonly Action refillRepeat;
    private readonly StackPanel custom = new() { Spacing = 10, Visibility = Visibility.Collapsed };
    private readonly ComboBox calendar;
    private readonly Action refillCalendars;
    private readonly ComboBox showAs;
    private readonly ToggleSwitch video;
    private readonly StackPanel reminders = new() { Spacing = 8 };
    private readonly StackPanel guests = new() { Spacing = 6 };
    private readonly TextBlock busy = new() { Foreground = Ui.Theme("SystemFillColorCautionBrush"), FontSize = 12, VerticalAlignment = VerticalAlignment.Center };
    private readonly TextBlock external = Ui.Label(L("External guests get the invitation by email."), 12, Ui.Secondary, wrap: true);
    private readonly AutoSuggestBox guest = new() { PlaceholderText = L("Add guest"), HorizontalAlignment = HorizontalAlignment.Stretch, UpdateTextOnSelect = false };
    private bool updating;
    private string asked = "";

    /// The person can save: the times are right.
    public event Action<bool>? ValidChanged;

    private Editor(Model model, EditorState state)
    {
        this.model = model;
        this.state = state;
        all = model.Writable();
        readOnly = state.Kind == EditorState.Mode.Reminders;
        (repeat, refillRepeat) = Fields.RepeatBox(state, ShowCustom, Changed);
        (calendar, refillCalendars) = Fields.CalendarBox(model, state, all, Changed);
        showAs = Fields.ShowAsBox(state);
        video = new ToggleSwitch { Header = L("Video meeting"), IsOn = state.Video, IsEnabled = !readOnly };
        Build();
        model.SuggestionsChanged += Suggestions;
        model.AvailabilityChanged += ShowGuests;
        AskBusy();
    }

    /// The times are right, and guests have a calendar that sends their invitations.
    private bool Ready => state.Valid && !state.AwaitsCalendar(Fields.Calendars(model, state, all));

    private string Heading => state.Kind switch
    {
        EditorState.Mode.Edit => L("Edit event"),
        EditorState.Mode.Reminders => L("Reminders"),
        _ => L("New event"),
    };

    public static async Task Open(Model model, Dialogs dialogs, EditorState state)
    {
        var editor = new Editor(model, state);
        var dialog = new ContentDialog
        {
            Title = editor.Heading,
            Content = new ScrollViewer { Content = editor.view, MaxHeight = 620, Padding = new Thickness(0, 0, 16, 0) },
            PrimaryButtonText = state.IsNew ? L("Add") : L("Save"),
            CloseButtonText = L("Cancel"),
            DefaultButton = ContentDialogButton.Primary,
            IsPrimaryButtonEnabled = editor.Ready,
        };
        dialog.Resources["ContentDialogMaxWidth"] = 640.0;
        editor.ValidChanged += valid => dialog.IsPrimaryButtonEnabled = valid;
        dialog.PrimaryButtonClick += (_, e) => e.Cancel = editor.TakeTypedGuest();
        try
        {
            if (await dialogs.Show(dialog) == ContentDialogResult.Primary) await dialogs.Save(model, state);
        }
        finally
        {
            model.SuggestionsChanged -= editor.Suggestions;
            model.AvailabilityChanged -= editor.ShowGuests;
        }
    }

    private void Build()
    {
        if (readOnly)
        {
            view.Children.Add(Ui.Label(L("Only the organizer can change this event. You can set your own reminders."), 13, Ui.Secondary, wrap: true));
        }
        var title = new TextBox { Header = L("Title"), Text = state.Title, FontSize = 16, IsEnabled = !readOnly };
        title.TextChanged += (_, _) => state.Title = title.Text;
        var location = new TextBox { Header = L("Location"), Text = state.Location, IsEnabled = !readOnly };
        location.TextChanged += (_, _) => state.Location = location.Text;
        view.Children.Add(title);
        view.Children.Add(location);

        allDay.IsChecked = state.AllDay;
        allDay.IsEnabled = !readOnly;
        allDay.Checked += (_, _) => SetAllDay(true);
        allDay.Unchecked += (_, _) => SetAllDay(false);
        view.Children.Add(allDay);
        view.Children.Add(Pair(startDay, startTime));
        view.Children.Add(Pair(endDay, endTime));
        startDay.DateChanged += (_, e) => Moved(e.NewDate, null, true);
        startTime.SelectedTimeChanged += (_, e) => Moved(null, e.NewTime, true);
        endDay.DateChanged += (_, e) => Moved(e.NewDate, null, false);
        endTime.SelectedTimeChanged += (_, e) => Moved(null, e.NewTime, false);
        ShowTimes();
        repeat.IsEnabled = !readOnly;
        view.Children.Add(repeat);
        view.Children.Add(custom);

        calendar.IsEnabled = !readOnly && !(state.Kind == EditorState.Mode.Edit && state.HadGuests);
        view.Children.Add(calendar);
        showAs.IsEnabled = !readOnly;
        view.Children.Add(showAs);
        video.Toggled += (_, _) => state.Video = video.IsOn;
        view.Children.Add(video);

        view.Children.Add(Heading2(L("Reminders")));
        view.Children.Add(reminders);
        ShowReminders();

        var guestHead = new Grid();
        guestHead.Children.Add(Heading2(L("Guests")));
        busy.HorizontalAlignment = HorizontalAlignment.Right;
        guestHead.Children.Add(busy);
        view.Children.Add(guestHead);
        view.Children.Add(guests);
        if (!readOnly)
        {
            guest.TextChanged += (_, e) =>
            {
                if (e.Reason == AutoSuggestionBoxTextChangeReason.UserInput) model.Engine.Suggest(state.Workspace, guest.Text);
            };
            guest.QuerySubmitted += (_, e) =>
            {
                if (e.ChosenSuggestion is SuggestionItem s) Invite(new GuestDraft(s.Address, s.Name, false));
                else Invite(new GuestDraft(e.QueryText, "", false));
            };
            view.Children.Add(guest);
        }
        view.Children.Add(external);
        ShowGuests();

        var notes = new TextBox
        {
            Header = L("Notes"),
            Text = state.Notes,
            AcceptsReturn = true,
            TextWrapping = TextWrapping.Wrap,
            MinHeight = 80,
            MaxHeight = 240,
            IsEnabled = !readOnly,
        };
        ScrollViewer.SetVerticalScrollBarVisibility(notes, ScrollBarVisibility.Auto);
        notes.TextChanged += (_, _) => state.Notes = notes.Text;
        view.Children.Add(notes);
    }

    private static TextBlock Heading2(string text) => new() { Text = text, FontSize = 15, FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 6, 0, 0) };

    private static Grid Pair(FrameworkElement day, FrameworkElement time)
    {
        var grid = new Grid { ColumnSpacing = 8 };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.Children.Add(day);
        Grid.SetColumn(time, 1);
        grid.Children.Add(time);
        return grid;
    }

    /// Shows what the state now holds: adding the first guest can turn video on, all day can show
    /// the event as free, and new times change which guests are busy.
    private void Changed()
    {
        refillCalendars();
        video.IsOn = state.Video;
        showAs.SelectedIndex = state.Transparent ? 1 : 0;
        ShowGuests();
        ValidChanged?.Invoke(Ready);
        AskBusy();
    }

    private void SetAllDay(bool on)
    {
        if (updating || state.AllDay == on) return;
        state.AllDay = on;
        ShowTimes();
        ShowReminders();
        Changed();
    }

    private void ShowTimes()
    {
        updating = true;
        startDay.Date = new DateTimeOffset(state.Start.Date);
        endDay.MinDate = new DateTimeOffset(state.Start.Date);
        endDay.Date = new DateTimeOffset(state.End.Date);
        startTime.SelectedTime = state.Start.TimeOfDay;
        endTime.SelectedTime = state.End.TimeOfDay;
        var timed = state.AllDay ? Visibility.Collapsed : Visibility.Visible;
        startTime.Visibility = timed;
        endTime.Visibility = timed;
        startDay.IsEnabled = endDay.IsEnabled = startTime.IsEnabled = endTime.IsEnabled = !readOnly;
        updating = false;
    }

    /// A new start takes the end along, so the length stays; a new end only moves the end.
    private void Moved(DateTimeOffset? day, TimeSpan? time, bool start)
    {
        if (updating) return;
        var current = start ? state.Start : state.End;
        var next = (day is DateTimeOffset picked ? Days.Picked(picked) : current.Date) + (time ?? current.TimeOfDay);
        if (start)
        {
            var length = state.End - state.Start;
            state.Start = next;
            state.End = next + length;
            refillRepeat();
        }
        else
        {
            state.End = next;
        }
        ShowTimes();
        Changed();
    }

    private void ShowReminders()
    {
        reminders.Children.Clear();
        for (var i = 0; i < state.Reminders.Count; i++)
        {
            var index = i;
            var row = new Grid { ColumnSpacing = 6 };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.Children.Add(Fields.ReminderBox(state, index, false));
            var remove = Ui.IconButton("\uE711", L("Remove"), () =>
            {
                state.Reminders.RemoveAt(index);
                ShowReminders();
            });
            Grid.SetColumn(remove, 1);
            row.Children.Add(remove);
            reminders.Children.Add(row);
        }
        if (state.Reminders.Count >= EditorState.MaxReminders) return;
        var add = new HyperlinkButton { Content = L("Add reminder"), Padding = new Thickness(0, 4, 0, 4) };
        add.Click += (_, _) =>
        {
            state.Reminders.Add(state.AllDay ? 1440u : state.Reminders.Count == 0 ? 10u : 60u);
            ShowReminders();
        };
        reminders.Children.Add(add);
    }

    private sealed record SuggestionItem(string Name, string Address)
    {
        public override string ToString() => Name.Length == 0 ? Address : Name + " <" + Address + ">";
    }

    private void Suggestions()
    {
        if (guest.Text.Trim().Length == 0)
        {
            guest.ItemsSource = null;
            return;
        }
        guest.ItemsSource = model.Suggestions
            .Where(s => !state.Guests.Any(g => g.Address == s.Address))
            .Select(s => new SuggestionItem(s.Name, s.Address))
            .ToList();
    }

    private void Invite(GuestDraft draft)
    {
        if (!state.Invite(draft, Fields.Calendars(model, state, all))) return;
        guest.Text = "";
        guest.ItemsSource = null;
        Changed();
    }

    /// A typed address still in the field goes with the save. True when that changed the calendar
    /// or asks for one: the dialog stays open so the person sees where the event goes.
    private bool TakeTypedGuest()
    {
        if (guest.Text.Trim().Length == 0) return false;
        var before = state.Calendar;
        Invite(new GuestDraft(guest.Text, "", false));
        return state.Calendar != before || !Ready;
    }

    /// Asks for the guests' busy times around the event, when they or the time changed.
    private void AskBusy()
    {
        var question = state.AllDay || readOnly ? "" : state.Workspace + string.Join(",", state.Guests.Select(g => g.Address)) + Days.Seconds(state.Start) + "-" + Days.Seconds(state.End);
        if (question == asked) return;
        asked = question;
        var addresses = question.Length == 0 ? [] : state.Guests.Select(g => g.Address).ToArray();
        model.Engine.FreeBusy(state.Workspace, addresses, Days.Seconds(state.Start.AddHours(-12)), Days.Seconds(state.End.AddHours(12)));
    }

    private (bool Known, BusySpan? Clash)? Availability(string address)
    {
        if (state.AllDay) return null;
        var found = model.Availability.FirstOrDefault(a => a.Address == address.ToLowerInvariant());
        if (found == null) return null;
        if (!found.Known) return (false, null);
        var (from, to) = (Days.Seconds(state.Start), Days.Seconds(state.End));
        return (true, found.Busy.FirstOrDefault(b => b.Start < to && b.End > from));
    }

    private void ShowGuests()
    {
        guests.Children.Clear();
        var conflicts = 0;
        var unknown = false;
        foreach (var g in state.Guests)
        {
            var availability = Availability(g.Address);
            var row = new Grid { ColumnSpacing = 10 };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.Children.Add(Ui.Initials(g.Name, g.Address));
            var who = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            who.Children.Add(Ui.Label(g.Name.Length == 0 ? g.Address : g.Name));
            var detail = new[] { g.Name.Length == 0 ? null : g.Address, g.Optional ? L("Optional") : null }.OfType<string>().ToArray();
            if (detail.Length > 0) who.Children.Add(Ui.Label(string.Join(" · ", detail), 12, Ui.Secondary));
            Grid.SetColumn(who, 1);
            row.Children.Add(who);
            if (availability is var (known, clash))
            {
                TextBlock status;
                if (!known)
                {
                    unknown = true;
                    status = Ui.Label(L("Availability unknown"), 12, Ui.Secondary);
                }
                else if (clash != null)
                {
                    conflicts++;
                    status = Ui.Label(L("Busy at %@", Days.Time(Days.Of(clash.Start)) + "–" + Days.Time(Days.Of(clash.End))), 12, Ui.Theme("SystemFillColorCautionBrush"));
                }
                else
                {
                    status = Ui.Label(L("Available"), 12, Ui.Theme("SystemFillColorSuccessBrush"));
                }
                status.VerticalAlignment = VerticalAlignment.Center;
                Grid.SetColumn(status, 2);
                row.Children.Add(status);
            }
            if (!readOnly)
            {
                var address = g.Address;
                var menu = new MenuFlyout();
                menu.Items.Add(Ui.Item(g.Optional ? L("Mark required") : L("Mark optional"), () =>
                {
                    state.ToggleOptional(address);
                    ShowGuests();
                }));
                menu.Items.Add(Ui.Item(L("Remove"), () =>
                {
                    state.Guests.RemoveAll(x => x.Address == address);
                    Changed();
                }, "\uE74D"));
                var more = Ui.IconButton("\uE712", L("More"), () => { });
                more.Flyout = menu;
                Grid.SetColumn(more, 3);
                row.Children.Add(more);
            }
            guests.Children.Add(row);
        }
        busy.Text = conflicts > 0 ? L("Busy guests: %@", N(conflicts)) : "";
        external.Visibility = unknown ? Visibility.Visible : Visibility.Collapsed;
    }

    // Custom repetition: every N days, weeks, months or years, on chosen weekdays, ending never,
    // on a day or after a number of times.

    /// Monday first, as the weekday toggles of the browser.
    private static readonly int[] WeekdayOrder = [1, 2, 3, 4, 5, 6, 0];

    private void ShowCustom()
    {
        var start = state.Start;
        var rule = state.Rule ?? RepeatRule.Simple(Frequency.Weekly, [RepeatRule.Code(start)]);
        custom.Children.Clear();
        custom.Visibility = Visibility.Visible;
        custom.Children.Add(Heading2(L("Custom repetition")));

        void Apply(RepeatRule next)
        {
            rule = Finished(next, start);
            state.Rule = rule;
            refillRepeat();
            ValidChanged?.Invoke(Ready);
        }

        var every = new TextBlock { Text = Texts.FrequencyText(rule.Frequency, rule.Interval), VerticalAlignment = VerticalAlignment.Center };
        var interval = new NumberBox { Value = rule.Interval, Minimum = 1, Maximum = 99, SpinButtonPlacementMode = NumberBoxSpinButtonPlacementMode.Inline, Width = 120 };
        var frequency = new ComboBox { MinWidth = 160 };
        foreach (var (f, text) in new[] { (Frequency.Daily, L("Daily")), (Frequency.Weekly, L("Weekly")), (Frequency.Monthly, L("Monthly")), (Frequency.Yearly, L("Yearly")) })
        {
            var item = Fields.Choice(text, f);
            frequency.Items.Add(item);
            if (f == rule.Frequency) frequency.SelectedItem = item;
        }
        var line = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10 };
        line.Children.Add(interval);
        line.Children.Add(frequency);
        line.Children.Add(every);
        custom.Children.Add(line);

        var weekdays = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 4 };
        foreach (var index in WeekdayOrder)
        {
            var code = RepeatRule.Codes[index];
            var toggle = new ToggleButton
            {
                Content = Culture.DateTimeFormat.GetShortestDayName((DayOfWeek)index),
                IsChecked = rule.ByDay.Contains(code),
                MinWidth = 40,
            };
            ToolTipService.SetToolTip(toggle, Texts.WeekdayName(index));
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(toggle, Texts.WeekdayName(index));
            toggle.Click += (_, _) =>
            {
                var days = toggle.IsChecked == true ? rule.ByDay.Append(code).Distinct().ToArray() : rule.ByDay.Where(d => d != code).ToArray();
                Apply(rule with { ByDay = days });
            };
            weekdays.Children.Add(toggle);
        }
        var onDays = new StackPanel { Spacing = 6 };
        onDays.Children.Add(Ui.Label(L("Repeat on"), 13, Ui.Secondary));
        onDays.Children.Add(weekdays);
        custom.Children.Add(onDays);

        var (n, last) = RepeatRule.Place(start);
        var code0 = RepeatRule.Code(start);
        var monthly = new ComboBox { HorizontalAlignment = HorizontalAlignment.Stretch };
        monthly.Items.Add(Fields.Choice(L("Monthly on day %@", N(start.Day)), 0));
        if (n <= 4) monthly.Items.Add(Fields.Choice(Texts.RepeatText(RepeatRule.Simple(Frequency.Monthly, [code0], n), start), n));
        if (last) monthly.Items.Add(Fields.Choice(Texts.RepeatText(RepeatRule.Simple(Frequency.Monthly, [code0], -1), start), -1));
        monthly.SelectedItem = monthly.Items.OfType<ComboBoxItem>().FirstOrDefault(i => (int)i.Tag == (rule.Setpos ?? 0)) ?? monthly.Items[0];
        monthly.SelectionChanged += (_, _) =>
        {
            if (monthly.SelectedItem is not ComboBoxItem { Tag: int pos }) return;
            Apply(rule with { Setpos = pos == 0 ? null : pos, ByDay = pos == 0 ? [] : [code0] });
        };
        custom.Children.Add(monthly);

        var ending = new RadioButtons { Header = L("Ends"), MaxColumns = 3 };
        ending.Items.Add(L("Never"));
        ending.Items.Add(L("On date"));
        ending.Items.Add(L("After"));
        ending.SelectedIndex = rule.Count != null ? 2 : rule.Until != null ? 1 : 0;
        var until = new CalendarDatePicker { Header = L("Last day"), MinDate = new DateTimeOffset(start.Date), Date = new DateTimeOffset((rule.Until ?? Days.Add(90, start)).Date) };
        var count = new NumberBox { Minimum = 1, Maximum = 999, Value = rule.Count ?? 10, SpinButtonPlacementMode = NumberBoxSpinButtonPlacementMode.Inline, Width = 120 };
        var countText = new TextBlock { VerticalAlignment = VerticalAlignment.Center };
        var countLine = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10 };
        countLine.Children.Add(count);
        countLine.Children.Add(countText);
        custom.Children.Add(ending);
        custom.Children.Add(until);
        custom.Children.Add(countLine);

        void Show()
        {
            every.Text = Texts.FrequencyText(rule.Frequency, rule.Interval);
            onDays.Visibility = rule.Frequency == Frequency.Weekly ? Visibility.Visible : Visibility.Collapsed;
            monthly.Visibility = rule.Frequency == Frequency.Monthly ? Visibility.Visible : Visibility.Collapsed;
            until.Visibility = ending.SelectedIndex == 1 ? Visibility.Visible : Visibility.Collapsed;
            countLine.Visibility = ending.SelectedIndex == 2 ? Visibility.Visible : Visibility.Collapsed;
            countText.Text = L("Number of times: %@", N((long)count.Value));
        }

        interval.ValueChanged += (_, _) =>
        {
            if (double.IsNaN(interval.Value)) return;
            Apply(rule with { Interval = (uint)Math.Clamp(interval.Value, 1, 99) });
            Show();
        };
        frequency.SelectionChanged += (_, _) =>
        {
            if (frequency.SelectedItem is not ComboBoxItem { Tag: Frequency f } || f == rule.Frequency) return;
            Apply(rule with { Frequency = f, ByDay = f == Frequency.Weekly ? [RepeatRule.Code(start)] : [], Setpos = null });
            foreach (var t in weekdays.Children.OfType<ToggleButton>()) t.IsChecked = false;
            if (f == Frequency.Weekly && weekdays.Children[Array.IndexOf(WeekdayOrder, (int)start.DayOfWeek)] is ToggleButton own) own.IsChecked = true;
            monthly.SelectedIndex = 0;
            Show();
        };
        void Ending()
        {
            var end = ending.SelectedIndex;
            Apply(rule with
            {
                Count = end == 2 ? (uint)Math.Clamp(double.IsNaN(count.Value) ? 10 : count.Value, 1, 999) : null,
                Until = end == 1 ? (until.Date is DateTimeOffset last ? Days.Picked(last) : Days.Add(90, start)) : null,
            });
            Show();
        }
        ending.SelectionChanged += (_, _) => Ending();
        until.DateChanged += (_, _) => Ending();
        count.ValueChanged += (_, _) => Ending();
        Apply(rule);
        Show();
    }

    /// The rule as the browser writes it: no weekdays where they mean nothing, the start's
    /// weekday when none is left, Monday first.
    private static RepeatRule Finished(RepeatRule rule, DateTime start)
    {
        var days = rule.ByDay;
        if (rule.Frequency == Frequency.Weekly && days.Length == 0) days = [RepeatRule.Code(start)];
        days = days.OrderBy(d => Array.IndexOf(WeekdayOrder, Array.IndexOf(RepeatRule.Codes, d))).ToArray();
        if (rule.Frequency is not (Frequency.Weekly or Frequency.Monthly)) days = [];
        var setpos = rule.Frequency == Frequency.Monthly ? rule.Setpos : null;
        if (rule.Frequency == Frequency.Monthly && setpos == null) days = [];
        return rule with { ByDay = days, Setpos = setpos };
    }
}
