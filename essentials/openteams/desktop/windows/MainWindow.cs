using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using uniffi.openteams_engine;
using Windows.Graphics;
using Windows.System;

namespace OpenTeams;

internal sealed partial class MainWindow : Window
{
    private readonly Model model;
    private readonly Grid root = new();
    private readonly Grid shell = new();
    private readonly Grid signIn = new();
    private readonly StackPanel rail = new() { Spacing = 8, Padding = new Thickness(0, 4, 0, 0) };
    private readonly Button account = new() { Padding = new Thickness(0), Background = new SolidColorBrush(Colors.Transparent), BorderThickness = new Thickness(0) };
    private readonly TextBlock workspaceName = new() { FontSize = 16, FontWeight = FontWeights.Bold, TextTrimming = TextTrimming.CharacterEllipsis, VerticalAlignment = VerticalAlignment.Center };
    private readonly ListView sidebar = new() { SelectionMode = ListViewSelectionMode.Single, Padding = new Thickness(0, 0, 0, 12) };
    private readonly TextBlock title = new() { FontSize = 15, FontWeight = FontWeights.SemiBold, TextTrimming = TextTrimming.CharacterEllipsis };
    private readonly TextBlock topic = new() { FontSize = 12, TextTrimming = TextTrimming.CharacterEllipsis };
    private readonly TextBlock members = new() { FontSize = 13, VerticalAlignment = VerticalAlignment.Center };
    /// The counts last shown per conversation and workspace, so a badge pops only when its count rises.
    private readonly Dictionary<string, uint> counts = [];
    private readonly Dictionary<string, bool> presence = [];
    private readonly ConversationPanel conversation = new(false);
    private readonly ConversationPanel thread = new(true);
    private readonly Grid threadColumn = new();
    private readonly AssistantPanel mainAssistant = new(false);
    private readonly AssistantPanel sideAssistant = new(true);
    private readonly AssistantChats allChats = new();
    private readonly Grid header = new() { Padding = new Thickness(20, 0, 12, 0), ColumnSpacing = 12, BorderBrush = Ui.Divider, BorderThickness = new Thickness(0, 0, 0, 1) };
    private readonly Grid threadHeader = new() { Padding = new Thickness(18, 0, 8, 0), BorderBrush = Ui.Divider, BorderThickness = new Thickness(0, 0, 0, 1) };
    private readonly Button assistantButton = new() { Padding = new Thickness(10, 0, 10, 0), Height = 32, VerticalAlignment = VerticalAlignment.Center };
    private readonly TextBlock assistantButtonName = new() { FontSize = 13, VerticalAlignment = VerticalAlignment.Center };
    private readonly Button startHuddle = Ui.IconButton(Ui.Headset, L("Start a huddle"), () => { }, 16);
    private readonly TextBlock joinHuddleName = new() { Text = L("Join huddle"), FontSize = 13, VerticalAlignment = VerticalAlignment.Center };
    private readonly Button joinHuddle = new() { Padding = new Thickness(10, 0, 10, 0), Height = 32, VerticalAlignment = VerticalAlignment.Center, BorderThickness = new Thickness(0) };
    private readonly Border huddleBar = new()
    {
        Margin = new Thickness(16, 10, 16, 4),
        Padding = new Thickness(12, 10, 12, 10),
        CornerRadius = new CornerRadius(6),
        BorderThickness = new Thickness(1),
        Visibility = Visibility.Collapsed,
    };
    private readonly TextBlock huddleText = new() { FontSize = 14, TextTrimming = TextTrimming.CharacterEllipsis, VerticalAlignment = VerticalAlignment.Center };
    private readonly StackPanel huddleFaces = new() { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
    private bool assistantChatsShown = false;
    private AssistantPlace shownPlace = AssistantPlace.Hidden;
    private readonly TextBlock threadTopic = new() { FontSize = 12 };
    private readonly AutoSuggestBox search = new() { PlaceholderText = L("Search (Ctrl+F)"), Width = 440, HorizontalAlignment = HorizontalAlignment.Center, QueryIcon = new SymbolIcon(Symbol.Find), UpdateTextOnSelect = false, VerticalAlignment = VerticalAlignment.Center };
    private readonly Button backButton = Ui.IconButton("\uE72B", L("Back (Alt+←)"), () => { });
    private readonly Button forwardButton = Ui.IconButton("\uE72A", L("Forward (Alt+→)"), () => { });
    private readonly StackPanel history = new() { Orientation = Orientation.Horizontal, Spacing = 2, VerticalAlignment = VerticalAlignment.Center };
    private readonly InfoBar notice = new() { IsClosable = true, Severity = InfoBarSeverity.Informational, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(24) };
    private readonly InfoBar banner = new() { IsClosable = false, Severity = InfoBarSeverity.Warning, Margin = new Thickness(16, 8, 16, 0) };
    private readonly Button signInButton = new() { Content = L("Sign in with OpenBase.one"), MinWidth = 240, HorizontalAlignment = HorizontalAlignment.Center };
    private readonly StackPanel signingIn = new() { Orientation = Orientation.Horizontal, Spacing = 10, HorizontalAlignment = HorizontalAlignment.Center };
    private bool selecting;
    private string sidebarShape = "";
    private int noticeSerial;
    private FrameworkElement? peopleButton;
    private readonly Button addButton = Ui.IconButton("\uE70F", L("Channel or direct message"), () => { }, 16);
    private readonly Grid sidebarHost;

    private const double RailWidth = 68;
    private const double SideWidth = 272;
    /// The width of the thread and of the assistant beside a conversation.
    private const double PaneWidth = 392;
    /// The sidebar's, the conversation's and the right-hand pane's titles line up.
    private const double HeaderHeight = 56;

    /// The window's handle, which the file picker needs to open over it.
    public static nint Handle { get; private set; }

    public MainWindow()
    {
        Title = "Teams";
        Handle = WinRT.Interop.WindowNative.GetWindowHandle(this);
        model = new Model(DispatcherQueue);
        sidebarHost = new Glide(sidebar, Ui.Subtle, pill: true).Host;
        SystemBackdrop = new MicaBackdrop();
        ExtendsContentIntoTitleBar = true;
        var area = DisplayArea.GetFromWindowId(AppWindow.Id, DisplayAreaFallback.Primary).WorkArea;
        var scale = GetDpiForWindow(Handle) / 96.0;
        // The tour's pictures are as large as the design's boards, where the screen has room.
        var (width, height) = Tour.Folder != null ? (1440, 900) : (1280, 820);
        // The tour's window may reach past a small screen: its pictures are of the window alone.
        var fit = Tour.Folder != null ? 4.0 : 0.96;
        var size = new SizeInt32(Math.Min((int)(width * scale), (int)(area.Width * fit)), Math.Min((int)(height * scale), (int)(area.Height * fit)));
        AppWindow.MoveAndResize(new RectInt32(area.X + (area.Width - size.Width) / 2, area.Y + (area.Height - size.Height) / 2, size.Width, size.Height));
        var icon = Path.Combine(AppContext.BaseDirectory, "openteams.ico");
        if (File.Exists(icon)) AppWindow.SetIcon(icon);

        BuildShell();
        BuildSignIn();
        root.Children.Add(shell);
        root.Children.Add(signIn);
        root.Children.Add(new ImageViewer());
        root.Children.Add(notice);
        Content = root;

        var closed = false;
        Activated += (_, e) =>
        {
            if (closed) return;
            var active = e.WindowActivationState != WindowActivationState.Deactivated;
            model.Engine.SetFocused(active);
            if (active) MeetingWindow.Current?.MainActivated();
        };
        Closed += (_, _) =>
        {
            closed = true;
            MeetingWindow.Current?.Shutdown();
            Notifier.Stop();
            model.Engine.Dispose();
        };
        model.Activate = () => Activate();
        Notifier.Start(model, DispatcherQueue);
        model.Alerts += alerts => { foreach (var a in alerts) Notifier.Post(a); };
        model.AccountChanged += ShowAccount;
        model.SidebarChanged += ShowSidebar;
        model.ConversationChanged += ShowConversation;
        model.ThreadChanged += ShowThread;
        model.SearchChanged += ShowSearch;
        model.AssistantChanged += ShowAssistant;
        model.ActivityChanged += ShowActivity;
        model.ListsChanged += ShowLists;
        model.DraftReady += d => (d.Thread ? thread : conversation).Draft(d.Text);
        model.Notice += Say;
        MeetingWindow.Follow(model);
        MeetingWindow.Shortcuts(root);
        ShowAccount();
        ShowSidebar();
        ShowConversation();
        ShowThread();
        ShowAssistant();
        ShowActivity();

        if (Tour.Folder is string folder) _ = RunTour(folder);

        Accelerator(VirtualKey.K, VirtualKeyModifiers.Control, Switch);
        Accelerator(VirtualKey.F, VirtualKeyModifiers.Control, () => search.Focus(FocusState.Programmatic));
        Accelerator(VirtualKey.Left, VirtualKeyModifiers.Menu, () => model.Engine.GoBack());
        Accelerator(VirtualKey.Right, VirtualKeyModifiers.Menu, () => model.Engine.GoForward());
        Accelerator(VirtualKey.Up, VirtualKeyModifiers.Menu, () => model.Move(-1));
        Accelerator(VirtualKey.Down, VirtualKeyModifiers.Menu, () => model.Move(1));
        Accelerator(VirtualKey.Up, VirtualKeyModifiers.Menu | VirtualKeyModifiers.Shift, () => model.Move(-1, true));
        Accelerator(VirtualKey.Down, VirtualKeyModifiers.Menu | VirtualKeyModifiers.Shift, () => model.Move(1, true));
        Accelerator(VirtualKey.Escape, VirtualKeyModifiers.None, () =>
        {
            if (model.Viewing != null) model.View(null);
            else if (model.Thread != null) model.Engine.CloseThread();
        });
        Accelerator(VirtualKey.J, VirtualKeyModifiers.Control, () => { if (model.Assistant.Available) model.Engine.ToggleAssistantBeside(); });
        Accelerator(VirtualKey.J, VirtualKeyModifiers.Control | VirtualKeyModifiers.Shift, () => { if (model.Assistant.Available) model.Engine.NewAssistantChat(); });
        Accelerator((VirtualKey)191, VirtualKeyModifiers.Control, Shortcuts);
        Accelerator(VirtualKey.F1, VirtualKeyModifiers.None, Shortcuts);
    }

    private static readonly (string Keys, string What)[] Keys =
    [
        (KeyNames("Ctrl+K"), L("Switch to a conversation")),
        (KeyNames("Ctrl+F"), L("Search")),
        ("Alt+← / Alt+→", L("Back / forward")),
        ("Alt+↑ / Alt+↓", L("Previous / next conversation")),
        (KeyNames("Alt+Shift+↑ / ↓"), L("Previous / next unread conversation")),
        ("Enter", L("Send")),
        (KeyNames("Shift+Enter"), L("New line")),
        (L("↑ in the empty message field"), L("Edit your last message")),
        ("@", L("Mention someone")),
        (KeyNames("Ctrl+J"), L("Assistant beside the conversation")),
        (KeyNames("Ctrl+Shift+J"), L("New chat with the assistant")),
        ("Esc", L("Close thread")),
        (KeyNames("Ctrl+/"), L("This overview")),
    ];

    private bool showingKeys;

    private async void Shortcuts()
    {
        if (showingKeys || root.XamlRoot == null) return;
        showingKeys = true;
        var grid = new Grid { ColumnSpacing = 24, RowSpacing = 10, MinWidth = 420 };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        var keys = Keys.Concat(MeetingWindow.Keys).ToArray();
        for (var i = 0; i < keys.Length; i++)
        {
            grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            var cap = new Border
            {
                Background = Ui.Subtle,
                BorderBrush = Ui.Stroke,
                BorderThickness = new Thickness(1, 1, 1, 2),
                CornerRadius = new CornerRadius(5),
                Padding = new Thickness(8, 2, 8, 2),
                HorizontalAlignment = HorizontalAlignment.Left,
                Child = new TextBlock { Text = keys[i].Keys, FontSize = 12, FontFamily = new FontFamily("Segoe UI Variable Text Semibold, Segoe UI") },
            };
            Grid.SetRow(cap, i);
            grid.Children.Add(cap);
            var what = new TextBlock { Text = keys[i].What, VerticalAlignment = VerticalAlignment.Center };
            Grid.SetRow(what, i);
            Grid.SetColumn(what, 1);
            grid.Children.Add(what);
        }
        var dialog = new ContentDialog { Title = L("Keyboard shortcuts"), Content = grid, CloseButtonText = L("Done"), XamlRoot = root.XamlRoot, DefaultButton = ContentDialogButton.Close };
        try
        {
            await dialog.ShowAsync();
        }
        finally
        {
            showingKeys = false;
        }
    }

    private void Accelerator(VirtualKey key, VirtualKeyModifiers modifiers, Action action)
    {
        var a = new KeyboardAccelerator { Key = key, Modifiers = modifiers };
        a.Invoked += (_, e) => { action(); e.Handled = true; };
        root.KeyboardAccelerators.Add(a);
    }

    private void BuildShell()
    {
        shell.RowDefinitions.Add(new RowDefinition { Height = new GridLength(48) });
        shell.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var titleBar = new Grid();
        var brand = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10, Margin = new Thickness(18, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center, HorizontalAlignment = HorizontalAlignment.Left };
        var iconPath = Path.Combine(AppContext.BaseDirectory, "openteams.ico");
        if (File.Exists(iconPath)) brand.Children.Add(new Image { Source = new Microsoft.UI.Xaml.Media.Imaging.BitmapImage(new Uri(iconPath)), Width = 16, Height = 16 });
        brand.Children.Add(new TextBlock { Text = "Teams", FontSize = 12, VerticalAlignment = VerticalAlignment.Center });
        backButton.Click += (_, _) => model.Engine.GoBack();
        forwardButton.Click += (_, _) => model.Engine.GoForward();
        history.Margin = new Thickness(8, 0, 0, 0);
        foreach (var b in new[] { backButton, forwardButton })
        {
            b.Width = 32;
            b.Height = 28;
            b.Padding = new Thickness(0);
            // Nothing to go to: only the arrow fades, no box behind it.
            b.Resources["ButtonBackgroundDisabled"] = new SolidColorBrush(Colors.Transparent);
            history.Children.Add(b);
        }
        brand.Children.Add(history);
        titleBar.Children.Add(brand);
        titleBar.Children.Add(search);
        shell.Children.Add(titleBar);
        SetTitleBar(titleBar);
        search.SizeChanged += (_, _) => Passthrough();
        history.SizeChanged += (_, _) => Passthrough();
        // Centred on the window; narrower where it would reach the name with back and forward, or
        // the window buttons.
        titleBar.SizeChanged += (_, e) =>
        {
            search.Width = Math.Clamp(e.NewSize.Width - 2 * 200, 200, 480);
            Passthrough();
        };
        search.TextChanged += SearchTyped;
        search.SuggestionChosen += (_, e) =>
        {
            if (e.SelectedItem is FrameworkElement { Tag: string id })
            {
                model.Engine.Reveal(id);
                search.Text = "";
            }
        };
        search.QuerySubmitted += (_, e) =>
        {
            if (e.ChosenSuggestion is FrameworkElement { Tag: string id }) { model.Engine.Reveal(id); search.Text = ""; }
            else model.Engine.Search(e.QueryText, false);
        };

        var body = new Grid();
        Grid.SetRow(body, 1);
        body.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(RailWidth) });
        body.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(SideWidth) });
        body.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        body.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        shell.Children.Add(body);

        var railColumn = new Grid();
        railColumn.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        railColumn.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        railColumn.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        railColumn.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        railColumn.Children.Add(rail);
        Grid.SetRow(places, 1);
        railColumn.Children.Add(places);
        account.Margin = new Thickness(0, 0, 0, 16);
        account.HorizontalAlignment = HorizontalAlignment.Center;
        Grid.SetRow(account, 3);
        railColumn.Children.Add(account);
        body.Children.Add(railColumn);

        var side = new Grid { Background = Ui.Theme("LayerFillColorDefaultBrush"), BorderBrush = Ui.Divider, BorderThickness = new Thickness(1, 1, 1, 0), CornerRadius = new CornerRadius(8, 0, 0, 0) };
        side.RowDefinitions.Add(new RowDefinition { Height = new GridLength(HeaderHeight) });
        side.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        var sideHeader = new Grid { Padding = new Thickness(18, 0, 8, 0) };
        sideHeader.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        sideHeader.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        sideHeader.Children.Add(workspaceName);
        var addMenu = new MenuFlyout();
        AddItem(addMenu, L("New channel …"), "\uE8F4", NewChannel);
        AddItem(addMenu, L("Direct message …"), "\uE8BD", NewDirect);
        AddItem(addMenu, L("Browse channels …"), "\uE721", Browse);
        addButton.Flyout = addMenu;
        Grid.SetColumn(addButton, 1);
        sideHeader.Children.Add(addButton);
        side.Children.Add(sideHeader);
        Grid.SetRow(sidebarHost, 1);
        side.Children.Add(sidebarHost);
        BuildPlaces(side, sideHeader);
        sidebar.SelectionChanged += (_, _) =>
        {
            if (selecting) return;
            if (sidebar.SelectedItem is ListViewItem { Tag: string id })
            {
                if (id != model.Selection) model.Select(id);
            }
            else if (sidebar.SelectedItem != null)
            {
                // A section's title was clicked beside its buttons: it is no place to go to.
                selecting = true;
                sidebar.SelectedItem = sidebar.Items.OfType<ListViewItem>().FirstOrDefault(i => i.Tag as string == model.Selection);
                selecting = false;
            }
        };
        Grid.SetColumn(side, 1);
        body.Children.Add(side);

        var main = new Grid { Background = Ui.Theme("LayerFillColorDefaultBrush"), BorderBrush = Ui.Divider, BorderThickness = new Thickness(0, 1, 0, 0) };
        main.RowDefinitions.Add(new RowDefinition { Height = new GridLength(HeaderHeight) });
        main.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        main.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        main.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        header.ColumnSpacing = 6;
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        for (var i = 0; i < 5; i++) header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var heading = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        heading.Children.Add(title);
        topic.Foreground = Ui.Secondary;
        heading.Children.Add(topic);
        header.Children.Add(heading);
        members.Foreground = Ui.Secondary;
        var memberContent = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        memberContent.Children.Add(Ui.Icon("\uE716", 16).Also(i => i.Foreground = Ui.Secondary));
        memberContent.Children.Add(members);
        var people = new Button
        {
            Content = memberContent,
            Padding = new Thickness(8, 0, 8, 0),
            Height = 32,
            Background = new SolidColorBrush(Colors.Transparent),
            BorderThickness = new Thickness(0),
            VerticalAlignment = VerticalAlignment.Center,
        };
        ToolTipService.SetToolTip(people, L("Show members"));
        people.Click += (_, _) => ShowPeople(people);
        peopleButton = people;
        Grid.SetColumn(people, 1);
        header.Children.Add(people);
        BuildHuddle();
        Grid.SetColumn(startHuddle, 2);
        header.Children.Add(startHuddle);
        Grid.SetColumn(joinHuddle, 3);
        header.Children.Add(joinHuddle);
        var meet = Ui.IconButton("\uE714", L("Start meeting"), () => model.Engine.StartMeeting(), 16);
        Grid.SetColumn(meet, 4);
        header.Children.Add(meet);
        var assistantContent = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        assistantContent.Children.Add(AssistantUi.Mark(16).Also(m => m.VerticalAlignment = VerticalAlignment.Center));
        assistantContent.Children.Add(assistantButtonName);
        assistantButton.Content = assistantContent;
        assistantButton.Click += (_, _) => model.Engine.ToggleAssistantBeside();
        Grid.SetColumn(assistantButton, 5);
        header.Children.Add(assistantButton);
        // Where the conversation is narrow (the thread or the assistant beside it), the buttons
        // keep only their icons so the title keeps its room.
        header.SizeChanged += (_, e) =>
        {
            var room = e.NewSize.Width >= 560 ? Visibility.Visible : Visibility.Collapsed;
            members.Visibility = room;
            joinHuddleName.Visibility = room;
            assistantButtonName.Visibility = room;
        };
        main.Children.Add(header);
        Grid.SetRow(huddleBar, 1);
        main.Children.Add(huddleBar);
        Grid.SetRow(banner, 2);
        main.Children.Add(banner);
        Grid.SetRow(conversation, 3);
        main.Children.Add(conversation);
        BuildLists(main);
        foreach (var pane in new UIElement[] { mainAssistant, allChats })
        {
            Grid.SetRowSpan((FrameworkElement)pane, 4);
            pane.Visibility = Visibility.Collapsed;
            main.Children.Add(pane);
        }
        Grid.SetColumn(main, 2);
        body.Children.Add(main);

        threadColumn.Width = PaneWidth;
        // The messages keep room to read: on a small window the sidebar and the thread give way.
        body.SizeChanged += (_, e) =>
        {
            var sideWidth = e.NewSize.Width < 1100 ? 240 : SideWidth;
            body.ColumnDefinitions[1].Width = new GridLength(sideWidth);
            var room = e.NewSize.Width - RailWidth - sideWidth;
            threadColumn.Width = Math.Max(280, Math.Min(Math.Clamp(room * 0.42, 300, PaneWidth), room - 380));
        };
        threadColumn.Background = Ui.Theme("LayerFillColorDefaultBrush");
        threadColumn.BorderBrush = Ui.Divider;
        threadColumn.BorderThickness = new Thickness(1, 1, 0, 0);
        threadColumn.RowDefinitions.Add(new RowDefinition { Height = new GridLength(HeaderHeight) });
        threadColumn.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        threadHeader.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        threadHeader.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var threadTitle = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        threadTitle.Children.Add(new TextBlock { Text = L("Thread"), FontWeight = FontWeights.SemiBold, FontSize = 15 });
        threadTopic.Foreground = Ui.Secondary;
        threadTitle.Children.Add(threadTopic);
        threadHeader.Children.Add(threadTitle);
        var close = Ui.IconButton("\uE711", L("Close thread (Esc)"), () => model.Engine.CloseThread());
        Grid.SetColumn(close, 1);
        threadHeader.Children.Add(close);
        threadColumn.Children.Add(threadHeader);
        Grid.SetRow(thread, 1);
        threadColumn.Children.Add(thread);
        Grid.SetRowSpan(sideAssistant, 2);
        sideAssistant.Visibility = Visibility.Collapsed;
        threadColumn.Children.Add(sideAssistant);
        // Opens and closes at once, as in Slack: a sliding column would rewrap the messages
        // beside it while it moves.
        threadColumn.Visibility = Visibility.Collapsed;
        Grid.SetColumn(threadColumn, 3);
        body.Children.Add(threadColumn);
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(nint hwnd);

    /// The search box and back and forward sit in the title bar; without this, their clicks would
    /// drag the window.
    private void Passthrough()
    {
        if (root.XamlRoot is not XamlRoot xaml || search.ActualWidth <= 0) return;
        var scale = xaml.RasterizationScale;
        RectInt32 Area(FrameworkElement e)
        {
            var bounds = e.TransformToVisual(null).TransformBounds(new Windows.Foundation.Rect(0, 0, e.ActualWidth, e.ActualHeight));
            return new RectInt32((int)(bounds.X * scale), (int)(bounds.Y * scale), (int)(bounds.Width * scale), (int)(bounds.Height * scale));
        }
        Microsoft.UI.Input.InputNonClientPointerSource.GetForWindowId(AppWindow.Id).SetRegionRects(Microsoft.UI.Input.NonClientRegionKind.Passthrough, [Area(search), Area(history)]);
    }

    private void BuildSignIn()
    {
        signIn.Background = Ui.Theme("SolidBackgroundFillColorBaseBrush");
        var panel = new StackPanel { Spacing = 18, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        panel.Children.Add(new TextBlock { Text = L("Welcome to Teams"), FontSize = 30, FontWeight = FontWeights.SemiBold, HorizontalAlignment = HorizontalAlignment.Center });
        panel.Children.Add(new TextBlock { Text = L("Channels, direct messages and threads of your workspace."), Foreground = Ui.Secondary, HorizontalAlignment = HorizontalAlignment.Center });
        signInButton.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
        signInButton.Click += (_, _) => model.Engine.SignIn();
        panel.Children.Add(signInButton);
        signingIn.Children.Add(new ProgressRing { IsActive = true, Width = 18, Height = 18 });
        signingIn.Children.Add(new TextBlock { Text = L("Sign in in the browser …"), Foreground = Ui.Secondary });
        panel.Children.Add(signingIn);
        signIn.Children.Add(panel);
        signIn.Fades(0.25);
    }

    /// Your picture at the foot of the rail, as in Slack: a status emoji stands above it in a pill,
    /// and the presence dot stays on the picture.
    private static UIElement OwnAvatar(PersonView person, bool busy)
    {
        var picture = new Grid();
        picture.Children.Add(Ui.Avatar(person, 32));
        picture.Children.Add(new Border
        {
            Width = 9,
            Height = 9,
            CornerRadius = new CornerRadius(5),
            Background = new SolidColorBrush(busy ? Windows.UI.Color.FromArgb(255, 0xE0, 0x1E, 0x1E) : Windows.UI.Color.FromArgb(255, 0x22, 0xC5, 0x5E)),
            BorderBrush = Ui.Theme("SolidBackgroundFillColorBaseBrush"),
            BorderThickness = new Thickness(2),
            HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Bottom,
            Margin = new Thickness(0, 0, -2, -2),
        });
        if (person.StatusEmoji.Length == 0) return picture;
        var stack = new StackPanel { Spacing = 3 };
        stack.Children.Add(new TextBlock { Text = person.StatusEmoji, FontSize = 17, HorizontalAlignment = HorizontalAlignment.Center });
        stack.Children.Add(picture);
        return new Border
        {
            Padding = new Thickness(4),
            CornerRadius = new CornerRadius(13),
            Background = Ui.Subtle,
            Child = stack,
        };
    }

    private static void AddItem(MenuFlyout menu, string text, string glyph, Action click)
    {
        var item = new MenuFlyoutItem { Text = text, Icon = new FontIcon { Glyph = glyph } };
        item.Click += (_, _) => click();
        menu.Items.Add(item);
    }

    private void ShowAccount()
    {
        var a = model.Account;
        var ready = a.Phase == Phase.Ready;
        signIn.Show(!ready);
        signInButton.Visibility = a.Phase == Phase.SignedOut ? Visibility.Visible : Visibility.Collapsed;
        signingIn.Visibility = a.Phase == Phase.SigningIn ? Visibility.Visible : Visibility.Collapsed;

        rail.Children.Clear();
        foreach (var w in a.Workspaces) rail.Children.Add(Tile(w, w.Id == a.Current));
        if (!model.Demo && a.Workspaces.Any()) rail.Children.Add(AddTile());
        if (a.Person is PersonView person)
        {
            account.Content = OwnAvatar(person, a.Status?.Busy == true);
            var menu = new MenuFlyout();
            menu.Items.Add(new MenuFlyoutItem { Text = person.Name, IsEnabled = false });
            var line = a.Status is OwnStatusView status ? StatusDialog.Line(status) : "";
            AddItem(menu, line.Length > 0 ? line : L("Set status"), a.Status?.Busy == true ? "\uE733" : "\uE76E", () => StatusDialog.Edit(model, root.XamlRoot));
            if (!model.Demo)
            {
                menu.Items.Add(new MenuFlyoutSeparator());
                AddItem(menu, L("Add workspace"), "\uE710", () => model.Engine.AddWorkspace());
                if (a.Workspaces.Count() > 1 && a.Workspaces.FirstOrDefault(w => w.Id == a.Current) is WorkspaceView current)
                    AddItem(menu, L("Sign out of %@", current.Name), "\uF3B1", () => model.Engine.SignOutOf(current.Id));
                AddItem(menu, L("Sign out"), "\uF3B1", () => model.Engine.SignOut());
            }
            account.Flyout = menu;
            account.Visibility = Visibility.Visible;
        }
        else
        {
            account.Visibility = Visibility.Collapsed;
        }

        UpdateTitle();
        if (a.Problem is string problem)
        {
            banner.Message = problem;
            banner.Severity = InfoBarSeverity.Warning;
            banner.IsOpen = true;
        }
        else if (!a.Online && model.Sidebar.Loaded)
        {
            banner.Message = L("No connection – what you write is sent as soon as it is back.");
            banner.Severity = InfoBarSeverity.Informational;
            banner.IsOpen = true;
        }
        else
        {
            banner.IsOpen = false;
        }
    }

    /// The chosen place's mark at the rail's or a list's left edge, as Fluent's navigation draws it.
    private static Border Pill(double height) => new()
    {
        Width = 3,
        Height = height,
        CornerRadius = new CornerRadius(1.5),
        Background = Ui.Accent,
        HorizontalAlignment = HorizontalAlignment.Left,
        VerticalAlignment = VerticalAlignment.Center,
    };

    private UIElement Tile(WorkspaceView w, bool selected)
    {
        var face = new Grid { Width = 44, Height = 44 };
        face.Children.Add(new Border
        {
            Width = 40,
            Height = 40,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
            CornerRadius = new CornerRadius(8),
            Background = Ui.Brush(w.Color),
            Child = new TextBlock { Text = w.Initials, Foreground = new SolidColorBrush(Colors.White), FontWeight = FontWeights.Bold, FontSize = 14, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center },
        });
        if (selected) face.Children.Add(new Border { CornerRadius = new CornerRadius(10), BorderBrush = Ui.Accent, BorderThickness = new Thickness(2) });
        if (w.Attention > 0)
        {
            var badge = Ui.Badge(w.Attention);
            badge.HorizontalAlignment = HorizontalAlignment.Right;
            badge.VerticalAlignment = VerticalAlignment.Top;
            badge.Margin = new Thickness(0, -4, -6, 0);
            face.Children.Add(badge);
            if (Rose("w:" + w.Id, w.Attention)) Ui.Pop(badge);
        }
        else counts.Remove("w:" + w.Id);
        var b = new Button { Content = face, Padding = new Thickness(0), Background = new SolidColorBrush(Colors.Transparent), BorderThickness = new Thickness(0), HorizontalAlignment = HorizontalAlignment.Center };
        ToolTipService.SetToolTip(b, w.Name);
        AutomationProperties.SetName(b, w.Attention > 0 ? $"{w.Name}, {w.Attention}" : w.Name);
        b.Click += (_, _) => model.Engine.SelectWorkspace(w.Id);
        if (!model.Demo && model.Account.Workspaces.Count() > 1)
        {
            var menu = new MenuFlyout();
            AddItem(menu, L("Sign out of %@", w.Name), "\uF3B1", () => model.Engine.SignOutOf(w.Id));
            b.ContextFlyout = menu;
        }
        var tile = new Grid { Width = RailWidth, Height = 44 };
        tile.Children.Add(Ui.Springy(b));
        if (selected) tile.Children.Add(Pill(20));
        return tile;
    }

    private UIElement AddTile()
    {
        var tile = new Border
        {
            Width = 40,
            Height = 40,
            Margin = new Thickness(2),
            CornerRadius = new CornerRadius(8),
            BorderBrush = Ui.Secondary,
            BorderThickness = new Thickness(1.5),
            Child = new FontIcon { Glyph = "\uE710", FontSize = 16, Foreground = Ui.Secondary },
        };
        var b = new Button { Content = tile, Padding = new Thickness(0), Background = new SolidColorBrush(Colors.Transparent), BorderThickness = new Thickness(0), HorizontalAlignment = HorizontalAlignment.Center };
        ToolTipService.SetToolTip(b, L("Add workspace"));
        AutomationProperties.SetName(b, L("Add workspace"));
        b.Click += (_, _) => model.Engine.AddWorkspace();
        return Ui.Springy(b);
    }

    private void ShowSidebar()
    {
        var s = model.Sidebar;
        backButton.IsEnabled = s.CanGoBack;
        forwardButton.IsEnabled = s.CanGoForward;
        var assistant = AssistantRows();
        var shape = string.Join('|', s.Sections.Select(x => x.Id + (folded.Contains(x.Id) ? "-:" : ":") + string.Join(',', x.Rows.Select(r => r.Id)))) + "|a:" + string.Join(',', assistant.Select(a => a.Tag));
        selecting = true;
        if (shape != sidebarShape)
        {
            sidebarShape = shape;
            sidebar.Items.Clear();
            foreach (var (tag, make) in ListRows())
                sidebar.Items.Add(new ListViewItem { Tag = tag, Content = make(), Padding = new Thickness(12, 0, 10, 0), MinHeight = 34, HorizontalContentAlignment = HorizontalAlignment.Stretch });
            foreach (var section in s.Sections)
            {
                var heading = new ListViewItem
                {
                    Content = SectionHeader(section),
                    IsTabStop = false,
                    Padding = new Thickness(18, 8, 4, 0),
                    MinHeight = 0,
                    HorizontalContentAlignment = HorizontalAlignment.Stretch,
                };
                // Its buttons take the clicks; the title itself does not light up like a row.
                foreach (var key in new[] { "ListViewItemBackgroundPointerOver", "ListViewItemBackgroundPressed" })
                    heading.Resources[key] = new SolidColorBrush(Colors.Transparent);
                sidebar.Items.Add(heading);
                if (folded.Contains(section.Id)) continue;
                if (section.Id == "direct")
                {
                    foreach (var (tag, make, sub) in assistant)
                        sidebar.Items.Add(new ListViewItem { Tag = tag, Content = make(), Padding = new Thickness(12, 0, 10, 0), MinHeight = sub ? 28 : 34, HorizontalContentAlignment = HorizontalAlignment.Stretch });
                }
                foreach (var row in section.Rows) sidebar.Items.Add(new ListViewItem { Tag = row.Id, Content = SidebarRow(row), Padding = new Thickness(12, 0, 10, 0), MinHeight = 34, HorizontalContentAlignment = HorizontalAlignment.Stretch });
            }
        }
        else
        {
            var rows = s.Sections.SelectMany(x => x.Rows).GroupBy(r => r.Id).ToDictionary(g => g.Key, g => g.First());
            var made = assistant.Select(a => (a.Tag, a.Make)).Concat(ListRows()).ToDictionary(a => a.Tag, a => a.Make);
            foreach (var item in sidebar.Items.OfType<ListViewItem>())
            {
                if (item.Tag is not string tag) continue;
                if (rows.TryGetValue(tag, out var row)) item.Content = SidebarRow(row);
                else if (made.TryGetValue(tag, out var make)) item.Content = make();
            }
        }
        sidebar.SelectedItem = sidebar.Items.OfType<ListViewItem>().FirstOrDefault(i => i.Tag as string == model.Selection);
        selecting = false;
        ShowDirect();
        ShowPlace();
        ShowMain();
    }

    /// The ids of the folded sections of the sidebar, kept between starts.
    private readonly HashSet<string> folded = ReadFolded();

    private static string FoldedFile => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OpenTeams", "sidebar-folded");

    private static HashSet<string> ReadFolded()
    {
        try
        {
            return File.Exists(FoldedFile) ? File.ReadAllText(FoldedFile).Split(',', StringSplitOptions.RemoveEmptyEntries).ToHashSet() : [];
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            return [];
        }
    }

    private void Fold(string section)
    {
        if (!folded.Remove(section)) folded.Add(section);
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(FoldedFile)!);
            File.WriteAllText(FoldedFile, string.Join(',', folded.Order()));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
        }
        ShowSidebar();
    }

    /// A section's title, with what adds to it and the chevron that folds it.
    private UIElement SectionHeader(SectionView section)
    {
        var g = new Grid { Height = 24 };
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var title = new TextBlock { Text = section.Title, FontSize = 12, FontWeight = FontWeights.SemiBold, Foreground = Ui.Secondary, VerticalAlignment = VerticalAlignment.Center, TextTrimming = TextTrimming.CharacterEllipsis };
        AutomationProperties.SetHeadingLevel(title, Microsoft.UI.Xaml.Automation.Peers.AutomationHeadingLevel.Level2);
        g.Children.Add(title);
        Button? add = section.Id switch
        {
            "channels" => Ui.IconButton("\uE710", L("Create or browse channels"), () => { }, 12).Also(b =>
            {
                var menu = new MenuFlyout();
                AddItem(menu, L("New channel …"), "\uE8F4", NewChannel);
                AddItem(menu, L("Browse channels …"), "\uE721", Browse);
                b.Flyout = menu;
            }),
            "direct" => Ui.IconButton("\uE710", L("New direct message"), NewDirect, 12),
            _ => null,
        };
        var isFolded = folded.Contains(section.Id);
        var fold = Ui.IconButton(isFolded ? "\uE76C" : "\uE70D", isFolded ? L("Expand %@", section.Title) : L("Collapse %@", section.Title), () => Fold(section.Id), 10);
        foreach (var (b, column) in new[] { (add, 1), (fold, 2) })
        {
            if (b == null) continue;
            b.Width = 24;
            b.Height = 24;
            b.Padding = new Thickness(0);
            b.Foreground = Ui.Secondary;
            Grid.SetColumn(b, column);
            g.Children.Add(b);
        }
        return g;
    }

    /// The assistant at the top of the direct messages, its newest chats under it.
    private List<(string Tag, Func<UIElement> Make, bool Sub)> AssistantRows()
    {
        var a = model.Assistant;
        var rows = new List<(string, Func<UIElement>, bool)>();
        if (!a.Available) return rows;
        rows.Add((Model.AssistantTag(null), () => AssistantContact(a), false));
        if (!assistantChatsShown || a.Chats.Length == 0) return rows;
        foreach (var chat in a.Chats.Take(4)) rows.Add((Model.AssistantTag(chat.Id), () => AssistantUi.ChatRow(chat, false, 28), true));
        rows.Add((Model.AssistantNew, () => SubAction("\uE70F", L("New chat")), true));
        rows.Add((Model.AssistantAll, () => SubAction("\uE8FD", L("All chats …")), true));
        return rows;
    }

    private UIElement AssistantContact(AssistantView a)
    {
        var g = new Grid { ColumnSpacing = 10 };
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(22) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        g.Children.Add(AssistantUi.Mark(20).Also(m => { m.VerticalAlignment = VerticalAlignment.Center; m.HorizontalAlignment = HorizontalAlignment.Center; }));
        var chosen = model.Assistant.Place == AssistantPlace.Chat;
        var name = new TextBlock { Text = a.Name, FontSize = 14, FontWeight = chosen || a.Waiting > 0 ? FontWeights.SemiBold : FontWeights.Normal, VerticalAlignment = VerticalAlignment.Center, TextTrimming = TextTrimming.CharacterEllipsis };
        Grid.SetColumn(name, 1);
        g.Children.Add(name);
        if (a.Waiting > 0)
        {
            var w = AssistantUi.Waiting(a.Waiting);
            Grid.SetColumn(w, 2);
            g.Children.Add(w);
        }
        if (a.Chats.Length > 0)
        {
            var toggle = Ui.IconButton(assistantChatsShown ? "\uE70D" : "\uE76C", assistantChatsShown ? L("Hide chats") : L("Show chats"), () =>
            {
                assistantChatsShown = !assistantChatsShown;
                ShowSidebar();
            }, 10);
            toggle.Padding = new Thickness(4);
            Grid.SetColumn(toggle, 3);
            g.Children.Add(toggle);
        }
        var menu = new MenuFlyout();
        AddItem(menu, L("New chat"), "\uE70F", () => model.Engine.NewAssistantChat());
        AddItem(menu, L("All chats …"), "\uE8FD", () => model.Engine.AllAssistantChats());
        g.ContextFlyout = menu;
        return g;
    }

    private static UIElement SubAction(string glyph, string text)
    {
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Padding = new Thickness(28, 0, 0, 0) };
        row.Children.Add(Ui.Icon(glyph, 11).Also(i => i.Foreground = Ui.Secondary));
        row.Children.Add(Ui.Label(text, 12.5, Ui.Secondary));
        return row;
    }

    private void ShowAssistant()
    {
        var a = model.Assistant;
        var inChat = a.Place == AssistantPlace.Chat;
        var inAll = a.Place == AssistantPlace.All;
        var beside = a.Place == AssistantPlace.Beside;
        mainAssistant.Visibility = inChat ? Visibility.Visible : Visibility.Collapsed;
        allChats.Visibility = inAll ? Visibility.Visible : Visibility.Collapsed;
        if (inChat) mainAssistant.Update(a);
        if (inAll)
        {
            allChats.Update(a);
            if (shownPlace != AssistantPlace.All) allChats.FocusQuery();
        }
        if (beside) sideAssistant.Update(a);
        shownPlace = a.Place;
        assistantButton.Visibility = a.Available ? Visibility.Visible : Visibility.Collapsed;
        assistantButtonName.Text = a.Name;
        // A plain button while the assistant is away; tinted with the accent while it is beside.
        if (beside)
        {
            assistantButton.Background = Ui.AccentTint;
            assistantButton.Foreground = Ui.AccentText;
            assistantButton.BorderBrush = new SolidColorBrush(Colors.Transparent);
        }
        else
        {
            assistantButton.ClearValue(Control.BackgroundProperty);
            assistantButton.ClearValue(Control.ForegroundProperty);
            assistantButton.ClearValue(Control.BorderBrushProperty);
        }
        AutomationProperties.SetName(assistantButton, beside ? L("Close assistant (Ctrl+J)") : L("Ask %@ about this conversation (Ctrl+J)", a.Name));
        ToolTipService.SetToolTip(assistantButton, beside ? L("Close assistant (Ctrl+J)") : L("Ask %@ about this conversation (Ctrl+J)", a.Name));
        ShowThread();
        ShowSidebar();
        UpdateTitle();
    }

    /// A conversation in the sidebar: primary text, semibold when chosen or new, a muted one
    /// secondary; a green headset while a huddle goes on in it.
    private UIElement SidebarRow(RowView row)
    {
        var g = new Grid { ColumnSpacing = 10 };
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(22) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var quiet = row.Muted ? Ui.Secondary : Ui.Theme("TextFillColorPrimaryBrush");
        UIElement icon = row.Kind switch
        {
            RowKind.Channel => new TextBlock { Text = "#", FontSize = 16, FontFamily = new FontFamily("Segoe UI"), Foreground = quiet, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center },
            RowKind.Private => Ui.Icon("\uE72E", 15).Also(i => i.Foreground = quiet),
            RowKind.Group => Ui.Icon("\uE716", 15).Also(i => i.Foreground = quiet),
            _ => row.Person is PersonView p ? Presence(p, Changed(p)) : Ui.Icon("\uE77B", 15).Also(i => i.Foreground = quiet),
        };
        g.Children.Add(icon);
        var name = new TextBlock
        {
            FontSize = 14,
            TextTrimming = TextTrimming.CharacterEllipsis,
            VerticalAlignment = VerticalAlignment.Center,
            FontWeight = row.Id == model.Selection || (row.Unread > 0 && !row.Muted) ? FontWeights.SemiBold : FontWeights.Normal,
            Foreground = quiet,
        };
        name.Inlines.Add(new Run { Text = row.Title });
        if (row.Person is PersonView person && person.StatusEmoji.Length > 0) name.Inlines.Add(new Run { Text = " " + person.StatusEmoji, FontSize = 13 });
        Grid.SetColumn(name, 1);
        g.Children.Add(name);
        var signs = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6, VerticalAlignment = VerticalAlignment.Center };
        if (row.Huddle)
        {
            var headset = Ui.Icon(Ui.Headset, 15).Also(i => i.Foreground = Ui.HuddleGreen);
            ToolTipService.SetToolTip(headset, L("Huddle going on"));
            AutomationProperties.SetName(headset, L("Huddle going on"));
            signs.Children.Add(headset);
        }
        var count = BadgeCount(row);
        if (count > 0)
        {
            var badge = Ui.Badge(count);
            signs.Children.Add(badge);
            if (Rose("c:" + row.Id, count)) Ui.Pop(badge);
        }
        else counts.Remove("c:" + row.Id);
        Grid.SetColumn(signs, 2);
        g.Children.Add(signs);
        var menu = new MenuFlyout();
        AddItem(menu, row.Starred ? L("Unstar") : L("Star"), "\uE734", () => model.Engine.Star(row.Id, !row.Starred));
        AddItem(menu, row.Muted ? L("Unmute") : L("Mute"), "\uE74F", () => model.Engine.Mute(row.Id, !row.Muted));
        if (row.Kind is RowKind.Channel or RowKind.Private) AddItem(menu, L("Leave channel"), "\uE89B", () => model.Engine.Leave(row.Id));
        g.ContextFlyout = menu;
        return g;
    }

    /// Whether `count` is more than what was shown for `key` before; remembers it.
    private bool Rose(string key, uint count)
    {
        var rose = counts.TryGetValue(key, out var before) && count > before;
        counts[key] = count;
        return rose;
    }

    private bool Changed(PersonView p)
    {
        var changed = presence.TryGetValue(p.Id, out var before) && before != p.Online;
        presence[p.Id] = p.Online;
        return changed;
    }

    private static UIElement Presence(PersonView p, bool changed)
    {
        var g = new Grid { Width = 22, Height = 22 };
        g.Children.Add(Ui.Avatar(p, 22));
        var dot = new Border
        {
            Width = 10,
            Height = 10,
            CornerRadius = new CornerRadius(5),
            Background = p.Online ? new SolidColorBrush(Windows.UI.Color.FromArgb(255, 0x22, 0xC5, 0x5E)) : Ui.Tertiary,
            BorderBrush = Ui.Theme("SolidBackgroundFillColorBaseBrush"),
            BorderThickness = new Thickness(2),
            HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Bottom,
            Margin = new Thickness(0, 0, -2, -2),
        };
        g.Children.Add(dot);
        if (changed) Ui.Pop(dot);
        return g;
    }

    private void ShowConversation()
    {
        var c = model.Conversation;
        conversation.Update(c);
        ShowHuddle();
        if (c == null)
        {
            title.Text = "";
            topic.Text = "";
            members.Text = "";
            return;
        }
        title.Text = c.Kind is RowKind.Direct or RowKind.Group ? c.Title : $"#{c.Title}";
        topic.Text = c.Topic;
        members.Text = c.Members.ToString();
        if (peopleButton != null)
        {
            peopleButton.Visibility = c.Members > 0 ? Visibility.Visible : Visibility.Collapsed;
            ToolTipService.SetToolTip(peopleButton, L("Show %@ members", c.Members.ToString()));
        }
        UpdateTitle();
    }

    /// A huddle's button turns green while one goes on; the same green, as Slack's, fills nothing
    /// else.
    private void BuildHuddle()
    {
        var green = Ui.HuddleGreen.Color;
        var white = new SolidColorBrush(Colors.White);
        joinHuddle.Resources["ButtonBackground"] = Ui.HuddleGreen;
        joinHuddle.Resources["ButtonBackgroundPointerOver"] = new SolidColorBrush(Windows.UI.Color.FromArgb(0xE6, green.R, green.G, green.B));
        joinHuddle.Resources["ButtonBackgroundPressed"] = new SolidColorBrush(Windows.UI.Color.FromArgb(0xCC, green.R, green.G, green.B));
        foreach (var key in new[] { "ButtonForeground", "ButtonForegroundPointerOver", "ButtonForegroundPressed" }) joinHuddle.Resources[key] = white;
        foreach (var key in new[] { "ButtonBorderBrush", "ButtonBorderBrushPointerOver", "ButtonBorderBrushPressed" }) joinHuddle.Resources[key] = new SolidColorBrush(Colors.Transparent);
        var content = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        content.Children.Add(Ui.Icon(Ui.Headset, 16));
        content.Children.Add(joinHuddleName);
        joinHuddle.Content = content;
        foreach (var b in new[] { startHuddle, joinHuddle })
        {
            b.Click += (_, _) =>
            {
                if (model.Conversation is not { CanHuddle: true } c) return;
                var devices = MeetingSettings.Load();
                model.Engine.OpenHuddle(c.Channel, devices.MicrophoneDevice, devices.SpeakerDevice);
            };
        }

        // The huddle's green, faint, in light and dark alike (Fluent's success fill turns olive in dark).
        huddleBar.Background = new SolidColorBrush(Windows.UI.Color.FromArgb(0x1F, green.R, green.G, green.B));
        huddleBar.BorderBrush = new SolidColorBrush(Windows.UI.Color.FromArgb(0x59, green.R, green.G, green.B));
        var row = new Grid { ColumnSpacing = 10 };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.Children.Add(Ui.Icon(Ui.Headset, 18).Also(i => i.Foreground = Ui.HuddleGreen));
        Grid.SetColumn(huddleText, 1);
        row.Children.Add(huddleText);
        Grid.SetColumn(huddleFaces, 2);
        row.Children.Add(huddleFaces);
        huddleBar.Child = row;
    }

    /// Who is in the open conversation's huddle: the header offers to join it, and a bar under the
    /// header says who is there.
    private void ShowHuddle()
    {
        var c = model.Conversation;
        var people = c?.Huddle ?? Array.Empty<PersonView>();
        var running = people.Length > 0;
        var inPane = model.AssistantInMain || model.Sidebar.Showing != Showing.Conversation;
        startHuddle.Visibility = c is { CanHuddle: true } && !running ? Visibility.Visible : Visibility.Collapsed;
        joinHuddle.Visibility = c is { CanHuddle: true } && running ? Visibility.Visible : Visibility.Collapsed;
        huddleBar.Visibility = c != null && running && !inPane ? Visibility.Visible : Visibility.Collapsed;
        if (c == null || !running) return;
        var names = people.Length switch
        {
            1 => people[0].Name,
            2 => L("%1$@ and %2$@", people[0].Name, people[1].Name),
            _ => $"{people[0].Name}, {people[1].Name} {L("+%@ more", (people.Length - 2).ToString())}",
        };
        var where = c.Kind is RowKind.Direct or RowKind.Group ? c.Title : $"#{c.Title}";
        ToolTipService.SetToolTip(joinHuddle, L("Join the huddle with %@", names));
        AutomationProperties.SetName(joinHuddle, L("Join the huddle with %@", names));
        huddleText.Inlines.Clear();
        huddleText.Inlines.Add(new Run { Text = L("Huddle in %@", where), FontWeight = FontWeights.SemiBold });
        huddleText.Inlines.Add(new Run { Text = " · " + names });
        huddleFaces.Children.Clear();
        foreach (var p in people.Take(3))
        {
            var face = Ui.Avatar(p, 24);
            if (huddleFaces.Children.Count > 0) face.Margin = new Thickness(-6, 0, 0, 0);
            huddleFaces.Children.Add(face);
        }
    }

    /// Who is in the conversation; a click on someone else opens the direct conversation with them.
    /// Members add colleagues to a channel; its admins make others admin and remove them. The list
    /// follows the conversation while it is open.
    private void ShowPeople(FrameworkElement anchor)
    {
        if (model.Conversation is not { } c || c.People.Length == 0) return;
        var flyout = new Flyout();
        void Refresh()
        {
            if (model.Conversation is { } now && now.Channel == c.Channel && now.People.Length > 0) flyout.Content = PeoplePanel(now, flyout);
        }
        model.ConversationChanged += Refresh;
        flyout.Closed += (_, _) => model.ConversationChanged -= Refresh;
        flyout.Content = PeoplePanel(c, flyout);
        flyout.ShowAt(anchor);
    }

    private StackPanel PeoplePanel(ConversationView c, Flyout flyout)
    {
        var me = model.Account.Person?.Id;
        var panel = new StackPanel { Width = 280, Spacing = 6 };
        panel.Children.Add(new TextBlock { Text = L("Members · %@", c.People.Length.ToString()), FontWeight = FontWeights.SemiBold, FontSize = 15, Margin = new Thickness(4, 0, 0, 4) });
        if (c.CanAddPeople)
        {
            var content = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
            content.Children.Add(Ui.Icon("\uE8FA"));
            content.Children.Add(new TextBlock { Text = L("Add people") });
            var add = new Button { Content = content, HorizontalAlignment = HorizontalAlignment.Stretch, HorizontalContentAlignment = HorizontalAlignment.Left };
            add.Click += (_, _) =>
            {
                flyout.Hide();
                AddPeople(c);
            };
            panel.Children.Add(add);
        }
        var list = new ListView { SelectionMode = ListViewSelectionMode.None, IsItemClickEnabled = true, MaxHeight = 380 };
        foreach (var p in c.People)
        {
            var row = new Grid { Tag = p, Width = 244, Padding = new Thickness(0, 4, 0, 4), ColumnSpacing = 8 };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var who = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10 };
            var avatar = new Grid();
            avatar.Children.Add(Ui.Avatar(p, 28));
            avatar.Children.Add(new Border
            {
                Width = 9,
                Height = 9,
                CornerRadius = new CornerRadius(5),
                Background = p.Online ? new SolidColorBrush(Windows.UI.Color.FromArgb(255, 0x22, 0xC5, 0x5E)) : Ui.Tertiary,
                BorderBrush = Ui.Theme("SolidBackgroundFillColorBaseBrush"),
                BorderThickness = new Thickness(1.5),
                HorizontalAlignment = HorizontalAlignment.Right,
                VerticalAlignment = VerticalAlignment.Bottom,
                Margin = new Thickness(0, 0, -2, -2),
            });
            who.Children.Add(avatar);
            who.Children.Add(new TextBlock { Text = p.Id == me ? L("%@ (you)", p.Name) : p.Name, VerticalAlignment = VerticalAlignment.Center, TextTrimming = TextTrimming.CharacterEllipsis });
            if (Ui.StatusEmoji(p) is { } emoji) who.Children.Add(emoji);
            row.Children.Add(who);
            var admin = c.Admins.Contains(p.Id);
            if (admin)
            {
                var tag = new TextBlock { Text = L("Admin"), FontSize = 12, Foreground = Ui.Secondary, VerticalAlignment = VerticalAlignment.Center };
                Grid.SetColumn(tag, 1);
                row.Children.Add(tag);
            }
            if (c.CanManageMembers && p.Id != me)
            {
                var more = Ui.IconButton("\uE712", L("More"), () => { });
                more.Flyout = MemberMenu(c, p, admin);
                Grid.SetColumn(more, 2);
                row.Children.Add(more);
                row.ContextFlyout = MemberMenu(c, p, admin);
            }
            if (p.Id != me) ToolTipService.SetToolTip(row, L("Direct message to %@", p.Name));
            list.Items.Add(row);
        }
        list.ItemClick += (_, e) =>
        {
            if (e.ClickedItem is FrameworkElement { Tag: PersonView p } && p.Id != me)
            {
                flyout.Hide();
                model.Engine.OpenDirect([p.Id]);
            }
        };
        panel.Children.Add(list);
        return panel;
    }

    /// What an admin of the channel does to another member.
    private MenuFlyout MemberMenu(ConversationView c, PersonView p, bool admin)
    {
        var menu = new MenuFlyout();
        var role = new MenuFlyoutItem { Text = admin ? L("Remove admin") : L("Make admin"), Icon = new FontIcon { Glyph = "\uE7EF" } };
        role.Click += (_, _) => model.Engine.SetAdmin(c.Channel, p.Id, !admin);
        menu.Items.Add(role);
        if (c.CanRemoveMembers)
        {
            menu.Items.Add(new MenuFlyoutSeparator());
            var remove = new MenuFlyoutItem { Text = L("Remove from channel"), Icon = new FontIcon { Glyph = "\uE74D" } };
            remove.Click += (_, _) => model.Engine.RemoveMember(c.Channel, p.Id);
            menu.Items.Add(remove);
        }
        return menu;
    }

    private void UpdateTitle()
    {
        var total = model.Account.Workspaces.Sum(w => (long)w.Attention);
        var count = total > 0 ? $"({total}) " : "";
        var shown = model.Assistant.Place switch
        {
            AssistantPlace.Chat => model.Assistant.Chat.Title,
            AssistantPlace.All => L("Chats"),
            _ => model.Sidebar.Showing == Showing.Conversation ? title.Text : listTitle.Text,
        };
        Title = shown.Length > 0 ? $"{count}{shown} – Teams" : $"{count}Teams";
    }

    private bool switching;

    /// Ctrl+K: jump to any conversation of the sidebar by a few letters of its name.
    private async void Switch()
    {
        if (switching) return;
        switching = true;
        var query = new TextBox { PlaceholderText = L("Switch to …"), FontSize = 16 };
        var list = new ListView { Height = 340, SelectionMode = ListViewSelectionMode.Single, IsItemClickEnabled = true };
        var matches = new List<RowView>();
        var chats = new List<AssistantChatRow>();
        ContentDialog? dialog = null;
        void Fill()
        {
            matches = Matches(query.Text);
            chats = ChatMatches(query.Text);
            list.Items.Clear();
            foreach (var r in matches)
            {
                var g = new Grid { ColumnSpacing = 10, Padding = new Thickness(0, 4, 0, 4) };
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(24) });
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                g.Children.Add(r.Kind switch
                {
                    RowKind.Channel => Ui.Icon("#", 14).Also(i => i.FontFamily = new FontFamily("Segoe UI")),
                    RowKind.Private => Ui.Icon("\uE72E", 12),
                    RowKind.Group => Ui.Icon("\uE716", 12),
                    _ => r.Person is PersonView p ? Ui.Avatar(p, 20) : Ui.Icon("\uE77B", 12),
                });
                var name = new TextBlock { Text = r.Title, FontWeight = r.Unread > 0 ? FontWeights.SemiBold : FontWeights.Normal, VerticalAlignment = VerticalAlignment.Center };
                Grid.SetColumn(name, 1);
                g.Children.Add(name);
                if (r.Mentions > 0 || r.Unread > 0)
                {
                    var badge = Ui.Badge(r.Mentions > 0 ? r.Mentions : r.Unread);
                    Grid.SetColumn(badge, 2);
                    g.Children.Add(badge);
                }
                list.Items.Add(g);
            }
            foreach (var c in chats)
            {
                var g = new Grid { ColumnSpacing = 10, Padding = new Thickness(0, 4, 0, 4) };
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(24) });
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                g.Children.Add(AssistantUi.Mark(20).Also(m => m.VerticalAlignment = VerticalAlignment.Center));
                var row = AssistantUi.ChatRow(c, true);
                Grid.SetColumn(row, 1);
                g.Children.Add(row);
                list.Items.Add(g);
            }
            if (matches.Count + chats.Count > 0) list.SelectedIndex = 0;
        }
        void Open(int i)
        {
            if (i >= 0 && i < matches.Count) model.Engine.Open(matches[i].Id);
            else if (i >= matches.Count && i < matches.Count + chats.Count) model.Engine.OpenAssistant(chats[i - matches.Count].Id);
            else return;
            dialog?.Hide();
        }
        void Found()
        {
            if (query.Text.Trim().Length >= 2) Fill();
        }
        model.AssistantChanged += Found;
        query.TextChanged += (_, _) =>
        {
            Fill();
            var q = query.Text.Trim();
            if (model.Assistant.Available && q.Length >= 2) model.Engine.SearchAssistantChats(q);
        };
        query.PreviewKeyDown += (_, e) =>
        {
            switch (e.Key)
            {
                case VirtualKey.Down when list.Items.Count > 0:
                    list.SelectedIndex = Math.Min(list.SelectedIndex + 1, list.Items.Count - 1);
                    list.ScrollIntoView(list.SelectedItem);
                    e.Handled = true;
                    break;
                case VirtualKey.Up when list.Items.Count > 0:
                    list.SelectedIndex = Math.Max(list.SelectedIndex - 1, 0);
                    list.ScrollIntoView(list.SelectedItem);
                    e.Handled = true;
                    break;
                case VirtualKey.Enter:
                    Open(list.SelectedIndex);
                    e.Handled = true;
                    break;
            }
        };
        list.ItemClick += (_, e) => Open(list.Items.IndexOf(e.ClickedItem));
        Fill();
        var panel = new StackPanel { Spacing = 10, Width = 480 };
        panel.Children.Add(query);
        panel.Children.Add(new Glide(list, Ui.Subtle, pill: false).Host);
        dialog = new ContentDialog { Content = panel, XamlRoot = root.XamlRoot, RequestedTheme = root.RequestedTheme };
        dialog.Opened += (_, _) => query.Focus(FocusState.Programmatic);
        await dialog.ShowAsync();
        model.AssistantChanged -= Found;
        switching = false;
    }

    /// Chats with the assistant whose title holds the letters, then those the server found for them.
    private List<AssistantChatRow> ChatMatches(string typed)
    {
        var a = model.Assistant;
        var q = typed.Trim().ToLowerInvariant();
        if (!a.Available || q.Length == 0) return [];
        var found = a.Chats.Where(c => c.Title.ToLowerInvariant().Contains(q)).ToList();
        if (a.Query.Equals(typed.Trim(), StringComparison.OrdinalIgnoreCase)) found.AddRange(a.Found.Where(f => found.All(c => c.Id != f.Id)));
        return found.Take(6).ToList();
    }

    /// Unread first when nothing is typed; otherwise names that start with the letters, then
    /// names whose words do, then names that contain them, then names with the letters in order.
    private List<RowView> Matches(string typed)
    {
        var rows = model.Rows;
        var q = typed.Trim().ToLowerInvariant().Replace("#", "");
        if (q.Length == 0) return rows.Where(r => r.Unread > 0 || r.Mentions > 0).Concat(rows.Where(r => r.Unread == 0 && r.Mentions == 0)).ToList();
        int? Score(RowView r)
        {
            var name = r.Title.ToLowerInvariant();
            if (name.StartsWith(q)) return 0;
            if (name.Split(' ', '-', '_').Any(w => w.StartsWith(q))) return 1;
            if (name.Contains(q)) return 2;
            var at = 0;
            foreach (var c in name) if (at < q.Length && c == q[at]) at++;
            return at == q.Length ? 3 : null;
        }
        return rows.Select(r => (r, s: Score(r))).Where(x => x.s != null).OrderBy(x => x.s).Select(x => x.r).ToList();
    }

    private void ShowThread()
    {
        var t = model.Thread;
        var beside = model.Assistant.Place == AssistantPlace.Beside;
        thread.Update(t);
        threadTopic.Text = t?.Topic ?? "";
        sideAssistant.Visibility = beside ? Visibility.Visible : Visibility.Collapsed;
        threadHeader.Visibility = beside ? Visibility.Collapsed : Visibility.Visible;
        thread.Visibility = beside ? Visibility.Collapsed : Visibility.Visible;
        threadColumn.Visibility = t == null && !beside ? Visibility.Collapsed : Visibility.Visible;
    }

    private async void SearchTyped(AutoSuggestBox sender, AutoSuggestBoxTextChangedEventArgs args)
    {
        if (args.Reason != AutoSuggestionBoxTextChangeReason.UserInput) return;
        var asked = sender.Text;
        await Task.Delay(220);
        if (asked == sender.Text) model.Engine.Search(asked, false);
    }

    private void ShowSearch()
    {
        var s = model.Search;
        search.ItemsSource = s.Hits.Select(h =>
        {
            var g = new Grid { ColumnSpacing = 10, Padding = new Thickness(0, 6, 0, 6), Tag = h.Id, MaxWidth = 420 };
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            g.Children.Add(Ui.Avatar(h.Author, 26));
            var text = new StackPanel { Spacing = 2 };
            var head = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
            head.Children.Add(Ui.Label(h.Author.Name, 13, bold: true));
            head.Children.Add(Ui.Label(h.ChannelTitle + (h.Thread != null ? " · " + L("Thread") : ""), 12, Ui.Secondary));
            head.Children.Add(Ui.Label(h.When, 12, Ui.Tertiary));
            text.Children.Add(head);
            text.Children.Add(Ui.Rich(h.Spans, maxLines: 2));
            Grid.SetColumn(text, 1);
            g.Children.Add(text);
            return (object)g;
        }).ToList();
    }

    private void Say(string text)
    {
        var serial = ++noticeSerial;
        notice.Message = text;
        notice.IsOpen = true;
        DispatcherQueue.TryEnqueue(async () =>
        {
            await Task.Delay(5000);
            if (serial == noticeSerial) notice.IsOpen = false;
        });
    }

    private async void NewChannel()
    {
        var name = new TextBox { Header = L("Name"), PlaceholderText = L("e.g. team-north") };
        var topicBox = new TextBox { Header = L("Topic (optional)") };
        var open = new CheckBox { Content = L("Public – anyone in the workspace can join"), IsChecked = true };
        var panel = new StackPanel { Spacing = 12, Width = 380 };
        panel.Children.Add(name);
        panel.Children.Add(topicBox);
        panel.Children.Add(open);
        var dialog = new ContentDialog { Title = L("New channel"), Content = panel, PrimaryButtonText = L("Create"), CloseButtonText = L("Cancel"), DefaultButton = ContentDialogButton.Primary, XamlRoot = root.XamlRoot };
        if (await dialog.ShowAsync() == ContentDialogResult.Primary && OpenteamsEngineMethods.ChannelName(name.Text).Length > 0)
        {
            model.Engine.CreateChannel(name.Text, topicBox.Text, open.IsChecked == true);
        }
    }

    private async void NewDirect()
    {
        var chosen = await PickPeople(L("Direct message"), L("Open"), new HashSet<string>());
        if (chosen.Length > 0) model.Engine.OpenDirect(chosen);
    }

    /// Adds colleagues to a channel, as the channel details do on the web.
    private async void AddPeople(ConversationView c)
    {
        var chosen = await PickPeople(L("Add people to %@", $"#{c.Title}"), L("Add"), c.People.Select(p => p.Id).ToHashSet());
        if (chosen.Length > 0) model.Engine.AddMembers(c.Channel, chosen);
    }

    /// Searches the people of the workspace and gives back the ids of the ones picked, none when the
    /// dialog is cancelled; `excluded` are not offered.
    private async Task<string[]> PickPeople(string heading, string confirm, ISet<string> excluded)
    {
        var chosen = new List<PersonView>();
        var query = new TextBox { PlaceholderText = L("Search names") };
        var chips = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        var list = new ListView { Height = 240, IsItemClickEnabled = true, SelectionMode = ListViewSelectionMode.None };
        var empty = new TextBlock { Text = L("Nobody found"), Foreground = Ui.Secondary, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        void Fill()
        {
            list.Items.Clear();
            foreach (var p in model.Found.Where(p => !excluded.Contains(p.Id) && chosen.All(c => c.Id != p.Id)))
            {
                var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Tag = p };
                row.Children.Add(Ui.Avatar(p, 24));
                row.Children.Add(new TextBlock { Text = p.Name, VerticalAlignment = VerticalAlignment.Center });
                list.Items.Add(row);
            }
            empty.Show(list.Items.Count == 0);
            chips.Children.Clear();
            foreach (var c in chosen) chips.Children.Add(new Border { Background = Ui.Subtle, CornerRadius = new CornerRadius(10), Padding = new Thickness(8, 2, 8, 2), Child = new TextBlock { Text = c.Name } });
        }
        list.ItemClick += (_, e) =>
        {
            if (e.ClickedItem is FrameworkElement { Tag: PersonView p }) { chosen.Add(p); query.Text = ""; Fill(); }
        };
        query.TextChanged += (_, _) => model.Engine.FindPeople(query.Text);
        void Found() => Fill();
        model.PeopleChanged += Found;
        model.Engine.FindPeople("");
        Fill();
        var results = new Grid();
        results.Children.Add(list);
        results.Children.Add(empty);
        var panel = new StackPanel { Spacing = 10, Width = 380 };
        panel.Children.Add(chips);
        panel.Children.Add(query);
        panel.Children.Add(results);
        var dialog = new ContentDialog { Title = heading, Content = panel, PrimaryButtonText = confirm, CloseButtonText = L("Cancel"), DefaultButton = ContentDialogButton.Primary, XamlRoot = root.XamlRoot };
        var result = await dialog.ShowAsync();
        model.PeopleChanged -= Found;
        return result == ContentDialogResult.Primary ? chosen.Select(c => c.Id).ToArray() : Array.Empty<string>();
    }

    private async void Browse()
    {
        var query = new TextBox { PlaceholderText = L("Search channels") };
        var list = new ListView { Height = 320, SelectionMode = ListViewSelectionMode.None };
        ContentDialog? dialog = null;
        void Fill()
        {
            list.Items.Clear();
            foreach (var b in model.Browse)
            {
                var g = new Grid { ColumnSpacing = 10, Padding = new Thickness(0, 4, 0, 4) };
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                var text = new StackPanel();
                text.Children.Add(Ui.Label($"#{b.Name}", 14, bold: true));
                if (b.Topic.Length > 0) text.Children.Add(Ui.Label(b.Topic, 12, Ui.Secondary));
                g.Children.Add(text);
                var action = new Button { Content = b.Joined ? L("Open") : L("Join") };
                if (!b.Joined) action.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
                var id = b.Id;
                var joined = b.Joined;
                action.Click += (_, _) =>
                {
                    if (!joined) model.Engine.Join(id);
                    model.Engine.Open(id);
                    dialog?.Hide();
                };
                Grid.SetColumn(action, 1);
                g.Children.Add(action);
                list.Items.Add(g);
            }
        }
        query.TextChanged += (_, _) => model.Engine.Browse(query.Text);
        model.BrowseChanged += Fill;
        model.Engine.Browse("");
        var panel = new StackPanel { Spacing = 10, Width = 460 };
        panel.Children.Add(query);
        panel.Children.Add(list);
        dialog = new ContentDialog { Title = L("Browse channels"), Content = panel, CloseButtonText = L("Done"), XamlRoot = root.XamlRoot };
        await dialog.ShowAsync();
        model.BrowseChanged -= Fill;
    }
}

