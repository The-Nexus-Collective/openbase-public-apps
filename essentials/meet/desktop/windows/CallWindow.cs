using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using uniffi.openmeet_engine;
using Windows.Graphics;
using Windows.Media.Devices;
using Windows.System;
using Windows.UI;

namespace MeetApp;

/// The call in a window of its own, dark whatever the system's theme: before going in, while
/// waiting to be let in, and in it with everyone's video, the controls in a panel at the foot and
/// the people or the chat at the side. The meeting's name, how long the call runs and the panels
/// are in the title bar. Closing the window keeps the call going; the main window then shows it
/// at the top of its pane, and a small window stays over other programs. Closing it before going in
/// cancels the preview.
internal sealed partial class CallWindow : Window
{
    public static readonly Color Back = Color.FromArgb(255, 0x1C, 0x1C, 0x1C);
    public static readonly Color PanelColor = Color.FromArgb(255, 0x2B, 0x2B, 0x2B);
    public static readonly Color TileColor = Color.FromArgb(255, 0x2E, 0x2E, 0x2E);
    public static readonly Color OffColor = Color.FromArgb(255, 0x3D, 0x3D, 0x3D);
    public static readonly Color Ring = Color.FromArgb(255, 0x60, 0xCD, 0xFF);
    public static readonly Color Theirs = Color.FromArgb(255, 0x3A, 0x3A, 0x3A);
    public static readonly Color Mine = Color.FromArgb(255, 0x0B, 0x5A, 0x9C);
    public static readonly SolidColorBrush Dim = new(Color.FromArgb(170, 255, 255, 255));
    public static readonly SolidColorBrush White = new(Colors.White);

    private readonly Model model;
    private readonly Camera camera = new();
    private readonly Dialogs dialogs;
    private readonly Captions captions;
    private MiniCall? mini;
    /// Closed by the person: it stays away until the call's window was in sight again.
    private bool miniDismissed;
    private readonly Grid root = new() { RequestedTheme = ElementTheme.Dark };
    private readonly Grid titleBar = new() { Height = 48 };
    private readonly Grid content = new();
    private readonly TextBlock windowTitle = new() { FontSize = 13, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center, TextTrimming = TextTrimming.CharacterEllipsis, MaxWidth = 360 };
    private readonly TextBlock windowTime = new() { FontSize = 13, VerticalAlignment = VerticalAlignment.Center };
    private readonly TextBlock captureText = new() { FontSize = 12, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center };
    private readonly StackPanel toggles = new() { Orientation = Orientation.Horizontal, Spacing = 6, VerticalAlignment = VerticalAlignment.Center, HorizontalAlignment = HorizontalAlignment.Right };
    private readonly ToggleButton peopleToggle = new() { Height = 32 };
    private readonly ToggleButton chatToggle = new() { Height = 32 };
    private readonly InfoBar notice = new() { IsClosable = true, Severity = InfoBarSeverity.Informational, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(24, 24, 24, 110) };
    private string shown = "";
    private ulong? sessionShown;
    private MeetingView? view;
    private string? panel;
    private bool shutting;
    private bool updatingToggles;
    private int noticeSerial;
    /// Menus open over tiles or rows: what they hang on is not drawn again until they close.
    private int menusOpen;

    private bool microphoneChoice = true;
    private bool cameraChoice = true;
    private bool cameraWanted;
    private bool cameraLive;
    private bool cameraProblem;
    private int cameraTurn;
    private (string Id, string Name)[] cameras = [];

    /// The window shows (true) or was closed while the call goes on (false).
    public event Action<bool>? Shown;

