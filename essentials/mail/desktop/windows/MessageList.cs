using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using Microsoft.UI.Xaml.Media;
using uniffi.openmail_engine;
using XamlList = Microsoft.UI.Xaml.Controls.ListView;

namespace MailApp;

/// The mail of the place in the sidebar on a slightly grey layer, newest first, one row per
/// conversation under the day it came, each saying in the joined lists which account and
/// workspace it is from. Ctrl and Shift with a click pick several, as does Select; every command
/// acts on all of them. A right click offers what the toolbar does; a swipe on a touch screen
/// marks a row read or files it away.
internal sealed class MessageList
{
    private const string RowKey = "row:";
    private const string DayKey = "day:";

    private readonly Model model;
    private readonly XamlList list = new()
    {
        SelectionMode = ListViewSelectionMode.Extended,
        Padding = new Thickness(6, 0, 6, 8),
    };
    private readonly TextBlock title = new() { FontSize = 20, FontWeight = FontWeights.SemiBold, TextTrimming = TextTrimming.CharacterEllipsis };
    private readonly TextBlock subtitle = new() { FontSize = 12, TextTrimming = TextTrimming.CharacterEllipsis };
    private readonly Button select;
    private readonly Button filter;
    private readonly MenuFlyout filters = new();
    private readonly MenuFlyout rowMenu = new();
    private readonly Grid empty = new() { Visibility = Visibility.Collapsed };
    private readonly ProgressRing more = new() { IsActive = true, Width = 18, Height = 18, Margin = new Thickness(0, 10, 0, 10), HorizontalAlignment = HorizontalAlignment.Center };
    private readonly Dictionary<string, ListViewItem> items = [];
    private ScrollViewer? scroller;
    private bool syncing;
    private bool menuOpen;
    private bool pending;
    /// Every row is drawn again once the menu closes.
    private bool redraw;
    private bool askedMore;

    public Grid View { get; } = new() { Width = 380 };

    public MessageList(Model model)
    {
        this.model = model;
        View.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        View.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var head = new Grid { Padding = new Thickness(18, 14, 10, 8), ColumnSpacing = 2 };
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var titles = new StackPanel { Spacing = 0, VerticalAlignment = VerticalAlignment.Center };
        titles.Children.Add(title);
        subtitle.Foreground = Ui.Secondary;
        titles.Children.Add(subtitle);
        head.Children.Add(titles);
        select = Ui.Command("\uE762", L("Select"));
        select.Click += (_, _) =>
        {
            list.SelectionMode = list.SelectionMode == ListViewSelectionMode.Multiple ? ListViewSelectionMode.Extended : ListViewSelectionMode.Multiple;
            Header();
        };
        Grid.SetColumn(select, 1);
        head.Children.Add(select);
        filter = Ui.Command("\uE71C", L("Filter"));
        filter.Flyout = filters;
        filters.Opening += (_, _) => Filters();
        Grid.SetColumn(filter, 2);
        head.Children.Add(filter);
        View.Children.Add(head);

        var body = new Grid();
        Grid.SetRow(body, 1);
        body.Children.Add(list);
        body.Children.Add(empty);
        View.Children.Add(body);

        list.SelectionChanged += (_, _) => Picked();
        list.Loaded += (_, _) =>
        {
            if (scroller != null || Find<ScrollViewer>(list) is not ScrollViewer found) return;
            scroller = found;
            scroller.ViewChanged += (_, _) => MaybeMore();
            MaybeMore();
        };
        rowMenu.Opening += (_, _) =>
        {
            menuOpen = true;
            RowMenu();
        };
        rowMenu.Closed += (_, _) =>
        {
            menuOpen = false;
            if (!pending) return;
            pending = false;
            if (redraw) Restyle();
            else Render();
        };
    }

    /// The list from the model; while a row's menu is open the rows wait, so its row stays.
    public void Render()
    {
        if (menuOpen)
        {
            pending = true;
            return;
        }
        askedMore = false;
        Header();
        Sync();
        Empty();
        list.Footer = model.Listing.Loading && model.Listing.Items.Length > 0 ? more : null;
        list.DispatcherQueue.TryEnqueue(MaybeMore);
    }