internal sealed partial class MainWindow
{
    private async Task RunTour(string folder)
    {
        Directory.CreateDirectory(folder);
        Tour.Log("tour start");
        // RenderTargetBitmap leaves the Mica backdrop out, so the pictures would be see-through;
        // the solid base colour is what Windows itself shows where Mica is not available.
        root.Background = Ui.Theme("SolidBackgroundFillColorBaseBrush");
        while (model.Account.Phase != Phase.Ready || !model.Sidebar.Loaded) await Task.Delay(200);
        await Task.Delay(2000);
        await Tour.Shot(root, folder, "01-start");
        model.Engine.Open("c-produkt");
        await Task.Delay(3000);
        await Tour.Shot(root, folder, "02-channel");
        if (ViewerImage.Of(model.Conversation).LastOrDefault() is ViewerImage image)
        {
            model.View(new ImageViewing(image.File.Id, false));
            await Task.Delay(1000);
            await Tour.Shot(root, folder, "02e-image");
            model.View(null);
            await Task.Delay(500);
        }
        Go(Place.Direct);
        await Task.Delay(1000);
        await Tour.Shot(root, folder, "02a-dms");
        Go(Place.Activity);
        await Task.Delay(1500);
        await Tour.Shot(root, folder, "02b-activity");
        Go(Place.Home);
        var withReplies = model.Conversation?.Messages.LastOrDefault(m => m.Replies > 0);
        if (withReplies != null)
        {
            model.Engine.OpenThread(withReplies.Id);
            await Task.Delay(2500);
            await Tour.Shot(root, folder, "03-thread");
        }
        model.Engine.Show(Showing.Threads);
        await Task.Delay(2000);
        await Tour.Shot(root, folder, "03a-threads");
        if (model.Threads.Items.FirstOrDefault() is ThreadRowView listedThread)
        {
            model.Engine.OpenThread(listedThread.Root.Id);
            await Task.Delay(2000);
            await Tour.Shot(root, folder, "03b-threads-open");
        }
        model.Engine.Show(Showing.Saved);
        await Task.Delay(2000);
        await Tour.Shot(root, folder, "03c-saved");
        model.Engine.Open("c-produkt");
        await Task.Delay(1500);
        search.Text = "Release";
        model.Engine.Search("Release", false);
        await Task.Delay(1500);
        search.IsSuggestionListOpen = true;
        await Task.Delay(1000);
        await Tour.Shot(root, folder, "04-search");
        search.IsSuggestionListOpen = false;
        search.Text = "";
        model.Engine.CloseThread();
        await Task.Delay(1000);
        if (peopleButton != null) ShowPeople(peopleButton);
        await Task.Delay(1500);
        await Tour.Shot(root, folder, "05-people");
        foreach (var popup in Microsoft.UI.Xaml.Media.VisualTreeHelper.GetOpenPopupsForXamlRoot(root.XamlRoot)) popup.IsOpen = false;
        conversation.Compose("Danke @Be");
        await Task.Delay(2000);
        await Tour.Shot(root, folder, "06-mention");
        const string draft = "Release **morgen** um _10 Uhr_:\n- Changelog ist fertig\n- ~~Demo~~ Video aufnehmen\n> Bitte bis 9 Uhr Bescheid geben";
        conversation.Compose(draft.Replace('\n', '\r'));
        conversation.Formatting(true);
        if (await Tour.Picture() is string picture) model.Engine.AttachFile(false, picture);
        await Task.Delay(2500);
        await Tour.Shot(root, folder, "06b-composer");
        conversation.Compose("");
        conversation.Formatting(false);
        model.Engine.SendMessage(false, draft + "\n```\nnpm run release -- --tag 2.4\n```", false);
        await Task.Delay(2500);
        await Tour.Shot(root, folder, "06c-formatted");
        Switch();
        await Task.Delay(1500);
        await Tour.Shot(root, folder, "07-switcher");
        foreach (var popup in Microsoft.UI.Xaml.Media.VisualTreeHelper.GetOpenPopupsForXamlRoot(root.XamlRoot))
            if (popup.Child is ContentDialog dialog) dialog.Hide();
        Shortcuts();
        await Task.Delay(1200);
        await Tour.Shot(root, folder, "08-shortcuts");
        foreach (var popup in Microsoft.UI.Xaml.Media.VisualTreeHelper.GetOpenPopupsForXamlRoot(root.XamlRoot))
            if (popup.Child is ContentDialog dialog) dialog.Hide();
        await Task.Delay(500);
        model.Engine.OpenAssistant(null);
        await Task.Delay(2000);
        await Tour.Shot(root, folder, "10-assistant-chat");
        model.Engine.AllAssistantChats();
        await Task.Delay(1500);
        await Tour.Shot(root, folder, "11-assistant-chats");
        model.Engine.Open("c-produkt");
        await Task.Delay(1500);
        model.Engine.ToggleAssistantBeside();
        await Task.Delay(1500);
        sideAssistant.Ask("Fass das Wichtigste zusammen");
        await Task.Delay(4000);
        await Tour.Shot(root, folder, "12-assistant-beside");
        sideAssistant.Ask("Entwirf eine Antwort");
        await Task.Delay(4000);
        await Tour.Shot(root, folder, "13-assistant-draft");
        await Boards(folder);
        await MeetingTour(folder);
        Close();
    }

