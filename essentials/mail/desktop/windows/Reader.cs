using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using uniffi.openmail_engine;

namespace MailApp;

/// The open mail on white paper: a command bar that answers, files away and moves it; the
/// subject, who wrote it to whom and when, the rest of its conversation, an invitation to
/// answer, the bookings it confirms, the text and the attachments.
internal sealed class Reader
{
    private readonly Model model;
    private readonly Button reply = Ui.Command("\uE8CA", L("Reply"));
    private readonly Button replyAll = Ui.Command("\uE8C2", L("Reply all"));
    private readonly Button forward = Ui.Command("\uE89C", L("Forward"));
    private readonly Button archive = Ui.Command(FolderRole.Archive.Glyph(), L("Archive"));
    private readonly Button trash = Ui.Command("\uE74D", L("Trash"));
    private readonly Button move = Ui.Command("\uE8B7", L("Move"));
    private readonly Button more = Ui.IconButton("\uE712", L("More"), () => { });
    private readonly MenuFlyout moveMenu = new();
    private readonly MenuFlyout moreMenu = new();
    private readonly ScrollViewer scroll = new() { HorizontalScrollMode = ScrollMode.Disabled };
    private readonly StackPanel page = new() { Spacing = 14, Padding = new Thickness(32, 20, 32, 32), MaxWidth = 860, HorizontalAlignment = HorizontalAlignment.Left };
    private readonly TextBlock subject = new() { FontSize = 24, FontWeight = FontWeights.SemiBold, TextWrapping = TextWrapping.WrapWholeWords, IsTextSelectionEnabled = true };
    private readonly Border header = new();
    private readonly Border earlier = new();
    private readonly Border invitation = new();
    private readonly Border bookings = new();
    private readonly Border ask = new();
    private readonly Border state = new();
    private readonly MailBody body;
    private readonly Border attachments = new();
    private readonly Border later = new();
    private readonly Grid placeholder = new();
    private readonly Bookings bookingCard;
    private MessageRef? shown;
    private string? shownFiles;
    private bool details;
    private bool unfolded;

    public Grid View { get; } = new();

    public Reader(Model model)
    {
        this.model = model;
        body = new MailBody(model, delta => scroll.ChangeView(null, Math.Max(0, scroll.VerticalOffset - delta), null, true));
        bookingCard = new Bookings(model);
        View.RowDefinitions.Add(new RowDefinition { Height = new GridLength(56) });
        View.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var bar = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 2, Padding = new Thickness(16, 0, 16, 0), VerticalAlignment = VerticalAlignment.Center };
        reply.Click += (_, _) => model.Act(MailAction.Reply);
        replyAll.Click += (_, _) => model.Act(MailAction.ReplyAll);
        forward.Click += (_, _) => model.Act(MailAction.Forward);
        archive.Click += (_, _) => model.Act(MailAction.Archive);
        trash.Click += (_, _) => model.Act(MailAction.Trash);
        move.Flyout = moveMenu;
        moveMenu.Opening += (_, _) => MoveMenu();
        more.Flyout = moreMenu;
        moreMenu.Opening += (_, _) => MoreMenu();
        foreach (var b in new[] { reply, replyAll, forward }) bar.Children.Add(b);
        bar.Children.Add(Separator());
        foreach (var b in new[] { archive, trash, move }) bar.Children.Add(b);
        bar.Children.Add(Separator());
        bar.Children.Add(more);
        var barHolder = new Border { Child = bar, BorderBrush = Ui.Hairline, BorderThickness = new Thickness(0, 0, 0, 1) };
        View.Children.Add(barHolder);

