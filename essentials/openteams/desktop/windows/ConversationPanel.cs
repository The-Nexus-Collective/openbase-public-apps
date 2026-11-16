using System.Collections.ObjectModel;
using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using uniffi.openteams_engine;

namespace OpenTeams;

/// A conversation or a thread: its messages, newest at the bottom, and the composer. The scroll
/// view is anchored at its end, so it stays at the newest while messages arrive and keeps the
/// message in view in place while older ones are paged in above.
internal sealed class ConversationPanel : UserControl
{
    private readonly bool thread;
    private readonly ScrollViewer scroll;
    private readonly ItemsRepeater repeater;
    private readonly ObservableCollection<MessageView> items = [];
    private readonly StackPanel top = new();
    private readonly ProgressRing older = new() { IsActive = true, Width = 20, Height = 20, Margin = new Thickness(12) };
    private readonly ProgressRing newer = new() { IsActive = true, Width = 20, Height = 20, Margin = new Thickness(12) };
    private readonly Button bottom;
    private readonly Composer composer;
    private readonly TextBlock typing = new() { FontSize = 12, Margin = new Thickness(18, 0, 16, 6), Height = 18 };
    private readonly Grid empty = new();
    private ConversationView? conv;
    private ulong applied;
    private bool atBottom = true;
    private readonly MessageRow rootRow = new();

    public ConversationPanel(bool thread)
    {
        this.thread = thread;
        repeater = new ItemsRepeater { ItemsSource = items, ItemTemplate = new RowFactory(thread), Layout = new StackLayout() };
        var list = new StackPanel { Padding = new Thickness(0, 0, 0, 8) };
        list.Children.Add(older);
        list.Children.Add(top);
        list.Children.Add(repeater);
        list.Children.Add(newer);
        scroll = new ScrollViewer { Content = list, VerticalAnchorRatio = 1.0, HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled };
        scroll.ViewChanged += (_, _) => Scrolled();

        bottom = new Button
        {
            Content = Ui.Icon("\uE74B", 13),
            Width = 36,
            Height = 36,
            CornerRadius = new CornerRadius(18),
            HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Bottom,
            Margin = new Thickness(16),
        }.Fades(0.15);
        ToolTipService.SetToolTip(bottom, "Zu den neuesten Nachrichten");
        bottom.Click += (_, _) =>
        {
            if (conv is { HasNewer: true } c && !thread) Model.Current.Engine.Open(c.Channel);
            scroll.ChangeView(null, scroll.ScrollableHeight, null, false);
        };
        bottom.Show(false);

        composer = new Composer(thread);

        var grid = new Grid();
        grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        var messages = new Grid();
        messages.Children.Add(scroll);
        messages.Children.Add(bottom);
        messages.Children.Add(empty);
        grid.Children.Add(messages);
        Grid.SetRow(composer, 1);
        grid.Children.Add(composer);
        typing.Foreground = Ui.Secondary;
        typing.Fades(0.2);
        Grid.SetRow(typing, 2);
        grid.Children.Add(typing);
        Content = grid;

        empty.Children.Add(new TextBlock
        {
            Text = "Wähle links einen Kanal oder eine Direktnachricht.",
            Foreground = Ui.Secondary,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        });
    }

    public void Update(ConversationView? next)
    {
        var switched = conv?.Channel != next?.Channel || conv?.Thread != next?.Thread;
        conv = next;
        empty.Visibility = next == null ? Visibility.Visible : Visibility.Collapsed;
        composer.Visibility = next is { Member: true } ? Visibility.Visible : Visibility.Collapsed;
        if (next == null)
        {
            items.Clear();
            top.Children.Clear();
            return;
        }
        if (switched)
        {
            items.Clear();
            composer.Reset();
            applied = 0;
        }
        composer.Placeholder(next.Placeholder);
        older.Visibility = next.HasOlder ? Visibility.Visible : Visibility.Collapsed;
        newer.Visibility = next.HasNewer ? Visibility.Visible : Visibility.Collapsed;
        top.Children.Clear();
        if (!next.HasOlder && !thread) top.Children.Add(Start(next));
        if (thread && next.Root is MessageView rootMessage)
        {
            rootRow.Show(rootMessage, true, true);
            top.Children.Add(rootRow);
            top.Children.Add(new TextBlock
            {
                Text = next.Messages.Length == 1 ? "1 Antwort" : $"{next.Messages.Length} Antworten",
                FontSize = 12,
                Foreground = Ui.Secondary,
                Margin = new Thickness(16, 6, 16, 6),
            });
        }
        Diff.Sync(items, next.Messages, m => m.Id, (a, b) => a.Signature() == b.Signature());
        typing.Text = next.Typing ?? "";
        typing.Opacity = next.Typing == null ? 0 : 1;
        if (next.Scroll.Serial != applied)
        {
            applied = next.Scroll.Serial;
            Jump(next.Scroll.Message);
        }
    }

