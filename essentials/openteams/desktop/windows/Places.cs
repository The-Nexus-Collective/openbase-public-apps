using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using uniffi.openteams_engine;

namespace OpenTeams;

/// Slack's Home, DMs and Activity: three places in the rail under the workspaces choose what the
/// sidebar column lists. Home is the sidebar; DMs every direct message and group, the newest
/// first; Activity the person's notifications. The column switches at once, never slides.
internal sealed partial class MainWindow
{
    private enum Place { Home, Direct, Activity }

    private Place place = Place.Home;
    private readonly StackPanel places = new() { Spacing = 8, Margin = new Thickness(0, 8, 0, 0) };
    private readonly ListView directList = new() { SelectionMode = ListViewSelectionMode.Single, Padding = new Thickness(0, 4, 0, 12) };
    private readonly ListView activityList = new() { SelectionMode = ListViewSelectionMode.Single, IsItemClickEnabled = true, Padding = new Thickness(0, 0, 0, 12) };
    private readonly Grid directPane = new() { Visibility = Visibility.Collapsed };
    private readonly Grid activityPane = new() { Visibility = Visibility.Collapsed };
    private readonly CheckBox unreadOnly = new() { Content = L("Unread only"), Margin = new Thickness(18, 0, 0, 8), MinHeight = 28 };
    private readonly ProgressRing activityLoading = new() { IsActive = true, Width = 20, Height = 20, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
    private FrameworkElement directEmpty = null!;
    private FrameworkElement activityEmpty = null!;
    private Button newDirectButton = null!;
    private Button readAllButton = null!;
    private string directShape = "";
    private string activityShape = "";
    /// The notification opened last, marked in the list while it is there.
    private string? openedNotice;

    /// Its presence keeps "Unread only" on between starts.
    private static string UnreadOnlyFile => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OpenTeams", "activity-unread-only");

    /// The DMs and Activity lists in the sidebar column's list row, and what acts on them in its title.
    private void BuildPlaces(Grid side, Grid sideHeader)
    {
        newDirectButton = Ui.IconButton("\uE70F", L("New direct message"), NewDirect, 16);
        readAllButton = Ui.IconButton("\uE8FB", L("Mark all as read"), () => model.Engine.ReadAllNotices(), 16);
        foreach (var b in new[] { newDirectButton, readAllButton })
        {
            b.Visibility = Visibility.Collapsed;
            Grid.SetColumn(b, 1);
            sideHeader.Children.Add(b);
        }

        directPane.Children.Add(new Glide(directList, Ui.Subtle, pill: true).Host);
        var compose = new Button { Content = L("New direct message"), HorizontalAlignment = HorizontalAlignment.Center };
        compose.Click += (_, _) => NewDirect();
        directEmpty = Empty(L("No direct messages yet"), L("Write to someone in your workspace."), compose);
        directPane.Children.Add(directEmpty);
        directList.SelectionChanged += (_, _) =>
        {
            if (selecting) return;
            if (directList.SelectedItem is ListViewItem { Tag: string id } && id != model.Selection) model.Select(id);
        };
        Grid.SetRow(directPane, 1);
        side.Children.Add(directPane);

        activityPane.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        activityPane.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        unreadOnly.IsChecked = File.Exists(UnreadOnlyFile);
        unreadOnly.Click += (_, _) =>
        {
            try
            {
                if (unreadOnly.IsChecked == true) File.WriteAllText(UnreadOnlyFile, "");
                else File.Delete(UnreadOnlyFile);
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
            }
            ShowActivity();
        };
        activityPane.Children.Add(unreadOnly);
        activityEmpty = Empty(L("No activity"), L("Mentions, replies in your threads and direct messages show up here."), null);
        foreach (var e in new FrameworkElement[] { new Glide(activityList, Ui.Subtle, pill: true).Host, activityEmpty, activityLoading })
        {
            Grid.SetRow(e, 1);
            activityPane.Children.Add(e);
        }
        activityList.ItemClick += (_, e) =>
        {
            if (e.ClickedItem is FrameworkElement { Tag: string id })
            {
                openedNotice = id;
                model.Engine.OpenNotice(id);
            }
        };
        Grid.SetRow(activityPane, 1);
        side.Children.Add(activityPane);
    }

    private static FrameworkElement Empty(string title, string text, Button? action)
    {
        var panel = new StackPanel { Spacing = 6, Padding = new Thickness(24), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center, Visibility = Visibility.Collapsed };
        panel.Children.Add(new TextBlock { Text = title, FontWeight = FontWeights.SemiBold, HorizontalAlignment = HorizontalAlignment.Center, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.Wrap });
        panel.Children.Add(new TextBlock { Text = text, FontSize = 12, Foreground = Ui.Secondary, HorizontalAlignment = HorizontalAlignment.Center, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.Wrap });
        if (action != null)
        {
            action.Margin = new Thickness(0, 6, 0, 0);
            panel.Children.Add(action);
        }
        return panel;
    }

    private void Go(Place to)
    {
        if (place == to) return;
        place = to;
        ShowPlace();
    }

    /// The column's list and title for the place chosen, and the rail's buttons.
    private void ShowPlace()
    {
        sidebarHost.Visibility = place == Place.Home ? Visibility.Visible : Visibility.Collapsed;
        directPane.Visibility = place == Place.Direct ? Visibility.Visible : Visibility.Collapsed;
        activityPane.Visibility = place == Place.Activity ? Visibility.Visible : Visibility.Collapsed;
        addButton.Visibility = place == Place.Home ? Visibility.Visible : Visibility.Collapsed;
        newDirectButton.Visibility = place == Place.Direct ? Visibility.Visible : Visibility.Collapsed;
        readAllButton.Visibility = place == Place.Activity ? Visibility.Visible : Visibility.Collapsed;
        workspaceName.Text = place switch
        {
            Place.Direct => L("Direct messages"),
            Place.Activity => L("Activity"),
            _ => model.Sidebar.Workspace,
        };
        ShowPlaces();
    }

    /// Home shows the mentions in channels (a dot for anything new there), DMs the unread direct
    /// messages, Activity the unread notifications.
    private void ShowPlaces()
    {
        var channels = model.Rows.Where(r => r.Kind is RowKind.Channel or RowKind.Private).ToList();
        var home = (uint)channels.Sum(r => (long)r.Mentions);
        var dot = channels.Any(r => r.Mentions > 0 || (r.Unread > 0 && !r.Muted));
        var direct = (uint)model.Sidebar.Direct.Sum(r => (long)BadgeCount(r));
        places.Children.Clear();
        places.Children.Add(new Border { Width = 32, Height = 1, Background = Ui.Divider, HorizontalAlignment = HorizontalAlignment.Center });
        places.Children.Add(PlaceButton(Place.Home, L("Home"), "\uE80F", home, dot));
        places.Children.Add(PlaceButton(Place.Direct, L("DMs"), "\uE8F2", direct, false));
        places.Children.Add(PlaceButton(Place.Activity, L("Activity"), "\uEA8F", model.Activity.Unread, false));
    }

    /// A place in the rail: a 20 px icon over its name; the chosen one on the subtle fill with the
    /// accent pill at the rail's edge, its icon and name in the accent.
    private UIElement PlaceButton(Place target, string name, string glyph, uint count, bool dot)
    {
        var chosen = place == target;
        var color = chosen ? Ui.AccentText : Ui.Theme("TextFillColorPrimaryBrush");
        var face = new Grid { Width = 60, Height = 56 };
        var stack = new StackPanel { Spacing = 4, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        stack.Children.Add(new FontIcon { Glyph = glyph, FontSize = 20, Foreground = color });
        stack.Children.Add(new TextBlock
        {
            Text = name,
            FontSize = 11,
            FontWeight = chosen ? FontWeights.SemiBold : FontWeights.Normal,
            Foreground = color,
            HorizontalAlignment = HorizontalAlignment.Center,
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxWidth = 58,
        });
        face.Children.Add(stack);
        var key = "p:" + target;
        if (count > 0)
        {
            var badge = Ui.Badge(count);
            badge.HorizontalAlignment = HorizontalAlignment.Right;
            badge.VerticalAlignment = VerticalAlignment.Top;
            badge.Margin = new Thickness(0, 2, 8, 0);
            face.Children.Add(badge);
            if (Rose(key, count)) Ui.Pop(badge);
        }
        else
        {
            counts.Remove(key);
            if (dot)
            {
                face.Children.Add(new Microsoft.UI.Xaml.Shapes.Ellipse
                {
                    Width = 8,
                    Height = 8,
                    Fill = Ui.Accent,
                    HorizontalAlignment = HorizontalAlignment.Right,
                    VerticalAlignment = VerticalAlignment.Top,
                    Margin = new Thickness(0, 6, 16, 0),
                });
            }
        }
        var b = new Button
        {
            Content = face,
            Padding = new Thickness(0),
            CornerRadius = new CornerRadius(6),
            Background = chosen ? Ui.Subtle : new SolidColorBrush(Colors.Transparent),
            BorderThickness = new Thickness(0),
            HorizontalAlignment = HorizontalAlignment.Center,
        };
        ToolTipService.SetToolTip(b, name);
        AutomationProperties.SetName(b, count > 0 ? $"{name}, {count}" : name);
        b.Click += (_, _) => Go(target);
        var host = new Grid { Width = RailWidth };
        host.Children.Add(Ui.Springy(b));
        if (chosen) host.Children.Add(Pill(20));
        return host;
    }

    /// What a conversation's badge counts: its mentions, or a direct message's unread ones.
    private static uint BadgeCount(RowView row) => row.Mentions > 0 ? row.Mentions : (row.Kind is RowKind.Direct or RowKind.Group && !row.Muted ? row.Unread : 0);

    private void ShowDirect()
    {
        var rows = model.Sidebar.Direct;
        var shape = string.Join(',', rows.Select(r => r.Id));
        var was = selecting;
        selecting = true;
        if (shape != directShape)
        {
            directShape = shape;
            directList.Items.Clear();
            foreach (var row in rows)
                directList.Items.Add(new ListViewItem { Tag = row.Id, Content = DirectRow(row), Padding = new Thickness(12, 0, 8, 0), MinHeight = 46, HorizontalContentAlignment = HorizontalAlignment.Stretch });
        }
        else
        {
            var byId = rows.GroupBy(r => r.Id).ToDictionary(g => g.Key, g => g.First());
            foreach (var item in directList.Items.OfType<ListViewItem>())
                if (item.Tag is string id && byId.TryGetValue(id, out var row)) item.Content = DirectRow(row);
        }
        directList.SelectedItem = directList.Items.OfType<ListViewItem>().FirstOrDefault(i => i.Tag as string == model.Selection);
        selecting = was;
        directEmpty.Visibility = model.Sidebar.Loaded && rows.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    private UIElement DirectRow(RowView row)
    {
        var g = new Grid { ColumnSpacing = 10 };
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(28) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        g.Children.Add(row.Person is PersonView p
            ? Ui.Avatar(p, 28)
            : new Border
            {
                Width = 28,
                Height = 28,
                CornerRadius = new CornerRadius(8),
                Background = Ui.Subtle,
                Child = Ui.Icon("\uE716", 13).Also(i => i.Foreground = Ui.Secondary),
            });
        var isNew = row.Mentions > 0 || (row.Unread > 0 && !row.Muted);
        var text = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        var name = Ui.Label(row.Title, 14, row.Muted ? Ui.Tertiary : null, bold: isNew);
        text.Children.Add(name);
        if (row.When.Length > 0) text.Children.Add(Ui.Label(row.When, 11.5, Ui.Secondary));
        Grid.SetColumn(text, 1);
        g.Children.Add(text);
        var count = BadgeCount(row);
        if (count > 0)
        {
            var badge = Ui.Badge(count);
            badge.VerticalAlignment = VerticalAlignment.Center;
            Grid.SetColumn(badge, 2);
            g.Children.Add(badge);
            if (Rose("d:" + row.Id, count)) Ui.Pop(badge);
        }
        else counts.Remove("d:" + row.Id);
        var menu = new MenuFlyout();
        AddItem(menu, row.Starred ? L("Unstar") : L("Star"), "\uE734", () => model.Engine.Star(row.Id, !row.Starred));
        AddItem(menu, row.Muted ? L("Unmute") : L("Mute"), "\uE74F", () => model.Engine.Mute(row.Id, !row.Muted));
        g.ContextFlyout = menu;
        return g;
    }

    private void ShowActivity()
    {
        var a = model.Activity;
        var items = a.Items.Where(n => unreadOnly.IsChecked != true || n.Unread).ToList();
        // Rebuilt only when what is listed changed, so the list keeps its place while reading.
        var shape = string.Join(',', items.Select(n => $"{n.Id}:{n.Unread}:{n.When}:{n.Sender?.Name}"));
        if (shape != activityShape)
        {
            activityShape = shape;
            activityList.Items.Clear();
            foreach (var n in items)
            {
                var row = NoticeRow(n);
                activityList.Items.Add(new ListViewItem { Tag = n.Id, Content = row, Padding = new Thickness(12, 10, 10, 10), HorizontalContentAlignment = HorizontalAlignment.Stretch });
            }
            activityList.SelectedItem = activityList.Items.OfType<ListViewItem>().FirstOrDefault(i => i.Tag as string == openedNotice);
        }
        activityLoading.Visibility = a.Loaded ? Visibility.Collapsed : Visibility.Visible;
        activityEmpty.Visibility = a.Loaded && items.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
        readAllButton.IsEnabled = a.Unread > 0;
        ShowPlaces();
    }

    /// A notification: who (semibold while unread) and when; what it is and where; what was
    /// written. An accent dot on the right marks it unread.
    private FrameworkElement NoticeRow(NoticeView n)
    {
        var g = new Grid { ColumnSpacing = 10, Tag = n.Id };
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(32) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(8) });
        var avatar = n.Sender is PersonView p ? Ui.Avatar(p, 32) : Ui.Icon("\uEA8F", 16).Also(i => i.Foreground = Ui.Secondary);
        avatar.VerticalAlignment = VerticalAlignment.Top;
        g.Children.Add(avatar);
        var text = new StackPanel { Spacing = 1 };
        var top = new Grid { ColumnSpacing = 6 };
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        top.Children.Add(Ui.Label(n.Sender?.Name ?? n.Title, 13, bold: n.Unread));
        var when = Ui.Label(n.When, 11, Ui.Secondary);
        when.VerticalAlignment = VerticalAlignment.Center;
        Grid.SetColumn(when, 1);
        top.Children.Add(when);
        text.Children.Add(top);
        text.Children.Add(Ui.Label(NoticeWhat(n), 12, Ui.Secondary));
        if (n.Body.Length > 0) text.Children.Add(Ui.Label(n.Body, 13));
        Grid.SetColumn(text, 1);
        g.Children.Add(text);
        if (n.Unread)
        {
            var dot = new Microsoft.UI.Xaml.Shapes.Ellipse { Width = 8, Height = 8, Fill = Ui.Accent, VerticalAlignment = VerticalAlignment.Center };
            Grid.SetColumn(dot, 2);
            g.Children.Add(dot);
        }
        AutomationProperties.SetName(g, n.Unread ? L("Unread: %@", n.Title) : n.Title);
        return g;
    }

    /// Why a notification came and where: a direct message, a thread or a channel by its name.
    private string NoticeWhat(NoticeView n)
    {
        var row = n.Channel == null ? null : model.Rows.Concat(model.Sidebar.Direct).FirstOrDefault(r => r.Id == n.Channel);
        var where = row == null ? null : row.Kind is RowKind.Channel or RowKind.Private ? $"#{row.Title}" : row.Title;
        return n.Reason switch
        {
            NoticeReason.Direct => L("Direct message"),
            NoticeReason.Thread => where == null ? L("Thread") : $"{L("Thread")} · {where}",
            _ => where ?? L("Channel"),
        };
    }
}
