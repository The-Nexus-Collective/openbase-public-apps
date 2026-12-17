using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Media;
using uniffi.calendar_engine;
using Windows.ApplicationModel.DataTransfer;

namespace CalendarApp;

/// The open event beside the days: its calendar with Edit and more at the top, then when, the
/// meeting to join, your answer, the place, the guests and the notes.
internal sealed class Inspector
{
    private readonly Model model;
    private readonly Dialogs dialogs;
    private readonly Grid head = new() { Padding = new Thickness(20, 16, 16, 0), ColumnSpacing = 8 };
    private readonly StackPanel body = new() { Spacing = 14, Padding = new Thickness(20, 14, 20, 16) };

    public Grid View { get; } = new() { Width = 320, BorderBrush = Ui.Divider, BorderThickness = new Thickness(1, 1, 0, 0) };

    public Inspector(Model model, Dialogs dialogs)
    {
        this.model = model;
        this.dialogs = dialogs;
        View.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        View.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        View.Children.Add(head);
        var scroll = new ScrollViewer { Content = body };
        Grid.SetRow(scroll, 1);
        View.Children.Add(scroll);
    }

    public void Render()
    {
        head.Children.Clear();
        head.ColumnDefinitions.Clear();
        body.Children.Clear();
        if (model.OpenEvent() is not EventView ev)
        {
            body.Children.Add(new ProgressRing { IsActive = true, Margin = new Thickness(0, 40, 0, 0) });
            return;
        }
        Head(ev);
        Body(ev);
    }

    /// The event's calendar, and what can be done with the event.
    private void Head(EventView ev)
    {
        var row = ev.Row;
        var people = ev.Guests.Where(g => !g.Room).ToArray();
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        head.Children.Add(Ui.Dot(new Tint(row.Color).Base));
        var name = Ui.Label(model.CalendarText(row), 12, Ui.Secondary);
        name.VerticalAlignment = VerticalAlignment.Center;
        Grid.SetColumn(name, 1);
        head.Children.Add(name);
        if (row.Editable)
        {
            var edit = new Button { Content = L("Edit"), IsEnabled = !ev.Loading, Height = 28, FontSize = 12, Padding = new Thickness(10, 0, 10, 0), VerticalAlignment = VerticalAlignment.Center };
            edit.Click += (_, _) => model.Edit(ev);
            Grid.SetColumn(edit, 2);
            head.Children.Add(edit);
        }
        var menu = new MenuFlyout();
        if (!row.Editable) menu.Items.Add(Ui.Item(L("Reminders"), () => model.Edit(ev), "\uEA8F"));
        menu.Items.Add(Ui.Item(L("Duplicate"), () => model.Duplicate(ev), "\uE8C8"));
        if (people.Length > 0 && Texts.MailLink(people.Select(p => p.Address), row.Title) is Uri mail)
        {
            menu.Items.Add(Ui.Item(L("Email guests"), () => _ = Model.Launch(mail), "\uE715"));
        }
        if (row.Editable && ev.GuestLink is string link)
        {
            menu.Items.Add(Ui.Item(L("Share guest link"), () =>
            {
                Copy(link);
                model.Say(L("Guest link copied."));
            }, "\uE72D"));
        }
        menu.Items.Add(new MenuFlyoutSeparator());
        menu.Items.Add(Ui.Item(L("Delete"), () => _ = dialogs.Delete(model, ev), "\uE74D"));
        var more = new Button { Content = Ui.Icon("\uE712", 12), Width = 28, Height = 28, Padding = new Thickness(0), VerticalAlignment = VerticalAlignment.Center, Flyout = menu };
        ToolTipService.SetToolTip(more, L("More"));
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(more, L("More"));
        more.IsEnabled = !ev.Loading;
        Grid.SetColumn(more, 3);
        head.Children.Add(more);
    }

