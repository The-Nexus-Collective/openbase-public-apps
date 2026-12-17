using Microsoft.UI.Text;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using uniffi.calendar_engine;
using Windows.Graphics;
using Windows.System;

namespace CalendarApp;

/// The window: the sidebar, the day, week or month, and the open event beside them; the sign-in
/// page before. The toolbar steps through the days and switches the view; keys do all of it too.
internal sealed partial class MainWindow : Window
{
    private readonly Model model;
    private readonly Board board;
    private readonly Dialogs dialogs;
    private readonly Grid root = new();
    private readonly Grid shell = new();
    private readonly Grid signIn = new();
    private readonly Grid titleBar = new();
    private readonly AutoSuggestBox search = new()
    {
        PlaceholderText = L("Search"),
        Width = 360,
        HorizontalAlignment = HorizontalAlignment.Center,
        VerticalAlignment = VerticalAlignment.Center,
        QueryIcon = new SymbolIcon(Symbol.Find),
        UpdateTextOnSelect = false,
    };
    private readonly TextBlock title = new() { FontSize = 20, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center, TextTrimming = TextTrimming.CharacterEllipsis };
    private readonly TextBlock subtitle = new() { FontSize = 12 };
    private readonly ProgressRing loading = new() { Width = 16, Height = 16, IsActive = false };
    private readonly SelectorBar span = new();
    private readonly Grid days = new();
    private readonly Grid failed = new() { Visibility = Visibility.Collapsed };
    private readonly Sidebar sidebar;
    private readonly TimeGrid timeGrid;
    private readonly MonthGrid monthGrid;
    private readonly Inspector inspector;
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
    private bool selectingSpan;

    public MainWindow()
    {
        Title = L("Calendar");
        model = new Model(DispatcherQueue);
        board = new Board(model);
        dialogs = new Dialogs(root);
        sidebar = new Sidebar(model, board, dialogs);
        timeGrid = new TimeGrid(model, board, Quick);
        monthGrid = new MonthGrid(model, board, Quick);
        inspector = new Inspector(model, dialogs);
        SystemBackdrop = new MicaBackdrop();
        ExtendsContentIntoTitleBar = true;
        AppWindow.TitleBar.PreferredHeightOption = TitleBarHeightOption.Tall;
        Place();
        var icon = Path.Combine(AppContext.BaseDirectory, "calendar.ico");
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
            ShowDays();
        };

        model.AccountChanged += ShowAccount;
        model.CalendarsChanged += () => sidebar.Render();
        model.EventsChanged += ShowDays;
        model.PrefsChanged += () =>
        {
            sidebar.Month();
            ShowDays();
        };
        model.PlaceChanged += () =>
        {
            sidebar.Follow();
            sidebar.Month();
            ShowDays();
            ShowInspector();
        };
        model.EventChanged += () =>
        {
            ShowInspector();
            board.ApplyMove();
        };
        model.EditRequested += state => _ = Editor.Open(model, dialogs, state);
        model.Notice += Say;
        board.SpanChanged += () =>
        {
            ShowSpan();
            sidebar.Month();
            ShowDays();
        };
        board.ScopeNeeded += async state =>
        {
            if (await dialogs.AskScope(state.RepeatChanged) is Scope scope) model.Save(state, scope);
            else ShowDays();
        };
        Activated += (_, e) =>
        {
            if (e.WindowActivationState != WindowActivationState.Deactivated) model.Engine.Wake();
        };
        Closed += (_, _) => model.Close();