    /// The theme changed: every row is drawn again in its colours.
    public void Restyle()
    {
        if (menuOpen)
        {
            pending = true;
            redraw = true;
            return;
        }
        redraw = false;
        syncing = true;
        list.Items.Clear();
        items.Clear();
        syncing = false;
        Render();
    }

    /// The list's title, what is picked or unread under it, and the state of Select and Filter.
    public void Header()
    {
        var listing = model.Listing;
        title.Text = listing.Title;
        var unread = listing.Items.Count(r => !r.Seen);
        subtitle.Text = model.Picked.Count > 1 ? L("%@ selected", N(model.Picked.Count))
            : model.Engine.Unsent() > 0 ? L("Waiting to send")
            : unread > 0 ? L("%@ unread", N(unread))
            : "";
        subtitle.Visibility = subtitle.Text.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
        var choosing = list.SelectionMode == ListViewSelectionMode.Multiple;
        Ui.Retitle(select, choosing ? "\uE73E" : "\uE762", choosing ? L("Done") : L("Select"));
        var f = listing.Filters;
        Ui.Retitle(filter, f.Unread || f.Flagged || f.Attachments ? "\uE71C" : "\uE71C", L("Filter"));
        filter.Foreground = f.Unread || f.Flagged || f.Attachments ? Ui.AccentText : Ui.Primary;
    }

    private void Filters()
    {
        filters.Items.Clear();
        var f = model.Listing.Filters;
        void Add(string text, string glyph, bool on, Func<bool, ListFilters> next)
        {
            var item = new ToggleMenuFlyoutItem { Text = text, IsChecked = on, Icon = Ui.Icon(glyph) };
            item.Click += (_, _) => model.Engine.SetFilters(next(item.IsChecked));
            filters.Items.Add(item);
        }
        Add(L("Unread"), "\uE715", f.Unread, on => f with { Unread = on });
        Add(L("Starred"), "\uE734", f.Flagged, on => f with { Flagged = on });
        Add(L("Has attachment"), "\uE723", f.Attachments, on => f with { Attachments = on });
    }

    // Rows

    /// The rows the list should hold, in order: a day's heading before its first row.
    private List<(string Key, MailRow? Row, string? Day)> Wanted()
    {
        var wanted = new List<(string, MailRow?, string?)>();
        string? day = null;
        var seen = new Dictionary<string, int>();
        foreach (var row in model.Listing.Items)
        {
            var heading = Texts.DayHeading(row.Date);
            if (heading != day)
            {
                day = heading;
                // A search can come back to a day it already showed.
                var times = seen[heading] = seen.GetValueOrDefault(heading) + 1;
                wanted.Add((DayKey + heading + "#" + times.ToString(System.Globalization.CultureInfo.InvariantCulture), null, heading));
            }
            wanted.Add((RowKey + row.Id, row, null));
        }
        return wanted;
    }

    /// Brings the list's rows in line with the model's in place, so the scroll position and the
    /// picked rows stay.
    private void Sync()
    {
        syncing = true;
        var wanted = Wanted();
        var keys = wanted.Select(w => w.Key).ToHashSet();
        foreach (var gone in items.Keys.Where(k => !keys.Contains(k)).ToList())
        {
            list.Items.Remove(items[gone]);
            items.Remove(gone);
        }
        for (var i = 0; i < wanted.Count; i++)
        {
            var (key, row, day) = wanted[i];
            if (!items.TryGetValue(key, out var item))
            {
                item = row != null ? RowItem() : DayItem(day ?? "");
                items[key] = item;
                list.Items.Insert(Math.Min(i, list.Items.Count), item);
            }
            else if (i >= list.Items.Count || !ReferenceEquals(list.Items[i], item))
            {
                list.Items.Remove(item);
                list.Items.Insert(Math.Min(i, list.Items.Count), item);
            }
            if (row != null) Fill(item, row);
        }
        while (list.Items.Count > wanted.Count) list.Items.RemoveAt(list.Items.Count - 1);
        Select();
        syncing = false;
    }