    private void Body(EventView ev)
    {
        var row = ev.Row;
        var people = ev.Guests.Where(g => !g.Room).ToArray();
        var calls = ev.Links.Where(l => l.Url.StartsWith("tel:", StringComparison.OrdinalIgnoreCase)).ToArray();
        var links = ev.Links.Where(l => l.Url != row.Meeting && !l.Url.StartsWith("tel:", StringComparison.OrdinalIgnoreCase)).ToArray();

        if (ev.Loading) body.Children.Add(new ProgressBar { IsIndeterminate = true });
        var when = new StackPanel { Spacing = 4 };
        when.Children.Add(new TextBlock
        {
            Text = row.Title,
            FontSize = 20,
            FontWeight = FontWeights.SemiBold,
            TextWrapping = TextWrapping.WrapWholeWords,
            IsTextSelectionEnabled = true,
            TextDecorations = Ui.Strike(row.Cancelled),
            Margin = new Thickness(0, 0, 0, 2),
        });
        when.Children.Add(Ui.Label(Texts.DateText(row), 14, Ui.Secondary, wrap: true));
        when.Children.Add(Ui.Label(row.AllDay ? Texts.TimeText(row) : Texts.TimeText(row) + " · " + Texts.LengthText(row), 14, Ui.Secondary, wrap: true));
        if (ev.Repeat is RepeatView repeats)
        {
            when.Children.Add(Ui.Label(Texts.RepeatText(RepeatRule.Of(repeats), Texts.FirstDay(row)), 14, Ui.Secondary, wrap: true));
        }
        if (row.Cancelled) when.Children.Add(Ui.Label(L("This event was cancelled."), 14, Ui.Critical, wrap: true));
        body.Children.Add(when);

        if (ev.OwnVideo || row.Meeting != null)
        {
            var meeting = new StackPanel { Spacing = 6 };
            var content = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
            content.Children.Add(Ui.Icon("\uE714"));
            content.Children.Add(new TextBlock { Text = L("Join meeting"), FontWeight = FontWeights.SemiBold });
            var join = new Button
            {
                Content = content,
                Style = (Style)Application.Current.Resources["AccentButtonStyle"],
                HorizontalAlignment = HorizontalAlignment.Stretch,
                Padding = new Thickness(12, 8, 12, 8),
            };
            join.Click += (_, _) => model.JoinMeeting(row);
            meeting.Children.Add(join);
            if (calls.FirstOrDefault() is LinkView call)
            {
                var text = new TextBlock { Foreground = Ui.Secondary, FontSize = 13 };
                text.Inlines.Add(new Run { Text = L("or call") + " " });
                text.Inlines.Add(Link(call.Label, call.Url));
                meeting.Children.Add(text);
            }
            body.Children.Add(meeting);
        }

        if (row.Response is string response) body.Children.Add(Reply(row, response));
        body.Children.Add(new Microsoft.UI.Xaml.Shapes.Rectangle { Height = 1, Fill = Ui.Divider });

        var facts = new StackPanel { Spacing = 10 };
        if (row.Location.Length > 0) facts.Children.Add(Place(row.Location));
        if (row.Origin != model.CalendarText(row)) facts.Children.Add(Ui.Row("\uE787", Ui.Label(row.Origin, wrap: true)));
        if (row.Transparent) facts.Children.Add(Ui.Row("\uEA3A", Ui.Label(L("Shown as free"))));
        if (ev.Reminders.Length > 0) facts.Children.Add(Ui.Row("\uEA8F", Ui.Label(string.Join(", ", ev.Reminders.Select(Texts.ReminderText)), wrap: true)));
        foreach (var l in links) facts.Children.Add(Ui.Row("\uE71B", Linked(l.Label, l.Url)));
        foreach (var c in calls.Skip(row.Meeting != null || ev.OwnVideo ? 1 : 0)) facts.Children.Add(Ui.Row("\uE717", Linked(c.Label, c.Url)));
        if (facts.Children.Count > 0) body.Children.Add(facts);

        if (ev.Guests.Length > 0 || ev.Organizer != null)
        {
            var list = new StackPanel { Spacing = 8 };
            var title = new Grid { ColumnSpacing = 12 };
            title.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            title.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            title.Children.Add(Ui.Label(L("Guests"), 12, Ui.Secondary, bold: true));
            if (people.Length > 0)
            {
                var summary = Ui.Label(Texts.AnswerSummary(people), 12, Ui.Secondary);
                summary.HorizontalAlignment = HorizontalAlignment.Right;
                Grid.SetColumn(summary, 1);
                title.Children.Add(summary);
            }
            list.Children.Add(title);
            if (ev.Organizer is string organizer) list.Children.Add(Person(ev.OrganizerName, organizer, L("Organizer"), Ui.AccentText));
            foreach (var g in ev.Guests)
            {
                list.Children.Add(g.Room
                    ? Person(g.Name, g.Address, L("Room"), Ui.Secondary)
                    : Person(g.Name, g.Address, Texts.AnswerText(g.Response, g.Optional), AnswerBrush(g.Response)));
            }
            body.Children.Add(list);
        }

        if (ev.Description.Length > 0)
        {
            var notes = new StackPanel { Spacing = 6 };
            notes.Children.Add(Ui.Label(L("Notes"), 12, Ui.Secondary, bold: true));
            notes.Children.Add(Notes(ev.Description));
            body.Children.Add(notes);
        }
        if (ev.Error is string error) body.Children.Add(Ui.Label(error, 14, Ui.Critical, wrap: true));
    }