    public CallWindow(Model model)
    {
        this.model = model;
        dialogs = new Dialogs(root);
        captions = new Captions(model.Engine);
        // Read before the camera's first frame, so it already has the background the person chose.
        _ = Backdrop.Choice;
        Title = L("Meeting");
        ExtendsContentIntoTitleBar = true;
        AppWindow.TitleBar.PreferredHeightOption = TitleBarHeightOption.Tall;
        var hwnd = WinRT.Interop.WindowNative.GetWindowHandle(this);
        var area = DisplayArea.GetFromWindowId(AppWindow.Id, DisplayAreaFallback.Primary).WorkArea;
        var scale = GetDpiForWindow(hwnd) / 96.0;
        var size = new SizeInt32(Math.Min((int)(1040 * scale), (int)(area.Width * 0.9)), Math.Min((int)(680 * scale), (int)(area.Height * 0.9)));
        AppWindow.MoveAndResize(new RectInt32(area.X + (area.Width - size.Width) / 2 + (int)(24 * scale), area.Y + (area.Height - size.Height) / 2 + (int)(24 * scale), size.Width, size.Height));
        var icon = Path.Combine(AppContext.BaseDirectory, "meet.ico");
        if (File.Exists(icon)) AppWindow.SetIcon(icon);
        AppWindow.TitleBar.ButtonForegroundColor = Colors.White;
        AppWindow.TitleBar.ButtonBackgroundColor = Colors.Transparent;
        AppWindow.TitleBar.ButtonInactiveBackgroundColor = Colors.Transparent;
        AppWindow.TitleBar.ButtonHoverForegroundColor = Colors.White;
        AppWindow.TitleBar.ButtonHoverBackgroundColor = Color.FromArgb(30, 255, 255, 255);

        captionBox = new Border
        {
            Background = new SolidColorBrush(Color.FromArgb(184, 0, 0, 0)),
            CornerRadius = new CornerRadius(8),
            Padding = new Thickness(16, 10, 16, 10),
            MaxWidth = 760,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Bottom,
            IsHitTestVisible = false,
            Visibility = Visibility.Collapsed,
            Child = captionLines,
        };
        root.Background = new SolidColorBrush(Back);
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(48) });
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        BuildTitleBar();
        root.Children.Add(titleBar);
        Grid.SetRow(content, 1);
        root.Children.Add(content);
        Grid.SetRow(notice, 1);
        root.Children.Add(notice);
        Content = root;
        SetTitleBar(titleBar);
        CallKeys.Add(root, model);
        root.KeyDown += (_, e) =>
        {
            if (e.Key != VirtualKey.Escape || panel == null || dialogs.Open) return;
            e.Handled = true;
            Toggle(panel);
        };

        AppWindow.Closing += (_, e) =>
        {
            if (shutting) return;
            e.Cancel = true;
            Hide();
            if (view?.Phase == MeetingPhase.Prejoin && !model.Closed) Engine.LeaveMeeting();
        };
        AppWindow.Changed += (_, e) =>
        {
            if (e.DidPresenterChange || e.DidVisibilityChange || e.DidSizeChange) FollowMini();
        };
        Closed += (_, _) =>
        {
            captions.Listen(false, null, _ => { });
            CloseMini();
            camera.Push = null;
            _ = camera.Stop();
        };
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(nint hwnd);

    private Engine Engine => model.Engine;
    private bool IsIn => view?.Phase is MeetingPhase.Live or MeetingPhase.Reconnecting;

    /// Closes the window for good: the call is over, or the program quits.
    public void Shutdown()
    {
        shutting = true;
        camera.Push = null;
        Close();
    }

    public void Front()
    {
        AppWindow.Show();
        if (AppWindow.Presenter is OverlappedPresenter { State: OverlappedPresenterState.Minimized } p) p.Restore();
        Activate();
        if (panel == "chat" && !model.Closed) Engine.MeetingChatOpen(true);
        if (view != null) FollowCamera(view);
        Shown?.Invoke(true);
    }

    // The small window over other programs

    private bool InSight => AppWindow.IsVisible && AppWindow.Presenter is not OverlappedPresenter { State: OverlappedPresenterState.Minimized };

    /// The small window stands in while the call goes on and its window is minimised or closed.
    private void FollowMini()
    {
        if (shutting) return;
        if (InSight) miniDismissed = false;
        if (view == null || !IsIn || InSight)
        {
            CloseMini();
            return;
        }
        if (mini == null && !miniDismissed)
        {
            var made = new MiniCall(model, camera, Front);
            made.Closed += (_, _) =>
            {
                if (mini != made) return;
                mini = null;
                miniDismissed = true;
            };
            mini = made;
            made.Activate();
        }
        mini?.Show(view);
    }

    private void CloseMini()
    {
        var gone = mini;
        mini = null;
        gone?.Close();
    }

    private void Hide()
    {
        AppWindow.Hide();
        if (panel == "chat" && !model.Closed) Engine.MeetingChatOpen(false);
        if (view != null) FollowCamera(view);
        Shown?.Invoke(false);
    }

    /// Shows a notice here while the window shows; false leaves it to the main window.
    public bool Say(string text)
    {
        if (!AppWindow.IsVisible) return false;
        var serial = ++noticeSerial;
        notice.Message = text;
        notice.IsOpen = true;
        DispatcherQueue.TryEnqueue(async () =>
        {
            await Task.Delay(4000);
            if (serial == noticeSerial) notice.IsOpen = false;
        });
        return true;
    }

    /// The call's time in the title bar, every second.
    public void Tick() => windowTime.Text = model.InCallSince is DateTime since ? Texts.Running(since) : "";

    // The title bar

    private void BuildTitleBar()
    {
        var left = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 12, Margin = new Thickness(16, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center };
        windowTitle.Foreground = White;
        windowTime.Foreground = Dim;
        captureText.Foreground = new SolidColorBrush(Color.FromArgb(255, 0xFF, 0x6B, 0x6B));
        left.Children.Add(windowTitle);
        left.Children.Add(windowTime);
        left.Children.Add(captureText);
        titleBar.Children.Add(left);
        peopleToggle.Click += (_, _) =>
        {
            if (!updatingToggles) Toggle("people");
        };
        chatToggle.Click += (_, _) =>
        {
            if (!updatingToggles) Toggle("chat");
        };
        toggles.Children.Add(peopleToggle);
        toggles.Children.Add(chatToggle);
        titleBar.Children.Add(toggles);
        toggles.SizeChanged += (_, _) => Passthrough();
        titleBar.SizeChanged += (_, _) => Passthrough();
    }

    /// The People and Chat buttons take clicks and stay clear of the caption buttons; the rest
    /// of the title bar moves the window.
    private void Passthrough()
    {
        if (root.XamlRoot is not XamlRoot xaml) return;
        var scale = xaml.RasterizationScale;
        toggles.Margin = new Thickness(0, 0, AppWindow.TitleBar.RightInset / scale + 8, 0);
        if (toggles.ActualWidth <= 0 || toggles.Visibility != Visibility.Visible)
        {
            Microsoft.UI.Input.InputNonClientPointerSource.GetForWindowId(AppWindow.Id).SetRegionRects(Microsoft.UI.Input.NonClientRegionKind.Passthrough, []);
            return;
        }
        var bounds = toggles.TransformToVisual(null).TransformBounds(new Windows.Foundation.Rect(0, 0, toggles.ActualWidth, toggles.ActualHeight));
        var area = new RectInt32((int)(bounds.X * scale), (int)(bounds.Y * scale), (int)(bounds.Width * scale), (int)(bounds.Height * scale));
        Microsoft.UI.Input.InputNonClientPointerSource.GetForWindowId(AppWindow.Id).SetRegionRects(Microsoft.UI.Input.NonClientRegionKind.Passthrough, [area]);
    }

    private static StackPanel ToggleFace(string glyph, string text, int count, Color? badge)
    {
        var face = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        face.Children.Add(new FontIcon { Glyph = glyph, FontSize = 13 });
        face.Children.Add(new TextBlock { Text = text, FontSize = 13 });
        if (count > 0)
        {
            var chip = new Border
            {
                Background = new SolidColorBrush(badge ?? Ui.Red),
                CornerRadius = new CornerRadius(8),
                Padding = new Thickness(5, 0, 5, 1),
                VerticalAlignment = VerticalAlignment.Center,
                Child = new TextBlock { Text = count > 99 ? N(99) + "+" : N(count), FontSize = 11, FontWeight = FontWeights.SemiBold, Foreground = White },
            };
            face.Children.Add(chip);
        }
        return face;
    }

    private void UpdateTitleBar(MeetingView v)
    {
        windowTitle.Text = v.Title;
        Title = v.Title;
        Tick();
        captureText.Text = IsIn ? Texts.CaptureLabel(v) ?? "" : "";
        toggles.Visibility = IsIn ? Visibility.Visible : Visibility.Collapsed;
        updatingToggles = true;
        peopleToggle.Content = ToggleFace("\uE716", L("People"), v.People.Length, null);
        if (v.Moderator && v.Lobby.Length > 0) peopleToggle.Content = ToggleFace("\uE716", L("People"), v.Lobby.Length, Ui.Orange);
        var peopleText = L("%1$@ · %2$@", L("People"), N(v.People.Length));
        AutomationProperties.SetName(peopleToggle, peopleText);
        ToolTipService.SetToolTip(peopleToggle, peopleText);
        chatToggle.Content = ToggleFace("\uE8BD", L("Chat"), panel == "chat" ? 0 : (int)v.Unread, null);
        AutomationProperties.SetName(chatToggle, L("Chat"));
        peopleToggle.IsChecked = panel == "people";
        chatToggle.IsChecked = panel == "chat";
        updatingToggles = false;
        Passthrough();
    }

    // Following the engine

    public void Show(MeetingView v)
    {
        view = v;
        var group = v.Phase switch
        {
            MeetingPhase.Prejoin => "prejoin",
            MeetingPhase.Live or MeetingPhase.Reconnecting => "live",
            _ => "waiting",
        };
        var begins = v.Session != sessionShown;
        if (begins)
        {
            var wanted = model.Preferences(v);
            microphoneChoice = wanted.Microphone;
            cameraChoice = wanted.Camera;
            cameraProblem = false;
            speakerView = wanted.SpeakerLayout;
        }
        if (group != shown || begins)
        {
            shown = group;
            sessionShown = v.Session;
            content.Children.Clear();
            tiles.Clear();
            arrangement = "";
            peopleSignature = "";
            chatDrawn = false;
            panelShown = null;
            if (group != "live" && panel != null)
            {
                if (panel == "chat") Engine.MeetingChatOpen(false);
                panel = null;
            }
            content.Children.Add(group switch
            {
                "prejoin" => Prejoin(v),
                "live" => Live(),
                _ => Waiting(),
            });
        }
        UpdateTitleBar(v);
        if (group == "waiting") UpdateWaiting(v);
        if (group == "live") UpdateLive(v);
        FollowCamera(v);
        FollowCaptions(v);
        FollowMini();
        if (begins && group == "prejoin" && model.Preferences(v).SkipPreview) Join();
    }

    private void FollowCaptions(MeetingView v) => captions.Listen(IsIn && v.Listen && v.Microphone && !model.Demo, v.MicrophoneDevice, why =>
    {
        if (model.Closed) return;
        model.Say(why);
        Engine.MeetingCaptions(false);
    });

    /// Takes an element out of the tree it was in, so a pane built again can hold it.
    private static T Free<T>(T e) where T : FrameworkElement
    {
        switch (e.Parent)
        {
            case Panel p: p.Children.Remove(e); break;
            case Border b: b.Child = null; break;
            case ContentControl c: c.Content = null; break;
        }
        return e;
    }

    private MenuFlyout Tracked(MenuFlyout menu)
    {
        menu.Opened += (_, _) => menusOpen++;
        menu.Closed += (_, _) =>
        {
            menusOpen = Math.Max(0, menusOpen - 1);
            if (menusOpen == 0 && view != null && shown == "live") UpdateLive(view);
        };
        return menu;
    }

    // The camera follows the call: the preview before going in while the window shows, the own
    // video in it.

    private void FollowCamera(MeetingView v)
    {
        var sending = v.Phase is MeetingPhase.Live or MeetingPhase.Connecting or MeetingPhase.Reconnecting;
        var wanted = v.Phase switch
        {
            MeetingPhase.Prejoin or MeetingPhase.Joining or MeetingPhase.Asking or MeetingPhase.Waiting => cameraChoice && AppWindow.IsVisible,
            _ => sending && v.Camera,
        };
        var engine = Engine;
        camera.Push = wanted && sending ? (w, h, stride, bgra) =>
        {
            if (model.Closed) return;
            try
            {
                engine.MeetingPushCamera(w, h, stride, bgra);
            }
            catch (ObjectDisposedException)
            {
            }
        } : null;
        SetCamera(wanted);
    }

    private async void SetCamera(bool on)
    {
        if (on == cameraWanted) return;
        cameraWanted = on;
        var turn = ++cameraTurn;
        if (!on)
        {
            cameraLive = false;
            await camera.Stop();
            RefreshPreview();
            return;
        }
        var started = await camera.Start(Store.Get("camera"));
        // A later turn is queued behind this start in the camera and stops or replaces it.
        if (turn != cameraTurn) return;
        cameraLive = started;
        cameraProblem = !started;
        if (!started)
        {
            Say(L("The camera cannot be turned on. Allow it in Windows Settings under Privacy & security > Camera."));
            cameraWanted = false;
            if (IsIn && !model.Closed) Engine.MeetingCamera(false);
            else cameraChoice = false;
        }
        RefreshPreview();
        if (view != null) UpdatePrejoinButtons();
    }

    private void RestartCamera()
    {
        if (!cameraWanted) return;
        cameraWanted = false;
        if (view != null) FollowCamera(view);
    }

    /// A device kept from an earlier call, if it is still there; otherwise the system's.
    private static string? Known(string? id, IEnumerable<string> ids) => id != null && ids.Contains(id) ? id : null;

    /// The call's device Windows uses for calls now, from its id there, which holds the audio
    /// endpoint's id the call lists: the call switches to it when the person goes back to "As
    /// set in the system" in the call, since it cannot follow the system by itself once switched.
    private static string? SystemDevice(string windows, (string Id, string Name)[] devices) =>
        devices.FirstOrDefault(d => d.Id.Length > 0 && windows.Contains(d.Id, StringComparison.OrdinalIgnoreCase)).Id;

    private static string? MicrophoneInput(string? choice, (string Id, string Name)[] devices)
    {
        if (choice is not (null or "default")) return choice;
        try
        {
            return SystemDevice(MediaDevice.GetDefaultAudioCaptureId(AudioDeviceRole.Communications), devices);
        }
        catch (Exception)
        {
            // A missing audio endpoint must not prevent joining a call.
            return null;
        }
    }

    // Before going in

    private VideoSurface? previewVideo;
    private readonly StackPanel previewOff = new() { Spacing = 10, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
    private readonly TextBlock previewText = new() { Foreground = Dim, HorizontalAlignment = HorizontalAlignment.Center };
    private RoundButton? prejoinMic, prejoinCam;

    private UIElement Prejoin(MeetingView v)
    {
        var grid = new Grid { ColumnSpacing = 36, Padding = new Thickness(40), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star), MaxWidth = 600 });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(340) });

        var preview = new Grid { CornerRadius = new CornerRadius(16), Background = new SolidColorBrush(TileColor) };
        previewVideo = new VideoSurface(model, camera) { Mirrored = true };
        preview.Children.Add(previewVideo);
        previewOff.Children.Clear();
        previewOff.Children.Add(new FontIcon { Glyph = "\uE714", FontSize = 34, Foreground = White, HorizontalAlignment = HorizontalAlignment.Center });
        previewOff.Children.Add(previewText);
        preview.Children.Add(previewOff);
        var switches = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(0, 0, 0, 14) };
        prejoinMic = new RoundButton("\uE720");
        prejoinCam = new RoundButton("\uE714");
        prejoinMic.Click += (_, _) =>
        {
            microphoneChoice = !microphoneChoice;
            UpdatePrejoinButtons();
        };
        prejoinCam.Click += (_, _) =>
        {
            cameraChoice = !cameraChoice;
            cameraProblem = false;
            UpdatePrejoinButtons();
            if (view != null) FollowCamera(view);
        };
        switches.Children.Add(prejoinMic);
        switches.Children.Add(prejoinCam);
        var box = new Grid();
        box.Children.Add(new Viewbox { Stretch = Stretch.Uniform, Child = new Border { Width = 560, Height = 315, Child = preview } });
        box.Children.Add(switches);
        grid.Children.Add(box);
        UpdatePrejoinButtons();
        RefreshPreview();

        var side = new StackPanel { Spacing = 14, VerticalAlignment = VerticalAlignment.Center };
        side.Children.Add(new TextBlock { Text = v.Title, FontSize = 26, FontWeight = FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap, MaxLines = 2, Foreground = White });
        side.Children.Add(new TextBlock
        {
            Text = v.People.Length == 0 ? model.WorkspaceName(v.Workspace) : L("In the call: %@", Texts.Names(v.People.Select(p => p.Name))),
            Foreground = Dim,
            TextWrapping = TextWrapping.Wrap,
            MaxLines = 2,
        });
        var microphones = Choice(L("Microphone"));
        var speakers = Choice(L("Speaker"));
        var cameraBox = Choice(L("Camera"));
        side.Children.Add(microphones);
        side.Children.Add(speakers);
        side.Children.Add(cameraBox);
        side.Children.Add(BackdropBox());
        if (Texts.CaptureLabel(v) is string capture) side.Children.Add(new TextBlock { Text = capture, Foreground = captureText.Foreground, FontWeight = FontWeights.SemiBold });
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10, Margin = new Thickness(0, 6, 0, 0) };
        var join = Ui.Filled(L("Join now"), Ui.Action, Join);
        join.MinWidth = 140;
        join.Height = 36;
        var cancel = new Button { Content = L("Cancel"), Height = 36 };
        cancel.Click += (_, _) => Engine.LeaveMeeting();
        buttons.Children.Add(join);
        buttons.Children.Add(cancel);
        side.Children.Add(buttons);
        Grid.SetColumn(side, 1);
        grid.Children.Add(side);
        join.Loaded += (_, _) => join.Focus(FocusState.Programmatic);
        _ = Fill();
        return grid;

        async Task Fill()
        {
            var devices = model.Closed ? new MeetingDevices([], []) : Engine.MeetingDevices();
            cameras = await Camera.Devices();
            Devices(microphones, devices.Microphones.Select(d => (d.Id, d.Name)).ToArray(), "microphone", null);
            Devices(speakers, devices.Speakers.Select(d => (d.Id, d.Name)).ToArray(), "speaker", null);
            Devices(cameraBox, cameras, "camera", RestartCamera);
        }
    }

    /// What shows behind the person, by its name; the last one picks a picture of their own.
    private static (string Id, string Name)[] Backdrops =>
    [
        ("", L("No effect")), (Backdrop.Slight, L("Slight blur")), (Backdrop.Strong, L("Blur")),
        .. Backdrop.Pictures, (Backdrop.Own, L("Your own picture …")),
    ];

    private async Task ChooseBackdrop(string id)
    {
        if (id == Backdrop.Own) await Backdrop.Pick(WinRT.Interop.WindowNative.GetWindowHandle(this));
        else Backdrop.Choose(id);
    }

    private ComboBox BackdropBox()
    {
        var box = Choice(L("Background"));
        var all = Backdrops;
        foreach (var b in all) box.Items.Add(b.Name);
        var setting = false;
        Mark();
        box.SelectionChanged += async (_, _) =>
        {
            if (setting || box.SelectedIndex < 0) return;
            await ChooseBackdrop(all[box.SelectedIndex].Id);
            Mark();
        };
        return box;

        void Mark()
        {
            setting = true;
            box.SelectedIndex = Array.FindIndex(all, b => b.Id == Backdrop.Choice);
            setting = false;
        }
    }

    private static ComboBox Choice(string header) => new() { Header = header, HorizontalAlignment = HorizontalAlignment.Stretch };

    /// The devices to pick from, "As set in the system" first; what the person picks stays for
    /// the next call.
    private static void Devices(ComboBox box, (string Id, string Name)[] devices, string kept, Action? changed)
    {
        box.Items.Clear();
        box.Items.Add(L("As set in the system"));
        foreach (var d in devices) box.Items.Add(d.Name);
        var chosen = Store.Get(kept);
        box.SelectedIndex = Array.FindIndex(devices, d => d.Id == chosen) + 1;
        box.SelectionChanged += (_, _) =>
        {
            Store.Set(kept, box.SelectedIndex <= 0 ? null : devices[box.SelectedIndex - 1].Id);
            changed?.Invoke();
        };
    }

    private void UpdatePrejoinButtons()
    {
        prejoinMic?.Set(microphoneChoice, microphoneChoice ? L("Mute") : L("Unmute"));
        prejoinCam?.Set(cameraChoice, cameraChoice ? L("Turn camera off") : L("Turn camera on"));
    }

    private void RefreshPreview()
    {
        if (previewVideo == null) return;
        var live = cameraChoice && cameraLive;
        previewVideo.Source = live ? new VideoSource.Own() : null;
        previewOff.Visibility = live ? Visibility.Collapsed : Visibility.Visible;
        previewText.Text = cameraChoice ? "" : L("Your camera is off");
    }

    private async void Join()
    {
        if (model.Closed) return;
        var devices = Engine.MeetingDevices();
        if (cameras.Length == 0) cameras = await Camera.Devices();
        // Resolve the system choice once for both the call and the caption stream.
        var microphones = devices.Microphones.Select(d => (d.Id, d.Name)).ToArray();
        var input = Known(Store.Get("microphone"), microphones.Select(d => d.Id));
        model.EnterCall(
            microphoneChoice,
            cameraChoice && !cameraProblem,
            MicrophoneInput(input, microphones),
            Known(Store.Get("speaker"), devices.Speakers.Select(d => d.Id)));
    }

    // Waiting, turned away, ended

    private readonly StackPanel waiting = new() { Spacing = 18, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center, MaxWidth = 460, Padding = new Thickness(24) };

    private UIElement Waiting() => Free(waiting);

    private void UpdateWaiting(MeetingView v)
    {
        waiting.Children.Clear();
        var over = v.Phase is MeetingPhase.Declined or MeetingPhase.Ended;
        if (over) waiting.Children.Add(new FontIcon { Glyph = v.Phase == MeetingPhase.Ended ? "\uE73E" : "\uE7BA", FontSize = 48, Foreground = Dim, HorizontalAlignment = HorizontalAlignment.Center });
        else waiting.Children.Add(new ProgressRing { IsActive = true, Width = 40, Height = 40, HorizontalAlignment = HorizontalAlignment.Center });
        waiting.Children.Add(new TextBlock { Text = Texts.CallState(v), Foreground = Dim, TextWrapping = TextWrapping.WrapWholeWords, TextAlignment = TextAlignment.Center, HorizontalAlignment = HorizontalAlignment.Center });
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10, HorizontalAlignment = HorizontalAlignment.Center };
        if (v.Phase == MeetingPhase.Declined)
        {
            var again = new Button { Content = L("Ask again"), Style = (Style)Application.Current.Resources["AccentButtonStyle"] };
            again.Click += (_, _) => Engine.AskMeetingAgain();
            buttons.Children.Add(again);
        }
        var close = new Button { Content = over ? L("Close") : L("Cancel") };
        close.Click += (_, _) => Engine.LeaveMeeting();
        buttons.Children.Add(close);
        waiting.Children.Add(buttons);
    }

    // In the call

    private readonly Grid stage = new() { Margin = new Thickness(8, 8, 8, 0) };
    private readonly StackPanel banner = new() { HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 8, 0, 0) };
    private readonly StackPanel reactions = new() { Spacing = 6, HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(20, 0, 0, 16), IsHitTestVisible = false };
    private readonly Border side = new() { Width = 320, Background = new SolidColorBrush(PanelColor), CornerRadius = new CornerRadius(8), Margin = new Thickness(0, 8, 8, 8) };
    private readonly Dictionary<string, Tile> tiles = [];
    private VideoSurface? screenVideo;
    private bool speakerView;
    private readonly StackPanel captionLines = new() { Spacing = 4 };
    private readonly Border captionBox;
    private string arrangement = "";
    private string reactionsShown = "";
    private ControlButton micButton = null!, camButton = null!, shareButton = null!, handButton = null!, moreButton = null!;

    private UIElement Live()
    {
        var grid = new Grid();
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var main = new Grid();
        main.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        main.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        main.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        main.Children.Add(Free(banner));
        var middle = new Grid();
        middle.Children.Add(Free(stage));
        middle.Children.Add(Free(reactions));
        middle.Children.Add(Free(captionBox));
        Grid.SetRow(middle, 1);
        main.Children.Add(middle);
        var bar = ControlBar();
        Grid.SetRow(bar, 2);
        main.Children.Add(bar);
        grid.Children.Add(main);
        Grid.SetColumn(side, 1);
        grid.Children.Add(Free(side));
        return grid;
    }

    private FrameworkElement ControlBar()
    {
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 4 };
        micButton = new ControlButton("\uE720", L("Microphone"));
        micButton.Click += (_, _) =>
        {
            if (view != null) Engine.MeetingMicrophone(!view.Microphone);
        };
        camButton = new ControlButton("\uE714", L("Camera"));
        camButton.Click += (_, _) =>
        {
            if (view != null) Engine.MeetingCamera(!view.Camera);
        };
        shareButton = new ControlButton("\uE7F4", L("Share screen"));
        shareButton.Click += (_, _) => _ = ToggleScreen();
        handButton = new ControlButton("", L("Raise hand"), "✋");
        handButton.Click += (_, _) =>
        {
            if (view != null) Engine.MeetingHand(!view.Hand);
        };
        var react = new ControlButton("\uE76E", L("React"));
        var emoji = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 2 };
        var reactFlyout = new Flyout { Content = emoji, Placement = FlyoutPlacementMode.Top };
        foreach (var e in OpenmeetEngineMethods.MeetingReactions())
        {
            var b = new Button { Content = new TextBlock { Text = e, FontSize = 22 }, Width = 44, Height = 44, Padding = new Thickness(0), Background = Ui.Clear, BorderThickness = new Thickness(0) };
            AutomationProperties.SetName(b, e);
            b.Click += (_, _) =>
            {
                Engine.MeetingReact(e);
                reactFlyout.Hide();
            };
            emoji.Children.Add(b);
        }
        react.Flyout = reactFlyout;
        var devices = new ControlButton("\uE772", L("Devices"));
        devices.Click += (_, _) => DeviceMenu().ShowAt(devices, new FlyoutShowOptions { Placement = FlyoutPlacementMode.Top });
        moreButton = new ControlButton("\uE712", L("More"));
        moreButton.Click += (_, _) =>
        {
            if (view != null) Tracked(MoreMenu(view)).ShowAt(moreButton, new FlyoutShowOptions { Placement = FlyoutPlacementMode.Top });
        };
        foreach (var b in new[] { micButton, camButton, shareButton, handButton, react, devices, moreButton }) row.Children.Add(b);
        row.Children.Add(new Microsoft.UI.Xaml.Shapes.Rectangle { Width = 1, Height = 40, Fill = new SolidColorBrush(Color.FromArgb(50, 255, 255, 255)), Margin = new Thickness(8, 0, 8, 0), VerticalAlignment = VerticalAlignment.Center });
        var leaveFace = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        leaveFace.Children.Add(new FontIcon { Glyph = "\uE778", FontSize = 14 });
        leaveFace.Children.Add(new TextBlock { Text = L("Leave"), FontWeight = FontWeights.SemiBold });
        var leave = Ui.Filled(leaveFace, Ui.Red, () => Engine.LeaveMeeting());
        leave.Height = 40;
        leave.Padding = new Thickness(16, 0, 16, 0);
        leave.CornerRadius = new CornerRadius(6);
        AutomationProperties.SetName(leave, L("Leave"));
        row.Children.Add(leave);
        return new Border
        {
            Background = new SolidColorBrush(PanelColor),
            CornerRadius = new CornerRadius(8),
            Padding = new Thickness(8),
            HorizontalAlignment = HorizontalAlignment.Center,
            Margin = new Thickness(0, 12, 0, 16),
            Child = row,
        };
    }

    /// The microphone, speaker and camera of the call; what the person picks stays for the next.
    private MenuFlyout DeviceMenu()
    {
        var menu = new MenuFlyout();
        var devices = model.Closed ? new MeetingDevices([], []) : Engine.MeetingDevices();
        void Section(string title, (string Id, string Name)[] list, string kept, Action<string?> use)
        {
            var sub = new MenuFlyoutSubItem { Text = title };
            var chosen = Known(Store.Get(kept), list.Select(d => d.Id));
            var system = new RadioMenuFlyoutItem { Text = L("As set in the system"), GroupName = kept, IsChecked = chosen == null };
            system.Click += (_, _) =>
            {
                Store.Set(kept, null);
                use(null);
            };
            sub.Items.Add(system);
            foreach (var d in list)
            {
                var item = new RadioMenuFlyoutItem { Text = d.Name, GroupName = kept, IsChecked = d.Id == chosen };
                item.Click += (_, _) =>
                {
                    Store.Set(kept, d.Id);
                    use(d.Id);
                };
                sub.Items.Add(item);
            }
            menu.Items.Add(sub);
        }
        var microphones = devices.Microphones.Select(d => (d.Id, d.Name)).ToArray();
        var speakers = devices.Speakers.Select(d => (d.Id, d.Name)).ToArray();
        Section(L("Microphone"), microphones, "microphone", id =>
        {
            if (MicrophoneInput(id, microphones) is string use && !model.Closed) Engine.MeetingUseMicrophone(use);
        });
        Section(L("Speaker"), speakers, "speaker", id =>
        {
            if ((id ?? SystemDevice(MediaDevice.GetDefaultAudioRenderId(AudioDeviceRole.Communications), speakers)) is string use && !model.Closed) Engine.MeetingUseSpeaker(use);
        });
        Section(L("Camera"), cameras, "camera", _ => RestartCamera());
        var behind = new MenuFlyoutSubItem { Text = L("Background") };
        foreach (var (id, name) in Backdrops)
        {
            var item = new RadioMenuFlyoutItem { Text = name, GroupName = "backdrop", IsChecked = id == Backdrop.Choice };
            item.Click += (_, _) => _ = ChooseBackdrop(id);
            behind.Items.Add(item);
        }
        menu.Items.Add(new MenuFlyoutSeparator());
        menu.Items.Add(behind);
        _ = Refresh();
        return menu;

        async Task Refresh() => cameras = await Camera.Devices();
    }

    /// The captions, how the call is laid out and the small window; for moderators also the
    /// recording and ending the call for everyone.
    private MenuFlyout MoreMenu(MeetingView v)
    {
        var menu = new MenuFlyout();
        menu.Items.Add(Ui.Item(v.Captions ? L("Turn off captions") : L("Turn on captions"), () => Engine.MeetingCaptions(!v.Captions), "\uE7F0"));
        var spoken = new MenuFlyoutSubItem { Text = L("Spoken language"), Icon = Ui.Icon("\uE774") };
        var languages = Captions.Languages();
        var chosen = Known(Captions.Language, languages.Select(l => l.Id)) ?? "";
        foreach (var (id, name) in languages.Prepend(("", L("As set in the system"))))
        {
            var item = new RadioMenuFlyoutItem { Text = name, GroupName = "language", IsChecked = id == chosen };
            item.Click += (_, _) =>
            {
                Captions.Language = id;
                if (view != null) FollowCaptions(view);
            };
            spoken.Items.Add(item);
        }
        menu.Items.Add(spoken);
        menu.Items.Add(new MenuFlyoutSeparator());
        var layout = new MenuFlyoutSubItem { Text = L("Layout"), Icon = Ui.Icon("\uF0E2") };
        foreach (var (speaker, name) in new[] { (false, L("Tiles")), (true, L("Speaker view")) })
        {
            var item = new RadioMenuFlyoutItem { Text = name, GroupName = "layout", IsChecked = speakerView == speaker };
            item.Click += (_, _) =>
            {
                speakerView = speaker;
                if (view != null && shown == "live") UpdateLive(view);
            };
            layout.Items.Add(item);
        }
        menu.Items.Add(layout);
        // The small window comes by itself once this one is out of sight.
        menu.Items.Add(Ui.Item(L("Picture-in-picture"), Hide, "\uE73F"));
        if (!v.Moderator) return menu;
        menu.Items.Add(new MenuFlyoutSeparator());
        if (v.Recording != Recording.Off)
        {
            var on = v.Recording == Recording.On;
            menu.Items.Add(Ui.Item(on ? L("Stop recording") : L("Start recording"), () => _ = Record(!on), "\uE7C8"));
        }
        menu.Items.Add(Ui.Item(L("End for everyone"), () => _ = End(), "\uE778"));
        return menu;
    }

    /// Asks before a recording starts; stopping one needs no question.
    private async Task Record(bool on)
    {
        if (on && !await dialogs.Confirm(L("Record the meeting?"), L("Everyone in it sees that it is being recorded."), L("Start recording"))) return;
        if (!model.Closed) Engine.MeetingRecord(on);
    }

    private async Task End()
    {
        if (await dialogs.Confirm(L("End the meeting for everyone?"), L("Everyone in it is disconnected."), L("End for everyone")) && !model.Closed) Engine.MeetingEndForAll();
    }

    private async Task Remove(MeetingPersonView p)
    {
        if (await dialogs.Confirm(L("Remove %@ from the meeting?", p.Name), null, L("Remove")) && !model.Closed) Engine.MeetingRemove(p.Identity);
    }

    private async Task ToggleScreen()
    {
        if (view == null || model.Closed) return;
        if (view.Screen)
        {
            Engine.MeetingStopScreen();
            return;
        }
        var screens = Engine.MeetingScreenSources(false);
        var windows = Engine.MeetingScreenSources(true);
        var choices = new List<(bool Window, ScreenSourceView Source)>();
        var list = new ListView { SelectionMode = ListViewSelectionMode.Single, MaxHeight = 420, MinWidth = 360 };
        foreach (var s in screens)
        {
            list.Items.Add(new TextBlock { Text = s.Title.Length > 0 ? s.Title : L("Screen %@", N(choices.Count + 1)) });
            choices.Add((false, s));
        }
        foreach (var w in windows.Where(w => w.Title.Length > 0))
        {
            list.Items.Add(new TextBlock { Text = w.Title, TextTrimming = TextTrimming.CharacterEllipsis });
            choices.Add((true, w));
        }
        if (choices.Count == 0)
        {
            Engine.MeetingShareScreen(false, null);
            return;
        }
        list.SelectedIndex = 0;
        var dialog = new ContentDialog
        {
            Title = L("What do you want to share?"),
            Content = list,
            PrimaryButtonText = L("Share"),
            CloseButtonText = L("Cancel"),
            DefaultButton = ContentDialogButton.Primary,
        };
        if (await dialogs.Show(dialog) != ContentDialogResult.Primary || list.SelectedIndex < 0 || model.Closed) return;
        var (window, source) = choices[list.SelectedIndex];
        Engine.MeetingShareScreen(window, source.Id);
    }

    private void UpdateLive(MeetingView v)
    {
        banner.Children.Clear();
        if (v.Phase == MeetingPhase.Reconnecting)
        {
            banner.Children.Add(new Border
            {
                Background = new SolidColorBrush(Color.FromArgb(220, 0xF5, 0x9E, 0x0B)),
                CornerRadius = new CornerRadius(14),
                Padding = new Thickness(14, 6, 14, 6),
                Child = new TextBlock { Text = Texts.CallState(v), Foreground = White },
            });
        }
        UpdateStage(v);
        UpdateCaptions(v);
        UpdateBar(v);
        UpdatePanel(v);
        UpdateReactions(v);
    }

    private void UpdateBar(MeetingView v)
    {
        micButton.Set(v.Microphone ? ControlButton.State.On : ControlButton.State.Off, v.Microphone ? L("Mute") : L("Unmute"));
        camButton.Set(v.Camera ? ControlButton.State.On : ControlButton.State.Off, v.Camera ? L("Turn camera off") : L("Turn camera on"));
        shareButton.Set(v.Screen ? ControlButton.State.Active : ControlButton.State.On, v.Screen ? L("Stop sharing") : L("Share screen"));
        shareButton.Visibility = model.CallsHere ? Visibility.Visible : Visibility.Collapsed;
        handButton.Set(v.Hand ? ControlButton.State.Raised : ControlButton.State.On, v.Hand ? L("Lower hand") : L("Raise hand"), updateLabel: true);
    }

    /// Whom to show when only one fits: who spoke last, else someone other than the person.
    public static MeetingPersonView? Featured(MeetingView v) =>
        v.People.FirstOrDefault(p => p.Identity == v.Speaker) ?? v.People.FirstOrDefault(p => !p.Own) ?? v.People.FirstOrDefault();

    /// What was said last, over the foot of the stage and above the strip of people where it has one.
    private void UpdateCaptions(MeetingView v)
    {
        captionLines.Children.Clear();
        foreach (var line in v.Lines.TakeLast(3))
        {
            var text = new TextBlock { FontSize = 17, Foreground = White, TextWrapping = TextWrapping.Wrap, Opacity = line.FinalText ? 1 : 0.85 };
            text.Inlines.Add(new Microsoft.UI.Xaml.Documents.Run { Text = line.Name + "  ", FontWeight = FontWeights.SemiBold });
            text.Inlines.Add(new Microsoft.UI.Xaml.Documents.Run { Text = line.Text });
            captionLines.Children.Add(text);
        }
        captionBox.Visibility = v.Lines.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
        captionBox.Margin = new Thickness(16, 0, 16, stage.RowDefinitions.Count > 0 ? 136 : 16);
    }

    private void UpdateStage(MeetingView v)
    {
        var people = v.People;
        foreach (var gone in tiles.Keys.Where(k => people.All(p => p.Identity != k)).ToList())
        {
            if (menusOpen > 0) break;
            tiles[gone].Release();
            tiles.Remove(gone);
        }
        foreach (var p in people)
        {
            if (!tiles.TryGetValue(p.Identity, out var tile)) tiles[p.Identity] = tile = new Tile(model, camera, Tracked, Moderation);
            tile.Update(p, v.Moderator, p.Identity == v.Speaker && people.Length > 1 || p.Speaking);
        }
        var sharer = v.Stage is string staged ? people.FirstOrDefault(p => p.Screen == staged) : null;
        var large = sharer == null && speakerView && people.Length > 1 ? Featured(v) : null;
        var key = $"{sharer?.Screen}|{large?.Identity}|{string.Join(",", people.Select(p => p.Identity))}";
        if (key == arrangement || menusOpen > 0) return;
        arrangement = key;
        foreach (var t in tiles.Values) Free(t);
        if (screenVideo != null) Free(screenVideo);
        stage.Children.Clear();
        stage.RowDefinitions.Clear();
        if (sharer == null && screenVideo != null) screenVideo.Source = null;
        if (sharer == null && large == null)
        {
            var grid = new TileGrid();
            foreach (var p in people)
            {
                var t = tiles[p.Identity];
                t.Width = double.NaN;
                t.Height = double.NaN;
                grid.Children.Add(t);
            }
            stage.Children.Add(grid);
            return;
        }
        stage.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        stage.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        if (sharer?.Screen is string screen)
        {
            screenVideo ??= new VideoSurface(model, camera) { Fit = true };
            screenVideo.Source = new VideoSource.Remote(screen);
            var host = new Grid { Background = new SolidColorBrush(Colors.Black), CornerRadius = new CornerRadius(8) };
            host.Children.Add(screenVideo);
            host.Children.Add(Tile.Chip(sharer.Own ? L("You are sharing your screen") : L("%@ is sharing the screen", sharer.Name), false));
            stage.Children.Add(host);
        }
        else if (large != null)
        {
            var t = tiles[large.Identity];
            t.Width = double.NaN;
            t.Height = double.NaN;
            stage.Children.Add(t);
        }
        var strip = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Margin = new Thickness(0, 8, 0, 0) };
        foreach (var p in people.Where(p => p.Identity != large?.Identity))
        {
            var t = tiles[p.Identity];
            t.Width = 200;
            t.Height = 112;
            strip.Children.Add(t);
        }
        var scroller = new ScrollViewer { Content = strip, HorizontalScrollBarVisibility = ScrollBarVisibility.Auto, VerticalScrollBarVisibility = ScrollBarVisibility.Disabled, HorizontalScrollMode = ScrollMode.Enabled, VerticalScrollMode = ScrollMode.Disabled };
        Grid.SetRow(scroller, 1);
        stage.Children.Add(scroller);
    }

    private void UpdateReactions(MeetingView v)
    {
        var signature = string.Join(",", v.Reactions.Select(r => r.Id));
        if (signature == reactionsShown) return;
        reactionsShown = signature;
        reactions.Children.Clear();
        foreach (var r in v.Reactions)
        {
            var line = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
            line.Children.Add(new TextBlock { Text = r.Emoji, FontSize = 28 });
            line.Children.Add(new TextBlock { Text = r.Name, FontSize = 12, Foreground = Dim, VerticalAlignment = VerticalAlignment.Center });
            reactions.Children.Add(line);
        }
    }

    // The panel at the side

    private readonly StackPanel chatLines = new() { Spacing = 12, Padding = new Thickness(14, 4, 14, 12) };
    private readonly ScrollViewer chatScroll = new();
    private readonly TextBox chatBox = new() { PlaceholderText = L("Message"), MaxLength = 2000, TextWrapping = TextWrapping.Wrap, AcceptsReturn = false };
    private Grid? chatInput;
    /// The newest message drawn, by its id: the engine keeps the newest messages only, so their
    /// count stops growing once it drops the oldest.
    private string? chatLast;
    private bool chatDrawn;
    private readonly StackPanel peopleList = new() { Spacing = 2, Padding = new Thickness(14, 0, 14, 14) };
    private ScrollViewer? peopleScroll;
    private string peopleSignature = "";
    private string? panelShown;

    private void Toggle(string which)
    {
        if (!IsIn || model.Closed) return;
        panel = panel == which ? null : which;
        Engine.MeetingChatOpen(panel == "chat");
        if (view != null) Show(view);
    }

    private void UpdatePanel(MeetingView v)
    {
        side.Visibility = panel == null ? Visibility.Collapsed : Visibility.Visible;
        if (panel != panelShown)
        {
            panelShown = panel;
            var grid = new Grid();
            grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            side.Child = grid;
            if (panel == "chat") BuildChat(grid);
            if (panel == "people") BuildPeople(grid);
            chatDrawn = false;
            peopleSignature = "";
        }
        if (panel == "chat") UpdateChat(v);
        if (panel == "people") UpdatePeople(v);
    }

    private Grid Header(string title, string which)
    {
        var header = new Grid { Padding = new Thickness(14, 10, 6, 6) };
        header.Children.Add(new TextBlock { Text = title, FontSize = 15, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center, Foreground = White });
        var close = Ui.IconButton("\uE711", L("Close"), () => Toggle(which), 12);
        close.HorizontalAlignment = HorizontalAlignment.Right;
        header.Children.Add(close);
        return header;
    }

    private void BuildChat(Grid grid)
    {
        grid.Children.Add(Header(L("Chat"), "chat"));
        if (chatScroll.Content == null) chatScroll.Content = chatLines;
        Grid.SetRow(chatScroll, 1);
        grid.Children.Add(Free(chatScroll));
        if (chatInput == null)
        {
            chatInput = new Grid { Padding = new Thickness(12), ColumnSpacing = 8 };
            chatInput.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            chatInput.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            chatInput.Children.Add(chatBox);
            var send = Ui.IconButton("\uE724", L("Send"), SendChat, 14);
            Grid.SetColumn(send, 1);
            chatInput.Children.Add(send);
            chatBox.KeyDown += (_, e) =>
            {
                if (e.Key != VirtualKey.Enter) return;
                e.Handled = true;
                SendChat();
            };
        }
        Grid.SetRow(chatInput, 2);
        grid.Children.Add(Free(chatInput));
        chatBox.Loaded += FocusChat;
    }

    private void FocusChat(object sender, RoutedEventArgs e)
    {
        chatBox.Loaded -= FocusChat;
        chatBox.Focus(FocusState.Programmatic);
    }

    private void SendChat()
    {
        var text = chatBox.Text.Trim();
        if (text.Length == 0 || model.Closed) return;
        Engine.MeetingChat(text);
        chatBox.Text = "";
    }

    /// New messages at the end: others' in grey, the person's own in blue, each with who and when.
    private void UpdateChat(MeetingView v)
    {
        var from = chatLast == null ? -1 : Array.FindIndex(v.Chat, l => l.Id == chatLast);
        if (!chatDrawn || chatLast != null && from < 0)
        {
            chatDrawn = true;
            chatLines.Children.Clear();
            chatLast = null;
            from = -1;
        }
        if (v.Chat.Length == 0)
        {
            if (chatLines.Children.Count == 0)
            {
                var none = new StackPanel { Spacing = 8, Margin = new Thickness(0, 60, 0, 0), Tag = "empty" };
                none.Children.Add(new FontIcon { Glyph = "\uE8BD", FontSize = 28, Foreground = Dim, HorizontalAlignment = HorizontalAlignment.Center });
                none.Children.Add(new TextBlock { Text = L("No messages yet"), Foreground = Dim, HorizontalAlignment = HorizontalAlignment.Center });
                chatLines.Children.Add(none);
            }
            return;
        }
        if (from == v.Chat.Length - 1) return;
        if (chatLast == null) chatLines.Children.Clear();
        foreach (var line in v.Chat.Skip(from + 1))
        {
            var block = new StackPanel { Spacing = 3, HorizontalAlignment = line.Own ? HorizontalAlignment.Right : HorizontalAlignment.Left };
            block.Children.Add(new TextBlock
            {
                Text = L("%1$@ · %2$@", line.Own ? L("You") : line.Name, line.Time),
                FontSize = 11,
                Foreground = Dim,
                HorizontalAlignment = block.HorizontalAlignment,
            });
            block.Children.Add(new Border
            {
                Background = new SolidColorBrush(line.Own ? Mine : Theirs),
                CornerRadius = new CornerRadius(8),
                Padding = new Thickness(10, 7, 10, 7),
                MaxWidth = 250,
                HorizontalAlignment = block.HorizontalAlignment,
                Child = new TextBlock { Text = line.Text, TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true, Foreground = White },
            });
            chatLines.Children.Add(block);
        }
        chatLast = v.Chat[^1].Id;
        while (chatLines.Children.Count > v.Chat.Length) chatLines.Children.RemoveAt(0);
        DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, () => chatScroll.ChangeView(null, chatScroll.ScrollableHeight, null));
    }

    private void BuildPeople(Grid grid)
    {
        grid.Children.Add(Header(L("People"), "people"));
        peopleScroll ??= new ScrollViewer { Content = peopleList };
        Grid.SetRow(peopleScroll, 1);
        grid.Children.Add(Free(peopleScroll));
    }

    /// Who waits in the lobby, who is in the call, and the links and numbers to invite with.
    private void UpdatePeople(MeetingView v)
    {
        var signature = string.Join("|", v.Lobby.Select(g => g.Id + g.Name)) + "#" + v.Moderator + v.GuestsAllowed + "#" + v.Link + v.GuestLink + "#" +
            string.Join("|", v.People.Select(p => $"{p.Identity}:{p.Name}:{p.Microphone}:{p.Hand}:{p.Moderator}:{p.Speaking}:{p.Kind}"));
        if (signature == peopleSignature || menusOpen > 0) return;
        peopleSignature = signature;
        peopleList.Children.Clear();
        void Section(string title) => peopleList.Children.Add(new TextBlock { Text = title, FontSize = 12, FontWeight = FontWeights.SemiBold, Foreground = Dim, Margin = new Thickness(0, 12, 0, 4) });
        if (v.Lobby.Length > 0)
        {
            Section(L("Waiting to come in"));
            foreach (var g in v.Lobby)
            {
                var row = new Grid { ColumnSpacing = 6, Padding = new Thickness(0, 4, 0, 4) };
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                row.Children.Add(new TextBlock { Text = g.Name, VerticalAlignment = VerticalAlignment.Center, TextTrimming = TextTrimming.CharacterEllipsis, Foreground = White });
                if (v.Moderator)
                {
                    var deny = new Button { Content = L("Decline") };
                    deny.Click += (_, _) => Engine.MeetingAdmit(g.Id, false);
                    var admit = Ui.Filled(L("Let in"), Ui.Action, () => Engine.MeetingAdmit(g.Id, true));
                    Grid.SetColumn(deny, 1);
                    Grid.SetColumn(admit, 2);
                    row.Children.Add(deny);
                    row.Children.Add(admit);
                }
                peopleList.Children.Add(row);
            }
        }
        Section(L("In the call: %@", N(v.People.Length)));
        foreach (var p in v.People) peopleList.Children.Add(PersonRow(p, v.Moderator));
        Section(L("Invite"));
        if (v.Link is string link) peopleList.Children.Add(LinkButton("\uE8C8", L("Copy link"), () => Copied(link)));
        if (v.GuestLink is string guest) peopleList.Children.Add(LinkButton("\uE8FA", L("Copy guest link"), () => Copied(guest)));
        else if (v.Moderator && v.GuestsAllowed) peopleList.Children.Add(LinkButton("\uE8FA", L("Create a guest link"), () => Engine.MeetingInvite()));
        if (v.DialIn is DialInView dial)
        {
            var numbers = new StackPanel { Spacing = 4, Margin = new Thickness(0, 4, 0, 0) };
            RoomPane.Dial(numbers, dial, Dim);
            peopleList.Children.Add(numbers);
        }
    }

    private static HyperlinkButton LinkButton(string glyph, string text, Action click)
    {
        var face = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        face.Children.Add(new FontIcon { Glyph = glyph, FontSize = 13 });
        face.Children.Add(new TextBlock { Text = text });
        var b = new HyperlinkButton { Content = face, Padding = new Thickness(0, 4, 0, 4) };
        AutomationProperties.SetName(b, text);
        b.Click += (_, _) => click();
        return b;
    }

    private void Copied(string text)
    {
        Ui.Copy(text);
        Say(L("Copied"));
    }

    private UIElement PersonRow(MeetingPersonView p, bool moderator)
    {
        var row = new Grid { ColumnSpacing = 10, Padding = new Thickness(0, 5, 0, 5) };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.Children.Add(Ui.Badge(p.Initials, Ui.Rgb(p.Color), 32));
        var names = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        names.Children.Add(new TextBlock { Text = p.Own ? L("%@ (you)", p.Name) : p.Name, TextTrimming = TextTrimming.CharacterEllipsis, Foreground = White });
        if (Texts.Note(p) is string note) names.Children.Add(new TextBlock { Text = note, FontSize = 11, Foreground = Dim, TextTrimming = TextTrimming.CharacterEllipsis });
        Grid.SetColumn(names, 1);
        row.Children.Add(names);
        var marks = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, VerticalAlignment = VerticalAlignment.Center };
        if (p.Hand)
        {
            var hand = new TextBlock { Text = "✋", VerticalAlignment = VerticalAlignment.Center };
            AutomationProperties.SetName(hand, L("Hand raised"));
            marks.Children.Add(hand);
        }
        if (!p.Microphone) marks.Children.Add(Tile.MutedMark());
        if (moderator && !p.Own)
        {
            var more = Ui.IconButton("\uE712", L("More"), () => { }, 12);
            more.Flyout = Tracked(Menu(Moderation(p)));
            marks.Children.Add(more);
            row.ContextFlyout = Tracked(Menu(Moderation(p)));
        }
        Grid.SetColumn(marks, 2);
        row.Children.Add(marks);
        AutomationProperties.SetName(row, p.Name);
        return row;
    }

    /// What a moderator may do with someone else: lower their hand, mute them, or remove them
    /// from the call.
    private List<MenuFlyoutItemBase> Moderation(MeetingPersonView p)
    {
        var items = new List<MenuFlyoutItemBase>();
        if (p.Hand) items.Add(Ui.Item(L("Lower hand"), () => Engine.MeetingLowerHand(p.Identity), "\uE74B"));
        if (p.Microphone) items.Add(Ui.Item(L("Mute"), () => Engine.MeetingMute(p.Identity, "microphone"), "\uE720"));
        items.Add(Ui.Item(L("Remove"), () => _ = Remove(p), "\uE711"));
        return items;
    }

    private static MenuFlyout Menu(IEnumerable<MenuFlyoutItemBase> items)
    {
        var menu = new MenuFlyout();
        foreach (var item in items) menu.Items.Add(item);
        return menu;
    }
}

