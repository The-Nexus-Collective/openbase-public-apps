using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using uniffi.openteams_engine;

namespace OpenTeams;

/// "Set status": what the person writes, whether they are busy, and until when both last.
/// Others see it at once, on the web too.
internal static class StatusDialog
{
    /// The ends offered, in the order the list shows them; `null` stands for a time the person picks.
    private static readonly StatusEnd?[] Ends = [new StatusEnd.Never(), new StatusEnd.Hour(), new StatusEnd.Today(), new StatusEnd.Week(), null];

    /// The person's own status as one line: what they wrote, busy, and until when.
    public static string Line(OwnStatusView status)
    {
        var said = string.Join(" ", new[] { status.Emoji, status.Text }.Where(s => s.Length > 0));
        var what = string.Join(" · ", new[] { said, status.Busy ? L("Busy") : "" }.Where(s => s.Length > 0));
        return string.Join(" ", new[] { what, status.UntilLabel }.Where(s => s.Length > 0));
    }

    public static async void Edit(Model model, XamlRoot root)
    {
        model.Engine.LoadStatus();
        var current = model.Account.Status;
        var text = new TextBox { PlaceholderText = L("What's your status?"), MaxLength = 100, Text = current?.Text ?? "" };
        var busy = new ToggleSwitch { Header = L("Busy"), IsOn = current?.Busy == true };
        var until = new ComboBox { Header = L("Until"), HorizontalAlignment = HorizontalAlignment.Stretch };
        foreach (var end in Ends) until.Items.Add(end is StatusEnd e ? OpenteamsEngineMethods.StatusEndLabel(e) : L("Choose a time …"));
        var at = current?.Until is long seconds ? DateTimeOffset.FromUnixTimeSeconds(seconds).ToLocalTime() : DateTimeOffset.Now.AddHours(1);
        var day = new CalendarDatePicker { Date = at.Date, MinDate = DateTimeOffset.Now.Date, MaxDate = DateTimeOffset.Now.Date.AddDays(365) };
        var time = new TimePicker { Time = at.TimeOfDay, ClockIdentifier = "24HourClock", MinuteIncrement = 5 };
        var when = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        when.Children.Add(day);
        when.Children.Add(time);
        until.SelectionChanged += (_, _) => when.Visibility = until.SelectedIndex == Ends.Length - 1 ? Visibility.Visible : Visibility.Collapsed;
        until.SelectedIndex = current?.Until is null ? 0 : Ends.Length - 1;
        when.Visibility = until.SelectedIndex == Ends.Length - 1 ? Visibility.Visible : Visibility.Collapsed;

        var panel = new StackPanel { Spacing = 12, Width = 340 };
        panel.Children.Add(text);
        panel.Children.Add(busy);
        panel.Children.Add(until);
        panel.Children.Add(when);
        var set = current is { } c && (c.Text.Length > 0 || c.Emoji.Length > 0 || c.Busy);
        var dialog = new ContentDialog
        {
            Title = L("Set status"),
            Content = panel,
            PrimaryButtonText = L("Save"),
            SecondaryButtonText = set ? L("Clear status") : "",
            CloseButtonText = L("Cancel"),
            DefaultButton = ContentDialogButton.Primary,
            XamlRoot = root,
        };
        switch (await dialog.ShowAsync())
        {
            case ContentDialogResult.Primary:
                var chosen = Ends[Math.Max(until.SelectedIndex, 0)] ?? new StatusEnd.At(Chosen(day, time).ToUnixTimeSeconds());
                model.Engine.SetStatus(text.Text, current?.Emoji ?? "", busy.IsOn, chosen);
                break;
            case ContentDialogResult.Secondary:
                model.Engine.ClearStatus();
                break;
        }
    }

    private static DateTimeOffset Chosen(CalendarDatePicker day, TimePicker time)
    {
        var date = (day.Date ?? DateTimeOffset.Now).Date;
        return new DateTimeOffset(date + time.Time, TimeZoneInfo.Local.GetUtcOffset(date + time.Time));
    }
}