    /// The two states the design's boards draw: a channel with a thread open (the demo's threads
    /// are in #produkt), and Activity with #vertrieb (its huddle and the Deploy app's card) and the
    /// assistant beside it, answering. Last of the assistant's pictures, since it answers the
    /// question whether to send to the AI, which the ones before show.
    private async Task Boards(string folder)
    {
        model.Engine.CloseAssistant();
        model.Engine.Open("c-produkt");
        await Task.Delay(2500);
        if (model.Conversation?.Messages.LastOrDefault(m => m.Replies > 0) is MessageView asked)
        {
            model.Engine.OpenThread(asked.Id);
            await Task.Delay(2000);
        }
        await Tour.Shot(root, folder, "20-board-thread");
        model.Engine.CloseThread();
        Go(Place.Activity);
        model.Engine.Open("c-vertrieb");
        await Task.Delay(2500);
        model.Engine.ToggleAssistantBeside();
        await Task.Delay(1200);
        model.Engine.AnswerAssistantConsent(true);
        await Task.Delay(500);
        sideAssistant.Ask("Was ist heute in #vertrieb passiert?");
        await Task.Delay(4000);
        await Tour.Shot(root, folder, "21-board-activity");
        model.Engine.CloseAssistant();
        Go(Place.Home);
        await Task.Delay(1000);
    }

