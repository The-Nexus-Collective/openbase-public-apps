using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using uniffi.openteams_engine;
using Windows.ApplicationModel.DataTransfer;
using Windows.UI;

namespace OpenTeams;

/// One message: avatar and name (or only the time when it continues a group), its text, files,
/// link previews, reactions and replies; a toolbar on hover and a menu on right-click.
internal sealed class MessageRow : UserControl
{
    private MessageView? message;
    private bool thread;
    private bool isRoot;
    /// In Threads or Saved, where the image viewer has no conversation to step through.
    private bool listed;
    private readonly Grid row = new();
    private readonly StackPanel outer = new();
    /// Holds the row; marked with the subtle fill and an accent edge while its thread is open.
    private readonly Grid frame = new();
    private readonly Border openEdge = new() { Width = 3, HorizontalAlignment = HorizontalAlignment.Left, Visibility = Visibility.Collapsed };
    private StackPanel? toolbar;
    private TextBlock? compactTime;
    private bool editing;
    private bool hovered;
    private Microsoft.UI.Dispatching.DispatcherQueueTimer? hoverDelay;

    public MessageRow()
    {
        Content = outer;
        row.Fades(0.3);
        PointerEntered += (_, _) => Hover(true);
        PointerExited += (_, _) => Hover(false);
        frame.Children.Add(row);
        frame.Children.Add(openEdge);
        Loaded += (_, _) =>
        {
            Model.Current.EditRequested += EditRequested;
            Model.Current.ThreadChanged += ShowOpen;
            ShowOpen();
        };
        Unloaded += (_, _) =>
        {
            Model.Current.EditRequested -= EditRequested;
            Model.Current.ThreadChanged -= ShowOpen;
        };
        RightTapped += (_, e) =>
        {
            if (message is { Deleted: false, OnlyMe: false } m && !m.Pending()) Menu(m).ShowAt(this, e.GetPosition(this));
        };
    }

    /// The message whose thread is open beside the conversation.
    private void ShowOpen()
    {
        var open = !thread && message != null && Model.Current.Thread?.Thread == message.Id;
        frame.Background = open ? Ui.Subtle : null;
        openEdge.Background = Ui.Accent;
        openEdge.Visibility = open ? Visibility.Visible : Visibility.Collapsed;
    }

    private void EditRequested(string id)
    {
        if (message is { Deleted: false } m && m.Id == id && !editing && !listed) Edit(m);
    }

    public void Show(MessageView m, bool inThread, bool root = false, bool inList = false)
    {
        if (message != null && message.Signature() == m.Signature() && thread == inThread && isRoot == root && listed == inList) return;
        message = m;
        thread = inThread;
        isRoot = root;
        listed = inList;
        editing = false;
        Build();
    }

    private Model Model => Model.Current;