        ShowAccount();
        ShowSpan();
        sidebar.Render();
        ShowDays();
        ShowInspector();
        Keys();
    }

    /// 1280 by 820 at most, inside the screen, in its middle.
    private void Place()
    {
        var area = DisplayArea.GetFromWindowId(AppWindow.Id, DisplayAreaFallback.Primary).WorkArea;
        var scale = GetDpiForWindow(WinRT.Interop.WindowNative.GetWindowHandle(this)) / 96.0;
        var size = new SizeInt32(Math.Min((int)(1280 * scale), (int)(area.Width * 0.92)), Math.Min((int)(820 * scale), (int)(area.Height * 0.92)));
        AppWindow.MoveAndResize(new RectInt32(area.X + (area.Width - size.Width) / 2, area.Y + (area.Height - size.Height) / 2, size.Width, size.Height));
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(nint hwnd);

    private void BuildShell()
    {
        shell.RowDefinitions.Add(new RowDefinition { Height = new GridLength(48) });
        shell.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var brand = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10, Margin = new Thickness(16, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center, HorizontalAlignment = HorizontalAlignment.Left };
        var iconPath = Path.Combine(AppContext.BaseDirectory, "calendar.ico");
        if (File.Exists(iconPath)) brand.Children.Add(new Image { Source = new Microsoft.UI.Xaml.Media.Imaging.BitmapImage(new Uri(iconPath)), Width = 16, Height = 16 });
        brand.Children.Add(Ui.Label(L("Calendar"), 12));
        titleBar.Children.Add(brand);
        titleBar.Children.Add(search);
        shell.Children.Add(titleBar);
        SetTitleBar(titleBar);
        search.SizeChanged += (_, _) => Passthrough();
        titleBar.SizeChanged += (_, e) =>
        {
            search.Width = Math.Clamp(e.NewSize.Width - 2 * 220, 200, 420);
            Passthrough();
        };
        search.TextChanged += (_, e) =>
        {
            if (e.Reason != AutoSuggestionBoxTextChangeReason.UserInput) return;
            var found = board.Results(search.Text);
            search.ItemsSource = found.Count > 0 || search.Text.Trim().Length == 0
                ? found.Select(Result).ToList()
                : new List<FrameworkElement> { Ui.Label(L("No events found"), 14, Ui.Secondary) };
        };
        search.QuerySubmitted += (_, e) =>
        {
            var row = e.ChosenSuggestion is FrameworkElement { Tag: EventRow chosen } ? chosen : board.Results(e.QueryText).FirstOrDefault();
            if (row == null) return;
            search.Text = "";
            search.ItemsSource = null;
            board.Reveal(row);
        };

        var body = new Grid();
        Grid.SetRow(body, 1);
        body.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        body.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        body.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        shell.Children.Add(body);
        body.Children.Add(sidebar.View);

        var main = new Grid
        {
            Background = Ui.Paper,
            BorderBrush = Ui.Divider,
            BorderThickness = new Thickness(1, 1, 0, 0),
            CornerRadius = new CornerRadius(8, 0, 0, 0),
        };
        main.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        main.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        Grid.SetColumn(main, 1);
        body.Children.Add(main);
        main.Children.Add(Toolbar());
        Grid.SetRow(days, 1);
        main.Children.Add(days);
        days.Children.Add(timeGrid.View);
        days.Children.Add(monthGrid.View);
        days.Children.Add(failed);

        Grid.SetColumn(inspector.View, 2);
        inspector.View.Background = Ui.Paper;
        body.Children.Add(inspector.View);
    }

    private static FrameworkElement Result(EventRow row)
    {
        var line = new StackPanel { Tag = row, Padding = new Thickness(0, 4, 0, 4) };
        line.Children.Add(Ui.Label(row.Title));
        line.Children.Add(Ui.Label(Texts.DateText(row) + " · " + Texts.TimeText(row), 12, Ui.Secondary));
        return line;
    }

    /// The title of the days shown, the view, and back, today and forward.
    private Grid Toolbar()
    {
        var bar = new Grid { Height = 60, Padding = new Thickness(16, 0, 16, 0), ColumnSpacing = 12, BorderBrush = Ui.Divider, BorderThickness = new Thickness(0, 0, 0, 1) };
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var heading = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        heading.Children.Add(title);
        subtitle.Foreground = Ui.Secondary;
        heading.Children.Add(subtitle);
        bar.Children.Add(heading);
        Grid.SetColumn(loading, 1);
        bar.Children.Add(loading);

        foreach (var (shown, text) in new[] { (Shown.Day, L("Day")), (Shown.Week, L("Week")), (Shown.Month, L("Month")) })
        {
            span.Items.Add(new SelectorBarItem { Text = text, Tag = shown });
        }
        span.VerticalAlignment = VerticalAlignment.Center;
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(span, L("View"));
        span.SelectionChanged += (_, _) =>
        {
            if (!selectingSpan && span.SelectedItem is SelectorBarItem { Tag: Shown shown }) board.Span = shown;
        };
        Grid.SetColumn(span, 2);
        bar.Children.Add(span);

        var rule = new Microsoft.UI.Xaml.Shapes.Rectangle { Width = 1, Height = 24, Fill = Ui.Divider, VerticalAlignment = VerticalAlignment.Center };
        Grid.SetColumn(rule, 3);
        bar.Children.Add(rule);

        var steps = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6, VerticalAlignment = VerticalAlignment.Center };
        steps.Children.Add(Step("\uE76B", L("Previous"), () => board.Step(-1)));
        var today = new Button { Content = L("Today"), Height = 32 };
        today.Click += (_, _) => model.Go(DateTime.Now);
        steps.Children.Add(today);
        steps.Children.Add(Step("\uE76C", L("Next"), () => board.Step(1)));
        Grid.SetColumn(steps, 4);
        bar.Children.Add(steps);
        return bar;
    }

    private static Button Step(string glyph, string tip, Action click)
    {
        var b = new Button { Content = Ui.Icon(glyph, 11), Width = 32, Height = 32, Padding = new Thickness(0) };
        ToolTipService.SetToolTip(b, tip);
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(b, tip);
        b.Click += (_, _) => click();
        return b;
    }

    private void BuildSignIn()
    {
        signIn.Background = Ui.Theme("SolidBackgroundFillColorBaseBrush");
        var panel = new StackPanel { Spacing = 16, MaxWidth = 440, Padding = new Thickness(32), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        var iconPath = Path.Combine(AppContext.BaseDirectory, "calendar.ico");
        if (File.Exists(iconPath)) panel.Children.Add(new Image { Source = new Microsoft.UI.Xaml.Media.Imaging.BitmapImage(new Uri(iconPath)), Width = 96, Height = 96 });
        panel.Children.Add(new TextBlock { Text = L("Welcome to Calendar"), FontSize = 30, FontWeight = FontWeights.SemiBold, HorizontalAlignment = HorizontalAlignment.Center, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.WrapWholeWords });
        panel.Children.Add(new TextBlock { Text = L("The calendars of all your workspaces in one place."), Foreground = Ui.Secondary, HorizontalAlignment = HorizontalAlignment.Center, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.WrapWholeWords });
        panel.Children.Add(signInState);
        signIn.Children.Add(panel);
    }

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
        ShowDays();
    }

    private void ShowSpan()
    {
        selectingSpan = true;
        span.SelectedItem = span.Items.FirstOrDefault(i => i.Tag is Shown s && s == board.Span);
        selectingSpan = false;
    }

    /// The days of the view from the model, and the events they need loaded.
    private void ShowDays()
    {
        if (model.Account.Phase != Phase.Ready) return;
        var (from, to) = board.Range;
        model.Load(from, to);
        title.Text = board.Title;
        subtitle.Text = board.Subtitle;
        loading.IsActive = model.Events.Loading;
        var month = board.Span == Shown.Month;
        timeGrid.View.Visibility = month ? Visibility.Collapsed : Visibility.Visible;
        monthGrid.View.Visibility = month ? Visibility.Visible : Visibility.Collapsed;
        if (month) monthGrid.Render(board.Weeks);
        else timeGrid.Render(board.DaysShown);
        failed.Children.Clear();
        failed.Visibility = model.Events.Error != null && model.Events.Items.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
        if (model.Events.Error is string error)
        {
            var message = new StackPanel { Spacing = 8, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center, MaxWidth = 420 };
            message.Children.Add(Ui.Icon("\uE7BA", 28, Ui.Secondary));
            message.Children.Add(new TextBlock { Text = L("Could not load the events."), FontSize = 18, FontWeight = FontWeights.SemiBold, HorizontalAlignment = HorizontalAlignment.Center });
            message.Children.Add(new TextBlock { Text = error, Foreground = Ui.Secondary, TextWrapping = TextWrapping.WrapWholeWords, TextAlignment = TextAlignment.Center });
            failed.Background = Ui.Theme("LayerFillColorDefaultBrush");
            failed.Children.Add(message);
        }
    }

    private void ShowInspector()
    {
        inspector.View.Visibility = model.Selected != null ? Visibility.Visible : Visibility.Collapsed;
        if (model.Selected != null) inspector.Render();
    }

    private void Quick(EditorState state, FrameworkElement anchor, Action closed) =>
        QuickEditor.Show(model, dialogs, state, anchor, closed);

    private void Say(NoticeView view)
    {
        var serial = ++noticeSerial;
        notice.Message = view.Text;
        if (view.Undo)
        {
            var undo = new Button { Content = L("Undo") };
            undo.Click += (_, _) =>
            {
                notice.IsOpen = false;
                model.Engine.Undo();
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
            // Long enough to take back what was done.
            await Task.Delay(view.Undo ? 8000 : 4000);
            if (serial == noticeSerial) notice.IsOpen = false;
        });
    }

    /// The search box and the title bar's own area take clicks; the rest moves the window.
    private void Passthrough()
    {
        if (root.XamlRoot is not XamlRoot xaml || search.ActualWidth <= 0) return;
        var scale = xaml.RasterizationScale;
        var bounds = search.TransformToVisual(null).TransformBounds(new Windows.Foundation.Rect(0, 0, search.ActualWidth, search.ActualHeight));
        var area = new RectInt32((int)(bounds.X * scale), (int)(bounds.Y * scale), (int)(bounds.Width * scale), (int)(bounds.Height * scale));
        Microsoft.UI.Input.InputNonClientPointerSource.GetForWindowId(AppWindow.Id).SetRegionRects(Microsoft.UI.Input.NonClientRegionKind.Passthrough, [area]);
    }

    private bool Ready => model.Account.Phase == Phase.Ready;

    /// The commands of the Mac's menu bar, with Ctrl for ⌘; the arrows, Enter, Delete and Esc go
    /// through the events while no field has the keys.
    private void Keys()
    {
        Accelerator(VirtualKey.N, VirtualKeyModifiers.Control, () => model.Create());
        Accelerator(VirtualKey.D, VirtualKeyModifiers.Control, () =>
        {
            if (model.OpenEvent() is EventView ev && !ev.Loading) model.Duplicate(ev);
        });
        Accelerator(VirtualKey.Z, VirtualKeyModifiers.Control, () => model.Engine.Undo(), true);
        Accelerator(VirtualKey.F, VirtualKeyModifiers.Control, () => search.Focus(FocusState.Programmatic));
        Accelerator(VirtualKey.Number1, VirtualKeyModifiers.Control, () => board.Span = Shown.Day);
        Accelerator(VirtualKey.Number2, VirtualKeyModifiers.Control, () => board.Span = Shown.Week);
        Accelerator(VirtualKey.Number3, VirtualKeyModifiers.Control, () => board.Span = Shown.Month);
        Accelerator(VirtualKey.T, VirtualKeyModifiers.Control, () => model.Go(DateTime.Now));
        Accelerator(VirtualKey.Left, VirtualKeyModifiers.Control, () => board.Step(-1), true);
        Accelerator(VirtualKey.Right, VirtualKeyModifiers.Control, () => board.Step(1), true);
        Accelerator(VirtualKey.R, VirtualKeyModifiers.Control, () => model.Engine.Refresh());
        Accelerator(VirtualKey.F5, VirtualKeyModifiers.None, () => model.Engine.Refresh());
        // The workspaces of the menu at the sidebar's foot; Ctrl with a digit is the views.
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
        root.KeyDown += (_, e) =>
        {
            if (e.Handled || !Ready || Typing()) return;
            e.Handled = Key(e.Key);
        };
    }

    private void Accelerator(VirtualKey key, VirtualKeyModifiers modifiers, Action action, bool notInFields = false)
    {
        var a = new KeyboardAccelerator { Key = key, Modifiers = modifiers };
        a.Invoked += (_, e) =>
        {
            // Undo and the word-wise arrows belong to the field being typed in.
            if (!Ready || (notInFields && Typing())) return;
            action();
            e.Handled = true;
        };
        root.KeyboardAccelerators.Add(a);
    }

    private bool Typing() =>
        root.XamlRoot != null && FocusManager.GetFocusedElement(root.XamlRoot) is TextBox or AutoSuggestBox or ComboBox or RichEditBox or PasswordBox or NumberBox or CalendarDatePicker or TimePicker;

    private bool Key(VirtualKey key)
    {
        var ev = model.OpenEvent();
        switch (key)
        {
            case VirtualKey.Up or VirtualKey.Down or VirtualKey.Left or VirtualKey.Right:
                var rows = board.VisibleRows();
                if (rows.Count == 0) return false;
                var forward = key is VirtualKey.Down or VirtualKey.Right;
                var at = rows.FindIndex(r => r.Key == model.Selected);
                model.Selected = at >= 0
                    ? rows[Math.Clamp(at + (forward ? 1 : -1), 0, rows.Count - 1)].Key
                    : (forward ? rows[0] : rows[^1]).Key;
                return true;
            case VirtualKey.Enter:
                if (ev == null || ev.Loading) return false;
                model.Edit(ev);
                return true;
            case VirtualKey.Delete or VirtualKey.Back:
                if (ev == null) return false;
                _ = dialogs.Delete(model, ev);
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