/// One person of the call: their camera, else their initials in a large circle; the name with a
/// muted mark at the foot, a raised hand at the top, a ring while they are the one speaking.
internal sealed partial class Tile : Grid
{
    private readonly VideoSurface video;
    private readonly Grid face = new() { HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
    private readonly Grid label = new() { HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Bottom };
    private readonly Border hand;
    private readonly Border ring = new() { BorderThickness = new Thickness(2), CornerRadius = new CornerRadius(8), IsHitTestVisible = false };
    private readonly MenuFlyout menu;
    private readonly Func<MeetingPersonView, List<MenuFlyoutItemBase>> actions;
    private MeetingPersonView? person;
    private string faceShown = "";

    public Tile(Model model, Camera camera, Func<MenuFlyout, MenuFlyout> track, Func<MeetingPersonView, List<MenuFlyoutItemBase>> actions)
    {
        this.actions = actions;
        menu = track(new MenuFlyout());
        CornerRadius = new CornerRadius(8);
        Background = new SolidColorBrush(CallWindow.TileColor);
        video = new VideoSurface(model, camera);
        var handLine = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 4 };
        handLine.Children.Add(new TextBlock { Text = "✋", FontSize = 12 });
        handLine.Children.Add(new TextBlock { Text = L("Hand raised"), FontSize = 12, FontWeight = FontWeights.SemiBold, Foreground = new SolidColorBrush(Colors.Black) });
        hand = new Border
        {
            Background = new SolidColorBrush(Ui.Yellow),
            CornerRadius = new CornerRadius(12),
            Padding = new Thickness(8, 3, 8, 4),
            HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Top,
            Margin = new Thickness(8),
            Child = handLine,
        };
        Children.Add(new Viewbox { Child = face, MaxWidth = 120, MaxHeight = 120, Margin = new Thickness(12) });
        Children.Add(video);
        Children.Add(label);
        Children.Add(hand);
        Children.Add(ring);
    }