    private static UIElement Start(ConversationView c)
    {
        var direct = c.Kind is RowKind.Direct or RowKind.Group;
        var p = new StackPanel { Padding = new Thickness(20, 28, 20, 12), Spacing = 6 };
        p.Children.Add(new TextBlock { Text = direct ? c.Title : $"#{c.Title}", FontSize = 24, FontWeight = FontWeights.Bold });
        p.Children.Add(new TextBlock
        {
            Text = direct ? "Das ist der Anfang eurer Direktnachrichten." : $"Das ist der Anfang von #{c.Title}. {c.Topic}",
            Foreground = Ui.Secondary,
            TextWrapping = TextWrapping.Wrap,
        });
        return p;
    }

    private void Jump(string? message)
    {
        DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, () =>
        {
            UpdateLayout();
            if (message == null)
            {
                scroll.ChangeView(null, scroll.ScrollableHeight, null, true);
                return;
            }
            var index = items.ToList().FindIndex(m => m.Id == message);
            if (index < 0) return;
            var element = repeater.GetOrCreateElement(index);
            element.UpdateLayout();
            element.StartBringIntoView(new BringIntoViewOptions { VerticalAlignmentRatio = 0.5, AnimationDesired = true });
        });
    }

    private void Scrolled()
    {
        if (conv == null) return;
        var engine = Model.Current.Engine;
        if (scroll.VerticalOffset < 400 && conv.HasOlder && !conv.LoadingOlder) engine.LoadOlder(thread);
        var nearEnd = scroll.ScrollableHeight - scroll.VerticalOffset < 400;
        if (nearEnd && conv.HasNewer && !conv.LoadingNewer) engine.LoadNewer(thread);
        var now = scroll.ScrollableHeight - scroll.VerticalOffset < 12;
        if (now != atBottom)
        {
            atBottom = now;
            engine.SetAtBottom(thread, now);
        }
        bottom.Show(!now || conv.HasNewer);
    }

    public void FocusComposer() => composer.FocusText();
}

/// Where the person writes. Enter sends, Shift+Enter starts a new line; `@` suggests people,
/// whose names stay readable here and become mentions when the message is sent.
internal sealed class Composer : UserControl
{
    private readonly bool thread;
    private readonly TextBox box = new()
    {
        AcceptsReturn = true,
        TextWrapping = TextWrapping.Wrap,
        MaxHeight = 220,
        BorderThickness = new Thickness(0),
        Background = new SolidColorBrush(Colors.Transparent),
    };
    private readonly Button send;
    private readonly CheckBox also = new() { Content = "Auch an den Kanal senden", FontSize = 12, MinWidth = 0 };
    private readonly ListView mentions = new() { SelectionMode = ListViewSelectionMode.Single, IsItemClickEnabled = true, MaxHeight = 260 };
    private readonly Border mentionPanel;
    private readonly Dictionary<string, PersonView> chosen = [];
    private PersonView[] candidates = [];

