using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using uniffi.calendar_engine;

namespace CalendarApp;

/// A new event in a flyout at the time picked: the title first, then when, how it repeats and
/// reminds, guests, place and video. More options opens the full editor with what was typed.
internal static class QuickEditor
{
    public static void Show(Model model, Dialogs dialogs, EditorState state, FrameworkElement anchor, Action closed)
    {
        const double width = 440;
        // A day-wide block can leave neither side wide enough for a flyout.
        // Newly inserted blocks have a Width before their first layout pass.
        var anchorWidth = double.IsNaN(anchor.Width) ? anchor.ActualWidth : anchor.Width;
        if (anchor.XamlRoot is not XamlRoot root || root.Size.Width - anchorWidth < 2 * (width + 48))
        {
            closed();
            _ = Editor.Open(model, dialogs, state);
            return;
        }
        var all = model.Writable();
        var panel = new StackPanel { Spacing = 12, Width = width, Padding = new Thickness(4) };
        var flyout = new Flyout { Content = panel, Placement = FlyoutPlacementMode.RightEdgeAlignedTop };
        var add = new Button { Content = L("Add"), Style = (Style)Application.Current.Resources["AccentButtonStyle"], IsEnabled = state.Valid };
        // The times are right, and guests have a calendar that sends their invitations.
        bool Ready() => state.Valid && !state.AwaitsCalendar(Fields.Calendars(model, state, all));
        void Valid() => add.IsEnabled = Ready();

        var title = new TextBox { PlaceholderText = L("New event"), FontSize = 18, FontWeight = FontWeights.SemiBold };
        title.TextChanged += (_, _) => state.Title = title.Text;
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(title, L("Title"));
        panel.Children.Add(title);
        // Guests need a calendar that sends invitations.
        var (calendar, refillCalendars) = Fields.CalendarBox(model, state, all, () => Valid());
        panel.Children.Add(calendar);

        var startDay = new CalendarDatePicker { Date = new DateTimeOffset(state.Start.Date), Header = L("Starts") };
        var startTime = new TimePicker { SelectedTime = state.Start.TimeOfDay, Header = " ", MinWidth = 0 };
        var endDay = new CalendarDatePicker { Date = new DateTimeOffset(state.End.Date), Header = L("Ends") };
        var endTime = new TimePicker { SelectedTime = state.End.TimeOfDay, Header = L("Ends"), MinWidth = 0 };
        var length = Ui.Label("", 12, Ui.Secondary);
        length.VerticalAlignment = VerticalAlignment.Center;
        var allDay = new CheckBox { Content = L("All day"), IsChecked = state.AllDay };
        var when = new Grid { ColumnSpacing = 8 };
        foreach (var _ in Enumerable.Range(0, 3)) when.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        when.Children.Add(startDay);
        Grid.SetColumn(startTime, 1);
        when.Children.Add(startTime);
        Grid.SetColumn(endTime, 2);
        when.Children.Add(endTime);
        Grid.SetColumn(endDay, 2);
        when.Children.Add(endDay);
        panel.Children.Add(when);
        var whenFoot = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 16 };
        whenFoot.Children.Add(allDay);
        whenFoot.Children.Add(length);
        panel.Children.Add(whenFoot);

        var (repeat, refillRepeat) = Fields.RepeatBox(state, null, () => { });
        var reminder = new ContentControl { HorizontalContentAlignment = HorizontalAlignment.Stretch };
        var plan = new Grid { ColumnSpacing = 8 };
        plan.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        plan.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        plan.Children.Add(repeat);
        Grid.SetColumn(reminder, 1);
        plan.Children.Add(reminder);
        panel.Children.Add(plan);