    private void Build()
    {
        var m = message!;
        outer.Children.Clear();
        if (m.Day is string day) outer.Children.Add(DayDivider(day));
        if (m.UnreadAbove) outer.Children.Add(UnreadDivider());

        row.Children.Clear();
        row.ColumnDefinitions.Clear();
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(48) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.Padding = new Thickness(20, m.Compact ? 2 : 7, 20, 2);
        row.Background = Background(m, false);
        row.Opacity = m.Delivery is Delivery.Sending or Delivery.Waiting ? 0.55 : 1;
        ToolTipService.SetToolTip(row, m.When);

        if (m.Compact)
        {
            compactTime = new TextBlock { Text = m.Time, FontSize = 10, Foreground = Ui.Tertiary, Margin = new Thickness(0, 3, 8, 0), HorizontalAlignment = HorizontalAlignment.Right }.Fades();
            compactTime.Opacity = 0;
            row.Children.Add(compactTime);
        }
        else
        {
            compactTime = null;
            var avatar = m.Bot == null ? Ui.Avatar(m.Author) : AppMark(m.Bot);
            avatar.VerticalAlignment = VerticalAlignment.Top;
            avatar.HorizontalAlignment = HorizontalAlignment.Left;
            avatar.Margin = new Thickness(0, 2, 0, 0);
            if (m.Bot == null) Profile.Link(avatar, m.Author);
            row.Children.Add(avatar);
        }

        var body = new StackPanel { Spacing = 4 };
        Grid.SetColumn(body, 1);
        if (!m.Compact) body.Children.Add(Header(m));
        // An app's message with buttons or choices is a card of its own, as Slack draws it.
        var card = m.Bot != null && m.Controls.Length > 0 && !m.Deleted;
        var content = card ? new StackPanel { Spacing = 10 } : body;
        if (m.Deleted)
        {
            body.Children.Add(new TextBlock { Text = L("This message was deleted."), FontStyle = Windows.UI.Text.FontStyle.Italic, Foreground = Ui.Secondary });
        }
        else
        {
            var text = Ui.Rich(m.Spans, m.Notice ? Ui.Secondary : null);
            content.Children.Add(text);
            if (m.Edited) content.Children.Add(Ui.Label(L("(edited)"), 11, Ui.Tertiary));
        }
        if (m.Meeting is string reference && !m.Deleted)
        {
            var b = new Button { Content = L("Join"), Style = (Style)Application.Current.Resources["AccentButtonStyle"] };
            var link = m.MeetingUrl;
            b.Click += (_, _) => Model.Engine.OpenMeeting(null, reference, link, Model.Conversation?.Title ?? L("Meeting"));
            body.Children.Add(b);
        }
        else if (m.MeetingUrl is string meeting && Uri.TryCreate(meeting, UriKind.Absolute, out var join))
        {
            var b = new Button { Content = L("Join"), Style = (Style)Application.Current.Resources["AccentButtonStyle"] };
            b.Click += (_, _) => _ = Windows.System.Launcher.LaunchUriAsync(join);
            body.Children.Add(b);
        }
        foreach (var f in m.Files) body.Children.Add(FileCard(f, thread, listed));
        foreach (var l in m.Links) body.Children.Add(LinkCard(l));
        if (card)
        {
            content.Children.Add(Slack.Controls(m));
            body.Children.Add(new Border
            {
                Child = content,
                Margin = new Thickness(0, 2, 0, 0),
                Padding = new Thickness(12),
                MaxWidth = 440,
                HorizontalAlignment = HorizontalAlignment.Left,
                Background = Ui.Card,
                BorderBrush = Ui.Stroke,
                BorderThickness = new Thickness(1),
                CornerRadius = new CornerRadius(6),
            });
        }
        if (m.OnlyMe) body.Children.Add(Slack.OnlyYou(m));
        if (m.Reactions.Length > 0) body.Children.Add(Reactions(m));
        if (m.Replies > 0 && !thread) body.Children.Add(Replies(m));
        if (m.EchoOf is string echo && !thread)
        {
            var link = new HyperlinkButton { Content = L("View in thread"), Padding = new Thickness(0), FontSize = 12 };
            link.Click += (_, _) => Model.Engine.OpenThread(echo);
            body.Children.Add(link);
        }
        if (m.Delivery is Delivery.Waiting) body.Children.Add(Ui.Label(L("Sends as soon as you are connected"), 12, Ui.Secondary));
        if (m.Delivery is Delivery.Failed failed) body.Children.Add(Failed(m, failed.Reason));
        row.Children.Add(body);

        toolbar = null;
        if (!m.Deleted && !m.Pending() && !m.OnlyMe)
        {
            toolbar = Toolbar(m);
            Grid.SetColumnSpan(toolbar, 2);
            row.Children.Add(toolbar);
        }
        outer.Children.Add(frame);
        ShowOpen();
    }

    /// An app's picture: a rounded square with its first letter, where a person has a round one.
    private static FrameworkElement AppMark(string name)
    {
        var mark = new Border
        {
            Width = 36,
            Height = 36,
            CornerRadius = new CornerRadius(8),
            Background = Ui.Theme("ControlStrongFillColorDefaultBrush"),
            Child = new TextBlock
            {
                Text = name.Length > 0 ? name[..1].ToUpperInvariant() : "",
                FontSize = 15,
                FontWeight = FontWeights.SemiBold,
                Foreground = Ui.Theme("TextOnAccentFillColorPrimaryBrush"),
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
            },
        };
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(mark, name);
        return mark;
    }