    public void Update(MeetingPersonView p, bool moderator, bool speaking)
    {
        var before = person;
        person = p;
        video.Source = p.Camera is string key ? (p.Own ? new VideoSource.Own() : new VideoSource.Remote(key)) : null;
        video.Mirrored = p.Own;
        video.Visibility = p.Camera != null ? Visibility.Visible : Visibility.Collapsed;
        var shownFace = $"{p.Initials}|{p.Color}|{p.Kind}";
        if (shownFace != faceShown)
        {
            faceShown = shownFace;
            face.Children.Clear();
            var circle = new Grid { Width = 96, Height = 96 };
            circle.Children.Add(new Microsoft.UI.Xaml.Shapes.Ellipse { Fill = new SolidColorBrush(Ui.Rgb(p.Color)) });
            circle.Children.Add(p.Kind == ParticipantKind.Phone
                ? new FontIcon { Glyph = "\uE717", FontSize = 36, Foreground = CallWindow.White }
                : new TextBlock { Text = p.Initials, FontSize = 36, FontWeight = FontWeights.SemiBold, Foreground = CallWindow.White, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center });
            face.Children.Add(circle);
        }
        if (before == null || before.Name != p.Name || before.Microphone != p.Microphone || before.Own != p.Own || before.Quality != p.Quality)
        {
            label.Children.Clear();
            label.Children.Add(Chip(p.Own ? L("%@ (you)", p.Name) : p.Name, !p.Microphone));
        }
        hand.Visibility = p.Hand ? Visibility.Visible : Visibility.Collapsed;
        ring.BorderBrush = speaking ? new SolidColorBrush(CallWindow.Ring) : new SolidColorBrush(Colors.Transparent);
        ContextFlyout = moderator && !p.Own ? menu : null;
        if (ContextFlyout != null && !menu.IsOpen && (before?.Microphone != p.Microphone || before?.Hand != p.Hand || menu.Items.Count == 0))
        {
            menu.Items.Clear();
            foreach (var item in actions(p)) menu.Items.Add(item);
        }
        var state = !p.Microphone ? L("Muted") : speaking ? L("Speaking") : "";
        AutomationProperties.SetName(this, p.Hand ? L("%1$@ · %2$@", p.Name, L("Hand raised")) : state.Length > 0 ? L("%1$@ · %2$@", p.Name, state) : p.Name);
    }

