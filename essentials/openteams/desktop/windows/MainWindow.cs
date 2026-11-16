using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using uniffi.openteams_engine;
using Windows.Graphics;
using Windows.System;

namespace OpenTeams;

internal sealed class MainWindow : Window
{
    private readonly Model model;
    private readonly Grid root = new();
    private readonly Grid shell = new();
    private readonly Grid signIn = new();
    private readonly StackPanel rail = new() { Spacing = 10, Padding = new Thickness(12, 12, 12, 12) };
    private readonly Button account = new() { Padding = new Thickness(0), Background = new SolidColorBrush(Colors.Transparent), BorderThickness = new Thickness(0) };
    private readonly TextBlock workspaceName = new() { FontSize = 16, FontWeight = FontWeights.Bold, TextTrimming = TextTrimming.CharacterEllipsis, VerticalAlignment = VerticalAlignment.Center };
    private readonly ListView sidebar = new() { SelectionMode = ListViewSelectionMode.Single, Padding = new Thickness(0, 0, 0, 12) };
    private readonly TextBlock title = new() { FontSize = 16, FontWeight = FontWeights.Bold, VerticalAlignment = VerticalAlignment.Center };
    private readonly TextBlock topic = new() { FontSize = 12, TextTrimming = TextTrimming.CharacterEllipsis, VerticalAlignment = VerticalAlignment.Center };
    private readonly TextBlock members = new() { FontSize = 12, VerticalAlignment = VerticalAlignment.Center };
    private readonly ConversationPanel conversation = new(false);
    private readonly ConversationPanel thread = new(true);
    private readonly Grid threadColumn = new();
    private readonly TextBlock threadTopic = new() { FontSize = 12 };
    private readonly AutoSuggestBox search = new() { PlaceholderText = "Suchen (Strg+K)", Width = 440, QueryIcon = new SymbolIcon(Symbol.Find), UpdateTextOnSelect = false, VerticalAlignment = VerticalAlignment.Center };
    private readonly InfoBar notice = new() { IsClosable = true, Severity = InfoBarSeverity.Informational, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(24) };
    private readonly InfoBar banner = new() { IsClosable = false, Severity = InfoBarSeverity.Warning, Margin = new Thickness(16, 8, 16, 0) };
    private readonly Button signInButton = new() { Content = "Mit Openbase anmelden", MinWidth = 240, HorizontalAlignment = HorizontalAlignment.Center };
    private readonly StackPanel signingIn = new() { Orientation = Orientation.Horizontal, Spacing = 10, HorizontalAlignment = HorizontalAlignment.Center };
    private bool selecting;
    private string sidebarShape = "";
    private int noticeSerial;

