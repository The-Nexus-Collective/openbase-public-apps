using Microsoft.UI.Text;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using uniffi.openmail_engine;
using Windows.Graphics;
using Windows.System;

namespace MailApp;

/// The window: the folders on Mica, the list on its grey layer, the open mail on white paper;
/// the sign-in page before. The search sits in the title bar; keys do what the Mac's menus do,
/// with Ctrl for ⌘.
internal sealed class MainWindow : Window
{
    private readonly Model model;
    private readonly Dialogs dialogs;
    private readonly Grid root = new();
    private readonly Grid shell = new();
    private readonly Grid signIn = new();
    private readonly Grid titleBar = new() { Height = 48 };
    /// The content layer: it starts with a rounded corner where it meets the Mica.
    private readonly Grid layer = new()
    {
        BorderThickness = new Thickness(1, 1, 0, 0),
        CornerRadius = new CornerRadius(8, 0, 0, 0),
    };
    private readonly AutoSuggestBox search = new()
    {
        PlaceholderText = L("Search"),
        Width = 420,
        HorizontalAlignment = HorizontalAlignment.Center,
        VerticalAlignment = VerticalAlignment.Center,
        QueryIcon = new SymbolIcon(Symbol.Find),
    };
    private readonly Sidebar sidebar;
    private readonly MessageList list;
    private readonly Reader reader;
    private readonly SourceDialog source;
    private readonly DrivePicker drive;
    private readonly SettingsDialog settings;
    private readonly InfoBar notice = new()
    {
        IsClosable = true,
        Severity = InfoBarSeverity.Informational,
        HorizontalAlignment = HorizontalAlignment.Center,
        VerticalAlignment = VerticalAlignment.Bottom,
        Margin = new Thickness(24),
    };
    private readonly StackPanel signInState = new() { Spacing = 16, HorizontalAlignment = HorizontalAlignment.Center };
    private int noticeSerial;

    public MainWindow()
    {
        Title = L("Mail");
        model = new Model(DispatcherQueue);
        dialogs = new Dialogs(root);
        sidebar = new Sidebar(model, dialogs);
        list = new MessageList(model);
        reader = new Reader(model);
        source = new SourceDialog(model, dialogs);
        drive = new DrivePicker(model, dialogs);
        settings = new SettingsDialog(model, dialogs);
        SystemBackdrop = new MicaBackdrop();
        ExtendsContentIntoTitleBar = true;
        AppWindow.TitleBar.PreferredHeightOption = TitleBarHeightOption.Tall;
        PlaceWindow();
        var icon = Path.Combine(AppContext.BaseDirectory, "mail.ico");
        if (File.Exists(icon)) AppWindow.SetIcon(icon);

        BuildShell();
        BuildSignIn();
        root.Children.Add(shell);
        root.Children.Add(signIn);
        root.Children.Add(notice);
        Content = root;
        Ui.Dark = root.ActualTheme == ElementTheme.Dark;
        root.ActualThemeChanged += (_, _) =>
        {
            Ui.Dark = root.ActualTheme == ElementTheme.Dark;
            Paint();
            sidebar.Render();
            list.Restyle();
            reader.Restyle();
        };

        model.AccountChanged += ShowAccount;
        model.BoxesChanged += () =>
        {
            sidebar.Render();
            ShowTitle();
        };
        model.ListingChanged += () =>
        {
            list.Render();
            sidebar.Render();
            reader.Render();
            if (model.Listing.Place is not Place.Search && search.Text.Length > 0) search.Text = "";
        };
        model.MessageChanged += () =>
        {
            reader.Render();
            source.Follow();
        };
        model.SelectionChanged += () =>
        {
            list.Select();
            reader.Render();
        };
        var density = model.Settings.Density;
        model.SettingsChanged += () =>
        {
            if (model.Settings.Density == density) return;
            density = model.Settings.Density;
            list.Restyle();
        };
        model.DriveChanged += drive.Follow;
        model.ComposeRequested += draft => _ = new ComposeWindow(model, draft);
        model.Noticed += Say;
        sidebar.SettingsRequested += () => _ = settings.Show();
        Activated += (_, e) =>
        {
            if (e.WindowActivationState != WindowActivationState.Deactivated && !model.Closed) model.Engine.Wake();
        };
        Closed += (_, _) =>
        {
            // The composers keep their drafts while the engine is still there.
            foreach (var composer in ComposeWindow.Open.ToList()) composer.Close();
            model.Close();
        };

        ShowAccount();
        Keys();
    }