    public void Release() => video.Source = null;

    /// A name on a translucent black chip, with the muted mark before it.
    public static Border Chip(string text, bool muted)
    {
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 5 };
        if (muted) row.Children.Add(MutedMark());
        row.Children.Add(new TextBlock { Text = text, FontSize = 12, FontWeight = FontWeights.SemiBold, TextTrimming = TextTrimming.CharacterEllipsis, MaxWidth = 220, Foreground = CallWindow.White });
        return new Border
        {
            Background = new SolidColorBrush(Color.FromArgb(150, 0, 0, 0)),
            CornerRadius = new CornerRadius(4),
            Padding = new Thickness(8, 3, 8, 4),
            HorizontalAlignment = HorizontalAlignment.Left,
            VerticalAlignment = VerticalAlignment.Bottom,
            Margin = new Thickness(8),
            Child = row,
        };
    }

    /// A small microphone, crossed out in red.
    public static Grid MutedMark()
    {
        var color = new SolidColorBrush(Color.FromArgb(255, 0xFF, 0x6B, 0x6B));
        var mark = new Grid { Width = 14, Height = 14, VerticalAlignment = VerticalAlignment.Center };
        mark.Children.Add(new FontIcon { Glyph = "\uE720", FontSize = 12, Foreground = color });
        mark.Children.Add(new Microsoft.UI.Xaml.Shapes.Line { X1 = 1, Y1 = 1, X2 = 13, Y2 = 13, Stroke = color, StrokeThickness = 1.5 });
        AutomationProperties.SetName(mark, L("Muted"));
        return mark;
    }
}

