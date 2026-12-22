using Microsoft.UI.Dispatching;
using Microsoft.UI.Text;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using uniffi.openmeet_engine;
using Windows.Graphics;
using Windows.System;
using DispatcherQueueTimer = Microsoft.UI.Dispatching.DispatcherQueueTimer;

namespace MeetApp;

/// The main window: the meetings in the pane at the left, the open meeting beside them, search
/// in the title bar; the sign-in page before. The call has a window of its own.
internal sealed partial class MainWindow : Window
{
    private readonly Model model;
    private readonly Dialogs dialogs;
    private readonly Sidebar sidebar;
    private readonly RoomPane roomPane;
    private readonly Grid root = new();
    private readonly Grid shell = new();
    private readonly Grid signIn = new();
    private readonly Grid titleBar = new() { Height = 48 };
    private readonly Grid detail = new();
    private readonly Grid nothing = new();
    private readonly Grid entering = new() { Visibility = Visibility.Collapsed };
    private readonly AutoSuggestBox search = new()
    {
        PlaceholderText = L("Search meetings"),
        Width = 420,
        HorizontalAlignment = HorizontalAlignment.Center,
        VerticalAlignment = VerticalAlignment.Center,
        QueryIcon = new SymbolIcon(Symbol.Find),
    };
    private readonly InfoBar notice = new()
    {
        IsClosable = true,
        Severity = InfoBarSeverity.Informational,
        HorizontalAlignment = HorizontalAlignment.Center,
        VerticalAlignment = VerticalAlignment.Bottom,
        Margin = new Thickness(24),
    };
    private readonly StackPanel signInState = new() { Spacing = 16, HorizontalAlignment = HorizontalAlignment.Center };
    private readonly DispatcherQueueTimer clock;
    private CallWindow? call;
    private int noticeSerial;
    private bool closing;

    /// The window the system's file dialogs belong to.
    public static nint Handle { get; private set; }

    public MainWindow()
    {
        Handle = WinRT.Interop.WindowNative.GetWindowHandle(this);
        Title = L("Meet");
        model = new Model(DispatcherQueue);
        dialogs = new Dialogs(root);
        sidebar = new Sidebar(model, dialogs);
        roomPane = new RoomPane(model, dialogs);
        SystemBackdrop = new MicaBackdrop();
        ExtendsContentIntoTitleBar = true;
        AppWindow.TitleBar.PreferredHeightOption = TitleBarHeightOption.Tall;
        Place();
        var icon = Path.Combine(AppContext.BaseDirectory, "meet.ico");
        if (File.Exists(icon)) AppWindow.SetIcon(icon);

        BuildShell();
        BuildSignIn();
        BuildEntering();
        root.Children.Add(shell);
        root.Children.Add(signIn);
        root.Children.Add(entering);
        root.Children.Add(notice);
        Content = root;

        model.AccountChanged += ShowAccount;
        model.HomeChanged += () => sidebar.Meetings();
        model.SelectionChanged += ShowDetail;
        model.RoomChanged += ShowDetail;
        model.EnteringChanged += ShowEntering;
        model.MeetingChanged += ShowMeeting;
        model.CallRequested += ShowCall;
        model.Notice += Say;
        sidebar.ShowCall += ShowCall;
        Activated += (_, e) =>
        {
            if (e.WindowActivationState != WindowActivationState.Deactivated && !model.Closed) model.Engine.Wake();
        };
        Closed += (_, _) => Shutdown();

        clock = DispatcherQueue.CreateTimer();
        clock.Interval = TimeSpan.FromSeconds(1);
        clock.Tick += (_, _) =>
        {
            sidebar.Tick();
            call?.Tick();
        };
        clock.Start();

        ShowAccount();
        ShowDetail();
        ShowEntering();
        if (model.Meeting != null) ShowMeeting();
        Keys();
    }

    /// Closing the main window ends the program: the call goes with it.
    private void Shutdown()
    {
        if (closing) return;
        closing = true;
        clock.Stop();
        call?.Shutdown();
        call = null;
        model.Close();
        Application.Current.Exit();
    }

    /// Another Meet started with a link (Calendar's video meetings), or without one: the window
    /// comes forward and the engine follows the link.
    public void Arrived(string link)
    {
        if (closing) return;
        if (AppWindow.Presenter is OverlappedPresenter { State: OverlappedPresenterState.Minimized } presenter) presenter.Restore();
        Activate();
        SetForegroundWindow(WinRT.Interop.WindowNative.GetWindowHandle(this));
        if (link.StartsWith("openmeet:", StringComparison.OrdinalIgnoreCase)) model.OpenLink(link);
    }

