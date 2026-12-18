using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using uniffi.openteams_engine;
using Windows.System;

namespace OpenTeams;

internal static class AssistantUi
{
    /// The assistant's mark: a rounded square in its gradient with a spark.
    public static Border Mark(double size = 18) => new()
    {
        Width = size,
        Height = size,
        CornerRadius = new CornerRadius(size * 0.28),
        Background = new LinearGradientBrush
        {
            StartPoint = new Windows.Foundation.Point(0, 0),
            EndPoint = new Windows.Foundation.Point(1, 1),
            GradientStops =
            {
                new GradientStop { Color = Ui.Rgb(0x7C3AED), Offset = 0 },
                new GradientStop { Color = Ui.Rgb(0x2563EB), Offset = 1 },
            },
        },
        Child = new TextBlock
        {
            Text = "\u2726",
            FontFamily = new FontFamily("Segoe UI Symbol"),
            FontSize = size * 0.55,
            Foreground = new SolidColorBrush(Colors.White),
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        },
    };

    /// Changes that wait for the person's decision.
    public static Border Waiting(uint count)
    {
        var badge = new Border
        {
            MinWidth = 18,
            Height = 18,
            CornerRadius = new CornerRadius(9),
            Padding = new Thickness(5, 0, 5, 0),
            Background = new SolidColorBrush(Windows.UI.Color.FromArgb(255, 0xF5, 0x9E, 0x0B)),
            VerticalAlignment = VerticalAlignment.Center,
            Child = new TextBlock { Text = count.ToString(), FontSize = 11, FontWeight = FontWeights.Bold, Foreground = new SolidColorBrush(Colors.White), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center },
        };
        ToolTipService.SetToolTip(badge, L(count: (int)count, "%@ changes wait for your decision"));
        return badge;
    }

    /// A reply being written.
    public static FrameworkElement Running()
    {
        var dot = new Microsoft.UI.Xaml.Shapes.Ellipse { Width = 7, Height = 7, Fill = Ui.Accent, VerticalAlignment = VerticalAlignment.Center };
        ToolTipService.SetToolTip(dot, L("Writing a reply"));
        return dot;
    }

    /// A chat in a list: its title, whether a reply is being written, what waits, when.
    public static Grid ChatRow(AssistantChatRow chat, bool when, double indent = 0)
    {
        var g = new Grid { ColumnSpacing = 6, Padding = new Thickness(indent, 0, 0, 0) };
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var title = Ui.Label(chat.Title, indent > 0 ? 12.5 : 14, chat.Selected || indent == 0 ? null : Ui.Secondary);
        title.VerticalAlignment = VerticalAlignment.Center;
        g.Children.Add(title);
        if (chat.Running)
        {
            var dot = Running();
            Grid.SetColumn(dot, 1);
            g.Children.Add(dot);
        }
        if (chat.Waiting > 0)
        {
            var w = Waiting(chat.Waiting);
            Grid.SetColumn(w, 2);
            g.Children.Add(w);
        }
        if (when)
        {
            var t = Ui.Label(chat.When, 12, Ui.Tertiary);
            t.VerticalAlignment = VerticalAlignment.Center;
            Grid.SetColumn(t, 3);
            g.Children.Add(t);
        }
        ToolTipService.SetToolTip(g, chat.Title);
        return g;
    }
}