/// The tiles as large as they fit with everyone in, in the camera's shape, 8 pixels apart, in
/// the middle of the room they have.
internal sealed partial class TileGrid : Panel
{
    private const double Gap = 8;
    private const double Ratio = 16.0 / 9.0;

    private (int Columns, Windows.Foundation.Size Tile) Layout(Windows.Foundation.Size box)
    {
        var count = Math.Max(1, Children.Count);
        var best = (Columns: 1, Tile: new Windows.Foundation.Size(0, 0));
        for (var columns = 1; columns <= count; columns++)
        {
            var rows = (count + columns - 1) / columns;
            var width = Math.Min((box.Width - (columns - 1) * Gap) / columns, (box.Height - (rows - 1) * Gap) / rows * Ratio);
            if (width > best.Tile.Width) best = (columns, new Windows.Foundation.Size(Math.Max(0, width), Math.Max(0, width / Ratio)));
        }
        return best;
    }

    protected override Windows.Foundation.Size MeasureOverride(Windows.Foundation.Size availableSize)
    {
        var box = new Windows.Foundation.Size(
            double.IsInfinity(availableSize.Width) ? 960 : availableSize.Width,
            double.IsInfinity(availableSize.Height) ? 540 : availableSize.Height);
        var (_, tile) = Layout(box);
        foreach (var child in Children) child.Measure(tile);
        return box;
    }