    private async Task MeetingTour(string folder)
    {
        model.Engine.StartMeeting();
        for (var i = 0; i < 30 && MeetingWindow.Current == null; i++) await Task.Delay(200);
        if (MeetingWindow.Current is not MeetingWindow meeting)
        {
            Tour.Log("tour meeting: no window");
            return;
        }
        await Task.Delay(2500);
        await Tour.Shot(meeting.Picture, folder, "14-meeting-prejoin");
        meeting.Join();
        await Task.Delay(4000);
        await Tour.Shot(meeting.Picture, folder, "15-meeting");
        model.Engine.MeetingHand(true);
        model.Engine.MeetingReact("🎉");
        model.Engine.MeetingCaptions(true);
        model.Engine.MeetingCaption("Dann gehen wir die Release-Liste einmal durch.", true);
        meeting.Toggle("chat");
        model.Engine.MeetingChat("Ich teile gleich die Folien.");
        await Task.Delay(1500);
        await Tour.Shot(meeting.Picture, folder, "16-meeting-chat");
        meeting.Toggle("people");
        await Task.Delay(1500);
        await Tour.Shot(meeting.Picture, folder, "17-meeting-people");
        meeting.Toggle("people");
        meeting.UseLayout("speaker");
        await Task.Delay(1500);
        await Tour.Shot(meeting.Picture, folder, "18-meeting-speaker");
        meeting.UseLayout("gallery");
        meeting.ShowMini();
        await Task.Delay(1500);
        if (meeting.MiniPicture is UIElement mini) await Tour.Shot(mini, folder, "19-meeting-mini");
        meeting.Leave();
        await Task.Delay(1500);
    }
}

