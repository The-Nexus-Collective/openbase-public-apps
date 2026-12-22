using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using Microsoft.UI.Xaml.Media;
using uniffi.openmeet_engine;
using Windows.System;

namespace MeetApp;

/// The open meeting: going in, its links and code, who asks to come in, for its hosts its
/// settings, and who belongs to it.
internal sealed class RoomPane
{
    private readonly Model model;
    private readonly Dialogs dialogs;
    private readonly StackPanel content = new() { Spacing = 16, Padding = new Thickness(32, 24, 32, 32), MaxWidth = 960, HorizontalAlignment = HorizontalAlignment.Stretch };
    private readonly TextBlock title = new() { FontSize = 28, FontWeight = FontWeights.SemiBold, TextTrimming = TextTrimming.CharacterEllipsis };
    private readonly TextBlock subtitle = new() { FontSize = 14, TextTrimming = TextTrimming.CharacterEllipsis };
    private readonly StackPanel live = new() { Orientation = Orientation.Horizontal, Spacing = 6 };
    private readonly Button more;
    private readonly Button join;
    private readonly TextBox titleBox = new() { Header = L("Title"), MaxLength = 200 };
    private StackPanel? titleHost;
    private string? titleOf;

    public Grid View { get; } = new();

    public RoomPane(Model model, Dialogs dialogs)
    {
        this.model = model;
        this.dialogs = dialogs;
        var header = new Grid { ColumnSpacing = 12, Padding = new Thickness(32, 24, 32, 0), MaxWidth = 960 };
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var words = new StackPanel { Spacing = 4 };
        words.Children.Add(title);
        subtitle.Foreground = Ui.Secondary;
        words.Children.Add(subtitle);
        words.Children.Add(live);
        header.Children.Add(words);
        join = Ui.TextButton("\uE714", L("Join"), () =>
        {
            if (model.OpenRoom() is RoomView room) model.Join(room.Key);
        }, accent: true);
        join.Height = 36;
        join.MinWidth = 96;
        Grid.SetColumn(join, 1);
        header.Children.Add(join);
        more = Ui.IconButton("\uE712", L("More"), () => { });
        more.Height = 36;
        Grid.SetColumn(more, 2);
        header.Children.Add(more);

        View.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        View.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        View.Children.Add(header);
        var scroll = new ScrollViewer { Content = content };
        Grid.SetRow(scroll, 1);
        View.Children.Add(scroll);

        titleBox.LostFocus += (_, _) => SaveTitle();
        titleBox.KeyDown += (_, e) =>
        {
            if (e.Key != VirtualKey.Enter) return;
            e.Handled = true;
            SaveTitle();
        };
    }

    private void SaveTitle()
    {
        if (model.OpenRoom() is not RoomView room || !room.CanEdit || room.Key != titleOf) return;
        var text = titleBox.Text.Trim();
        if (text != room.Title) model.Engine.Update(room.Key, new RoomChange(text, null, null, null, null));
    }

    public void Render()
    {
        if (model.OpenRoom() is not RoomView room)
        {
            title.Text = "";
            subtitle.Text = "";
            live.Children.Clear();
            content.Children.Clear();
            content.Children.Add(new ProgressRing { IsActive = true, Width = 28, Height = 28, Margin = new Thickness(0, 40, 0, 0) });
            join.Visibility = Visibility.Collapsed;
            more.Visibility = Visibility.Collapsed;
            return;
        }
        Header(room);
        content.Children.Clear();
        if (room.Error is string error) content.Children.Add(Ui.Label(error, 14, Ui.Critical, wrap: true));
        if (room.CanEdit && room.Requests.Length > 0) content.Children.Add(Requests(room));
        var cards = new Grid { ColumnSpacing = 16 };
        cards.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        cards.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        var link = Links(room);
        cards.Children.Add(link);
        if (room.CanEdit)
        {
            var settings = Settings(room);
            Grid.SetColumn(settings, 1);
            cards.Children.Add(settings);
        }
        else
        {
            Grid.SetColumnSpan(link, 2);
        }
        content.Children.Add(cards);
        content.Children.Add(People(room));
        content.Children.Add(Afterwards(room));
        if (room.Notes.Length > 0) content.Children.Add(Section(L("Notes"), new TextBlock { Text = room.Notes, TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true }));
    }