    private static Brush Background(MessageView m, bool hover)
    {
        if (m.Delivery is Delivery.Failed) return new SolidColorBrush(Color.FromArgb(20, 0xE0, 0x1E, 0x1E));
        if (m.Marked) return new SolidColorBrush(Color.FromArgb(48, 250, 204, 21));
        return hover ? Ui.Subtle : new SolidColorBrush(Colors.Transparent);
    }

    private void Hover(bool on)
    {
        if (message == null) return;
        hovered = on;
        row.Background = Background(message, on);
        if (compactTime != null) compactTime.Opacity = on ? 1 : 0;
        if (!on)
        {
            hoverDelay?.Stop();
            toolbar?.Show(false);
            return;
        }
        // A pointer passing over the list should not flash a toolbar on every row it crosses.
        hoverDelay ??= DispatcherQueue.CreateTimer();
        hoverDelay.Interval = TimeSpan.FromMilliseconds(60);
        hoverDelay.IsRepeating = false;
        hoverDelay.Tick -= ShowToolbar;
        hoverDelay.Tick += ShowToolbar;
        hoverDelay.Start();
    }

    private void ShowToolbar(Microsoft.UI.Dispatching.DispatcherQueueTimer sender, object args) => toolbar?.Show(hovered && !editing);

    private static UIElement Header(MessageView m)
    {
        var h = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        var name = new TextBlock { Text = m.Bot ?? m.Author.Name, FontWeight = FontWeights.SemiBold, FontSize = 14 };
        if (m.Bot == null) Profile.Link(name, m.Author);
        h.Children.Add(name);
        if (m.Bot == null && Ui.StatusEmoji(m.Author) is { } emoji) h.Children.Add(emoji);
        if (m.Bot != null)
        {
            h.Children.Add(new Border { Background = Ui.Subtle, CornerRadius = new CornerRadius(3), Padding = new Thickness(4, 0, 4, 0), Child = Ui.Label(L("App"), 11, bold: true) });
        }
        h.Children.Add(new TextBlock { Text = m.Time, FontSize = 12, Foreground = Ui.Secondary, VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(0, 0, 0, 1) });
        if (m.Pinned) h.Children.Add(new FontIcon { Glyph = "\uE840", FontSize = 11, Foreground = new SolidColorBrush(Color.FromArgb(255, 0xEA, 0x88, 0x0C)) });
        if (m.Saved)
        {
            var mark = new FontIcon { Glyph = Ui.Bookmark, FontSize = 11, Foreground = Ui.AccentText };
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(mark, L("Saved"));
            h.Children.Add(mark);
        }
        return h;
    }

    private static UIElement DayDivider(string label)
    {
        var g = new Grid { Margin = new Thickness(20, 10, 20, 10) };
        g.Children.Add(new Border { Height = 1, Background = Ui.Divider, VerticalAlignment = VerticalAlignment.Center });
        g.Children.Add(new Border
        {
            HorizontalAlignment = HorizontalAlignment.Center,
            Height = 22,
            Background = Ui.Card,
            BorderBrush = Ui.Stroke,
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(11),
            Padding = new Thickness(10, 0, 10, 0),
            Child = new TextBlock { Text = label, FontSize = 12, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center },
        });
        return g;
    }

    private static UIElement UnreadDivider()
    {
        var red = new SolidColorBrush(Color.FromArgb(255, 0xE0, 0x1E, 0x1E));
        var g = new Grid { Margin = new Thickness(20, 4, 20, 4), ColumnSpacing = 8 };
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        g.Children.Add(new Border { Height = 1, Background = red, VerticalAlignment = VerticalAlignment.Center });
        var label = new TextBlock { Text = L("New"), Foreground = red, FontSize = 12, FontWeight = FontWeights.Bold };
        Grid.SetColumn(label, 1);
        g.Children.Add(label);
        return g;
    }