/// `--tour DIR` (with `--demo`): walks through the main states of the window and keeps a picture
/// of each in DIR, then quits. CI uses it to show what a change looks like.
internal static class Tour
{
    public static string? Folder
    {
        get
        {
            var args = Environment.GetCommandLineArgs();
            var i = Array.IndexOf(args, "--tour");
            return i >= 0 && i + 1 < args.Length ? args[i + 1] : null;
        }
    }

    public static void Log(string line)
    {
        if (Folder is not string folder) return;
        try
        {
            Directory.CreateDirectory(folder);
            File.AppendAllText(Path.Combine(folder, "tour.txt"), line + "\n");
        }
        catch (IOException)
        {
        }
    }

    /// A picture to attach: a gradient, written as a PNG.
    public static async Task<string?> Picture()
    {
        try
        {
            const int width = 480, height = 300;
            var pixels = new byte[width * height * 4];
            for (var y = 0; y < height; y++)
                for (var x = 0; x < width; x++)
                {
                    var t = (x + y) / (double)(width + height);
                    var i = (y * width + x) * 4;
                    pixels[i] = (byte)(0xE0 - 0x40 * t);
                    pixels[i + 1] = (byte)(0x40 + 0x90 * t);
                    pixels[i + 2] = (byte)(0x60 - 0x40 * t);
                    pixels[i + 3] = 0xFF;
                }
            var path = Path.Combine(Path.GetTempPath(), "Entwurf.png");
            using var stream = new Windows.Storage.Streams.InMemoryRandomAccessStream();
            var encoder = await Windows.Graphics.Imaging.BitmapEncoder.CreateAsync(Windows.Graphics.Imaging.BitmapEncoder.PngEncoderId, stream);
            encoder.SetPixelData(Windows.Graphics.Imaging.BitmapPixelFormat.Bgra8, Windows.Graphics.Imaging.BitmapAlphaMode.Premultiplied, width, height, 96, 96, pixels);
            await encoder.FlushAsync();
            var png = new byte[stream.Size];
            using (var reader = new Windows.Storage.Streams.DataReader(stream.GetInputStreamAt(0)))
            {
                await reader.LoadAsync((uint)stream.Size);
                reader.ReadBytes(png);
            }
            await File.WriteAllBytesAsync(path, png);
            return path;
        }
        catch (Exception e)
        {
            Log($"tour picture: {e.GetType().Name} {e.Message}");
            return null;
        }
    }

