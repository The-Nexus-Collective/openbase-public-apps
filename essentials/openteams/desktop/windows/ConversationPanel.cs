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
    private readonly TextBlock bottomText = new() { FontSize = 12, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center };
    /// The newest message seen at the bottom; what arrived after it while scrolled up is new.
    private string? seen;
    private int shownUnseen = -1;
    private readonly Composer composer;
    private readonly TextBlock typing = new() { FontSize = 12, Height = 18 };
    private readonly StackPanel typingRow = new() { Orientation = Orientation.Horizontal, Spacing = 6, Margin = new Thickness(18, 0, 16, 6) };
    private readonly Grid empty = new();
    private ConversationView? conv;
    private ulong applied;
    private bool atBottom = true;
    /// Follow the newest message. Only the person's own scrolling turns it off: when the content
    /// changes size (rows rewrap, an image arrives) the view changes too, but that is not leaving.
    private bool stick = true;
    private double extent;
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
        scroll = new ScrollViewer { Content = list, VerticalAnchorRatio = 1.0, HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled }.Fades(0.16);
        scroll.ViewChanged += (_, _) => Scrolled();
        list.SizeChanged += (_, _) =>
        {
            if (stick && conv is { HasNewer: false }) scroll.ChangeView(null, scroll.ScrollableHeight, null, true);
        };

        var pill = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        pill.Children.Add(Ui.Icon("\uE74B", 11));
        pill.Children.Add(bottomText);
        bottom = new Button
        {
            Content = pill,
            MinWidth = 34,
            Height = 32,
            Padding = new Thickness(10, 0, 10, 0),
            CornerRadius = new CornerRadius(16),
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Bottom,
            Margin = new Thickness(0, 0, 0, 12),
            Translation = new System.Numerics.Vector3(0, 0, 24),
            Shadow = new ThemeShadow(),
        }.Fades(0.15);
        if (Ui.Motion) bottom.TranslationTransition = new Vector3Transition { Duration = TimeSpan.FromMilliseconds(180) };
        ToolTipService.SetToolTip(bottom, "Zu den neuesten Nachrichten");
        bottom.Click += (_, _) =>
        {
            if (conv is { HasNewer: true } c && !thread) Model.Current.Engine.Open(c.Channel);
            stick = true;
            scroll.ChangeView(null, scroll.ScrollableHeight, null, false);
        };
        bottom.Show(false);
        bottomText.Visibility = Visibility.Collapsed;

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
        typingRow.Children.Add(Ui.TypingDots());
        typingRow.Children.Add(typing);
        typingRow.Opacity = 0;
        typingRow.Fades(0.2);
        Grid.SetRow(typingRow, 2);
        grid.Children.Add(typingRow);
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
            scroll.Opacity = 0;
            DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, () => scroll.Opacity = 1);
            stick = true;
            items.Clear();
            composer.Reset((thread ? "thread:" : "") + next.Channel);
            applied = 0;
            seen = next.Messages.LastOrDefault()?.Key;
        }
        composer.Placeholder(next.Placeholder);
        older.Visibility = next.HasOlder ? Visibility.Visible : Visibility.Collapsed;
        newer.Visibility = next.HasNewer ? Visibility.Visible : Visibility.Collapsed;
        top.Children.Clear();
        if (!next.Fresh && next.Messages.Length == 0 && next.Root == null) top.Children.Add(Ui.Skeleton());
        else if (!next.HasOlder && !thread) top.Children.Add(Start(next));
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
        var lastBefore = items.Count > 0 ? items[^1].Key : null;
        Diff.Sync(items, next.Messages, m => m.Key, (a, b) => a.Signature() == b.Signature());
        if (!switched && lastBefore != null && items.Count > 0 && items[^1].Key != lastBefore) Arrive(items.Count - 1);
        if (atBottom || seen == null) seen = items.LastOrDefault()?.Key;
        ShowBottom();
        typing.Text = next.Typing ?? "";
        typingRow.Opacity = next.Typing == null ? 0 : 1;
        if (next.Scroll.Serial != applied)
        {
            applied = next.Scroll.Serial;
            Jump(next.Scroll.Message);
        }
    }

    /// A message that just came in rises into place.
    private void Arrive(int index)
    {
        if (!Ui.Motion) return;
        DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, () =>
        {
            if (repeater.TryGetElement(index) is not UIElement element) return;
            var visual = Microsoft.UI.Xaml.Hosting.ElementCompositionPreview.GetElementVisual(element);
            var compositor = visual.Compositor;
            Microsoft.UI.Xaml.Hosting.ElementCompositionPreview.SetIsTranslationEnabled(element, true);
            var rise = compositor.CreateVector3KeyFrameAnimation();
            rise.InsertKeyFrame(0, new System.Numerics.Vector3(0, 14, 0));
            rise.InsertKeyFrame(1, System.Numerics.Vector3.Zero, compositor.CreateCubicBezierEasingFunction(new(0.2f, 0.8f), new(0.2f, 1f)));
            rise.Duration = TimeSpan.FromMilliseconds(240);
            var fade = compositor.CreateScalarKeyFrameAnimation();
            fade.InsertKeyFrame(0, 0);
            fade.InsertKeyFrame(1, 1);
            fade.Duration = TimeSpan.FromMilliseconds(180);
            visual.StartAnimation("Translation", rise);
            visual.StartAnimation("Opacity", fade);
        });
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
                stick = true;
                scroll.ChangeView(null, scroll.ScrollableHeight, null, true);
                return;
            }
            stick = false;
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
        var grew = Math.Abs(scroll.ExtentHeight - extent) > 0.5;
        extent = scroll.ExtentHeight;
        if (now) stick = true;
        else if (!grew) stick = false;
        if (now != atBottom)
        {
            atBottom = now;
            engine.SetAtBottom(thread, now);
        }
        if (now) seen = items.LastOrDefault()?.Key;
        ShowBottom();
    }

    /// The way back to the newest messages, saying how many arrived while the person read further up.
    private void ShowBottom()
    {
        if (conv == null) return;
        var visible = !atBottom || conv.HasNewer;
        var unseen = 0;
        var from = items.ToList().FindLastIndex(m => m.Key == seen);
        if (from >= 0) unseen = items.Skip(from + 1).Count(m => !m.Mine && !m.Notice);
        if (unseen != shownUnseen)
        {
            shownUnseen = unseen;
            bottomText.Text = unseen == 1 ? "1 neue Nachricht" : $"{unseen} neue Nachrichten";
            bottomText.Visibility = unseen > 0 ? Visibility.Visible : Visibility.Collapsed;
            bottom.Style = unseen > 0 ? (Style)Application.Current.Resources["AccentButtonStyle"] : null;
            ToolTipService.SetToolTip(bottom, unseen > 0 ? bottomText.Text : "Zu den neuesten Nachrichten");
        }
        bottom.Show(visible);
        bottom.Translation = new System.Numerics.Vector3(0, visible ? 0 : 10, 24);
    }

    public void FocusComposer() => composer.FocusText();

    public void Compose(string text) => composer.SetText(text);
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
        var clear = new SolidColorBrush(Colors.Transparent);
        foreach (var key in new[] { "TextControlBackgroundPointerOver", "TextControlBackgroundFocused", "TextControlBorderBrush", "TextControlBorderBrushPointerOver", "TextControlBorderBrushFocused" })
            box.Resources[key] = clear;
        box.Resources["TextControlBorderThemeThicknessFocused"] = new Thickness(0);
        send = new Button
        {
            Content = Ui.Icon("\uE724", 14),
            Padding = new Thickness(9, 6, 9, 6),
            CornerRadius = new CornerRadius(6),
            Margin = new Thickness(0, 0, 2, 2),
            Style = (Style)Application.Current.Resources["AccentButtonStyle"],
            IsEnabled = false,
        };
        ToolTipService.SetToolTip(send, "Senden (Enter)");
        send.Click += (_, _) => Send();
        Ui.Springy(send);
        box.Fades(0.25);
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
        var tools = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 2, Margin = new Thickness(4, 0, 0, 0) };
        tools.Children.Add(Ui.IconButton("\uE910", "Person erwähnen (@)", () =>
        {
            box.Text += box.Text.Length == 0 || box.Text.EndsWith(' ') || box.Text.EndsWith('\n') ? "@" : " @";
            box.SelectionStart = box.Text.Length;
            FocusText();
        }, 13));
        var emoji = Ui.IconButton("\uE76E", "Emoji", () => { }, 13);
        var flyout = new Flyout();
        var grid = new GridView { MaxWidth = 320, MaxHeight = 260, SelectionMode = ListViewSelectionMode.None, IsItemClickEnabled = true };
        foreach (var e in Ui.Emoji) grid.Items.Add(new TextBlock { Text = e, FontSize = 22, Width = 30, TextAlignment = TextAlignment.Center });
        grid.ItemClick += (_, args) =>
        {
            if (args.ClickedItem is TextBlock t)
            {
                box.Text += t.Text;
                box.SelectionStart = box.Text.Length;
            }
            flyout.Hide();
            FocusText();
        };
        flyout.Content = grid;
        emoji.Flyout = flyout;
        tools.Children.Add(emoji);
        Grid.SetRow(tools, 1);
        frame.Children.Add(tools);
        Grid.SetColumn(send, 1);
        send.VerticalAlignment = VerticalAlignment.Bottom;
        frame.Children.Add(send);
        if (thread)
        {
            also.Margin = new Thickness(80, 0, 0, 0);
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

    public void Reset(string key)
    {
        if (draftKey != null)
        {
            if (Trimmed.Length > 0) Drafts[draftKey] = (box.Text, new Dictionary<string, PersonView>(chosen));
            else Drafts.Remove(draftKey);
        }
        draftKey = key;
        chosen.Clear();
        if (Drafts.TryGetValue(key, out var draft))
        {
            foreach (var (name, person) in draft.Mentions) chosen[name] = person;
            box.Text = draft.Text;
            box.SelectionStart = box.Text.Length;
            box.Opacity = 0;
            DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, () => box.Opacity = 1);
        }
        else box.Text = "";
        also.IsChecked = false;
        FocusText();
    }

    /// Unsent text per conversation, so switching away keeps what the person had begun.
    private static readonly Dictionary<string, (string Text, Dictionary<string, PersonView> Mentions)> Drafts = [];
    private string? draftKey;

    public void SetText(string text)
    {
        box.Text = text;
        box.SelectionStart = text.Length;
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
        if (e.Key == Windows.System.VirtualKey.Up && box.Text.Length == 0 && Model.Current is { } m && (thread ? m.Thread : m.Conversation)?.LastMine() is string last)
        {
            m.Edit(last);
            e.Handled = true;
            return;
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