    /// The name, when and where, whether it runs now, going in, and the hosts' menu.
    private void Header(RoomView room)
    {
        title.Text = room.Title.Length > 0 ? room.Title : room.Code;
        var parts = new List<string>();
        if (room.Start is long start && room.End is long end) parts.Add(Texts.When(start, end));
        parts.Add(room.WorkspaceName);
        if (room.Host.Length > 0) parts.Add(room.Host);
        subtitle.Text = string.Join(" · ", parts);
        live.Children.Clear();
        if (room.Live)
        {
            live.Children.Add(Ui.Dot(Ui.Live));
            var count = Ui.Label(L("In the call: %@", N(room.InCall.Length)), 13, Ui.Of(Ui.Live), bold: true);
            live.Children.Add(count);
            if (room.InCall.Length > 0) live.Children.Add(Ui.Label(Texts.Names(room.InCall.Select(p => p.Name)), 13, Ui.Secondary));
        }
        join.Visibility = Visibility.Visible;
        more.Visibility = room.CanEdit ? Visibility.Visible : Visibility.Collapsed;
        if (!room.CanEdit) return;
        var menu = new MenuFlyout { Placement = FlyoutPlacementMode.BottomEdgeAlignedRight };
        if (room.Live) menu.Items.Add(Ui.Item(L("End for everyone"), () => _ = dialogs.End(model, room), "\uE778"));
        if (room.Start != null) menu.Items.Add(Ui.Item(L("Edit event"), () => _ = dialogs.Plan(model, room.Workspace, room.Key), "\uE787"));
        if (room.Role != Role.Member) menu.Items.Add(Ui.Item(L("Delete meeting"), () => _ = dialogs.Delete(model, room), "\uE74D"));
        more.Flyout = menu;
        if (menu.Items.Count == 0) more.Visibility = Visibility.Collapsed;
    }

    private static Border Card(string heading, out StackPanel body)
    {
        body = new StackPanel { Spacing = 10 };
        body.Children.Add(new TextBlock { Text = heading, FontSize = 16, FontWeight = FontWeights.SemiBold });
        return new Border
        {
            Background = Ui.Card,
            BorderBrush = Ui.Stroke,
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(8),
            Padding = new Thickness(16),
            Child = body,
        };
    }

    private static Border Section(string heading, UIElement child)
    {
        var card = Card(heading, out var body);
        body.Children.Add(child);
        return card;
    }

    /// Colleagues asking to come in, for the hosts to let in or turn away.
    private Border Requests(RoomView room)
    {
        var card = Card(L("Asking to join"), out var body);
        foreach (var request in room.Requests)
        {
            var row = new Grid { ColumnSpacing = 8 };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var name = Ui.Label(request.Name);
            name.VerticalAlignment = VerticalAlignment.Center;
            row.Children.Add(name);
            if (request.Declined)
            {
                var declined = Ui.Label(L("Declined"), 12, Ui.Secondary);
                declined.VerticalAlignment = VerticalAlignment.Center;
                Grid.SetColumn(declined, 1);
                row.Children.Add(declined);
            }
            else
            {
                var decline = new Button { Content = L("Decline") };
                decline.Click += (_, _) => model.Engine.Answer(room.Key, request.Id, false);
                Grid.SetColumn(decline, 1);
                row.Children.Add(decline);
            }
            var admit = Ui.Filled(L("Let in"), Ui.Action, () => model.Engine.Answer(room.Key, request.Id, true));
            Grid.SetColumn(admit, 2);
            row.Children.Add(admit);
            body.Children.Add(row);
        }
        return card;
    }