    public static async Task Shot(UIElement element, string folder, string name, bool withPopups = true)
    {
        try
        {
            var bitmap = new Microsoft.UI.Xaml.Media.Imaging.RenderTargetBitmap();
            await bitmap.RenderAsync(element);
            // A popup can close while the main window is being captured.
            if (!withPopups && (bitmap.PixelWidth == 0 || bitmap.PixelHeight == 0)) return;
            var pixels = await bitmap.GetPixelsAsync();
            var bytes = new byte[pixels.Length];
            using (var reader = Windows.Storage.Streams.DataReader.FromBuffer(pixels)) reader.ReadBytes(bytes);
            using var stream = new Windows.Storage.Streams.InMemoryRandomAccessStream();
            var encoder = await Windows.Graphics.Imaging.BitmapEncoder.CreateAsync(Windows.Graphics.Imaging.BitmapEncoder.PngEncoderId, stream);
            encoder.SetPixelData(Windows.Graphics.Imaging.BitmapPixelFormat.Bgra8, Windows.Graphics.Imaging.BitmapAlphaMode.Premultiplied,
                (uint)bitmap.PixelWidth, (uint)bitmap.PixelHeight, 96, 96, bytes);
            await encoder.FlushAsync();
            var png = new byte[stream.Size];
            using (var reader = new Windows.Storage.Streams.DataReader(stream.GetInputStreamAt(0)))
            {
                await reader.LoadAsync((uint)stream.Size);
                reader.ReadBytes(png);
            }
            await File.WriteAllBytesAsync(Path.Combine(folder, name + ".png"), png);
            Log($"tour {name}");
            if (!withPopups) return;
            var popups = Microsoft.UI.Xaml.Media.VisualTreeHelper.GetOpenPopupsForXamlRoot(element.XamlRoot);
            for (var i = 0; i < popups.Count; i++)
                if (popups[i].Child is UIElement child) await Shot(child, folder, $"{name}-{i + 2}", false);
        }
        catch (Exception e)
        {
            Log($"tour {name}: {e.GetType().Name} {e.Message}");
        }
    }
}

internal static class Fluent
{
    public static T Also<T>(this T value, Action<T> change)
    {
        change(value);
        return value;
    }
}