        page.Children.Add(subject);
        page.Children.Add(header);
        page.Children.Add(earlier);
        page.Children.Add(invitation);
        page.Children.Add(bookings);
        page.Children.Add(ask);
        page.Children.Add(new Border { Height = 1, Background = Ui.Hairline });
        page.Children.Add(state);
        page.Children.Add(body.View);
        page.Children.Add(attachments);
        page.Children.Add(later);
        scroll.Content = page;
        Grid.SetRow(scroll, 1);
        View.Children.Add(scroll);
        Grid.SetRow(placeholder, 1);
        View.Children.Add(placeholder);
        scroll.SizeChanged += (_, e) => page.Width = Math.Min(860, Math.Max(0, e.NewSize.Width));
    }

    private static Border Separator() => new() { Width = 1, Height = 20, Margin = new Thickness(6, 0, 6, 0), Background = Ui.Hairline, VerticalAlignment = VerticalAlignment.Center };

    public void Restyle()
    {
        View.Background = Ui.Paper;
        shownFiles = null;
        body.Restyle();
        Render();
    }

    public void Render()
    {
        View.Background = Ui.Paper;
        Commands();
        var picked = model.Picked.Count;
        var message = model.OpenMessage;
        placeholder.Children.Clear();
        if (picked > 1 || message == null)
        {
            scroll.Visibility = Visibility.Collapsed;
            placeholder.Visibility = Visibility.Visible;
            if (picked <= 1 && model.Selected != null)
            {
                placeholder.Children.Add(new ProgressRing { IsActive = true, Width = 28, Height = 28 });
            }
            else
            {
                var note = new StackPanel { Spacing = 10, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
                note.Children.Add(Ui.Icon(picked > 1 ? "\uE8B3" : "\uE715", 40, Ui.Tertiary));
                note.Children.Add(new TextBlock { Text = picked > 1 ? L("%@ selected", N(picked)) : L("No mail selected"), FontSize = 16, Foreground = Ui.Secondary, HorizontalAlignment = HorizontalAlignment.Center });
                placeholder.Children.Add(note);
            }
            return;
        }
        scroll.Visibility = Visibility.Visible;
        placeholder.Visibility = Visibility.Collapsed;
        if (message.Reference != shown)
        {
            shown = message.Reference;
            details = false;
            unfolded = false;
            scroll.ChangeView(null, 0, null, true);
        }
        subject.Text = message.Subject.Length > 0 ? message.Subject : L("(no subject)");
        header.Child = Header(message);
        var index = Array.FindIndex(message.Thread, t => t.Current);
        earlier.Child = Thread(index < 0 ? message.Thread.Where(t => !t.Current).ToArray() : message.Thread.Take(index).ToArray(), true);
        later.Child = index < 0 ? null : Thread(message.Thread.Skip(index + 1).ToArray(), false);
        invitation.Child = message.Invitation is InvitationView i ? Invitation(i) : null;
        bookings.Child = message.Bookings is BookingsView b ? bookingCard.Card(b) : null;
        ask.Child = message.AskAiBookings ? AskAi(message.Reference.Workspace) : null;
        // The tiles stay while they are the same, so a tile's open menu keeps its place.
        var files = message.Reference + "|" + string.Join("|", message.Attachments.Select(a => a.Index + ":" + a.Name));
        if (files != shownFiles)
        {
            shownFiles = files;
            attachments.Child = message.Attachments.Length > 0 ? Attachments(message.Attachments) : null;
        }
        if (message.Loading && message.Text.Length == 0 && message.Html == null)
        {
            state.Child = new ProgressRing { IsActive = true, Width = 24, Height = 24, HorizontalAlignment = HorizontalAlignment.Center };
            body.View.Visibility = Visibility.Collapsed;
        }
        else if (message.Error is string error)
        {
            state.Child = Ui.Label(error, 14, Ui.Secondary, wrap: true);
            body.View.Visibility = Visibility.Collapsed;
        }
        else
        {
            state.Child = null;
            body.View.Visibility = Visibility.Visible;
            body.Show(message.Html, message.Text, message.Reference);
        }
    }

    /// The command bar acts on the picked conversations or the open mail; menus fill as they open.
    private void Commands()
    {
        // Answering needs the whole mail (its Reply-To, copies and files), not the list's summary.
        var whole = model.OpenMessage is { Loading: false, Error: null };
        var some = model.Targets().Length > 0;
        reply.IsEnabled = replyAll.IsEnabled = forward.IsEnabled = whole;
        archive.Visibility = model.Listing.Role == FolderRole.Archive ? Visibility.Collapsed : Visibility.Visible;
        archive.IsEnabled = trash.IsEnabled = some;
        Ui.Retitle(trash, "\uE74D", Texts.TrashLabel(model.Listing.Role));
        move.IsEnabled = model.FoldersFor(model.Targets()).Length > 0;
        more.IsEnabled = some;
    }

    private void MoveMenu()
    {
        moveMenu.Items.Clear();
        var targets = model.Targets();
        foreach (var folder in model.FoldersFor(targets))
        {
            moveMenu.Items.Add(Ui.Item(folder.Name, () => model.Engine.MoveTo(targets, folder.Id), folder.Role.Glyph()));
        }
    }

    /// Starring, spam, reading it as unread, stepping through the list, links, Drive and the
    /// original: what the command bar keeps behind one button.
    private void MoreMenu()
    {
        moreMenu.Items.Clear();
        var flagged = model.Flagged();
        moreMenu.Items.Add(Ui.Item(flagged ? L("Remove star") : L("Star"), () => model.Act(MailAction.Flag), flagged ? "\uE735" : "\uE734"));
        moreMenu.Items.Add(Ui.Item(L("Mark as unread"), () => model.Act(MailAction.Unread), "\uE715"));
        var junk = model.Junk();
        moreMenu.Items.Add(Ui.Item(junk ? L("Not spam") : L("Report spam"), () => model.Act(MailAction.Spam), junk ? FolderRole.Inbox.Glyph() : FolderRole.Junk.Glyph()));
        if (model.OpenMessage is not MessageView message) return;
        moreMenu.Items.Add(new MenuFlyoutSeparator());
        var position = model.Position;
        var newer = Ui.Item(L("Newer"), () => model.Step(-1), "\uE70E");
        newer.IsEnabled = position is { } at && at.Index > 0;
        moreMenu.Items.Add(newer);
        var older = Ui.Item(L("Older"), () => model.Step(1), "\uE70D");
        older.IsEnabled = position is { } p && p.Index + 1 < p.Count;
        moreMenu.Items.Add(older);
        moreMenu.Items.Add(new MenuFlyoutSeparator());
        if (message.Link is string link)
        {
            moreMenu.Items.Add(Ui.Item(L("Copy link to mail"), () =>
            {
                Ui.Copy(link);
                model.Say(L("Link copied"));
            }, "\uE71B"));
        }
        if (message.From.FirstOrDefault() is PersonView sender)
        {
            moreMenu.Items.Add(Ui.Item(L("Copy address"), () =>
            {
                Ui.Copy(sender.Address);
                model.Say(L("Address copied"));
            }, "\uE8C8"));
        }
        var drive = new MenuFlyoutSubItem { Text = L("Save to Drive"), Icon = Ui.Icon("\uE753") };
        drive.Items.Add(Ui.Item(L("Original message"), () => model.SaveToDrive(new DriveItem.Original()), "\uE715"));
        foreach (var a in message.Attachments)
        {
            drive.Items.Add(Ui.Item(a.Name, () => model.SaveToDrive(new DriveItem.Attachment(a.Index)), "\uE7C3"));
        }
        moreMenu.Items.Add(drive);
        moreMenu.Items.Add(new MenuFlyoutSeparator());
        moreMenu.Items.Add(Ui.Item(L("Show original"), () => model.Engine.ShowOriginal(), "\uE943"));
    }

    /// The sender's initials, name and address, when it came, to whom, and which account it lies in.
    private UIElement Header(MessageView message)
    {
        var sender = message.From.FirstOrDefault();
        var grid = new Grid { ColumnSpacing = 12 };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.Children.Add(Ui.Initials(sender?.Label() ?? "", sender?.Address ?? "", 40));

        var lines = new StackPanel { Spacing = 2 };
        var from = new TextBlock
        {
            Text = string.Join(", ", message.From.Select(p => p.Label())),
            FontSize = 14,
            FontWeight = FontWeights.SemiBold,
            IsTextSelectionEnabled = true,
            TextWrapping = TextWrapping.WrapWholeWords,
        };
        ToolTipService.SetToolTip(from, string.Join(", ", message.From.Select(p => p.Address)));
        lines.Children.Add(from);
        var to = new HyperlinkButton
        {
            Padding = new Thickness(0),
            Foreground = Ui.Secondary,
            Content = new TextBlock
            {
                Text = L("To: %@", string.Join(", ", message.To.Select(p => p.Label()))),
                FontSize = 12,
                TextTrimming = TextTrimming.CharacterEllipsis,
                TextWrapping = details ? TextWrapping.WrapWholeWords : TextWrapping.NoWrap,
            },
        };
        to.Click += (_, _) =>
        {
            details = !details;
            header.Child = Header(message);
        };
        lines.Children.Add(to);
        if (message.Cc.Length > 0 && details) lines.Children.Add(Ui.Label(L("Cc: %@", string.Join(", ", message.Cc.Select(p => p.Label()))), 12, Ui.Secondary, wrap: true));
        else if (message.Cc.Length > 0) lines.Children.Add(Ui.Label(L("Cc: %@", string.Join(", ", message.Cc.Select(p => p.Label()))), 12, Ui.Secondary));
        if (details)
        {
            foreach (var p in message.From) lines.Children.Add(new TextBlock { Text = p.Address, FontSize = 12, Foreground = Ui.Secondary, IsTextSelectionEnabled = true });
        }
        if (model.Origin(message.Reference, message.Origin) is MailOrigin origin) lines.Children.Add(MessageList.OriginLine(origin));
        Grid.SetColumn(lines, 1);
        grid.Children.Add(lines);
        var date = Ui.Label(Texts.FullDate(message.Date), 12, Ui.Secondary);
        Grid.SetColumn(date, 2);
        grid.Children.Add(date);
        return grid;
    }

    /// The other mail of the conversation, each a line that opens it. Above the open mail, the
    /// older ones fold into one line when there are many, as the web reader folds them.
    private UIElement? Thread(ThreadItemView[] items, bool folds)
    {
        if (items.Length == 0) return null;
        var stack = new StackPanel { Spacing = 6 };
        if (folds && items.Length > 2 && !unfolded)
        {
            stack.Children.Add(ThreadLine(items[0]));
            var open = new HyperlinkButton
            {
                Content = items.Length == 3 ? L("1 older message") : L("%@ older messages", N(items.Length - 2)),
                HorizontalAlignment = HorizontalAlignment.Center,
            };
            open.Click += (_, _) =>
            {
                unfolded = true;
                Render();
            };
            stack.Children.Add(open);
            stack.Children.Add(ThreadLine(items[^1]));
        }
        else
        {
            foreach (var item in items) stack.Children.Add(ThreadLine(item));
        }
        return stack;
    }

    private Button ThreadLine(ThreadItemView item)
    {
        var grid = new Grid { ColumnSpacing = 8 };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(8) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        if (!item.Seen)
        {
            grid.Children.Add(new Border { Width = 8, Height = 8, CornerRadius = new CornerRadius(4), Background = Ui.Accent, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, 6, 0, 0) });
        }
        var lines = new StackPanel { Spacing = 2 };
        var top = new Grid { ColumnSpacing = 6 };
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        top.Children.Add(Ui.Label(item.From.FirstOrDefault()?.Label() ?? L("(no sender)"), 13, Ui.Primary, bold: !item.Seen));
        var marks = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        if (item.Attachments) marks.Children.Add(Ui.Icon("\uE723", 11, Ui.Secondary));
        if (item.Flagged) marks.Children.Add(Ui.Icon("\uE735", 11, Ui.Caution));
        marks.Children.Add(Ui.Label(Texts.ShortDate(item.Date), 12, Ui.Secondary));
        Grid.SetColumn(marks, 1);
        top.Children.Add(marks);
        lines.Children.Add(top);
        lines.Children.Add(Ui.Label(item.Preview, 12, Ui.Secondary));
        Grid.SetColumn(lines, 1);
        grid.Children.Add(lines);
        var b = new Button
        {
            Content = grid,
            HorizontalAlignment = HorizontalAlignment.Stretch,
            HorizontalContentAlignment = HorizontalAlignment.Stretch,
            Padding = new Thickness(12, 8, 12, 8),
            Background = Ui.Card,
            BorderBrush = Ui.Stroke,
        };
        b.Click += (_, _) => model.Selected = item.Reference;
        return b;
    }

    /// An invitation in the mail, answered right here: its day on a tile, what and when.
    private Border Invitation(InvitationView i)
    {
        var grid = new Grid { ColumnSpacing = 14 };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        if (i.Start is long start)
        {
            var day = Texts.Local(start);
            var tile = new StackPanel { Width = 52, Padding = new Thickness(0, 6, 0, 6), VerticalAlignment = VerticalAlignment.Top };
            tile.Children.Add(new TextBlock { Text = day.ToString("MMM", Culture).ToUpper(Culture), FontSize = 11, FontWeight = FontWeights.SemiBold, Foreground = Ui.AccentText, HorizontalAlignment = HorizontalAlignment.Center });
            tile.Children.Add(new TextBlock { Text = day.Day.ToString(Culture), FontSize = 22, FontWeight = FontWeights.SemiBold, HorizontalAlignment = HorizontalAlignment.Center });
            grid.Children.Add(new Border { Child = tile, CornerRadius = new CornerRadius(6), Background = Ui.Paper, BorderBrush = Ui.Stroke, BorderThickness = new Thickness(1), VerticalAlignment = VerticalAlignment.Top });
        }
        var lines = new StackPanel { Spacing = 4 };
        lines.Children.Add(Ui.Label(i.Summary, 15, Ui.Primary, bold: true, wrap: true));
        if (i.Start is long from) lines.Children.Add(Ui.Label(When(i, from), 13, Ui.Primary, wrap: true));
        if (i.Location.Length > 0) lines.Children.Add(Ui.Label(i.Location, 13, Ui.Secondary, wrap: true));
        if (i.Cancelled)
        {
            lines.Children.Add(Ui.Label(L("This event was cancelled."), 13, Ui.Critical, wrap: true));
        }
        else if (i.Answerable)
        {
            var answers = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Margin = new Thickness(0, 6, 0, 0) };
            var chosen = i.Response is "ACCEPTED" or "TENTATIVE" or "DECLINED" ? i.Response : "ACCEPTED";
            foreach (var value in new[] { "ACCEPTED", "TENTATIVE", "DECLINED" })
            {
                var b = value == chosen ? Ui.Accented(Texts.Answer(value)) : new Button { Content = Texts.Answer(value) };
                b.Click += (_, _) => model.Engine.Respond(value);
                answers.Children.Add(b);
            }
            lines.Children.Add(answers);
        }
        Grid.SetColumn(lines, 1);
        grid.Children.Add(lines);
        return Ui.CardOf(grid);
    }

    private static string When(InvitationView i, long start)
    {
        var from = Texts.Local(start);
        if (i.AllDay) return from.ToString("D", Culture);
        if (i.End is not long endSeconds) return from.ToString("D", Culture) + " " + from.ToString("t", Culture);
        var end = Texts.Local(Math.Max(start, endSeconds));
        return end.Date == from.Date
            ? from.ToString("D", Culture) + " " + from.ToString("t", Culture) + " – " + end.ToString("t", Culture)
            : from.ToString("g", Culture) + " – " + end.ToString("g", Culture);
    }

    /// Asks once whether AI may read the mail the person opens in this workspace for bookings;
    /// either answer is kept in their settings, where they change it later.
    private Border AskAi(string workspace)
    {
        var stack = new StackPanel { Spacing = 10 };
        stack.Children.Add(Ui.Label(L("Recognise bookings with AI?"), 15, Ui.Primary, bold: true));
        stack.Children.Add(Ui.Label(L("Mail can find flights, trains, hotels and other bookings in your mail and put them in your calendar. For this, the subject, sender and text of each mail you open are sent to Anthropic’s Claude AI through OpenRouter. You can change this in Settings at any time."), 13, Ui.Primary, wrap: true));
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10 };
        var on = Ui.Accented(L("Turn on"));
        on.Click += (_, _) => model.Engine.SetAiBookings(workspace, true);
        buttons.Children.Add(on);
        var off = new Button { Content = L("Not now") };
        off.Click += (_, _) => model.Engine.SetAiBookings(workspace, false);
        buttons.Children.Add(off);
        stack.Children.Add(buttons);
        return Ui.CardOf(stack);
    }

    /// The attachments as 220 px tiles that open in their program; a right click saves one to Drive.
    private UIElement Attachments(AttachmentView[] files)
    {
        var tiles = new VariableSizedWrapGrid { Orientation = Orientation.Horizontal, ItemWidth = 228, ItemHeight = 60 };
        foreach (var a in files)
        {
            var grid = new Grid { ColumnSpacing = 10 };
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            grid.Children.Add(Ui.Icon("\uE7C3", 20, Ui.AccentText));
            var lines = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            lines.Children.Add(Ui.Label(a.Name, 13));
            lines.Children.Add(Ui.Label(Texts.Size(a.Size), 11, Ui.Secondary));
            Grid.SetColumn(lines, 1);
            grid.Children.Add(lines);
            var tile = new Button
            {
                Content = grid,
                Width = 220,
                Height = 52,
                HorizontalContentAlignment = HorizontalAlignment.Stretch,
                Padding = new Thickness(10, 6, 10, 6),
                Background = Ui.Card,
                BorderBrush = Ui.Stroke,
            };
            Ui.Tip(tile, a.Name);
            var index = a.Index;
            tile.Click += (_, _) => model.Engine.OpenAttachment(index);
            var menu = new MenuFlyout();
            menu.Items.Add(Ui.Item(L("Save to Drive"), () => model.SaveToDrive(new DriveItem.Attachment(index)), "\uE753"));
            tile.ContextFlyout = menu;
            tiles.Children.Add(tile);
        }
        return tiles;
    }
}