    protected override Windows.Foundation.Size ArrangeOverride(Windows.Foundation.Size finalSize)
    {
        var (columns, tile) = Layout(finalSize);
        var count = Children.Count;
        var rows = (count + columns - 1) / Math.Max(1, columns);
        var top = (finalSize.Height - (rows * tile.Height + (rows - 1) * Gap)) / 2;
        for (var i = 0; i < count; i++)
        {
            var row = i / columns;
            var inRow = Math.Min(columns, count - row * columns);
            var left = (finalSize.Width - (inRow * tile.Width + (inRow - 1) * Gap)) / 2;
            var x = left + (i % columns) * (tile.Width + Gap);
            var y = top + row * (tile.Height + Gap);
            Children[i].Arrange(new Windows.Foundation.Rect(Math.Max(0, x), Math.Max(0, y), tile.Width, tile.Height));
        }
        return finalSize;
    }
}

/// A button of the call's control panel: an icon over its word. On is clear, off a filled grey
/// with the icon crossed out, active (sharing) blue, a raised hand yellow.
internal sealed partial class ControlButton : Button
{
    public enum State { On, Off, Active, Raised }

    private readonly Microsoft.UI.Xaml.Shapes.Line slash = new() { X1 = 2, Y1 = 2, X2 = 18, Y2 = 18, StrokeThickness = 1.6, Visibility = Visibility.Collapsed, IsHitTestVisible = false };
    private readonly FrameworkElement face;
    private readonly TextBlock word;

