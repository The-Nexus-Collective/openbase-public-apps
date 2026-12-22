using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using uniffi.openteams_engine;

namespace OpenTeams;

/// Slack's Threads and Saved: two rows above the sidebar's sections, each a list in the main pane
/// in the conversation's place. A thread opens beside its list.
internal sealed partial class MainWindow
{
    private readonly Grid listPane = new() { Visibility = Visibility.Collapsed };
    private readonly TextBlock listTitle = new() { FontSize = 15, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center };
    private readonly StackPanel listRows = new() { Spacing = 22 };
    private readonly ScrollViewer listScroll = new() { HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled };
    private readonly Button listMore = new() { Content = L("Show more"), HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 22, 0, 0) };
    private readonly ProgressRing listLoading = new() { IsActive = true, Width = 20, Height = 20, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
    private readonly TextBlock listError = new() { TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center, Margin = new Thickness(24), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
    private Button readThreadsButton = null!;
    private FrameworkElement threadsEmpty = null!;
    private FrameworkElement savedEmpty = null!;
    /// The cards drawn, by what they show: one that did not change keeps its place and its hover.
    private Dictionary<string, UIElement> cards = [];
    private Showing listShown = Showing.Conversation;

    private void BuildLists(Grid main)
    {
        listPane.RowDefinitions.Add(new RowDefinition { Height = new GridLength(HeaderHeight) });
        listPane.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        var top = new Grid { Padding = new Thickness(20, 0, 12, 0), BorderBrush = Ui.Divider, BorderThickness = new Thickness(0, 0, 0, 1) };
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        top.Children.Add(listTitle);
        readThreadsButton = Ui.IconButton("\uE8FB", L("Mark all as read"), () => model.Engine.ReadAllThreads(), 16);
        Grid.SetColumn(readThreadsButton, 1);
        top.Children.Add(readThreadsButton);
        listPane.Children.Add(top);

        listMore.Click += (_, _) => model.Engine.MoreListed();
        var column = new StackPanel { Padding = new Thickness(20) };
        column.Children.Add(listRows);
        column.Children.Add(listMore);
        listScroll.Content = column;
        listError.Foreground = Ui.Secondary;
        threadsEmpty = Empty(L("No threads yet"), L("Threads you start, reply in or are mentioned in show up here."), null);
        savedEmpty = Empty(L("Nothing saved"), L("Save messages from their menu to come back to them later."), null);
        foreach (var e in new FrameworkElement[] { listScroll, threadsEmpty, savedEmpty, listLoading, listError })
        {
            Grid.SetRow(e, 1);
            listPane.Children.Add(e);
        }
        Grid.SetRowSpan(listPane, 4);
        main.Children.Add(listPane);
    }

    /// What the main pane shows: the assistant, Threads, Saved or the conversation.
    private void ShowMain()
    {
        var listing = !model.AssistantInMain && model.Sidebar.Showing != Showing.Conversation;
        listPane.Visibility = listing ? Visibility.Visible : Visibility.Collapsed;
        foreach (var e in new UIElement[] { header, banner, conversation }) e.Visibility = model.AssistantInMain || listing ? Visibility.Collapsed : Visibility.Visible;
        ShowHuddle();
        ShowLists();
        UpdateTitle();
    }

    private void ShowLists()
    {
        var showing = model.Sidebar.Showing;
        readThreadsButton.IsEnabled = model.Sidebar.UnreadThreads > 0;
        if (showing == Showing.Conversation)
        {
            listShown = showing;
            return;
        }
        var isThreads = showing == Showing.Threads;
        var (loaded, loading, more, error) = isThreads
            ? (model.Threads.Loaded, model.Threads.Loading, model.Threads.More, model.Threads.Error)
            : (model.Saved.Loaded, model.Saved.Loading, model.Saved.More, model.Saved.Error);
        listTitle.Text = isThreads ? L("Threads") : L("Saved");
        readThreadsButton.Visibility = isThreads ? Visibility.Visible : Visibility.Collapsed;

        var wanted = isThreads
            ? model.Threads.Items.Select(t => (Key: Signature(t), Make: (Func<UIElement>)(() => ThreadCard(t)))).ToList()
            : model.Saved.Items.Select(s => (Key: Signature(s), Make: (Func<UIElement>)(() => SavedCard(s)))).ToList();
        var next = new Dictionary<string, UIElement>();
        foreach (var (key, make) in wanted) next[key] = cards.TryGetValue(key, out var card) ? card : make();
        if (!listRows.Children.SequenceEqual(next.Values))
        {
            listRows.Children.Clear();
            foreach (var card in next.Values) listRows.Children.Add(card);
        }
        cards = next;

        if (listShown != showing) listScroll.ChangeView(null, 0, null, true);
        listShown = showing;
        listMore.Visibility = more ? Visibility.Visible : Visibility.Collapsed;
        listMore.IsEnabled = !loading;
        listLoading.Visibility = !loaded && error == null ? Visibility.Visible : Visibility.Collapsed;
        listError.Visibility = !loaded && error != null ? Visibility.Visible : Visibility.Collapsed;
        listError.Text = $"{L("Could not load the list.")} {error}";
        var empty = loaded && wanted.Count == 0;
        threadsEmpty.Visibility = isThreads && empty ? Visibility.Visible : Visibility.Collapsed;
        savedEmpty.Visibility = !isThreads && empty ? Visibility.Visible : Visibility.Collapsed;
    }

    private static string Signature(ThreadRowView t) =>
        string.Join('\u0002', "t", t.Title, t.People, t.Replies, t.Unread, t.Root.Signature(), string.Concat(t.Latest.Select(m => m.Signature() + '\u0003')));

    private static string Signature(SavedRowView s) => string.Join('\u0002', "s", s.Title, s.Message.Signature());

    private UIElement ThreadCard(ThreadRowView t)
    {
        void Open() => model.Engine.OpenThread(t.Root.Id);
        var top = new Grid { ColumnSpacing = 8 };
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var names = new StackPanel();
        names.Children.Add(PlaceTitle(t.Title, t.Kind, t.Root.Id));
        names.Children.Add(Ui.Label(t.People, 12, Ui.Secondary));
        top.Children.Add(names);
        if (t.Unread > 0)
        {
            var mark = new Border
            {
                Background = Ui.Accent,
                CornerRadius = new CornerRadius(9),
                Padding = new Thickness(8, 1, 8, 1),
                VerticalAlignment = VerticalAlignment.Center,
                Child = Ui.Label(L("%@ new", t.Unread.ToString()), 12, Ui.Theme("TextOnAccentFillColorPrimaryBrush"), bold: true),
            };
            Grid.SetColumn(mark, 1);
            top.Children.Add(mark);
        }

        var body = new StackPanel();
        body.Children.Add(Listed(t.Root, true, true));
        if (t.Replies > t.Latest.Length)
        {
            var all = new HyperlinkButton { Content = L("Show all replies (%@)", t.Replies.ToString()), FontSize = 13, Padding = new Thickness(0, 4, 0, 4), Margin = new Thickness(68, 0, 0, 0) };
            all.Click += (_, _) => Open();
            body.Children.Add(all);
        }
        foreach (var m in t.Latest) body.Children.Add(Listed(m, true, false));
        // Drawn as the field a reply is written in, which opens with the thread beside the list.
        var reply = new Button
        {
            Content = Ui.Label(L("Reply …"), 14, Ui.Secondary),
            HorizontalAlignment = HorizontalAlignment.Stretch,
            HorizontalContentAlignment = HorizontalAlignment.Left,
            Height = 34,
            Margin = new Thickness(68, 8, 20, 8),
        };
        reply.Click += (_, _) => Open();
        body.Children.Add(reply);
        return Card(top, body);
    }

    private UIElement SavedCard(SavedRowView s) => Card(PlaceTitle(s.Title, s.Kind, s.Message.Id), Listed(s.Message, false, false));

    private static MessageRow Listed(MessageView m, bool inThread, bool root)
    {
        var row = new MessageRow();
        row.Show(m, inThread, root, inList: true);
        return row;
    }

    private static UIElement Card(UIElement top, UIElement body)
    {
        var card = new StackPanel { Spacing = 6 };
        card.Children.Add(top);
        card.Children.Add(new Border
        {
            Child = body,
            Background = Ui.Card,
            BorderBrush = Ui.Stroke,
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(8),
            Padding = new Thickness(0, 6, 0, 6),
        });
        return card;
    }

    /// The name of the conversation above a card; a click shows the message there.
    private Button PlaceTitle(string name, RowKind kind, string message)
    {
        var content = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        content.Children.Add(kind == RowKind.Channel
            ? new TextBlock { Text = "#", FontSize = 14, Foreground = Ui.Secondary }
            : Ui.Icon(kind switch { RowKind.Private => "\uE72E", RowKind.Group => "\uE716", _ => "\uE77B" }, 13).Also(i => i.Foreground = Ui.Secondary));
        content.Children.Add(Ui.Label(name, 14, bold: true));
        var b = new Button { Content = content, Padding = new Thickness(4, 1, 4, 1), Margin = new Thickness(-4, 0, 0, 0), Background = new SolidColorBrush(Colors.Transparent), BorderThickness = new Thickness(0), HorizontalAlignment = HorizontalAlignment.Left };
        ToolTipService.SetToolTip(b, L("Show in conversation"));
        AutomationProperties.SetName(b, name);
        b.Click += (_, _) => model.Engine.Reveal(message);
        return b;
    }

    /// Threads and Saved above the sidebar's sections, drawn as the conversations below them.
    private List<(string Tag, Func<UIElement> Make)> ListRows() =>
    [
        (Model.ThreadsTag, () => ListRow(Model.ThreadsTag, L("Threads"), "\uE8F2", model.Sidebar.UnreadThreads)),
        (Model.SavedTag, () => ListRow(Model.SavedTag, L("Saved"), Ui.Bookmark, 0)),
    ];

    private UIElement ListRow(string tag, string name, string glyph, uint count)
    {
        var g = new Grid { ColumnSpacing = 10 };
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(22) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        g.Children.Add(Ui.Icon(glyph, 15));
        var label = new TextBlock { Text = name, FontSize = 14, FontWeight = tag == model.Selection || count > 0 ? FontWeights.SemiBold : FontWeights.Normal, VerticalAlignment = VerticalAlignment.Center };
        Grid.SetColumn(label, 1);
        g.Children.Add(label);
        if (count > 0)
        {
            var badge = Ui.Badge(count);
            badge.VerticalAlignment = VerticalAlignment.Center;
            Grid.SetColumn(badge, 2);
            g.Children.Add(badge);
            if (Rose("l:" + tag, count)) Ui.Pop(badge);
        }
        else counts.Remove("l:" + tag);
        return g;
    }
}