    /// The link in a box, copying it and the guest link, the code, and dialling in.
    private Border Links(RoomView room)
    {
        var card = Card(L("Meeting link"), out var body);
        if (room.Link.Length > 0)
        {
            body.Children.Add(new Border
            {
                Background = Ui.Subtle,
                CornerRadius = new CornerRadius(4),
                Padding = new Thickness(10, 7, 10, 7),
                Child = new TextBlock { Text = room.Link, FontFamily = new FontFamily("Cascadia Mono, Consolas"), FontSize = 13, TextTrimming = TextTrimming.CharacterEllipsis, IsTextSelectionEnabled = true },
            });
        }
        var buttons = new StackPanel { Spacing = 8 };
        if (room.Link.Length > 0) buttons.Children.Add(Ui.TextButton("\uE8C8", L("Copy link"), () => Copied(room.Link)));
        if (room.Guests)
        {
            if (room.GuestLink is string guest) buttons.Children.Add(Ui.TextButton("\uE8FA", L("Copy guest link"), () => Copied(guest)));
            if (room.CanEdit)
            {
                var make = room.GuestLink == null ? L("Create a guest link") : L("New guest link");
                buttons.Children.Add(Ui.TextButton("\uE72C", make, () => model.Engine.NewGuestLink(room.Key)));
            }
        }
        if (room.CanEdit && room.GuestLink != null) buttons.Children.Add(Ui.TextButton("\uE715", L("Invite by email …"), () => _ = dialogs.MailGuests(model, room)));
        if (buttons.Children.Count > 0) body.Children.Add(buttons);
        var code = new Grid { ColumnSpacing = 8 };
        code.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        code.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        var codeLabel = Ui.Label(L("Code"), 14, Ui.Secondary);
        codeLabel.VerticalAlignment = VerticalAlignment.Center;
        code.Children.Add(codeLabel);
        var codeButton = new HyperlinkButton { Content = new TextBlock { Text = room.Code, FontFamily = new FontFamily("Cascadia Mono, Consolas") } };
        Ui.Tip(codeButton, L("Code"));
        codeButton.Click += (_, _) => Copied(room.Code);
        Grid.SetColumn(codeButton, 1);
        code.Children.Add(codeButton);
        body.Children.Add(code);
        if (room.CanEdit)
        {
            var phone = new ToggleSwitch { Header = L("Dial-in by phone"), IsOn = room.DialIn != null };
            phone.Toggled += (_, _) =>
            {
                if (phone.IsOn != (room.DialIn != null)) model.Engine.DialIn(room.Key, phone.IsOn, false);
            };
            body.Children.Add(phone);
            body.Children.Add(Ui.Label(L("Callers dial a number and type the PIN; they join without the waiting room."), 12, Ui.Secondary, wrap: true));
        }
        if (room.DialIn is DialInView dial)
        {
            Dial(body, dial);
            if (room.CanEdit) body.Children.Add(Ui.TextButton("\uE72C", L("New PIN"), () => model.Engine.DialIn(room.Key, true, true)));
        }
        return card;
    }

    /// What is left of the meeting's earlier calls: its recording, and who was in when.
    private Border Afterwards(RoomView room)
    {
        var card = Card(L("Earlier"), out var body);
        if (room.Recording is RecordingView recording) body.Children.Add(Recordings.Row(model, room.Key, room.Title.Length > 0 ? room.Title : room.Code, null, recording, null));
        body.Children.Add(Ui.TextButton("\uE81C", L("History"), () => _ = dialogs.History(model, room)));
        // The panel these apps have beside the call is the workspace's, in the browser.
        if (room.Addons) body.Children.Add(Ui.TextButton("\uEA86", L("Apps in this meeting"), () => Ui.Open(room.Link)));
        return card;
    }

    /// The phone numbers to dial in by, and the PIN.
    public static void Dial(StackPanel body, DialInView dial, Brush? secondary = null)
    {
        body.Children.Add(Ui.Label(L("By phone"), 13, secondary ?? Ui.Secondary));
        foreach (var number in dial.Numbers)
        {
            var digits = new string(number.Where(c => char.IsDigit(c) || c == '+').ToArray());
            var call = new HyperlinkButton { Content = number, Padding = new Thickness(0) };
            call.Click += (_, _) => Ui.Open("tel:" + digits);
            body.Children.Add(call);
        }
        body.Children.Add(new TextBlock { Text = L("%1$@ · %2$@", L("PIN"), dial.Pin), IsTextSelectionEnabled = true });
    }

    private void Copied(string text)
    {
        Ui.Copy(text);
        model.Say(L("Copied"));
    }

