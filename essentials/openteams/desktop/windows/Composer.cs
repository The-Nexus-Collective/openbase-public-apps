using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using uniffi.openteams_engine;
using Windows.ApplicationModel.DataTransfer;
using Windows.Graphics.Imaging;
using Windows.Storage;
using Windows.Storage.Pickers;
using Windows.System;

namespace OpenTeams;

/// Where the person writes, in Markdown as the web writes it. Enter sends, Shift+Enter starts a
/// new line (and carries a list on); `@` suggests people, whose names stay readable here and
/// become mentions when the message is sent, and `:` with two letters of a name suggests emoji.
/// Aa shows the formatting bar; files come from +, Ctrl+O, paste or drop.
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
        IsSpellCheckEnabled = true,
    };
    private readonly Button send;
    private readonly CheckBox also = new() { Content = L("Also send to the channel"), FontSize = 12, MinWidth = 0, Margin = new Thickness(6, 0, 0, 0) };
    private readonly ListView mentions = new() { SelectionMode = ListViewSelectionMode.Single, IsItemClickEnabled = true, MaxHeight = 260 };
    private readonly Border mentionPanel;
    private readonly Grid formatBar = new() { Visibility = Visibility.Collapsed, Padding = new Thickness(2, 0, 2, 4) };
    private readonly ToggleButton formatToggle;
    private readonly StackPanel chips = new() { Orientation = Orientation.Horizontal, Spacing = 8, Padding = new Thickness(6, 6, 6, 2) };
    private readonly ScrollViewer chipScroll;
    private readonly Grid frame;
    private readonly Dictionary<string, PersonView> chosen = [];
    private PersonView[] candidates = [];
    /// `@channel` and `@here`, offered below the people in a channel.
    private EveryoneMention[] everyone = [];
    /// The emoji offered for the `:name` typed before the caret, when no one is.
    private EmojiSearch? emojiFound;
    private EmojiChoice[] emojiChoices = [];
    private int Offered => candidates.Length + everyone.Length + emojiChoices.Length;
    /// The text's length before its last change: one more now means one character was typed.
    private int length;
    /// An input method is composing a character, which only it may change.
    private bool composing;
    private AttachmentView[] files = [];
    private string filesShape = "";

    public Composer(bool thread)
    {
        this.thread = thread;
        var clear = new SolidColorBrush(Colors.Transparent);
        foreach (var key in new[] { "TextControlBackgroundPointerOver", "TextControlBackgroundFocused", "TextControlBorderBrush", "TextControlBorderBrushPointerOver", "TextControlBorderBrushFocused" })
            box.Resources[key] = clear;
        box.Resources["TextControlBorderThemeThicknessFocused"] = new Thickness(0);
        send = SendButton();
        ToolTipService.SetToolTip(send, L("Send (Enter)"));
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(send, L("Send"));
        send.Click += (_, _) => Send();
        Ui.Springy(send);
        box.Fades(0.25);
        box.TextChanged += (_, _) => Changed();
        box.TextCompositionStarted += (_, _) => composing = true;
        box.TextCompositionEnded += (_, _) => composing = false;
        box.PreviewKeyDown += OnKey;
        box.Paste += OnPaste;
        mentions.ItemClick += (_, e) =>
        {
            if (e.ClickedItem is FrameworkElement { Tag: PersonView p }) Pick(p);
            else if (e.ClickedItem is FrameworkElement { Tag: EveryoneMention w }) Pick(w);
            else if (e.ClickedItem is FrameworkElement { Tag: EmojiChoice c }) Pick(c);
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

        BuildFormatBar();
        chipScroll = new ScrollViewer
        {
            Content = chips,
            HorizontalScrollMode = ScrollMode.Auto,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Auto,
            VerticalScrollMode = ScrollMode.Disabled,
            VerticalScrollBarVisibility = ScrollBarVisibility.Disabled,
            Visibility = Visibility.Collapsed,
        };

        // A channel's composer has every tool; a thread's the ones a reply needs, and the choice
        // to send it to the channel too.
        var tools = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 2, VerticalAlignment = VerticalAlignment.Center };
        tools.Children.Add(Tool(AddButton()));
        formatToggle = new ToggleButton
        {
            Content = new TextBlock { Text = "Aa", FontSize = 13, FontWeight = FontWeights.SemiBold },
            Background = clear,
            BorderThickness = new Thickness(0),
        };
        ToolTipService.SetToolTip(formatToggle, L("Formatting"));
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(formatToggle, L("Formatting"));
        formatToggle.Click += (_, _) =>
        {
            formatBar.Visibility = formatToggle.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
            FocusText();
        };
        if (!thread) tools.Children.Add(Tool(formatToggle));
        tools.Children.Add(Tool(EmojiButton()));
        tools.Children.Add(Tool(Ui.IconButton("\uE910", L("Mention someone (@)"), () =>
        {
            box.Text += box.Text.Length == 0 || box.Text.EndsWith(' ') || box.Text.EndsWith('\r') ? "@" : " @";
            box.SelectionStart = box.Text.Length;
            FocusText();
        }, 16)));
        if (!thread) tools.Children.Add(Tool(Ui.IconButton("\uE714", L("Start meeting"), () => Model.Current.Engine.StartMeeting(), 16)));
        else tools.Children.Add(also);

        var bottom = new Grid { Margin = new Thickness(0, 2, 0, 0) };
        bottom.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        bottom.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        bottom.Children.Add(tools);
        Grid.SetColumn(send, 1);
        bottom.Children.Add(send);

        frame = new Grid
        {
            Background = Ui.Theme("ControlFillColorDefaultBrush"),
            CornerRadius = new CornerRadius(8),
            AllowDrop = true,
        };
        Lit(false);
        for (var i = 0; i < 4; i++) frame.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        frame.Children.Add(formatBar);
        Grid.SetRow(chipScroll, 1);
        frame.Children.Add(chipScroll);
        Grid.SetRow(box, 2);
        frame.Children.Add(box);
        Grid.SetRow(bottom, 3);
        frame.Children.Add(bottom);
        box.GotFocus += (_, _) => Lit(true);
        box.LostFocus += (_, _) => Lit(false);
        frame.AddHandler(DragOverEvent, new DragEventHandler(OnDragOver), true);
        frame.AddHandler(DropEvent, new DragEventHandler(OnDrop), true);
        frame.DragLeave += (_, _) => Lit(box.FocusState != FocusState.Unfocused);

        var panel = new StackPanel { Padding = new Thickness(16, 6, 16, 16) };
        panel.Children.Add(mentionPanel);
        panel.Children.Add(frame);
        Content = panel;
    }

    /// The frame of a Fluent text field: a line under it, the accent and twice as thick while
    /// the person writes here (or drags a file onto it). The padding gives back what the thicker
    /// line takes, so the text does not move.
    private void Lit(bool on) => Frame(frame, on);

    public static void Frame(Grid frame, bool on)
    {
        frame.BorderBrush = Ui.Theme(on ? "TextControlBorderBrushFocused" : "TextControlBorderBrush");
        frame.BorderThickness = new Thickness(1, 1, 1, on ? 2 : 1);
        frame.Padding = new Thickness(6, 6, 6, on ? 3 : 4);
    }

    /// A tool under the text: 30 by 28, as Fluent's command bar draws them.
    private static Control Tool(Control tool)
    {
        tool.Width = 30;
        tool.Height = 28;
        tool.Padding = new Thickness(0);
        return tool;
    }

    /// Quiet while there is nothing to send; the accent once there is.
    public static Button SendButton()
    {
        var send = new Button
        {
            Content = Ui.Icon("\uE724", 14),
            Width = 32,
            Height = 28,
            Padding = new Thickness(0),
            Style = (Style)Application.Current.Resources["AccentButtonStyle"],
            IsEnabled = false,
            VerticalAlignment = VerticalAlignment.Center,
        };
        var clear = new SolidColorBrush(Colors.Transparent);
        send.Resources["AccentButtonBackgroundDisabled"] = clear;
        send.Resources["AccentButtonBorderBrushDisabled"] = clear;
        send.Resources["AccentButtonForegroundDisabled"] = Ui.Secondary;
        return send;
    }

    private void BuildFormatBar()
    {
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 2 };
        void Add(UIElement content, string tip, Format format)
        {
            var b = new Button { Content = content, Padding = new Thickness(7, 4, 7, 4), MinWidth = 30, Background = new SolidColorBrush(Colors.Transparent), BorderThickness = new Thickness(0) };
            ToolTipService.SetToolTip(b, tip);
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(b, tip);
            b.Click += (_, _) => Apply(format);
            row.Children.Add(b);
        }
        TextBlock Letter(string text, Action<TextBlock>? style = null)
        {
            var t = new TextBlock { Text = text, FontSize = 14 };
            style?.Invoke(t);
            return t;
        }
        void Gap() => row.Children.Add(new Border { Width = 1, Height = 16, Background = Ui.Divider, Margin = new Thickness(3, 0, 3, 0) });

        Add(Letter("B", t => t.FontWeight = FontWeights.Bold), L("Bold (Ctrl+B)"), Format.Bold);
        Add(Letter("I", t => t.FontStyle = Windows.UI.Text.FontStyle.Italic), L("Italic (Ctrl+I)"), Format.Italic);
        Add(Letter("S", t => t.TextDecorations = Windows.UI.Text.TextDecorations.Strikethrough), L("Strikethrough (Ctrl+Shift+X)"), Format.Strike);
        Gap();
        Add(Ui.Icon("\uE71B", 14), L("Link (Ctrl+Shift+U)"), Format.Link);
        Gap();
        Add(Letter("1.", t => t.FontSize = 13), L("Numbered list (Ctrl+Shift+7)"), Format.Numbered);
        Add(Letter("•", t => t.FontSize = 16), L("Bulleted list (Ctrl+Shift+8)"), Format.Bullet);
        Gap();
        Add(Letter("\u201C", t => t.FontSize = 18), L("Quote (Ctrl+Shift+9)"), Format.Quote);
        Gap();
        Add(Ui.Icon("\uE943", 14), L("Code (Ctrl+Shift+C)"), Format.Code);
        Add(Letter("{ }", t => t.FontFamily = new FontFamily("Cascadia Mono, Consolas")), L("Code block (Ctrl+Alt+Shift+C)"), Format.CodeBlock);
        formatBar.Children.Add(row);
    }

    private Button AddButton()
    {
        var add = Ui.IconButton("\uE710", L("Attach"), () => { }, 16);
        var menu = new MenuFlyout { Placement = FlyoutPlacementMode.TopEdgeAlignedLeft };
        var upload = new MenuFlyoutItem { Text = L("Upload a file from the computer …"), Icon = new FontIcon { Glyph = "\uE898" }, KeyboardAcceleratorTextOverride = KeyNames("Ctrl+O") };
        upload.Click += (_, _) => _ = ChooseFiles();
        var snippet = new MenuFlyoutItem { Text = L("Text snippet"), Icon = new FontIcon { Glyph = "\uE943" }, KeyboardAcceleratorTextOverride = KeyNames("Ctrl+Alt+Shift+C") };
        snippet.Click += (_, _) => Apply(Format.CodeBlock);
        menu.Items.Add(upload);
        menu.Items.Add(snippet);
        add.Flyout = menu;
        return add;
    }

    private Button EmojiButton()
    {
        var emoji = Ui.IconButton("\uE76E", L("Emoji"), () => { }, 16);
        var flyout = new Flyout();
        var grid = new GridView { MaxWidth = 320, MaxHeight = 260, SelectionMode = ListViewSelectionMode.None, IsItemClickEnabled = true };
        foreach (var e in Ui.Emoji) grid.Items.Add(new TextBlock { Text = e, FontSize = 22, Width = 30, TextAlignment = TextAlignment.Center });
        grid.ItemClick += (_, args) =>
        {
            if (args.ClickedItem is TextBlock t) Insert(t.Text);
            flyout.Hide();
            FocusText();
        };
        flyout.Content = grid;
        emoji.Flyout = flyout;
        return emoji;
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

    public void AddDraft(string text)
    {
        SetText(box.Text.Trim().Length == 0 ? text : box.Text.TrimEnd() + "\r\r" + text);
    }

    public void Formatting(bool shown)
    {
        formatToggle.IsChecked = shown;
        formatBar.Visibility = shown ? Visibility.Visible : Visibility.Collapsed;
    }

    public void FocusText() => DispatcherQueue.TryEnqueue(() => box.Focus(FocusState.Programmatic));

    /// The files in the composer, as the engine has them.
    public void Files(AttachmentView[] next)
    {
        files = next;
        var shape = string.Join("|", next.Select(f => $"{f.Id}:{f.State}"));
        if (shape != filesShape)
        {
            filesShape = shape;
            chips.Children.Clear();
            foreach (var f in next) chips.Children.Add(Chip(f));
            chipScroll.Visibility = next.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
        }
        Enable();
    }

    private UIElement Chip(AttachmentView file)
    {
        var picture = new Grid { Width = 36, Height = 36, CornerRadius = new CornerRadius(6), Background = Ui.Subtle };
        if (file.Image)
        {
            picture.Children.Add(new Image
            {
                Source = new BitmapImage(new Uri(file.Path)) { DecodePixelWidth = 72 },
                Stretch = Stretch.UniformToFill,
            });
        }
        else picture.Children.Add(new FontIcon { Glyph = "\uE8A5", FontSize = 16, Foreground = Ui.AccentText });
        if (file.State == AttachmentState.Uploading)
        {
            picture.Children.Add(new Border { Background = new SolidColorBrush(Argb(0x59000000)) });
            picture.Children.Add(new ProgressRing { IsActive = true, Width = 16, Height = 16, Foreground = new SolidColorBrush(Colors.White) });
        }

        var status = file.State switch
        {
            AttachmentState.Uploading => Ui.Label(L("Uploading …"), 11, Ui.Secondary),
            AttachmentState.Failed => Ui.Label(file.Error ?? L("Upload failed"), 11, new SolidColorBrush(Colors.IndianRed)),
            _ => Ui.Label(file.Size, 11, Ui.Secondary),
        };
        var text = new StackPanel { VerticalAlignment = VerticalAlignment.Center, MaxWidth = 170 };
        var name = Ui.Label(file.Name, 13);
        name.FontWeight = FontWeights.SemiBold;
        text.Children.Add(name);
        text.Children.Add(status);

        var remove = Ui.IconButton("\uE711", L("Remove"), () => Model.Current.Engine.RemoveAttachment(thread, file.Id), 10);
        remove.VerticalAlignment = VerticalAlignment.Center;

        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        row.Children.Add(picture);
        row.Children.Add(text);
        row.Children.Add(remove);
        return new Border
        {
            Child = row,
            Padding = new Thickness(5, 5, 2, 5),
            CornerRadius = new CornerRadius(8),
            Background = Ui.Card,
            BorderBrush = file.State == AttachmentState.Failed ? new SolidColorBrush(Colors.IndianRed) : Ui.Stroke,
            BorderThickness = new Thickness(1),
        };
    }

    private static Windows.UI.Color Argb(uint argb) => Windows.UI.Color.FromArgb((byte)(argb >> 24), (byte)(argb >> 16), (byte)(argb >> 8), (byte)argb);

    private string Trimmed => box.Text.Trim();

    // A file still uploading goes with the message once it is up; a refused one has to come out.
    private bool Refused => files.Any(f => f.State == AttachmentState.Failed);

    private void Enable()
    {
        send.IsEnabled = (Trimmed.Length > 0 || files.Length > 0) && !Refused;
        ToolTipService.SetToolTip(send, Refused ? L("Remove the file that cannot be sent") : L("Send (Enter)"));
    }

    private void Changed()
    {
        var typed = box.Text.Length == length + 1;
        length = box.Text.Length;
        // The swap changes the text again, and that change does the rest.
        if (typed && SwapEmoji()) return;
        Enable();
        var engine = Model.Current.Engine;
        engine.Typed(thread, box.Text);
        var q = OpenteamsEngineMethods.MentionQuery(box.Text);
        candidates = q == null ? [] : engine.MentionCandidates(q);
        var conv = thread ? Model.Current.Thread : Model.Current.Conversation;
        everyone = q == null || conv == null ? [] : OpenteamsEngineMethods.EveryoneMentions(conv.Kind, q);
        emojiFound = candidates.Length + everyone.Length == 0 && !composing && box.SelectionLength == 0
            ? OpenteamsEngineMethods.EmojiSearch(box.Text.Replace('\r', '\n'), (uint)box.SelectionStart)
            : null;
        emojiChoices = emojiFound == null ? [] : emojiFound.Choices;
        mentions.Items.Clear();
        foreach (var p in candidates)
        {
            var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Tag = p };
            row.Children.Add(Ui.Avatar(p, 22));
            row.Children.Add(new TextBlock { Text = p.Name, VerticalAlignment = VerticalAlignment.Center });
            mentions.Items.Add(row);
        }
        foreach (var w in everyone)
        {
            var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Tag = w };
            row.Children.Add(new Border { Width = 22, Height = 22, Child = Ui.Icon("\uE789", 14) });
            row.Children.Add(new TextBlock { Text = w.Text, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center });
            row.Children.Add(new TextBlock { Text = w.About, Opacity = 0.7, VerticalAlignment = VerticalAlignment.Center, TextTrimming = TextTrimming.CharacterEllipsis });
            mentions.Items.Add(row);
        }
        var typedLetters = emojiFound == null ? 0 : (int)(emojiFound.End - emojiFound.Start) - 1;
        foreach (var c in emojiChoices) mentions.Items.Add(EmojiRow(c, typedLetters));
        if (Offered > 0) mentions.SelectedIndex = 0;
        mentionPanel.Visibility = Offered > 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    /// An offered emoji: the emoji, then its `:name:` with the typed letters in bold.
    private static StackPanel EmojiRow(EmojiChoice choice, int typed)
    {
        var name = choice.Name;
        var from = Math.Clamp((int)choice.At, 0, name.Length);
        var to = Math.Clamp(from + typed, from, name.Length);
        var title = new TextBlock { VerticalAlignment = VerticalAlignment.Center, TextTrimming = TextTrimming.CharacterEllipsis };
        title.Inlines.Add(new Run { Text = ":" + name[..from] });
        title.Inlines.Add(new Run { Text = name[from..to], FontWeight = FontWeights.Bold });
        title.Inlines.Add(new Run { Text = name[to..] + ":" });
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Tag = choice };
        row.Children.Add(new Border { Width = 22, Height = 22, Child = new TextBlock { Text = choice.Emoji, FontSize = 16, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center } });
        row.Children.Add(title);
        return row;
    }

    /// `:tada:` and `:)` become their emoji as they are typed, as in Slack.
    private bool SwapEmoji()
    {
        if (composing || box.SelectionLength > 0) return false;
        var caret = box.SelectionStart;
        var text = box.Text;
        var swap = OpenteamsEngineMethods.EmojiTyped(text.Replace('\r', '\n'), (uint)caret);
        if (swap == null) return false;
        int start = (int)swap.Start, end = (int)swap.End;
        box.Text = text[..start] + swap.Emoji + text[end..];
        box.SelectionStart = caret - (end - start) + swap.Emoji.Length;
        return true;
    }

    /// Formats the selection; the text box writes `\r` between lines, the engine reads `\n`, one
    /// for one, so the offsets hold.
    private void Apply(Format format)
    {
        var start = box.SelectionStart;
        var edit = OpenteamsEngineMethods.FormatText(box.Text.Replace('\r', '\n'), (uint)start, (uint)(start + box.SelectionLength), format);
        box.Text = edit.Text.Replace('\n', '\r');
        box.Select((int)edit.Start, (int)(edit.End - edit.Start));
        FocusText();
    }

    private void Insert(string text)
    {
        var at = box.SelectionStart;
        box.Text = box.Text[..at] + text + box.Text[(at + box.SelectionLength)..];
        box.SelectionStart = at + text.Length;
    }

    private static bool Down(VirtualKey key) =>
        Microsoft.UI.Input.InputKeyboardSource.GetKeyStateForCurrentThread(key).HasFlag(Windows.UI.Core.CoreVirtualKeyStates.Down);

    private static Format? Shortcut(VirtualKey key, bool shift, bool alt) => (key, shift, alt) switch
    {
        (VirtualKey.B, false, false) => Format.Bold,
        (VirtualKey.I, false, false) => Format.Italic,
        (VirtualKey.X, true, false) => Format.Strike,
        (VirtualKey.U, true, false) => Format.Link,
        (VirtualKey.C, true, false) => Format.Code,
        (VirtualKey.C, true, true) => Format.CodeBlock,
        (VirtualKey.Number7, true, false) => Format.Numbered,
        (VirtualKey.Number8, true, false) => Format.Bullet,
        (VirtualKey.Number9, true, false) => Format.Quote,
        _ => null,
    };

    private void OnKey(object sender, KeyRoutedEventArgs e)
    {
        var shift = Down(VirtualKey.Shift);
        if (Down(VirtualKey.Control))
        {
            var alt = Down(VirtualKey.Menu);
            if (e.Key == VirtualKey.O && !shift && !alt)
            {
                _ = ChooseFiles();
                e.Handled = true;
            }
            else if (Shortcut(e.Key, shift, alt) is Format format)
            {
                Apply(format);
                e.Handled = true;
            }
            return;
        }
        if (Offered > 0)
        {
            switch (e.Key)
            {
                case VirtualKey.Down:
                    mentions.SelectedIndex = (mentions.SelectedIndex + 1) % Offered;
                    e.Handled = true;
                    return;
                case VirtualKey.Up:
                    mentions.SelectedIndex = (mentions.SelectedIndex + Offered - 1) % Offered;
                    e.Handled = true;
                    return;
                case VirtualKey.Enter:
                case VirtualKey.Tab:
                    var at = Math.Clamp(mentions.SelectedIndex, 0, Offered - 1);
                    if (at < candidates.Length) Pick(candidates[at]);
                    else if (at < candidates.Length + everyone.Length) Pick(everyone[at - candidates.Length]);
                    else Pick(emojiChoices[at - candidates.Length - everyone.Length]);
                    e.Handled = true;
                    return;
                case VirtualKey.Escape:
                    candidates = [];
                    everyone = [];
                    emojiFound = null;
                    emojiChoices = [];
                    mentionPanel.Visibility = Visibility.Collapsed;
                    e.Handled = true;
                    return;
            }
        }
        if (e.Key == VirtualKey.Up && box.Text.Length == 0 && Model.Current is { } m && (thread ? m.Thread : m.Conversation)?.LastMine is string last)
        {
            m.Edit(last);
            e.Handled = true;
            return;
        }
        if (e.Key == VirtualKey.Enter)
        {
            if (shift) ContinueLine();
            else Send();
            e.Handled = true;
        }
    }

    /// A new line that carries the list or quote of the current line on; Shift+Enter on an empty
    /// item ends the list instead.
    private void ContinueLine()
    {
        var text = box.Text;
        var caret = box.SelectionStart;
        var lineStart = caret == 0 ? 0 : text.LastIndexOf('\r', caret - 1) + 1;
        var before = text[lineStart..caret];
        var prefix = ListPrefix(before);
        if (prefix != null && before == prefix)
        {
            box.Text = text[..lineStart] + text[caret..];
            box.SelectionStart = lineStart;
            return;
        }
        var next = prefix == null ? "" : int.TryParse(prefix[..^2], out var n) ? $"{n + 1}. " : prefix;
        var insert = "\r" + next;
        box.Text = text[..caret] + insert + text[(caret + box.SelectionLength)..];
        box.SelectionStart = caret + insert.Length;
    }

    private static string? ListPrefix(string line)
    {
        foreach (var marker in new[] { "- ", "• ", "* ", "> " })
            if (line.StartsWith(marker, StringComparison.Ordinal)) return marker;
        var digits = line.TakeWhile(char.IsAsciiDigit).Count();
        return digits > 0 && line[digits..].StartsWith(". ", StringComparison.Ordinal) ? line[..(digits + 2)] : null;
    }

    private void Pick(PersonView p)
    {
        chosen[p.Name] = p;
        ReplaceQuery($"@{p.Name} ");
    }

    private void Pick(EveryoneMention w) => ReplaceQuery(w.Text + " ");

    private void Pick(EmojiChoice choice)
    {
        if (emojiFound is not { } found) return;
        int start = (int)found.Start, end = (int)found.End;
        var inserted = choice.Emoji + " ";
        var text = box.Text;
        emojiFound = null;
        emojiChoices = [];
        mentionPanel.Visibility = Visibility.Collapsed;
        box.Text = text[..start] + inserted + text[end..];
        box.SelectionStart = start + inserted.Length;
    }

    private void ReplaceQuery(string inserted)
    {
        var at = box.Text.LastIndexOf('@');
        if (at >= 0) box.Text = box.Text[..at] + inserted;
        box.SelectionStart = box.Text.Length;
        candidates = [];
        everyone = [];
        mentionPanel.Visibility = Visibility.Collapsed;
    }

    private void Attach(IEnumerable<string> paths)
    {
        foreach (var path in paths) Model.Current.Engine.AttachFile(thread, path);
        FocusText();
    }

    private async Task ChooseFiles()
    {
        var picker = new FileOpenPicker { ViewMode = PickerViewMode.List };
        picker.FileTypeFilter.Add("*");
        WinRT.Interop.InitializeWithWindow.Initialize(picker, MainWindow.Handle);
        var picked = await picker.PickMultipleFilesAsync();
        if (picked.Count > 0) Attach(picked.Select(f => f.Path));
    }

    private void OnDragOver(object sender, DragEventArgs e)
    {
        if (!e.DataView.Contains(StandardDataFormats.StorageItems)) return;
        e.AcceptedOperation = DataPackageOperation.Copy;
        e.DragUIOverride.Caption = L("Attach");
        e.Handled = true;
        Lit(true);
    }

    private async void OnDrop(object sender, DragEventArgs e)
    {
        if (!e.DataView.Contains(StandardDataFormats.StorageItems)) return;
        e.Handled = true;
        Lit(box.FocusState != FocusState.Unfocused);
        try
        {
            var items = await e.DataView.GetStorageItemsAsync();
            Attach(items.OfType<StorageFile>().Select(f => f.Path));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Runtime.InteropServices.COMException)
        {
            Crash.Write(ex);
        }
    }

    /// Files from the clipboard go up as attachments; a picture alone (a screenshot) becomes a PNG.
    private async void OnPaste(object sender, TextControlPasteEventArgs e)
    {
        var content = Clipboard.GetContent();
        var items = content.Contains(StandardDataFormats.StorageItems);
        var picture = !items && content.Contains(StandardDataFormats.Bitmap) && !content.Contains(StandardDataFormats.Text);
        if (!items && !picture) return;
        e.Handled = true;
        try
        {
            if (items)
            {
                var stored = await content.GetStorageItemsAsync();
                Attach(stored.OfType<StorageFile>().Select(f => f.Path));
                return;
            }
            var bitmap = await content.GetBitmapAsync();
            using var source = await bitmap.OpenReadAsync();
            var decoder = await BitmapDecoder.CreateAsync(source);
            var pixels = await decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied);
            var folder = await StorageFolder.GetFolderFromPathAsync(Path.GetTempPath());
            var file = await folder.CreateFileAsync(L("Image %@", DateTime.Now.ToString("yyyy-MM-dd HH.mm.ss")) + ".png", CreationCollisionOption.GenerateUniqueName);
            using (var target = await file.OpenAsync(FileAccessMode.ReadWrite))
            {
                var encoder = await BitmapEncoder.CreateAsync(BitmapEncoder.PngEncoderId, target);
                encoder.SetSoftwareBitmap(pixels);
                await encoder.FlushAsync();
            }
            Attach([file.Path]);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Runtime.InteropServices.COMException)
        {
            Crash.Write(ex);
        }
    }

    private void Send()
    {
        if (!send.IsEnabled) return;
        var text = Trimmed;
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