    /// 1180 by 760 at most, inside the screen, in its middle.
    private void Place()
    {
        var area = DisplayArea.GetFromWindowId(AppWindow.Id, DisplayAreaFallback.Primary).WorkArea;
        var scale = GetDpiForWindow(WinRT.Interop.WindowNative.GetWindowHandle(this)) / 96.0;
        var size = new SizeInt32(Math.Min((int)(1180 * scale), (int)(area.Width * 0.92)), Math.Min((int)(760 * scale), (int)(area.Height * 0.92)));
        AppWindow.MoveAndResize(new RectInt32(area.X + (area.Width - size.Width) / 2, area.Y + (area.Height - size.Height) / 2, size.Width, size.Height));
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(nint hwnd);

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(nint hwnd);

    private void BuildShell()
    {
        shell.RowDefinitions.Add(new RowDefinition { Height = new GridLength(48) });
        shell.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var brand = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10, Margin = new Thickness(16, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center, HorizontalAlignment = HorizontalAlignment.Left };
        var iconPath = Path.Combine(AppContext.BaseDirectory, "meet.ico");
        if (File.Exists(iconPath)) brand.Children.Add(new Image { Source = new Microsoft.UI.Xaml.Media.Imaging.BitmapImage(new Uri(iconPath)), Width = 16, Height = 16 });
        brand.Children.Add(Ui.Label(L("Meet"), 12, Ui.Secondary));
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
        search.TextChanged += (_, e) =>
        {
            if (e.Reason == AutoSuggestionBoxTextChangeReason.UserInput) model.Query = search.Text;
        };
        search.QuerySubmitted += (_, _) =>
        {
            if (sidebar.Keys().FirstOrDefault() is string first) model.Selected = first;
        };

        var body = new Grid();
        Grid.SetRow(body, 1);
        body.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        body.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        shell.Children.Add(body);
        body.Children.Add(sidebar.View);

        var main = new Grid
        {
            Background = Ui.Layer,
            BorderBrush = Ui.Divider,
            BorderThickness = new Thickness(1, 1, 0, 0),
            CornerRadius = new CornerRadius(8, 0, 0, 0),
        };
        Grid.SetColumn(main, 1);
        body.Children.Add(main);
        main.Children.Add(detail);
        BuildNothing();
    }

    /// No meeting open: what to do instead.
    private void BuildNothing()
    {
        var panel = new StackPanel { Spacing = 10, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center, MaxWidth = 420 };
        var icon = Ui.Icon("\uE714", 40, Ui.Secondary);
        icon.HorizontalAlignment = HorizontalAlignment.Center;
        panel.Children.Add(icon);
        panel.Children.Add(new TextBlock { Text = L("No meeting selected"), FontSize = 20, FontWeight = FontWeights.SemiBold, HorizontalAlignment = HorizontalAlignment.Center });
        panel.Children.Add(new TextBlock { Text = L("Start a meeting or join one with its code."), Foreground = Ui.Secondary, TextWrapping = TextWrapping.WrapWholeWords, TextAlignment = TextAlignment.Center, HorizontalAlignment = HorizontalAlignment.Center });
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 8, 0, 0) };
        buttons.Children.Add(Ui.TextButton("\uE710", L("New meeting"), () => _ = dialogs.NewMeeting(model), accent: true));
        buttons.Children.Add(Ui.TextButton("\uE765", L("Join with a code"), () => _ = dialogs.Join(model)));
        panel.Children.Add(buttons);
        nothing.Children.Add(panel);
    }

    private void BuildSignIn()
    {
        signIn.Background = Ui.Theme("SolidBackgroundFillColorBaseBrush");
        var panel = new StackPanel { Spacing = 16, MaxWidth = 440, Padding = new Thickness(32), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        var iconPath = Path.Combine(AppContext.BaseDirectory, "meet.ico");
        if (File.Exists(iconPath)) panel.Children.Add(new Image { Source = new Microsoft.UI.Xaml.Media.Imaging.BitmapImage(new Uri(iconPath)), Width = 96, Height = 96 });
        panel.Children.Add(new TextBlock { Text = L("Welcome to Meet"), FontSize = 30, FontWeight = FontWeights.SemiBold, HorizontalAlignment = HorizontalAlignment.Center, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.WrapWholeWords });
        panel.Children.Add(new TextBlock { Text = L("The meetings of all your workspaces in one place."), Foreground = Ui.Secondary, HorizontalAlignment = HorizontalAlignment.Center, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.WrapWholeWords });
        panel.Children.Add(signInState);
        signIn.Children.Add(panel);
    }

    /// Getting into a meeting by its code, while the app or its hosts decide: over the window, so
    /// it never waits for another dialog to close.
    private void BuildEntering()
    {
        entering.Background = Ui.Theme("SmokeFillColorDefaultBrush");
    }

    private void ShowEntering()
    {
        entering.Children.Clear();
        if (model.Entering is not EnterView e)
        {
            entering.Visibility = Visibility.Collapsed;
            return;
        }
        var panel = new StackPanel { Spacing = 16, Padding = new Thickness(28), MinWidth = 320, MaxWidth = 420 };
        if (e.State == EnterState.Declined)
        {
            var icon = Ui.Icon("\uE7BA", 40, Ui.Secondary);
            icon.HorizontalAlignment = HorizontalAlignment.Center;
            panel.Children.Add(icon);
            panel.Children.Add(Centered(L("A host did not let you in.")));
            var again = new Button { Content = L("Ask again"), HorizontalAlignment = HorizontalAlignment.Center, Style = (Style)Application.Current.Resources["AccentButtonStyle"] };
            again.Click += (_, _) => model.Engine.Enter(e.Workspace, e.Code, true);
            panel.Children.Add(again);
        }
        else
        {
            panel.Children.Add(new ProgressRing { IsActive = true, Width = 36, Height = 36, HorizontalAlignment = HorizontalAlignment.Center });
            panel.Children.Add(Centered(e.State == EnterState.Asking ? L("Getting you in …") : L("Waiting for a host to let you in …")));
        }
        var code = Centered(e.Code);
        code.FontFamily = new FontFamily("Cascadia Mono, Consolas");
        code.Foreground = Ui.Secondary;
        panel.Children.Add(code);
        var cancel = new Button { Content = L("Cancel"), HorizontalAlignment = HorizontalAlignment.Center };
        cancel.Click += (_, _) => model.Engine.CancelEnter();
        panel.Children.Add(cancel);
        entering.Children.Add(new Border
        {
            Background = Ui.Theme("SolidBackgroundFillColorBaseBrush"),
            BorderBrush = Ui.Stroke,
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(8),
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
            Child = panel,
        });
        entering.Visibility = Visibility.Visible;
        cancel.Loaded += (_, _) => cancel.Focus(FocusState.Programmatic);
    }

    private static TextBlock Centered(string text) => new()
    {
        Text = text,
        TextWrapping = TextWrapping.WrapWholeWords,
        TextAlignment = TextAlignment.Center,
        HorizontalAlignment = HorizontalAlignment.Center,
    };

    private void ShowAccount()
    {
        var account = model.Account;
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
        ShowDetail();
    }

    private void ShowDetail()
    {
        sidebar.Select();
        var shown = model.Selected == null ? (FrameworkElement)nothing : roomPane.View;
        if (detail.Children.Count != 1 || detail.Children[0] != shown)
        {
            detail.Children.Clear();
            detail.Children.Add(shown);
        }
        if (model.Selected != null) roomPane.Render();
    }

    // The call

    private void ShowMeeting()
    {
        if (model.Meeting is not MeetingView v)
        {
            call?.Shutdown();
            call = null;
            sidebar.CallShown = false;
            sidebar.Call();
            return;
        }
        call?.Show(v);
        sidebar.Call();
    }

    /// The call's window, made when it is first needed and brought forward.
    private void ShowCall()
    {
        if (model.Meeting is not MeetingView v || closing) return;
        if (call == null)
        {
            call = new CallWindow(model);
            call.Shown += shown =>
            {
                sidebar.CallShown = shown;
                sidebar.Call();
            };
        }
        call.Show(v);
        call.Front();
    }

    /// Tells the person something; after a deleted meeting with a way to take that back.
    private void Say(string text, string? removed)
    {
        if (removed == null && call?.Say(text) == true) return;
        var serial = ++noticeSerial;
        notice.Message = text;
        notice.ActionButton = removed == null ? null : Undo(removed);
        notice.IsOpen = true;
        DispatcherQueue.TryEnqueue(async () =>
        {
            await Task.Delay(removed == null ? 4000 : 8000);
            if (serial == noticeSerial) notice.IsOpen = false;
        });
    }

    private Button Undo(string removed)
    {
        var undo = new Button { Content = L("Undo") };
        undo.Click += (_, _) =>
        {
            notice.IsOpen = false;
            model.Engine.Restore(removed);
        };
        return undo;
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

    private bool Ready => !model.Closed && model.Account.Phase == Phase.Ready;

    /// The Mac's menu bar with Ctrl for ⌘: a new meeting, joining, refreshing, the workspaces,
    /// and the call's microphone, camera and hand.
    private void Keys()
    {
        Accelerator(VirtualKey.N, VirtualKeyModifiers.Control, () => _ = dialogs.NewMeeting(model));
        Accelerator(VirtualKey.N, VirtualKeyModifiers.Control | VirtualKeyModifiers.Shift, () => _ = dialogs.Plan(model));
        Accelerator(VirtualKey.J, VirtualKeyModifiers.Control, () => _ = dialogs.Join(model));
        Accelerator(VirtualKey.F, VirtualKeyModifiers.Control, () => search.Focus(FocusState.Programmatic));
        Accelerator(VirtualKey.R, VirtualKeyModifiers.Control, () => model.Engine.Refresh());
        Accelerator(VirtualKey.F5, VirtualKeyModifiers.None, () => model.Engine.Refresh());
        Accelerator(VirtualKey.Number0, VirtualKeyModifiers.Control | VirtualKeyModifiers.Shift, () => model.ShownWorkspace = null);
        for (var i = 0; i < 9; i++)
        {
            var index = i;
            Accelerator(VirtualKey.Number1 + i, VirtualKeyModifiers.Control | VirtualKeyModifiers.Shift, () =>
            {
                var spaces = model.Workspaces;
                if (spaces.Length > 1 && index < spaces.Length) model.ShownWorkspace = spaces[index].Id;
            });
        }
        CallKeys.Add(root, model);
        root.KeyDown += (_, e) =>
        {
            if (e.Handled || !Ready || Typing() || dialogs.Open) return;
            e.Handled = Key(e.Key);
        };
    }

    private void Accelerator(VirtualKey key, VirtualKeyModifiers modifiers, Action action)
    {
        var a = new KeyboardAccelerator { Key = key, Modifiers = modifiers };
        a.Invoked += (_, e) =>
        {
            if (!Ready || dialogs.Open) return;
            action();
            e.Handled = true;
        };
        root.KeyboardAccelerators.Add(a);
    }

    private bool Typing() =>
        root.XamlRoot != null && FocusManager.GetFocusedElement(root.XamlRoot) is TextBox or AutoSuggestBox or ComboBox or PasswordBox;

    /// The arrows go through the meetings, Enter goes into the open one, Esc closes it.
    private bool Key(VirtualKey key)
    {
        switch (key)
        {
            case VirtualKey.Up or VirtualKey.Down:
                var keys = sidebar.Keys();
                if (keys.Count == 0) return false;
                var at = model.Selected is string selected ? keys.IndexOf(selected) : -1;
                var forward = key == VirtualKey.Down;
                model.Selected = at >= 0 ? keys[Math.Clamp(at + (forward ? 1 : -1), 0, keys.Count - 1)] : forward ? keys[0] : keys[^1];
                return true;
            case VirtualKey.Enter:
                if (model.OpenRoom() is not RoomView room) return false;
                model.Join(room.Key);
                return true;
            case VirtualKey.Escape:
                if (model.Selected == null) return false;
                model.Selected = null;
                return true;
            default:
                return false;
        }
    }
}

/// The call's keys, in the main window and the call's own: Ctrl+D mutes, Ctrl+E turns the camera
/// on or off, Ctrl+Shift+H raises the hand, as ⌘D, ⌘E and ⌃⌘H on the Mac.
internal static class CallKeys
{
    public static void Add(UIElement element, Model model)
    {
        void Key(VirtualKey key, VirtualKeyModifiers modifiers, Action<MeetingView> act)
        {
            var a = new KeyboardAccelerator { Key = key, Modifiers = modifiers };
            a.Invoked += (_, e) =>
            {
                if (model.Closed || model.Meeting is not { Phase: MeetingPhase.Live or MeetingPhase.Reconnecting } m) return;
                act(m);
                e.Handled = true;
            };
            element.KeyboardAccelerators.Add(a);
        }
        Key(VirtualKey.D, VirtualKeyModifiers.Control, m => model.Engine.MeetingMicrophone(!m.Microphone));
        Key(VirtualKey.E, VirtualKeyModifiers.Control, m => model.Engine.MeetingCamera(!m.Camera));
        Key(VirtualKey.H, VirtualKeyModifiers.Control | VirtualKeyModifiers.Shift, m => model.Engine.MeetingHand(!m.Hand));
    }
}