    public Composer(bool thread)
    {
        this.thread = thread;
        send = Ui.IconButton("\uE724", "Senden (Enter)", Send, 15);
        send.IsEnabled = false;
        box.TextChanged += (_, _) => Changed();
        box.PreviewKeyDown += OnKey;
        mentions.ItemClick += (_, e) =>
        {
            if (e.ClickedItem is FrameworkElement { Tag: PersonView p }) Pick(p);
        };
        mentionPanel = new Border
        {
            Child = mentions,
            Background = Ui.Theme("SolidBackgroundFillColorTertiaryBrush"),
            BorderBrush = Ui.Stroke,
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(8),
            Padding = new Thickness(4),
            MaxWidth = 340,
            HorizontalAlignment = HorizontalAlignment.Left,
            Margin = new Thickness(0, 0, 0, 6),
            Visibility = Visibility.Collapsed,
        };

        var frame = new Grid
        {
            Background = Ui.Theme("ControlFillColorDefaultBrush"),
            BorderBrush = Ui.Theme("ControlStrokeColorDefaultBrush"),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(10),
            Padding = new Thickness(4),
        };
        frame.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        frame.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        frame.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        frame.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        frame.Children.Add(box);
        Grid.SetColumn(send, 1);
        send.VerticalAlignment = VerticalAlignment.Bottom;
        frame.Children.Add(send);
        if (thread)
        {
            also.Margin = new Thickness(8, 0, 0, 0);
            Grid.SetRow(also, 1);
            frame.Children.Add(also);
        }
        box.GotFocus += (_, _) => frame.BorderBrush = Ui.Accent;
        box.LostFocus += (_, _) => frame.BorderBrush = Ui.Theme("ControlStrokeColorDefaultBrush");

        var panel = new StackPanel { Padding = new Thickness(16, 6, 16, 2) };
        panel.Children.Add(mentionPanel);
        panel.Children.Add(frame);
        Content = panel;
    }

    public void Placeholder(string text) => box.PlaceholderText = text;

    public void Reset()
    {
        box.Text = "";
        chosen.Clear();
        also.IsChecked = false;
        FocusText();
    }

    public void FocusText() => DispatcherQueue.TryEnqueue(() => box.Focus(FocusState.Programmatic));

    private string Trimmed => box.Text.Trim();

    private void Changed()
    {
        send.IsEnabled = Trimmed.Length > 0;
        var engine = Model.Current.Engine;
        engine.Typed(thread, box.Text);
        var q = OpenteamsEngineMethods.MentionQuery(box.Text);
        candidates = q == null ? [] : engine.MentionCandidates(q);
        mentions.Items.Clear();
        foreach (var p in candidates)
        {
            var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Tag = p };
            row.Children.Add(Ui.Avatar(p, 22));
            row.Children.Add(new TextBlock { Text = p.Name, VerticalAlignment = VerticalAlignment.Center });
            mentions.Items.Add(row);
        }
        if (candidates.Length > 0) mentions.SelectedIndex = 0;
        mentionPanel.Visibility = candidates.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    private void OnKey(object sender, Microsoft.UI.Xaml.Input.KeyRoutedEventArgs e)
    {
        if (candidates.Length > 0)
        {
            switch (e.Key)
            {
                case Windows.System.VirtualKey.Down:
                    mentions.SelectedIndex = (mentions.SelectedIndex + 1) % candidates.Length;
                    e.Handled = true;
                    return;
                case Windows.System.VirtualKey.Up:
                    mentions.SelectedIndex = (mentions.SelectedIndex + candidates.Length - 1) % candidates.Length;
                    e.Handled = true;
                    return;
                case Windows.System.VirtualKey.Enter:
                case Windows.System.VirtualKey.Tab:
                    Pick(candidates[Math.Max(0, mentions.SelectedIndex)]);
                    e.Handled = true;
                    return;
                case Windows.System.VirtualKey.Escape:
                    candidates = [];
                    mentionPanel.Visibility = Visibility.Collapsed;
                    e.Handled = true;
                    return;
            }
        }
        if (e.Key == Windows.System.VirtualKey.Enter && !Keys.Shift)
        {
            Send();
            e.Handled = true;
        }
    }

    private void Pick(PersonView p)
    {
        var at = box.Text.LastIndexOf('@');
        if (at >= 0) box.Text = box.Text[..at] + $"@{p.Name} ";
        box.SelectionStart = box.Text.Length;
        chosen[p.Name] = p;
        candidates = [];
        mentionPanel.Visibility = Visibility.Collapsed;
    }

    private void Send()
    {
        var text = Trimmed;
        if (text.Length == 0) return;
        foreach (var (name, person) in chosen.OrderByDescending(c => c.Key.Length))
        {
            text = text.Replace($"@{name}", OpenteamsEngineMethods.MentionText(person).Trim());
        }
        Model.Current.Engine.SendMessage(thread, text, also.IsChecked == true);
        box.Text = "";
        chosen.Clear();
        also.IsChecked = false;
    }
}