    /// Picks in the list what the model has picked.
    public void Select()
    {
        var was = syncing;
        syncing = true;
        foreach (var (key, item) in items)
        {
            var pickedNow = key.StartsWith(RowKey, StringComparison.Ordinal) && model.Picked.Contains(key[RowKey.Length..]);
            var selected = list.SelectedItems.Contains(item);
            if (pickedNow && !selected) list.SelectedItems.Add(item);
            else if (!pickedNow && selected) list.SelectedItems.Remove(item);
        }
        syncing = was;
        Header();
    }

    private void Picked()
    {
        if (syncing) return;
        var days = list.SelectedItems.OfType<ListViewItem>().Where(i => i.Tag is not MailRow).ToList();
        if (days.Count > 0)
        {
            syncing = true;
            foreach (var day in days) list.SelectedItems.Remove(day);
            syncing = false;
        }
        model.Pick(list.SelectedItems.OfType<ListViewItem>().Select(i => i.Tag).OfType<MailRow>().Select(r => r.Id));
        Header();
    }

    private ListViewItem DayItem(string day) => new()
    {
        Content = Ui.Label(day, 12, Ui.Secondary, bold: true),
        Padding = new Thickness(12, 14, 12, 4),
        MinHeight = 0,
        IsHitTestVisible = false,
        IsTabStop = false,
    };

    private ListViewItem RowItem()
    {
        var item = new ListViewItem
        {
            Padding = new Thickness(0),
            Margin = new Thickness(0, 1, 0, 1),
            HorizontalContentAlignment = HorizontalAlignment.Stretch,
            CornerRadius = new CornerRadius(6),
        };
        item.Resources["ListViewItemBackgroundSelected"] = Ui.Picked;
        item.Resources["ListViewItemBackgroundSelectedPointerOver"] = Ui.PickedHover;
        item.Resources["ListViewItemBackgroundSelectedPressed"] = Ui.PickedHover;
        item.Resources["ListViewItemSelectionIndicatorVisualEnabled"] = false;
        item.Resources["ListViewItemCornerRadius"] = new CornerRadius(6);
        item.ContextFlyout = rowMenu;
        return item;
    }

    /// A conversation: the accent pill while unread, the sender's initials, who and when, the
    /// subject (in the accent while unread) and a line of its text.
    private void Fill(ListViewItem item, MailRow row)
    {
        item.Tag = row;
        var unread = !row.Seen;
        var compact = model.Settings.Density == Density.Compact;
        var grid = new Grid { ColumnSpacing = 10, Padding = new Thickness(0, compact ? 6 : 9, 12, compact ? 6 : 9) };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(3) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        if (unread)
        {
            var pill = Ui.Pill(compact ? 20 : 32);
            pill.VerticalAlignment = VerticalAlignment.Top;
            pill.Margin = new Thickness(0, 4, 0, 0);
            grid.Children.Add(pill);
        }
        var who = row.Correspondent.Length > 0 ? row.Correspondent : L("(no sender)");
        var badge = Ui.Initials(who, row.Correspondent, compact ? 28 : 32);
        Grid.SetColumn(badge, 1);
        grid.Children.Add(badge);

        var text = new StackPanel { Spacing = 1 };
        Grid.SetColumn(text, 2);
        grid.Children.Add(text);

        var top = new Grid { ColumnSpacing = 6 };
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var names = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        if (row.Draft) names.Children.Add(Ui.Label(L("Draft"), 14, Ui.Critical, bold: true));
        var sender = Ui.Label(who, 14, Ui.Primary, bold: unread);
        sender.MaxWidth = 210;
        names.Children.Add(sender);
        if (row.Members.Length > 1)
        {
            var count = new Border
            {
                Padding = new Thickness(5, 0, 5, 1),
                CornerRadius = new CornerRadius(8),
                Background = Ui.Subtle,
                VerticalAlignment = VerticalAlignment.Center,
                Child = Ui.Label(N(row.Members.Length), 11, Ui.Secondary),
            };
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(count, L("%@ messages", N(row.Members.Length)));
            names.Children.Add(count);
        }
        top.Children.Add(names);
        var marks = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6, VerticalAlignment = VerticalAlignment.Center };
        if (row.Attachments) marks.Children.Add(Ui.Icon("\uE723", 11, Ui.Secondary));
        if (row.Flagged) marks.Children.Add(Ui.Icon("\uE735", 11, Ui.Caution));
        var when = Ui.Label(Texts.ShortDate(row.Date), 12, unread ? Ui.Primary : Ui.Secondary, bold: unread);
        marks.Children.Add(when);
        Grid.SetColumn(marks, 2);
        top.Children.Add(marks);
        text.Children.Add(top);