    public MainWindow()
    {
        Title = "OpenTeams";
        model = new Model(DispatcherQueue);
        SystemBackdrop = new MicaBackdrop();
        ExtendsContentIntoTitleBar = true;
        AppWindow.Resize(new SizeInt32(1280, 820));
        var icon = Path.Combine(AppContext.BaseDirectory, "openteams.ico");
        if (File.Exists(icon)) AppWindow.SetIcon(icon);

        BuildShell();
        BuildSignIn();
        root.Children.Add(shell);
        root.Children.Add(signIn);
        root.Children.Add(notice);
        Content = root;

        Activated += (_, e) => model.Engine.SetFocused(e.WindowActivationState != WindowActivationState.Deactivated);
        Closed += (_, _) => model.Engine.Dispose();
        model.AccountChanged += ShowAccount;
        model.SidebarChanged += ShowSidebar;
        model.ConversationChanged += ShowConversation;
        model.ThreadChanged += ShowThread;
        model.SearchChanged += ShowSearch;
        model.Notice += Say;
        ShowAccount();
        ShowSidebar();
        ShowConversation();
        ShowThread();

        Accelerator(VirtualKey.K, VirtualKeyModifiers.Control, () => search.Focus(FocusState.Programmatic));
        Accelerator(VirtualKey.F, VirtualKeyModifiers.Control, () => search.Focus(FocusState.Programmatic));
        Accelerator(VirtualKey.Escape, VirtualKeyModifiers.None, () => { if (model.Thread != null) model.Engine.CloseThread(); });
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

        var titleBar = new Grid { Padding = new Thickness(76, 0, 140, 0) };
        titleBar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        titleBar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        titleBar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        titleBar.Children.Add(new TextBlock { Text = "OpenTeams", FontSize = 12, VerticalAlignment = VerticalAlignment.Center, Foreground = Ui.Secondary });
        Grid.SetColumn(search, 1);
        titleBar.Children.Add(search);
        shell.Children.Add(titleBar);
        SetTitleBar(titleBar);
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
        body.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(64) });
        body.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(280) });
        body.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        body.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        shell.Children.Add(body);

        var railColumn = new Grid();
        railColumn.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        railColumn.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        railColumn.Children.Add(rail);
        account.Margin = new Thickness(0, 0, 0, 14);
        account.HorizontalAlignment = HorizontalAlignment.Center;
        Grid.SetRow(account, 1);
        railColumn.Children.Add(account);
        body.Children.Add(railColumn);

        var side = new Grid { Background = Ui.Theme("LayerFillColorDefaultBrush"), BorderBrush = Ui.Divider, BorderThickness = new Thickness(1, 1, 1, 0), CornerRadius = new CornerRadius(8, 0, 0, 0) };
        side.RowDefinitions.Add(new RowDefinition { Height = new GridLength(52) });
        side.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        var sideHeader = new Grid { Padding = new Thickness(16, 0, 8, 0) };
        sideHeader.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        sideHeader.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        sideHeader.Children.Add(workspaceName);
        var add = Ui.IconButton("\uE710", "Neu", () => { });
        var addMenu = new MenuFlyout();
        AddItem(addMenu, "Neuer Kanal …", "\uE8F4", NewChannel);
        AddItem(addMenu, "Direktnachricht …", "\uE8BD", NewDirect);
        AddItem(addMenu, "Kanäle durchsuchen …", "\uE721", Browse);
        add.Flyout = addMenu;
        Grid.SetColumn(add, 1);
        sideHeader.Children.Add(add);
        side.Children.Add(sideHeader);
        Grid.SetRow(sidebar, 1);
        side.Children.Add(sidebar);
        sidebar.SelectionChanged += (_, _) =>
        {
            if (selecting) return;
            if (sidebar.SelectedItem is ListViewItem { Tag: string id } && id != model.Sidebar.Selected) model.Engine.Open(id);
        };
        Grid.SetColumn(side, 1);
        body.Children.Add(side);

        var main = new Grid { Background = Ui.Theme("LayerFillColorDefaultBrush"), BorderBrush = Ui.Divider, BorderThickness = new Thickness(0, 1, 0, 0) };
        main.RowDefinitions.Add(new RowDefinition { Height = new GridLength(52) });
        main.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        main.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        var header = new Grid { Padding = new Thickness(20, 0, 12, 0), ColumnSpacing = 12, BorderBrush = Ui.Divider, BorderThickness = new Thickness(0, 0, 0, 1) };
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        header.Children.Add(title);
        topic.Foreground = Ui.Secondary;
        Grid.SetColumn(topic, 1);
        header.Children.Add(topic);
        members.Foreground = Ui.Secondary;
        Grid.SetColumn(members, 2);
        header.Children.Add(members);
        var meet = Ui.IconButton("\uE714", "Jetzt besprechen", () => model.Engine.StartMeeting(), 16);
        Grid.SetColumn(meet, 3);
        header.Children.Add(meet);
        main.Children.Add(header);
        Grid.SetRow(banner, 1);
        main.Children.Add(banner);
        Grid.SetRow(conversation, 2);
        main.Children.Add(conversation);
        Grid.SetColumn(main, 2);
        body.Children.Add(main);

        threadColumn.Width = 400;
        threadColumn.Background = Ui.Theme("LayerFillColorDefaultBrush");
        threadColumn.BorderBrush = Ui.Divider;
        threadColumn.BorderThickness = new Thickness(1, 1, 0, 0);
        threadColumn.RowDefinitions.Add(new RowDefinition { Height = new GridLength(52) });
        threadColumn.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        var threadHeader = new Grid { Padding = new Thickness(16, 0, 8, 0), BorderBrush = Ui.Divider, BorderThickness = new Thickness(0, 0, 0, 1) };
        threadHeader.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        threadHeader.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var threadTitle = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        threadTitle.Children.Add(new TextBlock { Text = "Thread", FontWeight = FontWeights.Bold, FontSize = 15 });
        threadTopic.Foreground = Ui.Secondary;
        threadTitle.Children.Add(threadTopic);
        threadHeader.Children.Add(threadTitle);
        var close = Ui.IconButton("\uE711", "Thread schließen (Esc)", () => model.Engine.CloseThread());
        Grid.SetColumn(close, 1);
        threadHeader.Children.Add(close);
        threadColumn.Children.Add(threadHeader);
        Grid.SetRow(thread, 1);
        threadColumn.Children.Add(thread);
        threadColumn.Visibility = Visibility.Collapsed;
        Microsoft.UI.Xaml.Hosting.ElementCompositionPreview.SetIsTranslationEnabled(threadColumn, true);
        Microsoft.UI.Xaml.Hosting.ElementCompositionPreview.SetImplicitShowAnimation(threadColumn, SlideIn());
        Grid.SetColumn(threadColumn, 3);
        body.Children.Add(threadColumn);
    }

    private Microsoft.UI.Composition.CompositionAnimationGroup SlideIn()
    {
        var compositor = Microsoft.UI.Xaml.Hosting.ElementCompositionPreview.GetElementVisual(root).Compositor;
        var slide = compositor.CreateVector3KeyFrameAnimation();
        slide.Target = "Translation";
        slide.InsertKeyFrame(0, new System.Numerics.Vector3(60, 0, 0));
        slide.InsertKeyFrame(1, System.Numerics.Vector3.Zero);
        slide.Duration = TimeSpan.FromMilliseconds(220);
        var fade = compositor.CreateScalarKeyFrameAnimation();
        fade.Target = "Opacity";
        fade.InsertKeyFrame(0, 0);
        fade.InsertKeyFrame(1, 1);
        fade.Duration = TimeSpan.FromMilliseconds(180);
        var group = compositor.CreateAnimationGroup();
        group.Add(slide);
        group.Add(fade);
        return group;
    }

    private void BuildSignIn()
    {
        signIn.Background = Ui.Theme("SolidBackgroundFillColorBaseBrush");
        var panel = new StackPanel { Spacing = 18, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        panel.Children.Add(new TextBlock { Text = "Willkommen bei OpenTeams", FontSize = 30, FontWeight = FontWeights.SemiBold, HorizontalAlignment = HorizontalAlignment.Center });
        panel.Children.Add(new TextBlock { Text = "Kanäle, Direktnachrichten und Threads deines Workspace.", Foreground = Ui.Secondary, HorizontalAlignment = HorizontalAlignment.Center });
        signInButton.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
        signInButton.Click += (_, _) => model.Engine.SignIn();
        panel.Children.Add(signInButton);
        signingIn.Children.Add(new ProgressRing { IsActive = true, Width = 18, Height = 18 });
        signingIn.Children.Add(new TextBlock { Text = "Melde dich im Browser an …", Foreground = Ui.Secondary });
        panel.Children.Add(signingIn);
        signIn.Children.Add(panel);
        signIn.Fades(0.25);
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
        if (a.Person is PersonView person)
        {
            account.Content = Ui.Avatar(person, 32);
            var menu = new MenuFlyout();
            menu.Items.Add(new MenuFlyoutItem { Text = person.Name, IsEnabled = false });
            if (!model.Demo)
            {
                menu.Items.Add(new MenuFlyoutSeparator());
                AddItem(menu, "Abmelden", "\uF3B1", () => model.Engine.SignOut());
            }
            account.Flyout = menu;
            account.Visibility = Visibility.Visible;
        }
        else
        {
            account.Visibility = Visibility.Collapsed;
        }

        if (a.Problem is string problem)
        {
            banner.Message = problem;
            banner.Severity = InfoBarSeverity.Warning;
            banner.IsOpen = true;
        }
        else if (!a.Online && model.Sidebar.Loaded)
        {
            banner.Message = "Keine Verbindung – was du schreibst, wird gesendet, sobald sie wieder da ist.";
            banner.Severity = InfoBarSeverity.Informational;
            banner.IsOpen = true;
        }
        else
        {
            banner.IsOpen = false;
        }
    }

    private UIElement Tile(WorkspaceView w, bool selected)
    {
        var tile = new Grid { Width = 40, Height = 40 };
        tile.Children.Add(new Border
        {
            CornerRadius = new CornerRadius(selected ? 10 : 12),
            Background = Ui.Brush(w.Color),
            BorderBrush = selected ? Ui.Theme("TextFillColorPrimaryBrush") : new SolidColorBrush(Colors.Transparent),
            BorderThickness = new Thickness(selected ? 2 : 0),
            Child = new TextBlock { Text = w.Initials, Foreground = new SolidColorBrush(Colors.White), FontWeight = FontWeights.Bold, FontSize = 15, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center },
        });
        if (w.Attention > 0)
        {
            var badge = Ui.Badge(w.Attention);
            badge.HorizontalAlignment = HorizontalAlignment.Right;
            badge.VerticalAlignment = VerticalAlignment.Top;
            badge.Margin = new Thickness(0, -6, -6, 0);
            tile.Children.Add(badge);
        }
        var b = new Button { Content = tile, Padding = new Thickness(0), Background = new SolidColorBrush(Colors.Transparent), BorderThickness = new Thickness(0) };
        ToolTipService.SetToolTip(b, w.Name);
        b.Click += (_, _) => model.Engine.SelectWorkspace(w.Id);
        return b;
    }

    private void ShowSidebar()
    {
        var s = model.Sidebar;
        workspaceName.Text = s.Workspace;
        var shape = string.Join('|', s.Sections.Select(x => x.Id + ":" + string.Join(',', x.Rows.Select(r => r.Id))));
        selecting = true;
        if (shape != sidebarShape)
        {
            sidebarShape = shape;
            sidebar.Items.Clear();
            foreach (var section in s.Sections)
            {
                sidebar.Items.Add(new ListViewItem
                {
                    Content = new TextBlock { Text = section.Title, FontSize = 12, FontWeight = FontWeights.SemiBold, Foreground = Ui.Secondary },
                    IsHitTestVisible = false,
                    IsTabStop = false,
                    Padding = new Thickness(16, 14, 8, 2),
                    MinHeight = 0,
                });
                foreach (var row in section.Rows) sidebar.Items.Add(new ListViewItem { Tag = row.Id, Content = SidebarRow(row), Padding = new Thickness(12, 0, 8, 0), MinHeight = 34 });
            }
        }
        else
        {
            var rows = s.Sections.SelectMany(x => x.Rows).ToList();
            var items = sidebar.Items.OfType<ListViewItem>().Where(i => i.Tag is string).ToList();
            for (var i = 0; i < rows.Count && i < items.Count; i++) items[i].Content = SidebarRow(rows[i]);
        }
        sidebar.SelectedItem = sidebar.Items.OfType<ListViewItem>().FirstOrDefault(i => i.Tag as string == s.Selected);
        selecting = false;
    }

    private UIElement SidebarRow(RowView row)
    {
        var g = new Grid { ColumnSpacing = 8 };
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(20) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        UIElement icon = row.Kind switch
        {
            RowKind.Channel => Ui.Icon("#", 14).Also(i => { i.FontFamily = new FontFamily("Segoe UI"); i.Foreground = Ui.Secondary; }),
            RowKind.Private => Ui.Icon("\uE72E", 12).Also(i => i.Foreground = Ui.Secondary),
            RowKind.Group => Ui.Icon("\uE716", 12).Also(i => i.Foreground = Ui.Secondary),
            _ => row.Person is PersonView p ? Presence(p) : Ui.Icon("\uE77B", 12),
        };
        g.Children.Add(icon);
        var name = new TextBlock
        {
            Text = row.Title,
            TextTrimming = TextTrimming.CharacterEllipsis,
            VerticalAlignment = VerticalAlignment.Center,
            FontWeight = row.Unread > 0 && !row.Muted ? FontWeights.SemiBold : FontWeights.Normal,
        };
        if (row.Muted) name.Foreground = Ui.Tertiary;
        Grid.SetColumn(name, 1);
        g.Children.Add(name);
        var count = row.Mentions > 0 ? row.Mentions : (row.Kind is RowKind.Direct or RowKind.Group && !row.Muted ? row.Unread : 0);
        if (count > 0)
        {
            var badge = Ui.Badge(count);
            Grid.SetColumn(badge, 2);
            g.Children.Add(badge);
        }
        var menu = new MenuFlyout();
        AddItem(menu, row.Starred ? "Markierung entfernen" : "Markieren", "\uE734", () => model.Engine.Star(row.Id, !row.Starred));
        AddItem(menu, row.Muted ? "Stummschaltung aufheben" : "Stummschalten", "\uE74F", () => model.Engine.Mute(row.Id, !row.Muted));
        if (row.Kind is RowKind.Channel or RowKind.Private) AddItem(menu, "Kanal verlassen", "\uE89B", () => model.Engine.Leave(row.Id));
        g.ContextFlyout = menu;
        return g;
    }

    private static UIElement Presence(PersonView p)
    {
        var g = new Grid { Width = 20, Height = 20 };
        g.Children.Add(Ui.Avatar(p, 18));
        g.Children.Add(new Border
        {
            Width = 8,
            Height = 8,
            CornerRadius = new CornerRadius(4),
            Background = p.Online ? new SolidColorBrush(Windows.UI.Color.FromArgb(255, 0x22, 0xC5, 0x5E)) : Ui.Tertiary,
            BorderBrush = Ui.Theme("SolidBackgroundFillColorBaseBrush"),
            BorderThickness = new Thickness(1.5),
            HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Bottom,
        });
        return g;
    }

    private void ShowConversation()
    {
        var c = model.Conversation;
        conversation.Update(c);
        if (c == null)
        {
            title.Text = "";
            topic.Text = "";
            members.Text = "";
            return;
        }
        title.Text = c.Kind is RowKind.Direct or RowKind.Group ? c.Title : $"#{c.Title}";
        topic.Text = c.Topic;
        members.Text = c.Members > 0 ? $"{c.Members} Mitglieder" : "";
        Title = $"{title.Text} – OpenTeams";
    }

    private void ShowThread()
    {
        var t = model.Thread;
        thread.Update(t);
        threadTopic.Text = t?.Topic ?? "";
        threadColumn.Visibility = t == null ? Visibility.Collapsed : Visibility.Visible;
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
            head.Children.Add(Ui.Label(h.ChannelTitle + (h.Thread != null ? " · Thread" : ""), 12, Ui.Secondary));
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
        var name = new TextBox { Header = "Name", PlaceholderText = "z. B. team-nord" };
        var topicBox = new TextBox { Header = "Thema (optional)" };
        var open = new CheckBox { Content = "Öffentlich – jede Person im Workspace kann beitreten", IsChecked = true };
        var panel = new StackPanel { Spacing = 12, Width = 380 };
        panel.Children.Add(name);
        panel.Children.Add(topicBox);
        panel.Children.Add(open);
        var dialog = new ContentDialog { Title = "Neuer Kanal", Content = panel, PrimaryButtonText = "Erstellen", CloseButtonText = "Abbrechen", DefaultButton = ContentDialogButton.Primary, XamlRoot = root.XamlRoot };
        if (await dialog.ShowAsync() == ContentDialogResult.Primary && OpenteamsEngineMethods.ChannelName(name.Text).Length > 0)
        {
            model.Engine.CreateChannel(name.Text, topicBox.Text, open.IsChecked == true);
        }
    }

    private async void NewDirect()
    {
        var chosen = new List<PersonView>();
        var query = new TextBox { PlaceholderText = "Name suchen" };
        var chips = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        var list = new ListView { Height = 240, IsItemClickEnabled = true, SelectionMode = ListViewSelectionMode.None };
        void Fill()
        {
            list.Items.Clear();
            foreach (var p in model.Found.Where(p => chosen.All(c => c.Id != p.Id)))
            {
                var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Tag = p };
                row.Children.Add(Ui.Avatar(p, 24));
                row.Children.Add(new TextBlock { Text = p.Name, VerticalAlignment = VerticalAlignment.Center });
                list.Items.Add(row);
            }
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
        var panel = new StackPanel { Spacing = 10, Width = 380 };
        panel.Children.Add(chips);
        panel.Children.Add(query);
        panel.Children.Add(list);
        var dialog = new ContentDialog { Title = "Direktnachricht", Content = panel, PrimaryButtonText = "Öffnen", CloseButtonText = "Abbrechen", DefaultButton = ContentDialogButton.Primary, XamlRoot = root.XamlRoot };
        var result = await dialog.ShowAsync();
        model.PeopleChanged -= Found;
        if (result == ContentDialogResult.Primary && chosen.Count > 0) model.Engine.OpenDirect(chosen.Select(c => c.Id).ToArray());
    }

    private async void Browse()
    {
        var query = new TextBox { PlaceholderText = "Kanal suchen" };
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
                var action = new Button { Content = b.Joined ? "Öffnen" : "Beitreten" };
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
        dialog = new ContentDialog { Title = "Kanäle durchsuchen", Content = panel, CloseButtonText = "Fertig", XamlRoot = root.XamlRoot };
        await dialog.ShowAsync();
        model.BrowseChanged -= Fill;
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