    private StackPanel Toolbar(MessageView m)
    {
        var bar = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Top,
            Margin = new Thickness(0, -18, 0, 0),
            Background = Ui.Theme("SolidBackgroundFillColorTertiaryBrush"),
            BorderBrush = Ui.Stroke,
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(8),
            Padding = new Thickness(2),
        }.Fades();
        bar.Translation = new System.Numerics.Vector3(0, 0, 16);
        bar.Shadow = new ThemeShadow();
        foreach (var emoji in OpenteamsEngineMethods.QuickReactions().Take(3))
        {
            var b = new Button { Content = new TextBlock { Text = emoji, FontSize = 14 }, Padding = new Thickness(6, 2, 6, 2), Background = new SolidColorBrush(Colors.Transparent), BorderThickness = new Thickness(0) };
            ToolTipService.SetToolTip(b, L("React with %@", emoji));
            b.Click += (_, _) => Model.Engine.React(m.Id, emoji);
            bar.Children.Add(b);
        }
        var more = Ui.IconButton("\uE76E", L("Add reaction"), () => { });
        more.Flyout = EmojiFlyout(m.Id);
        bar.Children.Add(more);
        if (!thread) bar.Children.Add(Ui.IconButton("\uE8BD", L("Reply in thread"), () => Model.Engine.OpenThread(m.Id)));
        bar.Children.Add(Ui.IconButton(Ui.Bookmark, m.Saved ? L("Remove from saved") : L("Save for later"), () => Model.Engine.Save(m.Id, !m.Saved)));
        var menu = Ui.IconButton("\uE712", L("More"), () => { });
        menu.Flyout = Menu(m);
        bar.Children.Add(menu);
        bar.Show(false);
        return bar;
    }

    private Flyout EmojiFlyout(string id)
    {
        var flyout = new Flyout();
        var grid = new GridView { MaxWidth = 320, MaxHeight = 260, SelectionMode = ListViewSelectionMode.None, IsItemClickEnabled = true };
        foreach (var e in Ui.Emoji) grid.Items.Add(new TextBlock { Text = e, FontSize = 22, Width = 30, TextAlignment = TextAlignment.Center });
        grid.ItemClick += (_, args) =>
        {
            if (args.ClickedItem is TextBlock t) Model.Engine.React(id, t.Text);
            flyout.Hide();
        };
        flyout.Content = grid;
        return flyout;
    }

    private MenuFlyout Menu(MessageView m)
    {
        var menu = new MenuFlyout();
        void Add(string text, string glyph, Action click)
        {
            var item = new MenuFlyoutItem { Text = text, Icon = new FontIcon { Glyph = glyph } };
            item.Click += (_, _) => click();
            menu.Items.Add(item);
        }
        if (!thread) Add(L("Reply in thread"), "\uE8BD", () => Model.Engine.OpenThread(m.Id));
        Add(L("Copy text"), "\uE8C8", () =>
        {
            var data = new DataPackage();
            data.SetText(string.Concat(m.Spans.Select(s => s.Kind == SpanKind.Break ? "\n" : s.Text)));
            Clipboard.SetContent(data);
        });
        Add(m.Saved ? L("Remove from saved") : L("Save for later"), Ui.Bookmark, () => Model.Engine.Save(m.Id, !m.Saved));
        Add(m.Pinned ? L("Unpin") : L("Pin"), "\uE840", () => Model.Engine.Pin(m.Id, !m.Pinned));
        if (Model.Assistant.Available && !m.Notice) Add(L("Ask %@ about it", Model.Assistant.Name), "\uE99A", () => Model.Engine.AskAssistantAbout(m.Id));
        if (m.Mine && !m.Notice)
        {
            menu.Items.Add(new MenuFlyoutSeparator());
            Add(L("Edit"), "\uE70F", () => Edit(m));
            Add(L("Delete"), "\uE74D", () => Model.Engine.Delete(m.Id));
        }
        if (!m.Mine && !m.Notice && m.Bot is null)
        {
            menu.Items.Add(new MenuFlyoutSeparator());
            Add(L("Report"), "\uE7C1", () => _ = Report(m.Id));
        }
        return menu;
    }

    /// Asks for an optional reason, then reports the message to the workspace admins.
    private async Task Report(string id)
    {
        var reason = new TextBox { PlaceholderText = L("Reason (optional)"), AcceptsReturn = true, TextWrapping = TextWrapping.Wrap, MaxHeight = 160 };
        var panel = new StackPanel { Spacing = 12 };
        panel.Children.Add(new TextBlock { Text = L("Your workspace's admins see the message, who wrote it and your reason. The person who wrote it is not told."), TextWrapping = TextWrapping.Wrap });
        panel.Children.Add(reason);
        var dialog = new ContentDialog { Title = L("Report message?"), Content = panel, PrimaryButtonText = L("Report"), CloseButtonText = L("Cancel"), DefaultButton = ContentDialogButton.Primary, XamlRoot = XamlRoot };
        if (await dialog.ShowAsync() == ContentDialogResult.Primary) Model.Engine.Report(id, reason.Text);
    }

    private void Edit(MessageView m)
    {
        editing = true;
        toolbar?.Show(false);
        var box = new TextBox { Text = OpenteamsEngineMethods.Markup(m.Spans), AcceptsReturn = true, TextWrapping = TextWrapping.Wrap, MaxHeight = 240 };
        var save = new Button { Content = L("Save"), Style = (Style)Application.Current.Resources["AccentButtonStyle"] };
        var cancel = new Button { Content = L("Cancel") };
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, HorizontalAlignment = HorizontalAlignment.Right };
        buttons.Children.Add(cancel);
        buttons.Children.Add(save);
        var panel = new StackPanel { Spacing = 6 };
        panel.Children.Add(box);
        panel.Children.Add(buttons);
        Grid.SetColumn(panel, 1);
        var body = row.Children.OfType<StackPanel>().FirstOrDefault(c => Grid.GetColumn(c) == 1 && c != toolbar);
        if (body != null) body.Visibility = Visibility.Collapsed;
        row.Children.Add(panel);
        void Done(bool keep)
        {
            if (keep && box.Text.Trim().Length > 0) Model.Engine.Edit(m.Id, box.Text.Trim());
            editing = false;
            Build();
        }
        save.Click += (_, _) => Done(true);
        cancel.Click += (_, _) => Done(false);
        box.PreviewKeyDown += (_, e) =>
        {
            if (e.Key == Windows.System.VirtualKey.Escape) { Done(false); e.Handled = true; }
            else if (e.Key == Windows.System.VirtualKey.Enter && !Keys.Shift) { Done(true); e.Handled = true; }
        };
        box.Loaded += (_, _) => { box.Focus(FocusState.Programmatic); box.SelectionStart = box.Text.Length; };
    }

    private UIElement Reactions(MessageView m)
    {
        var list = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6, Margin = new Thickness(0, 2, 0, 0) };
        foreach (var r in m.Reactions)
        {
            var content = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 4 };
            content.Children.Add(new TextBlock { Text = r.Emoji, FontSize = 12, VerticalAlignment = VerticalAlignment.Center });
            content.Children.Add(new TextBlock { Text = r.Count.ToString(), FontSize = 12, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center });
            // The person's own reaction: the accent's edge and a faint accent fill.
            var b = new Button
            {
                Content = content,
                Height = 24,
                Padding = new Thickness(8, 0, 8, 0),
                CornerRadius = new CornerRadius(12),
                Background = r.Mine ? Ui.AccentTint : Ui.Card,
                BorderBrush = r.Mine ? Ui.Accent : Ui.Stroke,
                BorderThickness = new Thickness(1),
            };
            ToolTipService.SetToolTip(b, r.People);
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(b, $"{r.Emoji} {r.Count}, {r.People}");
            b.Click += (_, _) => Model.Engine.React(m.Id, r.Emoji);
            list.Children.Add(Ui.Springy(b));
        }
        return list;
    }

    private UIElement Replies(MessageView m)
    {
        var content = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        var faces = new StackPanel { Orientation = Orientation.Horizontal };
        foreach (var p in m.Repliers.Take(3))
        {
            var face = Ui.Avatar(p, 20);
            if (faces.Children.Count > 0) face.Margin = new Thickness(-6, 0, 0, 0);
            faces.Children.Add(face);
        }
        content.Children.Add(faces);
        content.Children.Add(new TextBlock { Text = L(count: (int)m.Replies, "%@ replies"), FontSize = 13, FontWeight = FontWeights.SemiBold, Foreground = Ui.AccentText, VerticalAlignment = VerticalAlignment.Center });
        if (m.LastReply is string last) content.Children.Add(new TextBlock { Text = last, FontSize = 12, Foreground = Ui.Secondary, VerticalAlignment = VerticalAlignment.Center });
        var b = new Button { Content = content, Margin = new Thickness(-4, 2, 0, 0), Padding = new Thickness(4, 2, 8, 2), Background = new SolidColorBrush(Colors.Transparent), BorderThickness = new Thickness(0) };
        b.Click += (_, _) => Model.Engine.OpenThread(m.Id);
        return b;
    }

    private static UIElement FileCard(FileView f, bool inThread, bool inList)
    {
        var open = new Button { Content = FileBody(f), Padding = new Thickness(0), Background = new SolidColorBrush(Colors.Transparent), BorderThickness = new Thickness(0), HorizontalAlignment = HorizontalAlignment.Left };
        var viewable = f.Image && f.Preview != null && !inList;
        if (!f.Image) ToolTipService.SetToolTip(open, L("Open"));
        open.Click += (_, _) =>
        {
            if (viewable) Model.Current.View(new ImageViewing(f.Id, inThread));
            else Model.Current.Engine.OpenFile(f.Id, f.Name);
        };
        var menu = new MenuFlyout();
        void Add(string text, string glyph, Action click)
        {
            var item = new MenuFlyoutItem { Text = text, Icon = new FontIcon { Glyph = glyph } };
            item.Click += (_, _) => click();
            menu.Items.Add(item);
        }
        Add(L("Open"), "\uE8A7", () => Model.Current.Engine.OpenFile(f.Id, f.Name));
        Add(L("Save"), "\uE896", () => _ = Save(f));
        open.ContextFlyout = menu;
        if (f.Image) return open;
        var save = Ui.IconButton("\uE896", L("Save"), () => _ = Save(f), 16);
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(save, L("Save"));
        save.VerticalAlignment = VerticalAlignment.Center;
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 4, HorizontalAlignment = HorizontalAlignment.Left };
        row.Children.Add(open);
        row.Children.Add(save);
        return row;
    }

    /// Asks where to put an attachment; the engine fetches it and writes it there.
    private static async Task Save(FileView f)
    {
        var extension = System.IO.Path.GetExtension(f.Name);
        if (extension.Length == 0) extension = "." + f.ContentType.Split('/').Last();
        var picker = new Windows.Storage.Pickers.FileSavePicker { SuggestedFileName = System.IO.Path.GetFileNameWithoutExtension(f.Name) };
        picker.FileTypeChoices.Add(extension.TrimStart('.').ToUpperInvariant(), [extension]);
        WinRT.Interop.InitializeWithWindow.Initialize(picker, MainWindow.Handle);
        try
        {
            if (await picker.PickSaveFileAsync() is { } to) Model.Current.Engine.SaveFile(f.Id, to.Path);
        }
        catch (Exception)
        {
            Model.Current.Say(L("Could not save the file."));
        }
    }

    private static UIElement FileBody(FileView f)
    {
        if (f.Image)
        {
            // One size whether or not the image is here yet, so the row does not jump when it comes.
            var frame = new Grid { Width = 360, Height = 225, Background = Ui.Subtle };
            if (f.Preview is string path)
            {
                var image = new Image { Source = new Microsoft.UI.Xaml.Media.Imaging.BitmapImage(new Uri(path)), Stretch = Stretch.UniformToFill, Opacity = 0 };
                image.ImageOpened += (_, _) => image.Opacity = 1;
                image.Fades(0.22);
                frame.Children.Add(image);
            }
            else frame.Children.Add(new ProgressRing { IsActive = true, Width = 22, Height = 22 });
            ToolTipService.SetToolTip(frame, f.Name);
            var card = new Border
            {
                Child = frame,
                CornerRadius = new CornerRadius(8),
                BorderBrush = Ui.Stroke,
                BorderThickness = new Thickness(1),
            };
            // Smaller as a whole in a narrow column (a thread beside it), never cut off.
            return new Viewbox { Child = card, StretchDirection = StretchDirection.DownOnly, HorizontalAlignment = HorizontalAlignment.Left };
        }
        var g = new Grid { ColumnSpacing = 10, Padding = new Thickness(8), MaxWidth = 360, HorizontalAlignment = HorizontalAlignment.Left, Background = Ui.Card, BorderBrush = Ui.Stroke, BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(8) };
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        g.Children.Add(new FontIcon { Glyph = f.ContentType.StartsWith("image/") ? "\uEB9F" : "\uE8A5", FontSize = 22, Foreground = Ui.AccentText });
        var text = new StackPanel();
        text.Children.Add(Ui.Label(f.Name, 13, bold: true));
        text.Children.Add(Ui.Label(f.Size, 12, Ui.Secondary));
        Grid.SetColumn(text, 1);
        g.Children.Add(text);
        return g;
    }

    private static UIElement LinkCard(LinkView l)
    {
        var g = new Grid { MaxWidth = 480, HorizontalAlignment = HorizontalAlignment.Left, ColumnSpacing = 10 };
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(3) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        g.Children.Add(new Border { Background = Ui.Accent, CornerRadius = new CornerRadius(1.5) });
        var text = new StackPanel { Spacing = 2, Padding = new Thickness(0, 4, 0, 4) };
        if (l.Site.Length > 0) text.Children.Add(Ui.Label(l.Site, 12, Ui.Secondary));
        var title = new HyperlinkButton { Content = l.Title, Padding = new Thickness(0), FontWeight = FontWeights.SemiBold };
        if (Uri.TryCreate(l.Url, UriKind.Absolute, out var uri)) title.NavigateUri = uri;
        text.Children.Add(title);
        if (l.Description.Length > 0) text.Children.Add(new TextBlock { Text = l.Description, FontSize = 13, Foreground = Ui.Secondary, TextWrapping = TextWrapping.Wrap, MaxLines = 3 });
        Grid.SetColumn(text, 1);
        g.Children.Add(text);
        return g;
    }

    private UIElement Failed(MessageView m, string reason)
    {
        var red = new SolidColorBrush(Color.FromArgb(255, 0xE0, 0x1E, 0x1E));
        var p = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        p.Children.Add(new TextBlock { Text = reason, Foreground = red, FontSize = 12, VerticalAlignment = VerticalAlignment.Center });
        var retry = new HyperlinkButton { Content = L("Send again"), FontSize = 12, Padding = new Thickness(0) };
        retry.Click += (_, _) => Model.Engine.Retry(m.Id);
        var discard = new HyperlinkButton { Content = L("Discard"), FontSize = 12, Padding = new Thickness(0) };
        discard.Click += (_, _) => Model.Engine.Discard(m.Id);
        p.Children.Add(retry);
        p.Children.Add(discard);
        return p;
    }
}

/// Makes the rows of a conversation, reusing those that scrolled out of view.
internal sealed class RowFactory(bool thread) : IElementFactory
{
    private readonly Stack<MessageRow> pool = new();

    public UIElement GetElement(ElementFactoryGetArgs args)
    {
        var row = pool.Count > 0 ? pool.Pop() : new MessageRow();
        if (args.Data is MessageView m) row.Show(m, thread);
        return row;
    }

    public void RecycleElement(ElementFactoryRecycleArgs args)
    {
        if (args.Element is MessageRow row) pool.Push(row);
    }
}

internal static class Keys
{
    public static bool Shift => Microsoft.UI.Input.InputKeyboardSource.GetKeyStateForCurrentThread(Windows.System.VirtualKey.Shift).HasFlag(Windows.UI.Core.CoreVirtualKeyStates.Down);
}