        var subject = Ui.Label(row.Subject.Length > 0 ? row.Subject : L("(no subject)"), 13, unread ? Ui.AccentText : Ui.Primary, bold: unread);
        text.Children.Add(subject);
        if (!compact && row.Preview.Length > 0) text.Children.Add(Ui.Label(row.Preview, 13, Ui.Secondary));
        if (model.Listing.Role == null && model.Origin(row) is MailOrigin origin) text.Children.Add(OriginLine(origin));

        // Keep the pointer interaction attached to the same control across list refreshes.
        if (item.Content is not SwipeControl swipe)
        {
            swipe = new SwipeControl();
            item.Content = swipe;
        }
        swipe.Content = grid;
        Swipe(swipe, row);
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(item, who + ", " + subject.Text);
    }

    /// On a touch screen: right to mark read or unread, left to archive or delete.
    private void Swipe(SwipeControl swipe, MailRow row)
    {
        var read = new SwipeItem
        {
            Text = row.Seen ? L("Unread") : L("Read"),
            IconSource = new FontIconSource { Glyph = row.Seen ? "\uE715" : "\uE8C3" },
            Background = Ui.Accent,
            Foreground = Ui.OnAccent,
            BehaviorOnInvoked = SwipeBehaviorOnInvoked.Close,
        };
        read.Invoked += (_, _) => model.Engine.SetSeen(row.Members, !row.Seen);
        swipe.LeftItems = new SwipeItems { Mode = SwipeMode.Execute };
        swipe.LeftItems.Add(read);
        var right = new SwipeItems { Mode = SwipeMode.Reveal };
        if (model.Listing.Role != FolderRole.Archive && !row.Draft)
        {
            var archive = new SwipeItem
            {
                Text = L("Archive"),
                IconSource = new FontIconSource { Glyph = FolderRole.Archive.Glyph() },
                Background = Ui.Of(0x8E44AD),
                Foreground = Ui.OnAccent,
                BehaviorOnInvoked = SwipeBehaviorOnInvoked.Close,
            };
            archive.Invoked += (_, _) => model.Engine.Archive(row.Members);
            right.Add(archive);
        }
        var trash = new SwipeItem
        {
            Text = Texts.TrashLabel(model.Listing.Role),
            IconSource = new FontIconSource { Glyph = "\uE74D" },
            Background = Ui.Critical,
            Foreground = Ui.OnAccent,
            BehaviorOnInvoked = SwipeBehaviorOnInvoked.Close,
        };
        trash.Invoked += (_, _) => model.Engine.Trash(row.Members);
        right.Add(trash);
        swipe.RightItems = right;
    }

    /// Where a mail lies: its workspace with that one's colour, then its account.
    public static StackPanel OriginLine(MailOrigin origin)
    {
        var line = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6, Margin = new Thickness(0, 2, 0, 0) };
        if (origin.Workspace is string workspace)
        {
            var chip = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 4 };
            chip.Children.Add(new Border { Width = 7, Height = 7, CornerRadius = new CornerRadius(3.5), Background = Ui.Of(origin.Tint), VerticalAlignment = VerticalAlignment.Center });
            chip.Children.Add(Ui.Label(workspace, 11, Ui.Secondary, bold: true));
            line.Children.Add(new Border { Child = chip, Padding = new Thickness(6, 1, 6, 1), CornerRadius = new CornerRadius(8), Background = Ui.Subtle });
        }
        var account = Ui.Label(origin.Text, 11, Ui.Secondary);
        account.VerticalAlignment = VerticalAlignment.Center;
        line.Children.Add(account);
        return line;
    }

    /// What a right click offers: on the picked rows when the row is one of them, else on it alone.
    private void RowMenu()
    {
        rowMenu.Items.Clear();
        if (rowMenu.Target is not ListViewItem { Tag: MailRow clicked }) return;
        var rows = model.Picked.Contains(clicked.Id) ? model.PickedRows() : [clicked];
        var references = rows.SelectMany(r => r.Members).ToArray();
        if (references.Length == 0) return;
        var role = model.Listing.Role;
        var unread = rows.Any(r => !r.Seen);
        var flagged = rows.All(r => r.Flagged);
        rowMenu.Items.Add(Ui.Item(unread ? L("Mark as read") : L("Mark as unread"), () => model.Engine.SetSeen(references, unread), unread ? "\uE8C3" : "\uE715"));
        rowMenu.Items.Add(Ui.Item(flagged ? L("Remove star") : L("Star"), () => model.Engine.SetFlagged(references, !flagged), flagged ? "\uE735" : "\uE734"));
        rowMenu.Items.Add(new MenuFlyoutSeparator());
        var drafts = rows.Any(r => r.Draft);
        if (role != FolderRole.Archive && !drafts) rowMenu.Items.Add(Ui.Item(L("Archive"), () => model.Engine.Archive(references), FolderRole.Archive.Glyph()));
        var folders = model.FoldersFor(references);
        if (folders.Length > 0)
        {
            var move = new MenuFlyoutSubItem { Text = L("Move"), Icon = Ui.Icon("\uE8B7") };
            foreach (var folder in folders) move.Items.Add(Ui.Item(folder.Name, () => model.Engine.MoveTo(references, folder.Id), folder.Role.Glyph()));
            rowMenu.Items.Add(move);
        }
        if (!drafts)
        {
            rowMenu.Items.Add(role == FolderRole.Junk
                ? Ui.Item(L("Not spam"), () => model.Engine.MoveToInbox(references), FolderRole.Inbox.Glyph())
                : Ui.Item(L("Report spam"), () => model.Engine.ReportSpam(references), FolderRole.Junk.Glyph()));
        }
        rowMenu.Items.Add(new MenuFlyoutSeparator());
        rowMenu.Items.Add(Ui.Item(Texts.TrashLabel(role), () => model.Engine.Trash(references), "\uE74D"));
    }

    private void Empty()
    {
        var listing = model.Listing;
        empty.Children.Clear();
        empty.Visibility = listing.Items.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
        if (listing.Items.Length > 0) return;
        if (listing.Loading)
        {
            empty.Children.Add(new ProgressRing { IsActive = true, Width = 28, Height = 28, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center });
            return;
        }
        var f = listing.Filters;
        var (glyph, heading, detail) = listing.Error is string error ? ("\uE7BA", L("Could not load the mail."), error)
            : listing.Place is Place.Search ? ("\uE721", L("No results"), null)
            : f.Unread || f.Flagged || f.Attachments ? ("\uE71C", L("No mail matches the filter"), null)
            : ("\uE715", L("No mail"), (string?)null);
        var message = new StackPanel { Spacing = 8, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center, MaxWidth = 300 };
        message.Children.Add(Ui.Icon(glyph, 28, Ui.Tertiary));
        message.Children.Add(new TextBlock { Text = heading, FontSize = 16, FontWeight = FontWeights.SemiBold, HorizontalAlignment = HorizontalAlignment.Center, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.WrapWholeWords });
        if (detail != null) message.Children.Add(new TextBlock { Text = detail, Foreground = Ui.Secondary, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.WrapWholeWords });
        empty.Children.Add(message);
    }

    /// Older mail loads as the list nears its end, or when the first page does not fill it.
    private void MaybeMore()
    {
        var listing = model.Listing;
        // A filter can leave a page empty while older pages still hold mail that matches.
        if (askedMore || !listing.More || listing.Loading || scroller == null) return;
        if (scroller.VerticalOffset < scroller.ScrollableHeight - 240) return;
        askedMore = true;
        model.Engine.LoadMore();
    }

    private static T? Find<T>(DependencyObject parent) where T : DependencyObject
    {
        for (var i = 0; i < VisualTreeHelper.GetChildrenCount(parent); i++)
        {
            var child = VisualTreeHelper.GetChild(parent, i);
            if (child is T found) return found;
            if (Find<T>(child) is T deeper) return deeper;
        }
        return null;
    }
}