/// A chat with the assistant: in the main pane like a direct message, or beside a conversation.
internal sealed class AssistantPanel : UserControl
{
    private readonly bool beside;
    private readonly Grid root = new();
    private readonly TextBlock title = new() { FontSize = 15, FontWeight = FontWeights.SemiBold, TextTrimming = TextTrimming.CharacterEllipsis };
    private readonly TextBlock subtitle = new() { FontSize = 12, TextTrimming = TextTrimming.CharacterEllipsis };
    private readonly StackPanel lines = new() { Spacing = 16, Padding = new Thickness(18) };
    private readonly ScrollViewer scroll = new() { HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled };
    private readonly TextBox input = new() { AcceptsReturn = true, TextWrapping = TextWrapping.Wrap, MaxHeight = 180, BorderThickness = new Thickness(0), Background = new SolidColorBrush(Colors.Transparent) };
    private readonly Button send = Composer.SendButton();
    private readonly Button stop = new() { Content = Ui.Icon("\uE71A", 14), Width = 32, Height = 28, Padding = new Thickness(0) };
    private readonly Button expand;
    private readonly Dictionary<string, (string Signature, UIElement Element)> drawn = [];
    private string? shownChat = "";
    private AssistantChatView? chat;

    private static Model Model => Model.Current;