    /// 1440 by 900 at most, inside the screen, in its middle.
    private void PlaceWindow()
    {
        var area = DisplayArea.GetFromWindowId(AppWindow.Id, DisplayAreaFallback.Primary).WorkArea;
        var scale = GetDpiForWindow(WinRT.Interop.WindowNative.GetWindowHandle(this)) / 96.0;
        var size = new SizeInt32(Math.Min((int)(1440 * scale), (int)(area.Width * 0.92)), Math.Min((int)(900 * scale), (int)(area.Height * 0.92)));
        AppWindow.MoveAndResize(new RectInt32(area.X + (area.Width - size.Width) / 2, area.Y + (area.Height - size.Height) / 2, size.Width, size.Height));
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(nint hwnd);

    private void BuildShell()
    {
        shell.RowDefinitions.Add(new RowDefinition { Height = new GridLength(48) });
        shell.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var brand = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10, Margin = new Thickness(16, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center, HorizontalAlignment = HorizontalAlignment.Left };
        var iconPath = Path.Combine(AppContext.BaseDirectory, "mail.ico");
        if (File.Exists(iconPath)) brand.Children.Add(new Image { Source = new Microsoft.UI.Xaml.Media.Imaging.BitmapImage(new Uri(iconPath)), Width = 16, Height = 16 });
        var name = Ui.Label(L("Mail"), 12);
        name.VerticalAlignment = VerticalAlignment.Center;
        brand.Children.Add(name);
        titleBar.Children.Add(brand);
        titleBar.Children.Add(search);
        shell.Children.Add(titleBar);
        SetTitleBar(titleBar);
        search.SizeChanged += (_, _) => Passthrough();
        titleBar.SizeChanged += (_, e) =>
        {
            search.Width = Math.Clamp(e.NewSize.Width - 2 * 200, 200, 420);
            Passthrough();
        };
        search.QuerySubmitted += (_, e) => Search(e.QueryText);
        search.TextChanged += (_, e) =>
        {
            if (e.Reason == AutoSuggestionBoxTextChangeReason.UserInput && search.Text.Length == 0) Search("");
        };
        search.KeyDown += (_, e) =>
        {
            if (e.Key != VirtualKey.Escape) return;
            search.Text = "";
            Search("");
            e.Handled = true;
        };

        var body = new Grid();
        Grid.SetRow(body, 1);
        body.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        body.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        shell.Children.Add(body);
        body.Children.Add(sidebar.View);

        layer.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        layer.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        Grid.SetColumn(layer, 1);
        body.Children.Add(layer);
        list.View.BorderThickness = new Thickness(0, 0, 1, 0);
        Paint();
        layer.Children.Add(list.View);
        Grid.SetColumn(reader.View, 1);
        layer.Children.Add(reader.View);
    }

    /// The colours set in code, again after the theme changed.
    private void Paint()
    {
        layer.Background = Ui.ListLayer;
        layer.BorderBrush = Ui.Hairline;
        list.View.BorderBrush = Ui.Hairline;
        signIn.Background = Ui.Theme("SolidBackgroundFillColorBaseBrush");
    }

    /// Searches every mailbox; an empty search goes back to the list before it.
    private void Search(string text)
    {
        var query = text.Trim();
        if (query.Length == 0)
        {
            if (model.Listing.Place is Place.Search) model.Show(model.BeforeSearch);
            return;
        }
        if (model.Listing.Place is not Place.Search) model.BeforeSearch = model.Listing.Place;
        model.Show(new Place.Search(query));
    }

    private void BuildSignIn()
    {
        var panel = new StackPanel { Spacing = 16, MaxWidth = 440, Padding = new Thickness(32), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        var iconPath = Path.Combine(AppContext.BaseDirectory, "mail.ico");
        if (File.Exists(iconPath)) panel.Children.Add(new Image { Source = new Microsoft.UI.Xaml.Media.Imaging.BitmapImage(new Uri(iconPath)), Width = 96, Height = 96 });
        panel.Children.Add(new TextBlock { Text = L("Welcome to Mail"), FontSize = 30, FontWeight = FontWeights.SemiBold, HorizontalAlignment = HorizontalAlignment.Center, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.WrapWholeWords });
        panel.Children.Add(new TextBlock { Text = L("The mail of all your workspaces in one place."), Foreground = Ui.Secondary, HorizontalAlignment = HorizontalAlignment.Center, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.WrapWholeWords });
        panel.Children.Add(signInState);
        signIn.Children.Add(panel);
    }

    private void ShowAccount()
    {
        var account = model.Account;
        // What is being written belongs to the account: signing out closes it unsaved.
        if (account.Phase != Phase.Ready)
        {
            foreach (var composer in ComposeWindow.Open.ToList()) composer.Abandon();
        }
        shell.Visibility = account.Phase == Phase.Ready ? Visibility.Visible : Visibility.Collapsed;
        signIn.Visibility = account.Phase is Phase.SignedOut or Phase.SigningIn ? Visibility.Visible : Visibility.Collapsed;
        signInState.Children.Clear();
        if (account.Problem is string problem)
        {
            signInState.Children.Add(new TextBlock { Text = problem, Foreground = Ui.Critical, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.WrapWholeWords, HorizontalAlignment = HorizontalAlignment.Center });
        }
        if (account.Phase == Phase.SigningIn)
        {
            var waiting = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10, Height = 40, HorizontalAlignment = HorizontalAlignment.Center };
            waiting.Children.Add(new ProgressRing { IsActive = true, Width = 18, Height = 18 });
            var text = Ui.Label(L("Signing in …"), 14, Ui.Secondary);
            text.VerticalAlignment = VerticalAlignment.Center;
            waiting.Children.Add(text);
            signInState.Children.Add(waiting);
        }
        else
        {
            var button = new Button
            {
                Content = L("Sign in with OpenBase.one"),
                MinWidth = 240,
                Height = 40,
                HorizontalAlignment = HorizontalAlignment.Center,
                Style = (Style)Application.Current.Resources["AccentButtonStyle"],
            };
            button.Click += (_, _) => model.SignIn();
            signInState.Children.Add(button);
        }
        sidebar.Render();
        list.Render();
        reader.Render();
        ShowTitle();
    }

    /// The window's title counts the unread mail of every inbox, also of the workspaces not
    /// shown, as the Mac's Dock does.
    private void ShowTitle()
    {
        var unread = model.Ready ? model.Unread : 0;
        Title = unread > 0 ? L("Mail") + " (" + N(unread) + ")" : L("Mail");
    }

    /// A notice at the foot; a mail on its way can be taken back until it goes.
    private void Say(Notice view)
    {
        var serial = ++noticeSerial;
        notice.Message = view.Text;
        if (view.Unsend is string key)
        {
            var undo = new Button { Content = L("Undo") };
            undo.Click += (_, _) =>
            {
                notice.IsOpen = false;
                if (!model.Closed) model.Engine.Unsend(key);
            };
            notice.ActionButton = undo;
        }
        else
        {
            notice.ActionButton = null;
        }
        notice.IsOpen = true;
        DispatcherQueue.TryEnqueue(async () =>
        {
            await Task.Delay(TimeSpan.FromSeconds(Math.Max(3, view.Seconds)));
            if (serial == noticeSerial) notice.IsOpen = false;
        });
    }

    /// The search box takes clicks; the rest of the title bar moves the window.
    private void Passthrough()
    {
        if (root.XamlRoot is not XamlRoot xaml || search.ActualWidth <= 0) return;
        var scale = xaml.RasterizationScale;
        var bounds = search.TransformToVisual(null).TransformBounds(new Windows.Foundation.Rect(0, 0, search.ActualWidth, search.ActualHeight));
        var area = new RectInt32((int)(bounds.X * scale), (int)(bounds.Y * scale), (int)(bounds.Width * scale), (int)(bounds.Height * scale));
        Microsoft.UI.Input.InputNonClientPointerSource.GetForWindowId(AppWindow.Id).SetRegionRects(Microsoft.UI.Input.NonClientRegionKind.Passthrough, [area]);
    }

    /// The commands of the Mac's menu bar, with Ctrl for ⌘; Delete, Enter and Esc go through the
    /// events while no field has the keys.
    private void Keys()
    {
        Accelerator(VirtualKey.N, VirtualKeyModifiers.Control, () => model.Compose(ComposeMode.New));
        Accelerator(VirtualKey.R, VirtualKeyModifiers.Control, () => model.Act(MailAction.Reply));
        Accelerator(VirtualKey.R, VirtualKeyModifiers.Control | VirtualKeyModifiers.Shift, () => model.Act(MailAction.ReplyAll));
        Accelerator(VirtualKey.F, VirtualKeyModifiers.Control | VirtualKeyModifiers.Shift, () => model.Act(MailAction.Forward));
        Accelerator(VirtualKey.A, VirtualKeyModifiers.Control | VirtualKeyModifiers.Shift, () => model.Act(MailAction.Archive));
        Accelerator(VirtualKey.U, VirtualKeyModifiers.Control | VirtualKeyModifiers.Shift, () => model.Act(MailAction.Unread));
        Accelerator(VirtualKey.L, VirtualKeyModifiers.Control | VirtualKeyModifiers.Shift, () => model.Act(MailAction.Flag));
        Accelerator(VirtualKey.J, VirtualKeyModifiers.Control | VirtualKeyModifiers.Shift, () => model.Act(MailAction.Spam));
        Accelerator(VirtualKey.N, VirtualKeyModifiers.Control | VirtualKeyModifiers.Shift, () => model.Engine.Refresh());
        Accelerator(VirtualKey.F5, VirtualKeyModifiers.None, () => model.Engine.Refresh());
        Accelerator(VirtualKey.Up, VirtualKeyModifiers.Menu, () => model.Step(-1));
        Accelerator(VirtualKey.Down, VirtualKeyModifiers.Menu, () => model.Step(1));
        Accelerator(VirtualKey.F, VirtualKeyModifiers.Control, () => search.Focus(FocusState.Programmatic));
        Accelerator(VirtualKey.E, VirtualKeyModifiers.Control, () => search.Focus(FocusState.Programmatic));
        Accelerator(VirtualKey.Number1, VirtualKeyModifiers.Control, () => model.Show(new Place.AllInboxes()));
        Accelerator(VirtualKey.Number2, VirtualKeyModifiers.Control, () => model.Show(new Place.AllUnread()));
        Accelerator(VirtualKey.Number3, VirtualKeyModifiers.Control, () => model.Show(new Place.AllFlagged()));
        Accelerator((VirtualKey)188, VirtualKeyModifiers.Control, () => _ = settings.Show());
        root.KeyDown += (_, e) =>
        {
            if (e.Handled || !model.Ready || Typing()) return;
            e.Handled = Key(e.Key);
        };
    }

    private void Accelerator(VirtualKey key, VirtualKeyModifiers modifiers, Action action)
    {
        var a = new KeyboardAccelerator { Key = key, Modifiers = modifiers };
        a.Invoked += (_, e) =>
        {
            // A field keeps its own keys (Ctrl+R, Ctrl+Shift+arrows) and closed windows take none.
            if (!model.Ready || model.Closed || dialogs.Open) return;
            if (modifiers != VirtualKeyModifiers.Control && Typing() && key != VirtualKey.F5) return;
            action();
            e.Handled = true;
        };
        root.KeyboardAccelerators.Add(a);
    }

    private bool Typing() =>
        root.XamlRoot != null && FocusManager.GetFocusedElement(root.XamlRoot) is TextBox or AutoSuggestBox or ComboBox or RichEditBox or PasswordBox;

    private bool Key(VirtualKey key)
    {
        switch (key)
        {
            case VirtualKey.Delete:
                if (model.Targets().Length == 0) return false;
                model.Act(MailAction.Trash);
                return true;
            case VirtualKey.Escape:
                if (model.Picked.Count == 0 && model.Selected == null) return false;
                model.Pick([]);
                return true;
            default:
                return false;
        }
    }
}