    /// Your answer to the invitation, changed with one click.
    private UIElement Reply(EventRow row, string response)
    {
        var line = new StackPanel { Spacing = 6 };
        line.Children.Add(Ui.Label(L("Going?"), 12, Ui.Secondary));
        var choices = new Grid { ColumnSpacing = 4 };
        line.Children.Add(choices);
        foreach (var (answer, text) in new[] { ("ACCEPTED", L("Yes")), ("TENTATIVE", L("Maybe")), ("DECLINED", L("No")) })
        {
            choices.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            var chosen = response == answer;
            var button = new Microsoft.UI.Xaml.Controls.Primitives.ToggleButton { Content = text, IsChecked = chosen, Height = 32, HorizontalAlignment = HorizontalAlignment.Stretch };
            Grid.SetColumn(button, choices.ColumnDefinitions.Count - 1);
            button.Click += (_, _) =>
            {
                button.IsChecked = chosen;
                if (!chosen) model.Engine.Respond(row.Key, answer);
            };
            choices.Children.Add(button);
        }
        return line;
    }

    /// A place opens in maps; a web address shows its host and opens in the browser.
    private static UIElement Place(string location)
    {
        if (Uri.TryCreate(location, UriKind.Absolute, out var web) && (web.Scheme == Uri.UriSchemeHttp || web.Scheme == Uri.UriSchemeHttps))
        {
            var link = Linked(web.Host, location);
            ToolTipService.SetToolTip(link, location);
            return Ui.Row("\uE71B", link);
        }
        var text = new StackPanel { Spacing = 2 };
        var name = new TextBlock { Text = location, TextWrapping = TextWrapping.WrapWholeWords, IsTextSelectionEnabled = true };
        var copy = new MenuFlyout();
        copy.Items.Add(Ui.Item(L("Copy"), () => Copy(location), "\uE8C8"));
        name.ContextFlyout = copy;
        text.Children.Add(name);
        text.Children.Add(Linked(L("Open in Maps"), "https://www.bing.com/maps?q=" + Uri.EscapeDataString(location), 13));
        return Ui.Row("\uE707", text);
    }

    private static UIElement Person(string name, string address, string detail, Brush tint)
    {
        var row = new Grid { ColumnSpacing = 12 };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.Children.Add(Ui.Initials(name, address, 28));
        var who = Ui.Label(name.Length == 0 ? address : name);
        who.VerticalAlignment = VerticalAlignment.Center;
        if (name.Length > 0) ToolTipService.SetToolTip(who, address);
        Grid.SetColumn(who, 1);
        row.Children.Add(who);
        var answer = Ui.Label(detail, 12, tint);
        answer.VerticalAlignment = VerticalAlignment.Center;
        Grid.SetColumn(answer, 2);
        row.Children.Add(answer);
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(row, (name.Length == 0 ? address : name) + ", " + detail);
        return row;
    }

    private static Brush AnswerBrush(string response) => response switch
    {
        "ACCEPTED" => Ui.Theme("SystemFillColorSuccessBrush"),
        "TENTATIVE" => Ui.Theme("SystemFillColorCautionBrush"),
        "DECLINED" => Ui.Critical,
        _ => Ui.Secondary,
    };

    private static Hyperlink Link(string text, string url)
    {
        var link = new Hyperlink();
        link.Inlines.Add(new Run { Text = text });
        if (Uri.TryCreate(url, UriKind.Absolute, out var uri)) link.NavigateUri = uri;
        return link;
    }

    private static TextBlock Linked(string text, string url, double size = 14)
    {
        var block = new TextBlock { FontSize = size, TextWrapping = TextWrapping.WrapWholeWords };
        block.Inlines.Add(Link(text, url));
        return block;
    }

    /// The notes with their web addresses as links.
    private static TextBlock Notes(string text)
    {
        var block = new TextBlock { TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true };
        var at = 0;
        foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(text, @"https?://[^\s<>""]+"))
        {
            if (m.Index > at) block.Inlines.Add(new Run { Text = text[at..m.Index] });
            var url = m.Value.TrimEnd('.', ',', ')', ';', ':', '!', '?');
            block.Inlines.Add(Link(url, url));
            at = m.Index + url.Length;
        }
        if (at < text.Length) block.Inlines.Add(new Run { Text = text[at..] });
        return block;
    }

    private static void Copy(string text)
    {
        var package = new DataPackage();
        package.SetText(text);
        Clipboard.SetContent(package);
    }
}