    /// The hosts' settings: the title, who comes in how, guests and recording.
    private Border Settings(RoomView room)
    {
        var card = Card(L("Settings"), out var body);
        if (titleOf != room.Key || titleBox.FocusState == FocusState.Unfocused) titleBox.Text = room.Title;
        titleOf = room.Key;
        // A detached card can still own the text box even when Parent is null.
        titleHost?.Children.Remove(titleBox);
        titleHost = body;
        body.Children.Add(titleBox);
        body.Children.Add(Toggle(L("Everyone in the workspace may join"), room.OpenToWorkspace, on => new RoomChange(null, on, null, null, null)));
        body.Children.Add(Toggle(L("Hosts let people in"), room.Lobby, on => new RoomChange(null, null, on, null, null)));
        body.Children.Add(Toggle(L("Guests without an account"), room.Guests, on => new RoomChange(null, null, null, on, null)));
        body.Children.Add(Toggle(L("May be recorded"), room.Recordable, on => new RoomChange(null, null, null, null, on)));
        return card;

        ToggleSwitch Toggle(string text, bool value, Func<bool, RoomChange> change)
        {
            var toggle = new ToggleSwitch { Header = text, IsOn = value };
            toggle.Toggled += (_, _) =>
            {
                if (toggle.IsOn != value) model.Engine.Update(room.Key, change(toggle.IsOn));
            };
            return toggle;
        }
    }

    /// Who belongs to the meeting, in two columns: the host, the co-hosts and the invited. The
    /// hosts change who helps them; they and the co-hosts invite and take invitations back.
    private Border People(RoomView room)
    {
        var card = Card(L("People"), out var body);
        var people = new List<(string Name, string? Role, RoomPersonView? Person)>();
        if (room.Host.Length > 0) people.Add((room.Host, L("Host"), null));
        people.AddRange(room.Cohosts.Select(c => (c.Name, (string?)L("Co-host"), (RoomPersonView?)c)));
        people.AddRange(room.Members.Select(m => (m.Name, (string?)null, (RoomPersonView?)m)));
        var grid = new Grid { ColumnSpacing = 16, RowSpacing = 10 };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        for (var i = 0; i < people.Count; i++)
        {
            if (i % 2 == 0) grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            var (name, role, person) = people[i];
            var row = new Grid { ColumnSpacing = 10 };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.Children.Add(Ui.Badge(Ui.InitialsOf(name), Ui.ColorOf(name), 32));
            var words = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            words.Children.Add(Ui.Label(name));
            if (role != null) words.Children.Add(Ui.Label(role, 12, Ui.Secondary));
            Grid.SetColumn(words, 1);
            row.Children.Add(words);
            if (room.CanEdit && person != null)
            {
                var actions = Ui.IconButton("\uE712", L("More"), () => { }, 12);
                actions.Flyout = PersonMenu(room, person, role != null);
                Grid.SetColumn(actions, 2);
                row.Children.Add(actions);
            }
            Grid.SetRow(row, i / 2);
            Grid.SetColumn(row, i % 2);
            grid.Children.Add(row);
        }
        body.Children.Add(grid);
        if (room.CanEdit) body.Children.Add(Ui.TextButton("\uE8FA", L("Invite colleagues …"), () => _ = dialogs.Invite(model, room)));
        if (room.OpenToWorkspace) body.Children.Add(Ui.Label(L("Everyone in %@ may join", room.WorkspaceName), 12, Ui.Secondary, wrap: true));
        return card;
    }

    private MenuFlyout PersonMenu(RoomView room, RoomPersonView person, bool cohost)
    {
        var menu = new MenuFlyout();
        if (cohost)
        {
            menu.Items.Add(Ui.Item(L("Remove as co-host"), () => model.Engine.SetCohost(room.Key, person.Id, false)));
            return menu;
        }
        if (room.Role != Role.Member) menu.Items.Add(Ui.Item(L("Make co-host"), () => model.Engine.SetCohost(room.Key, person.Id, true)));
        menu.Items.Add(Ui.Item(L("Remove invitation"), () => model.Engine.Uninvite(room.Key, person.Id)));
        return menu;
    }
}