    public ControlButton(string glyph, string label, string? text = null)
    {
        MinWidth = 64;
        Height = 56;
        Padding = new Thickness(8, 4, 8, 4);
        CornerRadius = new CornerRadius(6);
        BorderThickness = new Thickness(0);
        face = text != null
            ? new TextBlock { Text = text, FontSize = 16, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center }
            : new FontIcon { Glyph = glyph, FontSize = 17 };
        var icon = new Grid { Width = 20, Height = 20, HorizontalAlignment = HorizontalAlignment.Center };
        icon.Children.Add(face);
        icon.Children.Add(slash);
        word = new TextBlock { Text = label, FontSize = 11, HorizontalAlignment = HorizontalAlignment.Center, TextTrimming = TextTrimming.CharacterEllipsis, MaxWidth = 90 };
        var stack = new StackPanel { Spacing = 4, VerticalAlignment = VerticalAlignment.Center };
        stack.Children.Add(icon);
        stack.Children.Add(word);
        Content = stack;
        Ui.Tip(this, label);
        Set(State.On, label);
    }

    public void Set(State state, string tip, bool updateLabel = false)
    {
        Ui.Tip(this, tip);
        if (updateLabel) word.Text = tip;
        var (back, fore) = state switch
        {
            State.Off => (CallWindow.OffColor, Colors.White),
            State.Active => (Color.FromArgb(255, 0x0B, 0x5A, 0x9C), Colors.White),
            State.Raised => (Ui.Yellow, Colors.Black),
            _ => (Colors.Transparent, Colors.White),
        };
        Background = new SolidColorBrush(back);
        var brush = new SolidColorBrush(fore);
        Foreground = brush;
        if (face is FontIcon f) f.Foreground = brush;
        if (face is TextBlock t) t.Foreground = brush;
        word.Foreground = brush;
        slash.Stroke = brush;
        slash.Visibility = state == State.Off ? Visibility.Visible : Visibility.Collapsed;
    }
}

/// A round switch of the preview: the microphone or the camera, red and crossed out while off.
internal sealed partial class RoundButton : Button
{
    private readonly Microsoft.UI.Xaml.Shapes.Line slash = new() { X1 = 11, Y1 = 11, X2 = 29, Y2 = 29, StrokeThickness = 2, Visibility = Visibility.Collapsed, IsHitTestVisible = false };
    private readonly FontIcon face;

    public RoundButton(string glyph)
    {
        Width = 40;
        Height = 40;
        Padding = new Thickness(0);
        CornerRadius = new CornerRadius(20);
        BorderThickness = new Thickness(0);
        face = new FontIcon { Glyph = glyph, FontSize = 15 };
        var grid = new Grid { Width = 40, Height = 40 };
        grid.Children.Add(face);
        grid.Children.Add(slash);
        Content = grid;
    }

    public void Set(bool on, string tip)
    {
        Ui.Tip(this, tip);
        Background = on ? new SolidColorBrush(Color.FromArgb(60, 255, 255, 255)) : new SolidColorBrush(Ui.Red);
        face.Foreground = CallWindow.White;
        slash.Stroke = CallWindow.White;
        slash.Visibility = on ? Visibility.Collapsed : Visibility.Visible;
    }
}