    public AssistantPanel(bool beside)
    {
        this.beside = beside;
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(56) });
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        var header = new Grid { Padding = new Thickness(18, 0, 8, 0), ColumnSpacing = 10, BorderBrush = Ui.Divider, BorderThickness = new Thickness(0, 0, 0, 1) };
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var mark = AssistantUi.Mark(beside ? 22 : 26);
        mark.VerticalAlignment = VerticalAlignment.Center;
        header.Children.Add(mark);
        var heading = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        heading.Children.Add(title);
        subtitle.Foreground = Ui.Secondary;
        heading.Children.Add(subtitle);
        Grid.SetColumn(heading, 1);
        header.Children.Add(heading);
        var actions = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 2, VerticalAlignment = VerticalAlignment.Center };
        expand = Ui.IconButton(beside ? "\uE740" : "\uE70F", beside ? L("Open large as a chat") : L("New chat"), () =>
        {
            if (this.beside && chat?.Id is string id) Model.Engine.OpenAssistant(id);
            else Model.Engine.NewAssistantChat();
        });
        if (beside) actions.Children.Add(Ui.IconButton("\uE70F", L("New chat"), () => Model.Engine.NewAssistantChat(), 16));
        actions.Children.Add(expand);
        if (beside) actions.Children.Add(Ui.IconButton("\uE711", L("Close assistant (Ctrl+J)"), () => Model.Engine.CloseAssistant()));
        else actions.Children.Add(Ui.IconButton("\uE8FD", L("All chats"), () => Model.Engine.AllAssistantChats()));
        Grid.SetColumn(actions, 2);
        header.Children.Add(actions);
        root.Children.Add(header);

        scroll.Content = lines;
        Grid.SetRow(scroll, 1);
        root.Children.Add(scroll);

        // Written in like the conversation's composer: the text, and under it the send button.
        var box = new Grid { Background = Ui.Theme("ControlFillColorDefaultBrush"), CornerRadius = new CornerRadius(8) };
        Composer.Frame(box, false);
        box.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        box.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        foreach (var key in new[] { "TextControlBackgroundPointerOver", "TextControlBackgroundFocused", "TextControlBorderBrush", "TextControlBorderBrushPointerOver", "TextControlBorderBrushFocused" })
            input.Resources[key] = new SolidColorBrush(Colors.Transparent);
        input.Resources["TextControlBorderThemeThicknessFocused"] = new Thickness(0);
        input.GotFocus += (_, _) => Composer.Frame(box, true);
        input.LostFocus += (_, _) => Composer.Frame(box, false);
        box.Children.Add(input);
        ToolTipService.SetToolTip(send, L("Send (Enter)"));
        AutomationProperties.SetName(send, L("Send"));
        ToolTipService.SetToolTip(stop, L("Stop"));
        AutomationProperties.SetName(stop, L("Stop"));
        send.Click += (_, _) => Send();
        stop.Click += (_, _) => Model.Engine.StopAssistant();
        var buttons = new Grid { HorizontalAlignment = HorizontalAlignment.Right, Margin = new Thickness(0, 2, 0, 0) };
        buttons.Children.Add(send);
        buttons.Children.Add(stop);
        Grid.SetRow(buttons, 1);
        box.Children.Add(buttons);
        var dock = new Grid { Padding = new Thickness(16, 6, 16, 16) };
        dock.Children.Add(box);
        Grid.SetRow(dock, 2);
        root.Children.Add(dock);

        input.TextChanged += (_, _) => send.IsEnabled = CanSend;
        input.PreviewKeyDown += (_, e) =>
        {
            var shift = Microsoft.UI.Input.InputKeyboardSource.GetKeyStateForCurrentThread(VirtualKey.Shift).HasFlag(Windows.UI.Core.CoreVirtualKeyStates.Down);
            if (e.Key == VirtualKey.Enter && !shift)
            {
                Send();
                e.Handled = true;
            }
        };
        Content = root;
    }

    private bool CanSend => chat is { Busy: false, Loading: false } && input.Text.Trim().Length > 0;

    private void Send()
    {
        if (!CanSend) return;
        Model.Engine.SendToAssistant(input.Text.Replace("\r\n", "\n").Replace('\r', '\n'));
        input.Text = "";
    }

    /// Sends a question as if typed, for the starts offered and the tour.
    public void Ask(string text)
    {
        input.Text = text;
        Send();
    }

    public void FocusInput() => DispatcherQueue.TryEnqueue(() => input.Focus(FocusState.Programmatic));

    public void Update(AssistantView a)
    {
        var c = a.Chat;
        chat = c;
        title.Text = beside ? a.Name : c.Title;
        subtitle.Text = beside ? (c.Context is string ctx ? L("Beside %@", ctx) : L("Your assistant")) : L("With %@ · only visible to you", a.Name);
        input.PlaceholderText = c.Placeholder;
        send.Visibility = c.Busy ? Visibility.Collapsed : Visibility.Visible;
        stop.Visibility = c.Busy ? Visibility.Visible : Visibility.Collapsed;
        send.IsEnabled = CanSend;
        expand.Visibility = beside && c.Id == null ? Visibility.Collapsed : Visibility.Visible;

        var key = c.Id ?? "new";
        if (key != shownChat)
        {
            shownChat = key;
            drawn.Clear();
            lines.Children.Clear();
            FocusInput();
        }
        var wanted = new List<(string Id, string Signature, Func<UIElement> Make)>();
        if (c.About is MessageView about) wanted.Add(("about", about.Id, () => About(about)));
        if (c.Loading && c.Lines.Length == 0) wanted.Add(("loading", "", () => new ProgressRing { IsActive = true, Width = 20, Height = 20, Margin = new Thickness(24) }));
        else if (c.Lines.Length == 0) wanted.Add(("intro", a.Name + c.Context, () => Intro(a.Name, c.Context)));
        foreach (var line in c.Lines)
        {
            var sig = $"{line.Kind}|{line.Streaming}|{string.Concat(line.Spans.Select(s => $"{(int)s.Kind}:{s.Text}|"))}|{string.Concat(line.Steps.Select(s => $"{s.Label}:{s.State}|"))}";
            wanted.Add((line.Id, sig, () => Line(line)));
        }
        foreach (var p in c.Pending) wanted.Add(("p:" + p.Id, $"{p.Summary}|{p.Deciding}", () => Pending(p, a.Name)));
        if (c.Consent is AssistantConsentView consent) wanted.Add(("consent", consent.Text, () => Consent(consent)));

        var atEnd = scroll.VerticalOffset >= scroll.ScrollableHeight - 40;
        var keep = new HashSet<string>(wanted.Select(w => w.Id));
        foreach (var gone in drawn.Keys.Where(k => !keep.Contains(k)).ToList())
        {
            lines.Children.Remove(drawn[gone].Element);
            drawn.Remove(gone);
        }
        for (var i = 0; i < wanted.Count; i++)
        {
            var (id, sig, make) = wanted[i];
            if (!drawn.TryGetValue(id, out var have) || have.Signature != sig)
            {
                var element = make();
                if (drawn.TryGetValue(id, out var old)) lines.Children.Remove(old.Element);
                drawn[id] = (sig, element);
                lines.Children.Insert(Math.Min(i, lines.Children.Count), element);
            }
            else if (lines.Children.IndexOf(have.Element) != i)
            {
                lines.Children.Remove(have.Element);
                lines.Children.Insert(Math.Min(i, lines.Children.Count), have.Element);
            }
        }
        if (atEnd) DispatcherQueue.TryEnqueue(() => scroll.ChangeView(null, scroll.ScrollableHeight, null, true));
    }

    private UIElement Intro(string name, string? context)
    {
        var panel = new StackPanel { Spacing = 10, Margin = new Thickness(0, beside ? 8 : 40, 0, 0), MaxWidth = 720, HorizontalAlignment = HorizontalAlignment.Left };
        panel.Children.Add(AssistantUi.Mark(36).Also(m => m.HorizontalAlignment = HorizontalAlignment.Left));
        panel.Children.Add(Ui.Label(beside ? L("Ask %1$@ about %2$@", name, context ?? L("this conversation")) : L("Chat with %@", name), 18, bold: true));
        panel.Children.Add(new TextBlock
        {
            Text = beside
                ? L("%@ sees what is here, summarises and writes drafts into your message field. You send them.", name)
                : L("The same assistant as on the web, with your permissions. It asks you before it changes anything."),
            Foreground = Ui.Secondary,
            TextWrapping = TextWrapping.Wrap,
        });
        var starts = beside && context != null
            ? new[] { L("Summarise the most important points"), L("What is still open here?"), L("Draft a reply to the last message") }
            : new[] { L("What can you do for me?"), L("What did I miss?") };
        var chips = new VariableSizedWrapGrid { Orientation = Orientation.Horizontal };
        foreach (var start in starts)
        {
            var b = new Button { Content = start, Margin = new Thickness(0, 0, 6, 6), FontSize = 12 };
            b.Click += (_, _) => Ask(start);
            chips.Children.Add(b);
        }
        panel.Children.Add(chips);
        return panel;
    }

    private static UIElement About(MessageView m)
    {
        var g = new Grid { ColumnSpacing = 8, Padding = new Thickness(12, 10, 10, 10), Background = Ui.Subtle, CornerRadius = new CornerRadius(8), BorderBrush = Ui.Accent, BorderThickness = new Thickness(3, 0, 0, 0) };
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        g.Children.Add(Ui.Avatar(m.Author, 22).Also(a => a.VerticalAlignment = VerticalAlignment.Top));
        var text = new StackPanel { Spacing = 2 };
        var head = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        head.Children.Add(Ui.Label(m.Author.Name, 12, bold: true));
        head.Children.Add(Ui.Label(m.Time, 12, Ui.Tertiary));
        text.Children.Add(head);
        text.Children.Add(Ui.Rich(m.Spans, maxLines: 6));
        Grid.SetColumn(text, 1);
        g.Children.Add(text);
        return g;
    }

    private UIElement Line(AssistantLineView line)
    {
        switch (line.Kind)
        {
            case AssistantLineKind.Mine:
                // The person's question, on the right on a faint accent.
                return new Border
                {
                    HorizontalAlignment = HorizontalAlignment.Right,
                    MaxWidth = beside ? 280 : 560,
                    Margin = new Thickness(40, 0, 0, 0),
                    Padding = new Thickness(12, 8, 12, 8),
                    CornerRadius = new CornerRadius(8),
                    Background = Ui.AccentTint,
                    Child = Ui.Rich(line.Spans),
                };
            case AssistantLineKind.Error:
                var err = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
                err.Children.Add(Ui.Icon("\uE7BA", 14).Also(i => i.Foreground = new SolidColorBrush(Windows.UI.Color.FromArgb(255, 0xF5, 0x9E, 0x0B))));
                err.Children.Add(Ui.Rich(line.Spans, Ui.Secondary));
                return err;
            default:
                var g = new Grid { ColumnSpacing = 10 };
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                g.Children.Add(AssistantUi.Mark(24).Also(m => m.VerticalAlignment = VerticalAlignment.Top));
                var body = new StackPanel { Spacing = 6 };
                foreach (var step in line.Steps) body.Children.Add(Step(step));
                if (line.Spans.Length > 0) body.Children.Add(Ui.Rich(line.Spans));
                if (line.Streaming) body.Children.Add(Ui.TypingDots());
                Grid.SetColumn(body, 1);
                g.Children.Add(body);
                return g;
        }
    }

    private static UIElement Step(AssistantStepView step)
    {
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        row.Children.Add(step.State switch
        {
            StepState.Done => Ui.Icon("\uE73E", 12).Also(i => i.Foreground = new SolidColorBrush(Windows.UI.Color.FromArgb(255, 0x22, 0xA0, 0x6B))),
            StepState.Failed => Ui.Icon("\uE711", 12).Also(i => i.Foreground = new SolidColorBrush(Windows.UI.Color.FromArgb(255, 0xDC, 0x26, 0x26))),
            StepState.Waiting => Ui.Icon("\uE7BA", 12).Also(i => i.Foreground = new SolidColorBrush(Windows.UI.Color.FromArgb(255, 0xF5, 0x9E, 0x0B))),
            _ => new ProgressRing { IsActive = true, Width = 12, Height = 12 },
        });
        row.Children.Add(Ui.Label(step.Label, 12, Ui.Secondary));
        return row;
    }

    // Asked once before the assistant sends anything to the AI; "Not now" sends nothing.
    private static UIElement Consent(AssistantConsentView consent)
    {
        var accent = (SolidColorBrush)Application.Current.Resources["AccentFillColorDefaultBrush"];
        var tint = accent.Color;
        var card = new StackPanel { Spacing = 8, Padding = new Thickness(12), CornerRadius = new CornerRadius(10), BorderThickness = new Thickness(1) };
        card.Background = new SolidColorBrush(Windows.UI.Color.FromArgb(20, tint.R, tint.G, tint.B));
        card.BorderBrush = new SolidColorBrush(Windows.UI.Color.FromArgb(90, tint.R, tint.G, tint.B));
        card.Children.Add(new TextBlock { Text = consent.Title, FontWeight = FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap });
        card.Children.Add(new TextBlock { Text = consent.Text, TextWrapping = TextWrapping.Wrap });
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, HorizontalAlignment = HorizontalAlignment.Right };
        var no = new Button { Content = consent.No };
        no.Click += (_, _) => Model.Engine.AnswerAssistantConsent(false);
        var yes = new Button { Content = consent.Yes, Style = (Style)Application.Current.Resources["AccentButtonStyle"] };
        yes.Click += (_, _) => Model.Engine.AnswerAssistantConsent(true);
        buttons.Children.Add(no);
        buttons.Children.Add(yes);
        card.Children.Add(buttons);
        return card;
    }

    private static UIElement Pending(AssistantPendingView p, string name)
    {
        var amber = Windows.UI.Color.FromArgb(255, 0xF5, 0x9E, 0x0B);
        var card = new StackPanel { Spacing = 8, Padding = new Thickness(12), CornerRadius = new CornerRadius(10), BorderThickness = new Thickness(1) };
        card.Background = new SolidColorBrush(Windows.UI.Color.FromArgb(24, amber.R, amber.G, amber.B));
        card.BorderBrush = new SolidColorBrush(Windows.UI.Color.FromArgb(90, amber.R, amber.G, amber.B));
        card.Children.Add(Ui.Label(L("%@ would like to change something", name), 12, new SolidColorBrush(amber), bold: true));
        card.Children.Add(new TextBlock { Text = p.Summary, TextWrapping = TextWrapping.Wrap });
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, HorizontalAlignment = HorizontalAlignment.Right };
        if (p.Deciding) buttons.Children.Add(new ProgressRing { IsActive = true, Width = 16, Height = 16 });
        var reject = new Button { Content = L("Decline"), IsEnabled = !p.Deciding };
        reject.Click += (_, _) => Model.Engine.DecideAssistant(p.Id, false);
        var allow = new Button { Content = L("Allow"), IsEnabled = !p.Deciding, Style = (Style)Application.Current.Resources["AccentButtonStyle"] };
        allow.Click += (_, _) => Model.Engine.DecideAssistant(p.Id, true);
        buttons.Children.Add(reject);
        buttons.Children.Add(allow);
        card.Children.Add(buttons);
        return card;
    }
}