        var updating = false;
        void Times()
        {
            updating = true;
            startDay.Date = new DateTimeOffset(state.Start.Date);
            startTime.SelectedTime = state.Start.TimeOfDay;
            endDay.MinDate = new DateTimeOffset(state.Start.Date);
            endDay.Date = new DateTimeOffset(state.End.Date);
            endTime.SelectedTime = state.End.TimeOfDay;
            startTime.Visibility = endTime.Visibility = length.Visibility = state.AllDay ? Visibility.Collapsed : Visibility.Visible;
            endDay.Visibility = state.AllDay ? Visibility.Visible : Visibility.Collapsed;
            length.Text = Texts.Minutes((uint)Math.Max(0, (state.End - state.Start).TotalMinutes));
            reminder.Content = Fields.ReminderBox(state, 0, true);
            refillRepeat();
            updating = false;
            Valid();
        }
        void Moved(DateTimeOffset? day, TimeSpan? time, bool start)
        {
            if (updating) return;
            var current = start ? state.Start : state.End;
            var next = (day is DateTimeOffset picked ? Days.Picked(picked) : current.Date) + (time ?? current.TimeOfDay);
            if (start)
            {
                var span = state.End - state.Start;
                state.Start = next;
                state.End = next + span;
            }
            else
            {
                // A timed event ends on its day; the time alone moves it.
                state.End = state.AllDay ? next : state.Start.Date + next.TimeOfDay;
            }
            Times();
        }
        startDay.DateChanged += (_, e) => Moved(e.NewDate, null, true);
        startTime.SelectedTimeChanged += (_, e) => Moved(null, e.NewTime, true);
        endDay.DateChanged += (_, e) => Moved(e.NewDate, null, false);
        endTime.SelectedTimeChanged += (_, e) => Moved(null, e.NewTime, false);
        allDay.Checked += (_, _) => { state.AllDay = true; Times(); };
        allDay.Unchecked += (_, _) => { state.AllDay = false; Times(); };
        Times();

        var guest = new TextBox { PlaceholderText = L("Add guests by email") };
        var invited = Ui.Label("", 12, Ui.Secondary, wrap: true);
        invited.MaxLines = 2;
        var video = new ToggleSwitch { IsOn = state.Video, OnContent = L("Video meeting"), OffContent = L("Add video meeting") };
        video.Toggled += (_, _) => state.Video = video.IsOn;
        // True when the guest changed the calendar or asks for one: the person sees where the
        // event goes before it is added.
        bool Invite()
        {
            var before = state.Calendar;
            if (!state.Invite(new GuestDraft(guest.Text, "", false), Fields.Calendars(model, state, all))) return false;
            guest.Text = "";
            invited.Text = string.Join(", ", state.Guests.Select(g => g.Name.Length == 0 ? g.Address : g.Name));
            video.IsOn = state.Video;
            refillCalendars();
            Valid();
            return state.Calendar != before || !Ready();
        }
        guest.KeyDown += (_, e) =>
        {
            if (e.Key != Windows.System.VirtualKey.Enter) return;
            e.Handled = true;
            Invite();
        };
        panel.Children.Add(guest);
        panel.Children.Add(invited);
        var location = new TextBox { PlaceholderText = L("Location") };
        location.TextChanged += (_, _) => state.Location = location.Text;
        panel.Children.Add(location);
        panel.Children.Add(video);

        var buttons = new Grid { ColumnSpacing = 8, Margin = new Thickness(0, 4, 0, 0) };
        buttons.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        buttons.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        buttons.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var more = new HyperlinkButton { Content = L("More options …") };
        var cancel = new Button { Content = L("Cancel") };
        buttons.Children.Add(more);
        Grid.SetColumn(cancel, 1);
        buttons.Children.Add(cancel);
        Grid.SetColumn(add, 2);
        buttons.Children.Add(add);
        panel.Children.Add(buttons);

        var then = (Action?)null;
        more.Click += (_, _) =>
        {
            if (guest.Text.Length > 0) Invite();
            then = () => _ = Editor.Open(model, dialogs, state);
            flyout.Hide();
        };
        cancel.Click += (_, _) => flyout.Hide();
        add.Click += (_, _) =>
        {
            if ((guest.Text.Length > 0 && Invite()) || !Ready()) return;
            then = () => model.Save(state, Scope.All);
            flyout.Hide();
        };
        title.KeyDown += (_, e) =>
        {
            if (e.Key != Windows.System.VirtualKey.Enter || !Ready()) return;
            e.Handled = true;
            then = () => model.Save(state, Scope.All);
            flyout.Hide();
        };
        flyout.Opened += (_, _) => title.Focus(FocusState.Programmatic);
        flyout.Closed += (_, _) =>
        {
            closed();
            then?.Invoke();
        };
        flyout.ShowAt(anchor);
    }
}