/// Every chat with the assistant, newest first, searchable by title and what was said.
internal sealed class AssistantChats : UserControl
{
    private readonly TextBlock heading = new() { FontSize = 15, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center };
    private readonly TextBox query = new() { PlaceholderText = L("Search chats"), MaxWidth = 720 };
    private readonly ListView list = new() { SelectionMode = ListViewSelectionMode.None, IsItemClickEnabled = true, MaxWidth = 740 };
    private readonly TextBlock empty = new() { Foreground = Ui.Secondary, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(30) };
    private string shape = "";

    private static Model Model => Model.Current;

    public AssistantChats()
    {
        var root = new Grid();
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(56) });
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        var header = new Grid { Padding = new Thickness(18, 0, 12, 0), ColumnSpacing = 10, BorderBrush = Ui.Divider, BorderThickness = new Thickness(0, 0, 0, 1) };
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        header.Children.Add(AssistantUi.Mark(26).Also(m => m.VerticalAlignment = VerticalAlignment.Center));
        Grid.SetColumn(heading, 1);
        header.Children.Add(heading);
        var add = new Button { Content = L("New chat"), VerticalAlignment = VerticalAlignment.Center };
        add.Click += (_, _) => Model.Engine.NewAssistantChat();
        Grid.SetColumn(add, 2);
        header.Children.Add(add);
        root.Children.Add(header);
        var search = new Grid { Padding = new Thickness(16, 14, 16, 8) };
        search.Children.Add(query);
        Grid.SetRow(search, 1);
        root.Children.Add(search);
        var body = new Grid();
        body.Children.Add(list);
        body.Children.Add(empty);
        Grid.SetRow(body, 2);
        root.Children.Add(body);
        query.TextChanged += async (_, _) =>
        {
            var asked = query.Text;
            await Task.Delay(200);
            if (asked == query.Text) Model.Engine.SearchAssistantChats(asked);
        };
        list.ItemClick += (_, e) =>
        {
            if (e.ClickedItem is FrameworkElement { Tag: string id }) Model.Engine.OpenAssistant(id);
        };
        Content = root;
    }

    public void FocusQuery() => DispatcherQueue.TryEnqueue(() => query.Focus(FocusState.Programmatic));

    public void Update(AssistantView a)
    {
        heading.Text = L("Chats with %@", a.Name);
        var rows = query.Text.Trim().Length == 0 ? a.Chats : a.Found;
        var next = string.Join('|', rows.Select(r => $"{r.Id}:{r.Title}:{r.Running}:{r.Waiting}:{r.When}"));
        if (next != shape)
        {
            shape = next;
            list.Items.Clear();
            foreach (var r in rows)
            {
                var row = AssistantUi.ChatRow(r, true);
                row.Tag = r.Id;
                row.Padding = new Thickness(4, 8, 4, 8);
                list.Items.Add(row);
            }
        }
        empty.Text = a.Searching ? L("Searching …") : query.Text.Trim().Length > 0 ? L("Nothing found") : L("No chats yet");
        empty.Visibility = rows.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
    }
}
