using System.Text.Json;
using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using uniffi.openteams_engine;
using Windows.ApplicationModel.DataTransfer;
using Windows.Graphics;
using Windows.System;
using Windows.UI;

namespace OpenTeams;

/// The sound every Openbase.one call client plays when someone else raises a hand.
internal static class HandSound
{
    private static Windows.Media.Playback.MediaPlayer? player;

    public static void Play()
    {
        try
        {
            player ??= new Windows.Media.Playback.MediaPlayer
            {
                Source = Windows.Media.Core.MediaSource.CreateFromUri(new Uri(Path.Combine(AppContext.BaseDirectory, "hand-raised.wav"))),
            };
            player.PlaybackSession.Position = TimeSpan.Zero;
            player.Play();
        }
        catch (Exception)
        {
            // A sound that cannot play must never disturb the call.
        }
    }
}

/// What the person chose for meetings, kept between them.
internal sealed class MeetingSettings
{
    public bool Camera { get; set; }
    public bool Blur { get; set; }
    public string? CameraDevice { get; set; }
    public string? MicrophoneDevice { get; set; }
    public string? SpeakerDevice { get; set; }
    public string Layout { get; set; } = "gallery";

    private static string File => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OpenTeams", "meeting.json");

    public static MeetingSettings Load()
    {
        try
        {
            return JsonSerializer.Deserialize<MeetingSettings>(System.IO.File.ReadAllText(File)) ?? new();
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException)
        {
            return new();
        }
    }

    public void Save()
    {
        try
        {
            System.IO.File.WriteAllText(File, JsonSerializer.Serialize(this));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
        }
    }
}

/// The meeting's window: before going in, while waiting to be let in, in the meeting, and after.
/// Beside it the taskbar shows the meeting, and a small window stays above everything while
/// this one is minimised.
internal sealed partial class MeetingWindow : Window
{
    public static new MeetingWindow? Current { get; private set; }

    private static readonly Color Back = Color.FromArgb(255, 0x16, 0x16, 0x18);
    private static readonly SolidColorBrush Red = new(Color.FromArgb(255, 0xD1, 0x34, 0x38));
    private static readonly SolidColorBrush White = new(Colors.White);
    private static readonly SolidColorBrush Glass = new(Color.FromArgb(28, 255, 255, 255));
    private static readonly SolidColorBrush Shade = new(Color.FromArgb(150, 0, 0, 0));
    private static readonly SolidColorBrush Bar = new(Color.FromArgb(255, 0x10, 0x10, 0x11));

    private readonly Model model;
    private readonly MeetingSettings settings = MeetingSettings.Load();
    internal readonly Camera Camera = new();
    private readonly Captions captions;
    private readonly Grid root = new() { RequestedTheme = ElementTheme.Dark };
    private readonly Grid content = new();
    private readonly TextBlock windowTitle = new() { FontSize = 12, Margin = new Thickness(16, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center, Foreground = new SolidColorBrush(Color.FromArgb(180, 255, 255, 255)) };
    private readonly InfoBar notice = new() { IsClosable = true, Severity = InfoBarSeverity.Informational, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(24, 24, 24, 96) };
    private string shown = "";
    private MeetingView? view;
    private Taskbar? taskbar;
    private MiniMeeting? mini;
    private bool closing;
    private int noticeSerial;

    private bool microphoneChoice = true;
    // The camera chosen before going in: a huddle starts heard and not seen, a meeting as the last one went in.
    private bool cameraChoice;
    private bool cameraWanted;
    private bool cameraLive;
    private bool cameraProblem;
    private int cameraTurn;
    private string? panel;
    private bool inviting;
    private DeviceView[] microphones = [];
    private DeviceView[] speakers = [];
    private (string Id, string Name)[] cameras = [];

    public MeetingWindow(Model model)
    {
        this.model = model;
        captions = new Captions(model.Engine);
        Camera.Blur = settings.Blur;
        Title = L("Meeting");
        ExtendsContentIntoTitleBar = true;
        var hwnd = WinRT.Interop.WindowNative.GetWindowHandle(this);
        var area = DisplayArea.GetFromWindowId(AppWindow.Id, DisplayAreaFallback.Primary).WorkArea;
        var scale = GetDpiForWindow(hwnd) / 96.0;
        var size = new SizeInt32(Math.Min((int)(1120 * scale), (int)(area.Width * 0.9)), Math.Min((int)(720 * scale), (int)(area.Height * 0.9)));
        AppWindow.MoveAndResize(new RectInt32(area.X + (area.Width - size.Width) / 2, area.Y + (area.Height - size.Height) / 2, size.Width, size.Height));
        var icon = Path.Combine(AppContext.BaseDirectory, "openteams.ico");
        if (File.Exists(icon)) AppWindow.SetIcon(icon);
        AppWindow.TitleBar.ButtonForegroundColor = Colors.White;
        AppWindow.TitleBar.ButtonBackgroundColor = Colors.Transparent;
        AppWindow.TitleBar.ButtonInactiveBackgroundColor = Colors.Transparent;

        root.Background = new SolidColorBrush(Back);
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(32) });
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        var titleBar = new Grid();
        titleBar.Children.Add(windowTitle);
        root.Children.Add(titleBar);
        Grid.SetRow(content, 1);
        root.Children.Add(content);
        Grid.SetRow(notice, 1);
        root.Children.Add(notice);
        notice.IsOpen = false;
        Content = root;
        SetTitleBar(titleBar);
        Shortcuts(root);

        taskbar = new Taskbar(hwnd, id => DispatcherQueue.TryEnqueue(() =>
        {
            if (id == Taskbar.Microphone) ToggleMicrophone();
            else if (id == Taskbar.Camera) ToggleCamera();
            else if (id == Taskbar.Leave) Leave();
        }));
        Activated += (_, e) =>
        {
            if (e.WindowActivationState != WindowActivationState.Deactivated) HideMini();
        };
        AppWindow.Changed += (_, e) =>
        {
            if (!e.DidPresenterChange && !e.DidSizeChange && !e.DidVisibilityChange) return;
            if (AppWindow.Presenter is OverlappedPresenter { State: OverlappedPresenterState.Minimized }) ShowMini();
            else HideMini();
        };
        Closed += (_, _) =>
        {
            Current = null;
            HideMini();
            _ = Camera.Stop();
            captions.Listen(false, _ => { });
            taskbar?.Dispose();
            taskbar = null;
            if (!closing) model.Engine.LeaveMeeting();
        };
    }

    /// Opens, updates and closes the meeting's window as the engine's meeting changes.
    public static void Follow(Model model)
    {
        model.MeetingChanged += () =>
        {
            if (model.Meeting is not MeetingView v)
            {
                Current?.Shutdown();
                return;
            }
            if (Current == null)
            {
                Current = new MeetingWindow(model);
                Current.Activate();
            }
            Current.Show(v);
        };
        model.Notice += text => Current?.Say(text);
    }

    /// The meeting's keys, in this window and the main one.
    public static void Shortcuts(UIElement element)
    {
        void Key(VirtualKey key, Action<MeetingWindow> action)
        {
            var a = new KeyboardAccelerator { Key = key, Modifiers = VirtualKeyModifiers.Control | VirtualKeyModifiers.Shift };
            a.Invoked += (_, e) =>
            {
                if (Current is { } w)
                {
                    action(w);
                    e.Handled = true;
                }
            };
            element.KeyboardAccelerators.Add(a);
        }
        Key(VirtualKey.M, w => w.ToggleMicrophone());
        Key(VirtualKey.O, w => w.ToggleCamera());
        Key(VirtualKey.E, w => w.ToggleScreen());
        Key(VirtualKey.K, w => w.ToggleHand());
        Key(VirtualKey.A, w => w.ToggleCaptions());
        Key(VirtualKey.P, w => w.Toggle("people"));
        Key(VirtualKey.H, w => w.Leave());
    }

    public static readonly (string Keys, string What)[] Keys =
    [
        (KeyNames("Ctrl+Shift+M"), L("Microphone on / off (meeting)")),
        (KeyNames("Ctrl+Shift+O"), L("Camera on / off (meeting)")),
        (KeyNames("Ctrl+Shift+E"), L("Share screen (meeting)")),
        (KeyNames("Ctrl+Shift+K"), L("Raise / lower hand (meeting)")),
        (KeyNames("Ctrl+Shift+A"), L("Captions (meeting)")),
        (KeyNames("Ctrl+Shift+P"), L("People (meeting)")),
        (KeyNames("Ctrl+Shift+H"), L("Leave meeting")),
    ];

    private Engine Engine => model.Engine;
    private bool IsIn => view?.Phase is MeetingPhase.Live or MeetingPhase.Reconnecting;

    public void Shutdown()
    {
        closing = true;
        Close();
    }

    public void Front()
    {
        HideMini();
        if (AppWindow.Presenter is OverlappedPresenter p && p.State == OverlappedPresenterState.Minimized) p.Restore();
        Activate();
    }

    /// The main window came to the front during the meeting: the meeting stays in sight above it.
    public void MainActivated()
    {
        if (IsIn) ShowMini();
    }

    public void Say(string text)
    {
        var serial = ++noticeSerial;
        notice.Message = text;
        notice.IsOpen = true;
        _ = Task.Delay(5000).ContinueWith(_ => DispatcherQueue.TryEnqueue(() =>
        {
            if (serial == noticeSerial) notice.IsOpen = false;
        }));
    }

    public void ToggleMicrophone()
    {
        if (IsIn && view != null) Engine.MeetingMicrophone(!view.Microphone);
    }

    public void ToggleCamera()
    {
        if (IsIn && view != null) Engine.MeetingCamera(!view.Camera);
    }

    public void ToggleHand()
    {
        if (IsIn && view != null) Engine.MeetingHand(!view.Hand);
    }

    public void ToggleCaptions()
    {
        if (IsIn && view != null) Engine.MeetingCaptions(!view.Captions);
    }

    public void ToggleScreen()
    {
        if (!IsIn || view == null) return;
        if (view.Screen) { Engine.MeetingStopScreen(); return; }
        // The choice is asked in this window, so it comes forward when the mini window asked.
        Front();
        _ = PickScreen();
    }

    public void Leave() => Engine.LeaveMeeting();

    public void Join()
    {
        if (view?.Huddle != true) settings.Camera = cameraChoice;
        settings.Save();
        Engine.JoinMeeting(new JoinChoice(microphoneChoice, cameraChoice && !cameraProblem, settings.MicrophoneDevice, settings.SpeakerDevice));
    }

    public void UseLayout(string layout)
    {
        settings.Layout = layout;
        settings.Save();
        if (view != null) Show(view);
    }

    public UIElement Picture => root;
    public UIElement? MiniPicture => mini?.Content;

    public void Toggle(string which)
    {
        if (!IsIn) return;
        panel = panel == which ? null : which;
        if (which == "chat") Engine.MeetingChatOpen(panel == "chat");
        chatShown = -1;
        peopleSignature = "";
        if (view != null) Show(view);
    }

    private void Show(MeetingView v)
    {
        if (view == null) cameraChoice = !v.Huddle && settings.Camera;
        if (view != null && v.HandsRaised > view.HandsRaised) HandSound.Play();
        view = v;
        windowTitle.Text = v.Title;
        Title = v.Title;
        var group = v.Phase switch
        {
            MeetingPhase.Prejoin => "prejoin",
            MeetingPhase.Joining or MeetingPhase.Connecting or MeetingPhase.Asking or MeetingPhase.Waiting => "waiting",
            MeetingPhase.Declined => "declined",
            MeetingPhase.Live or MeetingPhase.Reconnecting => "live",
            _ => "ended",
        };
        if (group != shown)
        {
            shown = group;
            content.Children.Clear();
            tiles.Clear();
            arrangement = "";
            content.Children.Add(group switch
            {
                "prejoin" => Prejoin(v),
                "waiting" => Waiting(),
                "declined" => Declined(),
                "live" => Live(),
                _ => Ended(),
            });
        }
        if (group == "waiting") UpdateWaiting(v);
        if (group == "ended") endedText.Text = v.Ended ?? L("The meeting has ended.");
        if (group == "live") UpdateLive(v);
        if (inviting && v.GuestLink is string link)
        {
            inviting = false;
            Copy(link);
            Say(L("The guest link is copied – whoever opens it waits until you let them in."));
        }
        Follow(v);
        taskbar?.Show(IsIn ? (v.Microphone, v.Camera) : null);
        mini?.Show(v);
        if (!IsIn) HideMini();
    }

    /// Takes an element out of the tree it was in, so a pane built again can hold it.
    private static T Free<T>(T e) where T : FrameworkElement
    {
        switch (e.Parent)
        {
            case Panel p: p.Children.Remove(e); break;
            case Border b: b.Child = null; break;
            case ContentControl c: c.Content = null; break;
            case Viewbox v: v.Child = null; break;
        }
        return e;
    }

    // Camera and speech follow the engine.

    private void Follow(MeetingView v)
    {
        var wanted = v.Phase switch
        {
            MeetingPhase.Live or MeetingPhase.Reconnecting => v.Camera,
            MeetingPhase.Prejoin or MeetingPhase.Joining or MeetingPhase.Asking or MeetingPhase.Waiting or MeetingPhase.Connecting => cameraChoice,
            _ => false,
        };
        var engine = Engine;
        Action<uint, uint, uint, byte[]>? push = null;
        if (wanted && IsIn) push = (w, h, stride, bgra) => engine.MeetingPushCamera(w, h, stride, bgra);
        Camera.Push = push;
        SetCamera(wanted);
        captions.Listen(!model.Demo && IsIn && v.Listen && v.Microphone, reason =>
        {
            DispatcherQueue.TryEnqueue(() =>
            {
                Say(reason);
                Engine.MeetingCaptions(false);
            });
        });
    }

    private async void SetCamera(bool on)
    {
        if (on == cameraWanted) return;
        cameraWanted = on;
        var turn = ++cameraTurn;
        if (!on)
        {
            cameraLive = false;
            await Camera.Stop();
            RefreshPreview();
            return;
        }
        var started = await Camera.Start(settings.CameraDevice);
        if (turn != cameraTurn) return;
        cameraLive = started;
        cameraProblem = !started;
        if (!started)
        {
            Say(L("The camera cannot be turned on – allow it in Windows Settings under Privacy & security > Camera."));
            cameraWanted = false;
            if (IsIn) Engine.MeetingCamera(false);
            else cameraChoice = false;
        }
        RefreshPreview();
    }

    private void RestartCamera()
    {
        if (!cameraWanted) return;
        cameraWanted = false;
        if (view != null) Follow(view);
    }

    private async Task LoadDevices()
    {
        microphones = Engine.MeetingMicrophones();
        speakers = Engine.MeetingSpeakers();
        cameras = await Camera.Devices();
    }

    // Before going in.

    private VideoSurface? previewVideo;
    private StackPanel previewOff = new();
    private TextBlock previewText = new();

    private UIElement Prejoin(MeetingView v)
    {
        var grid = new Grid { ColumnSpacing = 36, Padding = new Thickness(40), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star), MaxWidth = 560 });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(360) });

        var preview = new Grid { CornerRadius = new CornerRadius(16), Background = new SolidColorBrush(Color.FromArgb(255, 0x26, 0x26, 0x29)) };
        previewVideo = new VideoSurface(Engine, Camera) { Mirrored = true };
        preview.Children.Add(previewVideo);
        previewOff = new StackPanel { Spacing = 10, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        previewText = new TextBlock { Foreground = new SolidColorBrush(Color.FromArgb(170, 255, 255, 255)) };
        previewOff.Children.Add(new FontIcon { Glyph = "\uE714", FontSize = 34, HorizontalAlignment = HorizontalAlignment.Center });
        previewOff.Children.Add(previewText);
        preview.Children.Add(previewOff);
        var toggles = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 12, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(0, 0, 0, 14) };
        var mic = new RoundButton("\uE720", L("Microphone"));
        var cam = new RoundButton("\uE714", L("Camera"));
        var blur = new RoundButton("\uE771", L("Blur background"));
        void Paint()
        {
            mic.Set(on: microphoneChoice);
            cam.Set(on: cameraChoice);
            blur.Set(on: true, accent: settings.Blur);
        }
        mic.Click += (_, _) => { microphoneChoice = !microphoneChoice; Paint(); };
        cam.Click += (_, _) =>
        {
            cameraChoice = !cameraChoice;
            Paint();
            if (view != null) Follow(view);
        };
        blur.Click += (_, _) =>
        {
            settings.Blur = !settings.Blur;
            Camera.Blur = settings.Blur;
            settings.Save();
            Paint();
        };
        Paint();
        toggles.Children.Add(mic);
        toggles.Children.Add(cam);
        toggles.Children.Add(blur);
        var box = new Grid();
        box.Children.Add(new Viewbox { Stretch = Stretch.Uniform, Child = new Border { Width = 560, Height = 315, Child = preview } });
        box.Children.Add(toggles);
        grid.Children.Add(box);
        RefreshPreview();

        var side = new StackPanel { Spacing = 14, VerticalAlignment = VerticalAlignment.Center };
        side.Children.Add(new TextBlock { Text = v.Title, FontSize = 26, FontWeight = FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap, MaxLines = 2 });
        side.Children.Add(new TextBlock { Text = v.Workspace, Foreground = new SolidColorBrush(Color.FromArgb(170, 255, 255, 255)) });
        var microphoneBox = Devices(L("Microphone"));
        var speakerBox = Devices(L("Speaker"));
        var cameraBox = Devices(L("Camera"));
        side.Children.Add(microphoneBox);
        side.Children.Add(speakerBox);
        side.Children.Add(cameraBox);
        _ = Fill();
        async Task Fill()
        {
            await LoadDevices();
            FillDevices(microphoneBox, microphones.Select(d => (d.Id, d.Name)).ToArray(), settings.MicrophoneDevice, id => { settings.MicrophoneDevice = id; settings.Save(); });
            FillDevices(speakerBox, speakers.Select(d => (d.Id, d.Name)).ToArray(), settings.SpeakerDevice, id => { settings.SpeakerDevice = id; settings.Save(); });
            FillDevices(cameraBox, cameras, settings.CameraDevice, id => { settings.CameraDevice = id; settings.Save(); RestartCamera(); });
        }
        if (v.Recording == Recording.On) side.Children.Add(RecordingLine(v.Transcript));
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10, Margin = new Thickness(0, 6, 0, 0) };
        var join = new Button { Content = L("Join now"), MinWidth = 160, Style = (Style)Application.Current.Resources["AccentButtonStyle"] };
        join.Click += (_, _) => Join();
        var cancel = new Button { Content = L("Cancel") };
        cancel.Click += (_, _) => Leave();
        buttons.Children.Add(join);
        buttons.Children.Add(cancel);
        side.Children.Add(buttons);
        Grid.SetColumn(side, 1);
        grid.Children.Add(side);
        join.Loaded += (_, _) => join.Focus(FocusState.Programmatic);
        return grid;
    }

    private void RefreshPreview()
    {
        if (previewVideo == null) return;
        var live = cameraChoice && cameraLive;
        previewVideo.Source = live ? new VideoSource.Own() : null;
        previewOff.Visibility = live ? Visibility.Collapsed : Visibility.Visible;
        previewText.Text = cameraChoice ? L("The camera is starting …") : L("Your camera is off");
    }

    private static ComboBox Devices(string header) => new() { Header = header, HorizontalAlignment = HorizontalAlignment.Stretch, MinWidth = 300 };

    private static void FillDevices(ComboBox box, (string Id, string Name)[] devices, string? chosen, Action<string?> choose)
    {
        box.Items.Clear();
        box.Items.Add(L("As set in the system"));
        foreach (var d in devices) box.Items.Add(d.Name);
        var at = Array.FindIndex(devices, d => d.Id == chosen);
        box.SelectedIndex = at + 1;
        box.SelectionChanged += (_, _) => choose(box.SelectedIndex <= 0 ? null : devices[box.SelectedIndex - 1].Id);
    }

    // Waiting, turned away, ended.

    private readonly TextBlock waitingTitle = new() { FontSize = 22, FontWeight = FontWeights.SemiBold, HorizontalAlignment = HorizontalAlignment.Center };
    private readonly TextBlock waitingDetail = new() { HorizontalAlignment = HorizontalAlignment.Center, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.Wrap, Foreground = new SolidColorBrush(Color.FromArgb(170, 255, 255, 255)) };
    private readonly TextBlock endedText = new() { FontSize = 22, FontWeight = FontWeights.SemiBold, HorizontalAlignment = HorizontalAlignment.Center, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.Wrap };

    private UIElement Centered(params UIElement[] children)
    {
        var panel = new StackPanel { Spacing = 14, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center, MaxWidth = 520 };
        foreach (var c in children) panel.Children.Add(c is FrameworkElement f ? Free(f) : c);
        return panel;
    }

    private Button Plain(string text, Action click, bool accent = false)
    {
        var b = new Button { Content = text, HorizontalAlignment = HorizontalAlignment.Center };
        if (accent) b.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
        b.Click += (_, _) => click();
        return b;
    }

    private UIElement Waiting() => Centered(new ProgressRing { IsActive = true, Width = 40, Height = 40 }, waitingTitle, waitingDetail, Plain(L("Cancel"), Leave));

    private void UpdateWaiting(MeetingView v)
    {
        (waitingTitle.Text, waitingDetail.Text) = v.Phase switch
        {
            MeetingPhase.Asking => (L("Someone will let you in shortly …"), L("The meeting is checking whether you may join.")),
            MeetingPhase.Waiting => (L("You are in the lobby"), L("As soon as someone in the meeting lets you in, you are in.")),
            _ => (L("You will be in the meeting in a moment …"), v.Title),
        };
    }

    private UIElement Declined()
    {
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10, HorizontalAlignment = HorizontalAlignment.Center };
        buttons.Children.Add(Plain(L("Ask again"), () => Engine.AskMeetingAgain(), true));
        buttons.Children.Add(Plain(L("Close"), Leave));
        return Centered(
            new TextBlock { Text = L("You were not let in"), FontSize = 22, FontWeight = FontWeights.SemiBold, HorizontalAlignment = HorizontalAlignment.Center },
            new TextBlock { Text = L("Ask again, or contact someone in the meeting."), TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center, Foreground = new SolidColorBrush(Color.FromArgb(170, 255, 255, 255)) },
            buttons);
    }

    private UIElement Ended() => Centered(new FontIcon { Glyph = "\uE778", FontSize = 40 }, endedText, Plain(L("Close"), Leave, true));

    // In the meeting.

    private readonly StackPanel banners = new() { Spacing = 6, Padding = new Thickness(12, 0, 12, 6) };
    private readonly Grid stage = new() { Margin = new Thickness(12) };
    private readonly Grid sidePanel = new() { Width = 320, Background = new SolidColorBrush(Color.FromArgb(255, 0x1C, 0x1C, 0x1F)) };
    private readonly Border captionsBox = new() { Background = new SolidColorBrush(Color.FromArgb(185, 0, 0, 0)), CornerRadius = new CornerRadius(10), Padding = new Thickness(16, 10, 16, 10), MaxWidth = 760, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(0, 0, 0, 20), IsHitTestVisible = false };
    private readonly RichTextBlock captionsText = new() { FontSize = 17, TextWrapping = TextWrapping.Wrap };
    private readonly StackPanel reactionsRow = new() { Orientation = Orientation.Horizontal, Spacing = 14, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(0, 0, 0, 110), IsHitTestVisible = false };
    private readonly HashSet<ulong> reactionsShown = [];
    private readonly Dictionary<string, PersonTile> tiles = [];
    private VideoSurface? screenVideo;
    private string arrangement = "";

    private readonly TextBlock barTitle = new() { FontSize = 13, FontWeight = FontWeights.SemiBold, TextTrimming = TextTrimming.CharacterEllipsis };
    private readonly TextBlock barCount = new() { FontSize = 11, Foreground = new SolidColorBrush(Color.FromArgb(170, 255, 255, 255)) };
    private readonly Microsoft.UI.Xaml.Shapes.Ellipse barRecording = new() { Width = 7, Height = 7, Fill = Red, VerticalAlignment = VerticalAlignment.Center };
    private RoundButton micButton = null!, camButton = null!, shareButton = null!, handButton = null!, captionButton = null!, chatButton = null!, peopleButton = null!;
    private readonly Border chatBadge = new() { Background = Red, CornerRadius = new CornerRadius(8), Padding = new Thickness(5, 0, 5, 0), HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, -4, -4, 0), IsHitTestVisible = false };
    private readonly TextBlock chatBadgeText = new() { FontSize = 10, FontWeight = FontWeights.Bold };
    private readonly Microsoft.UI.Xaml.Shapes.Ellipse lobbyDot = new() { Width = 10, Height = 10, Fill = new SolidColorBrush(Colors.Orange), HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Top, IsHitTestVisible = false };
    private readonly Grid leaveHost = new();
    private bool? leaveModerator;

    private UIElement Live()
    {
        var grid = new Grid();
        grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        grid.Children.Add(Free(banners));
        Free(stage);
        Free(sidePanel);
        Free(reactionsRow);
        Free(captionsBox);
        var middle = new Grid();
        middle.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        middle.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var center = new Grid();
        center.Children.Add(stage);
        captionsBox.Child = captionsText;
        center.Children.Add(reactionsRow);
        center.Children.Add(captionsBox);
        middle.Children.Add(center);
        Grid.SetColumn(sidePanel, 1);
        middle.Children.Add(sidePanel);
        Grid.SetRow(middle, 1);
        grid.Children.Add(middle);
        var bar = ControlBar();
        Grid.SetRow(bar, 2);
        grid.Children.Add(bar);
        leaveModerator = null;
        return grid;
    }

    private FrameworkElement ControlBar()
    {
        var bar = new Grid { Background = Bar, Padding = new Thickness(16, 12, 16, 12), ColumnSpacing = 10 };
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(220) });
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var info = new StackPanel { Spacing = 2, VerticalAlignment = VerticalAlignment.Center };
        info.Children.Add(Free(barTitle));
        var count = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 5 };
        count.Children.Add(Free(barRecording));
        count.Children.Add(Free(barCount));
        info.Children.Add(count);
        bar.Children.Add(info);

        var middle = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10, HorizontalAlignment = HorizontalAlignment.Center };
        micButton = new RoundButton("\uE720", L("Microphone (Ctrl+Shift+M)"));
        micButton.Click += (_, _) => ToggleMicrophone();
        middle.Children.Add(WithDevices(micButton, () => DeviceMenu(true)));
        camButton = new RoundButton("\uE714", L("Camera (Ctrl+Shift+O)"));
        camButton.Click += (_, _) => ToggleCamera();
        middle.Children.Add(WithDevices(camButton, () => DeviceMenu(false)));
        shareButton = new RoundButton("\uE7F4", L("Share screen (Ctrl+Shift+E)"));
        shareButton.Click += (_, _) => ToggleScreen();
        middle.Children.Add(shareButton);
        handButton = new RoundButton("", L("Raise hand (Ctrl+Shift+K)"), "✋");
        handButton.Click += (_, _) => ToggleHand();
        middle.Children.Add(handButton);
        var react = new RoundButton("\uE76E", L("React"));
        var reactions = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 4 };
        var reactFlyout = new Flyout { Content = reactions };
        foreach (var emoji in OpenteamsEngineMethods.MeetingReactions())
        {
            var e = new Button { Content = new TextBlock { Text = emoji, FontSize = 24 }, Width = 46, Height = 46, Padding = new Thickness(0), Background = new SolidColorBrush(Colors.Transparent), BorderThickness = new Thickness(0) };
            e.Click += (_, _) => { Engine.MeetingReact(emoji); reactFlyout.Hide(); };
            reactions.Children.Add(e);
        }
        react.Click += (_, _) => reactFlyout.ShowAt(react, new FlyoutShowOptions { Placement = FlyoutPlacementMode.Top });
        middle.Children.Add(react);
        captionButton = new RoundButton("", L("Captions (Ctrl+Shift+A)"), "CC");
        captionButton.Click += (_, _) => ToggleCaptions();
        middle.Children.Add(captionButton);
        Grid.SetColumn(middle, 1);
        bar.Children.Add(middle);

        var right = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        chatButton = new RoundButton("\uE8BD", L("Chat"));
        chatButton.Click += (_, _) => Toggle("chat");
        chatBadge.Child = chatBadgeText;
        right.Children.Add(Over(chatButton, Free(chatBadge)));
        peopleButton = new RoundButton("\uE716", L("People (Ctrl+Shift+P)"));
        peopleButton.Click += (_, _) => Toggle("people");
        right.Children.Add(Over(peopleButton, Free(lobbyDot)));
        var more = new RoundButton("\uE712", L("More"));
        more.Click += (_, _) => MoreMenu().ShowAt(more, new FlyoutShowOptions { Placement = FlyoutPlacementMode.Top });
        right.Children.Add(more);
        right.Children.Add(Free(leaveHost));
        Grid.SetColumn(right, 2);
        bar.Children.Add(right);
        return bar;
    }

    private static Grid Over(UIElement under, UIElement above)
    {
        var g = new Grid();
        g.Children.Add(under);
        g.Children.Add(above);
        return g;
    }

    private static UIElement WithDevices(RoundButton button, Func<MenuFlyout> menu)
    {
        var panel = new StackPanel { Orientation = Orientation.Horizontal };
        panel.Children.Add(button);
        var chevron = new Button { Content = new FontIcon { Glyph = "\uE70E", FontSize = 9 }, Width = 18, Height = 40, Padding = new Thickness(0), Background = new SolidColorBrush(Colors.Transparent), BorderThickness = new Thickness(0) };
        ToolTipService.SetToolTip(chevron, L("Devices"));
        chevron.Click += (_, _) => menu().ShowAt(chevron, new FlyoutShowOptions { Placement = FlyoutPlacementMode.Top });
        panel.Children.Add(chevron);
        return panel;
    }

    private MenuFlyout DeviceMenu(bool audio)
    {
        var menu = new MenuFlyout();
        void Section(string title, (string Id, string Name)[] devices, string? chosen, Action<string?> choose)
        {
            var sub = new MenuFlyoutSubItem { Text = title };
            var group = title;
            var system = new RadioMenuFlyoutItem { Text = L("As set in the system"), GroupName = group, IsChecked = chosen == null };
            system.Click += (_, _) => choose(null);
            sub.Items.Add(system);
            foreach (var d in devices)
            {
                var item = new RadioMenuFlyoutItem { Text = d.Name, GroupName = group, IsChecked = d.Id == chosen };
                item.Click += (_, _) => choose(d.Id);
                sub.Items.Add(item);
            }
            menu.Items.Add(sub);
        }
        if (audio)
        {
            microphones = Engine.MeetingMicrophones();
            speakers = Engine.MeetingSpeakers();
            Section(L("Microphone"), microphones.Select(d => (d.Id, d.Name)).ToArray(), settings.MicrophoneDevice, id =>
            {
                settings.MicrophoneDevice = id;
                settings.Save();
                if (id != null) Engine.MeetingUseMicrophone(id);
            });
            Section(L("Speaker"), speakers.Select(d => (d.Id, d.Name)).ToArray(), settings.SpeakerDevice, id =>
            {
                settings.SpeakerDevice = id;
                settings.Save();
                if (id != null) Engine.MeetingUseSpeaker(id);
            });
        }
        else
        {
            Section(L("Camera"), cameras, settings.CameraDevice, id =>
            {
                settings.CameraDevice = id;
                settings.Save();
                RestartCamera();
            });
            var blur = new ToggleMenuFlyoutItem { Text = L("Blur background"), IsChecked = settings.Blur };
            blur.Click += (_, _) =>
            {
                settings.Blur = blur.IsChecked;
                Camera.Blur = settings.Blur;
                settings.Save();
            };
            menu.Items.Add(blur);
            _ = Task.Run(async () => cameras = await Camera.Devices());
        }
        return menu;
    }

    private MenuFlyout MoreMenu()
    {
        var menu = new MenuFlyout();
        foreach (var (key, title) in new[] { ("gallery", L("Gallery")), ("speaker", L("Speaker view")) })
        {
            var item = new RadioMenuFlyoutItem { Text = title, GroupName = "layout", IsChecked = settings.Layout == key };
            item.Click += (_, _) => UseLayout(key);
            menu.Items.Add(item);
        }
        menu.Items.Add(new MenuFlyoutSeparator());
        var invite = new MenuFlyoutItem { Text = L("Copy guest link"), Icon = new FontIcon { Glyph = "\uE71B" } };
        invite.Click += (_, _) => Invite();
        menu.Items.Add(invite);
        if (view is { } v && (v.DialIn != null || v.Link != null))
        {
            var dial = new MenuFlyoutItem { Text = "Einwahl und Link …", Icon = new FontIcon { Glyph = "\uE717" } };
            dial.Click += (_, _) => _ = DialIn(v);
            menu.Items.Add(dial);
        }
        if (view is { Moderator: true, Recording: not Recording.Off } r)
        {
            menu.Items.Add(new MenuFlyoutSeparator());
            var record = new MenuFlyoutItem { Text = r.Recording == Recording.On ? L("Stop recording") : L("Start recording") };
            record.Click += (_, _) => Engine.MeetingRecord(r.Recording != Recording.On);
            menu.Items.Add(record);
        }
        menu.Items.Add(new MenuFlyoutSeparator());
        var small = new MenuFlyoutItem { Text = L("Mini window"), Icon = new FontIcon { Glyph = "\uE73F" } };
        small.Click += (_, _) => ShowMini();
        menu.Items.Add(small);
        return menu;
    }

    private void UpdateLive(MeetingView v)
    {
        UpdateBanners(v);
        UpdateStage(v);
        UpdateBar(v);
        UpdatePanel(v);
        UpdateCaptions(v);
        UpdateReactions(v);
    }

    private string bannerSignature = "";

    private void UpdateBanners(MeetingView v)
    {
        var lobby = v.Moderator && v.Lobby.Length > 0 && panel != "people";
        var signature = $"{v.Recording}|{v.Transcript}|{v.Phase}|{v.Elsewhere}|{(lobby ? string.Join(",", v.Lobby.Select(g => g.Id)) : "")}";
        if (signature == bannerSignature) return;
        bannerSignature = signature;
        banners.Children.Clear();
        if (v.Recording == Recording.On)
        {
            var line = RecordingLine(v.Transcript);
            banners.Children.Add(new Border { Background = new SolidColorBrush(Color.FromArgb(50, 0xD1, 0x34, 0x38)), Padding = new Thickness(0, 6, 0, 6), CornerRadius = new CornerRadius(8), Child = line });
        }
        if (v.Phase == MeetingPhase.Reconnecting) banners.Children.Add(BannerLine(L("The connection is gone – you will be back in the meeting in a moment."), busy: true));
        if (v.Elsewhere) banners.Children.Add(BannerLine(L("You are also in this meeting on another device.")));
        if (lobby)
        {
            var row = new Grid { ColumnSpacing = 8, Padding = new Thickness(14, 8, 14, 8), CornerRadius = new CornerRadius(10), Background = new SolidColorBrush(Color.FromArgb(70, 0x00, 0x78, 0xD4)) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var first = v.Lobby[0];
            row.Children.Add(new TextBlock { Text = v.Lobby.Length == 1 ? L("%@ is waiting in the lobby.", first.Name) : L(v.Lobby.Length, "%@ people are waiting in the lobby."), VerticalAlignment = VerticalAlignment.Center });
            if (v.Lobby.Length == 1)
            {
                var admit = Plain(L("Let in"), () => Engine.MeetingAdmit(first.Id, true), true);
                var deny = Plain(L("Decline"), () => Engine.MeetingAdmit(first.Id, false));
                Grid.SetColumn(admit, 1);
                Grid.SetColumn(deny, 2);
                row.Children.Add(admit);
                row.Children.Add(deny);
            }
            else
            {
                var all = Plain(L("Show"), () => Toggle("people"), true);
                Grid.SetColumn(all, 1);
                row.Children.Add(all);
            }
            banners.Children.Add(row);
        }
    }

    private static UIElement RecordingLine(bool transcript)
    {
        var line = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, HorizontalAlignment = HorizontalAlignment.Center };
        line.Children.Add(new Microsoft.UI.Xaml.Shapes.Ellipse { Width = 9, Height = 9, Fill = Red, VerticalAlignment = VerticalAlignment.Center });
        line.Children.Add(new TextBlock { Text = transcript ? L("This meeting is being recorded and transcribed.") : L("This meeting is being recorded."), FontWeight = FontWeights.SemiBold });
        AutomationProperties.SetName(line, transcript ? L("This meeting is being recorded and transcribed.") : L("This meeting is being recorded."));
        return line;
    }

    private static UIElement BannerLine(string text, bool busy = false)
    {
        var line = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, HorizontalAlignment = HorizontalAlignment.Center, Padding = new Thickness(14, 6, 14, 6) };
        if (busy) line.Children.Add(new ProgressRing { IsActive = true, Width = 14, Height = 14 });
        line.Children.Add(new TextBlock { Text = text, VerticalAlignment = VerticalAlignment.Center });
        return new Border { Background = Glass, CornerRadius = new CornerRadius(14), HorizontalAlignment = HorizontalAlignment.Center, Child = line };
    }

    private const int Most = 25;

    private void UpdateStage(MeetingView v)
    {
        var people = v.People;
        foreach (var gone in tiles.Keys.Where(k => !people.Any(p => p.Identity == k)).ToList())
        {
            tiles[gone].Release();
            tiles.Remove(gone);
        }
        foreach (var p in people)
        {
            if (!tiles.TryGetValue(p.Identity, out var tile)) tiles[p.Identity] = tile = new PersonTile(this, Engine, Camera);
            tile.Update(p, v.Moderator);
        }
        var mode = v.Stage != null ? "stage" : settings.Layout == "speaker" && people.Length > 1 ? "speaker" : "gallery";
        var main = mode == "speaker" ? (people.FirstOrDefault(p => p.Identity == v.Speaker) ?? people.FirstOrDefault(p => !p.Own) ?? people[0]).Identity : "";
        var key = $"{mode}|{v.Stage}|{main}|{string.Join(",", people.Take(Most).Select(p => p.Identity))}";
        if (key == arrangement) return;
        arrangement = key;
        foreach (var t in tiles.Values) (t.Parent as Panel)?.Children.Remove(t);
        if (screenVideo != null) (screenVideo.Parent as Panel)?.Children.Remove(screenVideo);
        stage.Children.Clear();
        stage.RowDefinitions.Clear();
        stage.ColumnDefinitions.Clear();
        if (mode == "gallery")
        {
            var shown = people.Take(Most).ToArray();
            var count = Math.Max(1, shown.Length);
            var columns = count <= 1 ? 1 : count <= 4 ? 2 : count <= 9 ? 3 : count <= 16 ? 4 : 5;
            var rows = (count + columns - 1) / columns;
            for (var c = 0; c < columns; c++) stage.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            for (var r = 0; r < rows; r++) stage.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            for (var i = 0; i < shown.Length; i++)
            {
                var t = tiles[shown[i].Identity];
                t.Margin = new Thickness(5);
                t.Width = double.NaN;
                t.Height = double.NaN;
                Grid.SetRow(t, i / columns);
                Grid.SetColumn(t, i % columns);
                stage.Children.Add(t);
            }
            if (people.Length > Most)
            {
                var more = new Border { Background = Shade, CornerRadius = new CornerRadius(12), Padding = new Thickness(8, 4, 8, 4), HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Bottom, Child = new TextBlock { Text = L("+%@ more", (people.Length - Most).ToString()) } };
                Grid.SetRowSpan(more, rows);
                Grid.SetColumnSpan(more, columns);
                stage.Children.Add(more);
            }
            return;
        }
        stage.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        stage.RowDefinitions.Add(new RowDefinition { Height = new GridLength(117) });
        var strip = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Margin = new Thickness(0, 10, 0, 0) };
        var scroller = new ScrollViewer { Content = strip, HorizontalScrollBarVisibility = ScrollBarVisibility.Auto, VerticalScrollBarVisibility = ScrollBarVisibility.Disabled, HorizontalScrollMode = ScrollMode.Enabled, VerticalScrollMode = ScrollMode.Disabled };
        Grid.SetRow(scroller, 1);
        stage.Children.Add(scroller);
        if (mode == "stage")
        {
            screenVideo ??= new VideoSurface(Engine, Camera) { Fit = true };
            screenVideo.Source = new VideoSource.Remote(v.Stage!);
            var sharer = people.FirstOrDefault(p => p.Screen == v.Stage);
            var host = new Grid { Background = new SolidColorBrush(Colors.Black), CornerRadius = new CornerRadius(12) };
            host.Children.Add(screenVideo);
            if (sharer != null) host.Children.Add(PersonTile.NameLabel(sharer.Own ? L("You are sharing your screen") : L("%@ is sharing the screen", sharer.Name), false));
            stage.Children.Add(host);
            foreach (var p in people) strip.Children.Add(Small(tiles[p.Identity]));
        }
        else
        {
            var big = tiles[main];
            big.Margin = new Thickness(0);
            big.Width = double.NaN;
            big.Height = double.NaN;
            Grid.SetRow(big, 0);
            Grid.SetColumn(big, 0);
            stage.Children.Add(big);
            foreach (var p in people.Where(p => p.Identity != main)) strip.Children.Add(Small(tiles[p.Identity]));
        }
        if (mode != "stage" && screenVideo != null) screenVideo.Source = null;
    }

    private static PersonTile Small(PersonTile t)
    {
        t.Margin = new Thickness(0);
        t.Width = 190;
        t.Height = 107;
        return t;
    }

    private void UpdateBar(MeetingView v)
    {
        barTitle.Text = v.Title;
        barCount.Text = L("%@ in the meeting", v.People.Length.ToString());
        barRecording.Visibility = v.Recording == Recording.On ? Visibility.Visible : Visibility.Collapsed;
        micButton.Set(on: v.Microphone);
        camButton.Set(on: v.Camera);
        shareButton.Set(on: true, accent: v.Screen);
        ToolTipService.SetToolTip(shareButton, v.Screen ? L("Stop sharing (Ctrl+Shift+E)") : L("Share screen (Ctrl+Shift+E)"));
        handButton.Set(on: true, accent: v.Hand);
        ToolTipService.SetToolTip(handButton, v.Hand ? L("Lower hand (Ctrl+Shift+K)") : L("Raise hand (Ctrl+Shift+K)"));
        captionButton.Set(on: true, accent: v.Captions);
        chatButton.Set(on: true, accent: panel == "chat");
        peopleButton.Set(on: true, accent: panel == "people");
        chatBadgeText.Text = v.Unread > 99 ? "99+" : v.Unread.ToString();
        chatBadge.Visibility = v.Unread > 0 && panel != "chat" ? Visibility.Visible : Visibility.Collapsed;
        lobbyDot.Visibility = v.Moderator && v.Lobby.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
        if (leaveModerator != v.Moderator)
        {
            leaveModerator = v.Moderator;
            leaveHost.Children.Clear();
            var label = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
            label.Children.Add(new FontIcon { Glyph = "\uE778", FontSize = 14 });
            label.Children.Add(new TextBlock { Text = L("Leave") });
            if (v.Moderator)
            {
                var end = new MenuFlyoutItem { Text = L("End for everyone") };
                end.Click += (_, _) => Engine.MeetingEndForAll();
                var flyout = new MenuFlyout { Placement = FlyoutPlacementMode.Top };
                flyout.Items.Add(end);
                var split = new SplitButton { Content = label, Flyout = flyout, Background = Red, Foreground = White, Height = 40 };
                split.Click += (_, _) => Leave();
                ToolTipService.SetToolTip(split, L("Leave (Ctrl+Shift+H)"));
                leaveHost.Children.Add(split);
            }
            else
            {
                var leave = new Button { Content = label, Background = Red, Foreground = White, Height = 40, Padding = new Thickness(14, 0, 14, 0) };
                leave.Click += (_, _) => Leave();
                ToolTipService.SetToolTip(leave, L("Leave (Ctrl+Shift+H)"));
                leaveHost.Children.Add(leave);
            }
        }
    }

    // The panel beside the stage.

    private readonly StackPanel chatLines = new() { Spacing = 10, Padding = new Thickness(12) };
    private readonly ScrollViewer chatScroll = new();
    private readonly TextBox chatBox = new() { PlaceholderText = L("Message to everyone"), MaxLength = 2000, TextWrapping = TextWrapping.Wrap, AcceptsReturn = false };
    private Grid? chatInput;
    private int chatShown = -1;
    private readonly StackPanel peopleList = new() { Spacing = 4, Padding = new Thickness(12, 0, 12, 12) };
    private ScrollViewer? peopleScroll;
    private HyperlinkButton? inviteLink;
    private string peopleSignature = "";
    private string? panelShown;

    private void UpdatePanel(MeetingView v)
    {
        sidePanel.Visibility = panel == null ? Visibility.Collapsed : Visibility.Visible;
        if (panel != panelShown)
        {
            panelShown = panel;
            sidePanel.Children.Clear();
            sidePanel.RowDefinitions.Clear();
            if (panel == "chat") BuildChat();
            if (panel == "people") BuildPeople();
            if (panel == "chat") chatBox.Focus(FocusState.Programmatic);
        }
        if (panel == "chat") UpdateChat(v);
        if (panel == "people") UpdatePeople(v);
    }

    private Grid Header(string title, string which)
    {
        var header = new Grid { Padding = new Thickness(14, 12, 8, 12) };
        header.Children.Add(new TextBlock { Text = title, FontSize = 15, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center });
        var close = Ui.IconButton("\uE711", L("Close"), () => Toggle(which), 12);
        close.HorizontalAlignment = HorizontalAlignment.Right;
        header.Children.Add(close);
        return header;
    }

    private void BuildChat()
    {
        sidePanel.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        sidePanel.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        sidePanel.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        sidePanel.Children.Add(Header(L("Chat"), "chat"));
        if (chatScroll.Content == null) chatScroll.Content = chatLines;
        Grid.SetRow(chatScroll, 1);
        sidePanel.Children.Add(Free(chatScroll));
        if (chatInput == null)
        {
            chatInput = new Grid { Padding = new Thickness(12), ColumnSpacing = 8 };
            chatInput.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            chatInput.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            chatInput.Children.Add(chatBox);
            var send = Ui.IconButton("\uE724", L("Send"), SendChat, 14);
            Grid.SetColumn(send, 1);
            chatInput.Children.Add(send);
            chatBox.KeyDown += ChatKey;
        }
        Grid.SetRow(chatInput, 2);
        sidePanel.Children.Add(Free(chatInput));
        chatShown = -1;
    }

    private void ChatKey(object sender, KeyRoutedEventArgs e)
    {
        if (e.Key != VirtualKey.Enter) return;
        e.Handled = true;
        SendChat();
    }

    private void SendChat()
    {
        var text = chatBox.Text.Trim();
        if (text.Length == 0) return;
        Engine.MeetingChat(text);
        chatBox.Text = "";
    }

    private void UpdateChat(MeetingView v)
    {
        if (chatShown > v.Chat.Length || chatShown < 0)
        {
            chatLines.Children.Clear();
            chatShown = 0;
        }
        if (v.Chat.Length == 0 && chatLines.Children.Count == 0)
        {
            chatLines.Children.Add(new TextBlock { Text = L("Messages here are seen by everyone in the meeting while it lasts."), TextWrapping = TextWrapping.Wrap, Foreground = new SolidColorBrush(Color.FromArgb(170, 255, 255, 255)), Tag = "empty" });
            return;
        }
        if (chatShown == 0 && chatLines.Children.Count == 1 && chatLines.Children[0] is TextBlock { Tag: "empty" }) chatLines.Children.Clear();
        for (; chatShown < v.Chat.Length; chatShown++)
        {
            var line = v.Chat[chatShown];
            var block = new StackPanel { Spacing = 3, HorizontalAlignment = line.Own ? HorizontalAlignment.Right : HorizontalAlignment.Left };
            var head = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6, HorizontalAlignment = block.HorizontalAlignment };
            if (!line.Own) head.Children.Add(new TextBlock { Text = line.Name, FontSize = 12, FontWeight = FontWeights.SemiBold });
            head.Children.Add(new TextBlock { Text = line.Time, FontSize = 11, Foreground = new SolidColorBrush(Color.FromArgb(150, 255, 255, 255)) });
            block.Children.Add(head);
            block.Children.Add(new Border
            {
                Background = line.Own ? new SolidColorBrush(Color.FromArgb(200, 0x00, 0x5F, 0xB8)) : Glass,
                CornerRadius = new CornerRadius(10),
                Padding = new Thickness(10, 7, 10, 7),
                MaxWidth = 260,
                Child = new TextBlock { Text = line.Text, TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true },
            });
            chatLines.Children.Add(block);
        }
        DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, () => chatScroll.ChangeView(null, chatScroll.ScrollableHeight, null));
    }

    private void BuildPeople()
    {
        sidePanel.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        sidePanel.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        sidePanel.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        sidePanel.Children.Add(Header(L("People"), "people"));
        peopleScroll ??= new ScrollViewer { Content = peopleList };
        Grid.SetRow(peopleScroll, 1);
        sidePanel.Children.Add(Free(peopleScroll));
        if (inviteLink == null)
        {
            inviteLink = new HyperlinkButton { Content = L("Copy guest link"), Margin = new Thickness(8) };
            inviteLink.Click += (_, _) => Invite();
        }
        Grid.SetRow(inviteLink, 2);
        sidePanel.Children.Add(Free(inviteLink));
        peopleSignature = "";
    }

    private void UpdatePeople(MeetingView v)
    {
        var signature = string.Join("|", v.Lobby.Select(g => g.Id)) + "#" + v.Moderator + "#" +
            string.Join("|", v.People.Select(p => $"{p.Identity}:{p.Name}:{p.Microphone}:{p.Camera != null}:{p.Screen != null}:{p.Hand}:{p.Moderator}"));
        if (signature == peopleSignature) return;
        peopleSignature = signature;
        peopleList.Children.Clear();
        void Section(string title) => peopleList.Children.Add(new TextBlock { Text = title, FontSize = 12, FontWeight = FontWeights.SemiBold, Foreground = new SolidColorBrush(Color.FromArgb(170, 255, 255, 255)), Margin = new Thickness(0, 12, 0, 4) });
        if (v.Moderator && v.Lobby.Length > 0)
        {
            Section(L("In the lobby"));
            foreach (var g in v.Lobby)
            {
                var row = new Grid { ColumnSpacing = 6 };
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                row.Children.Add(new TextBlock { Text = g.Name, VerticalAlignment = VerticalAlignment.Center, TextTrimming = TextTrimming.CharacterEllipsis });
                var admit = Plain(L("Let in"), () => Engine.MeetingAdmit(g.Id, true), true);
                var deny = Ui.IconButton("\uE711", L("Decline"), () => Engine.MeetingAdmit(g.Id, false), 12);
                Grid.SetColumn(admit, 1);
                Grid.SetColumn(deny, 2);
                row.Children.Add(admit);
                row.Children.Add(deny);
                peopleList.Children.Add(row);
            }
        }
        var hands = v.People.Where(p => p.Hand).ToArray();
        if (hands.Length > 0)
        {
            Section(L("Hand raised"));
            foreach (var p in hands) peopleList.Children.Add(PersonRow(p, v.Moderator));
        }
        Section(L("In the meeting (%@)", v.People.Length.ToString()));
        foreach (var p in v.People) peopleList.Children.Add(PersonRow(p, v.Moderator));
    }

    private UIElement PersonRow(MeetingPersonView p, bool moderator)
    {
        var row = new Grid { ColumnSpacing = 10, Padding = new Thickness(0, 4, 0, 4) };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.Children.Add(PersonTile.Face(p, 28));
        var names = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        names.Children.Add(new TextBlock { Text = p.Own ? L("%@ (you)", p.Name) : p.Name, TextTrimming = TextTrimming.CharacterEllipsis });
        var roles = new[] { p.Moderator ? L("Moderator") : null, p.Kind == ParticipantKind.Guest ? L("Guest") : null, p.Kind == ParticipantKind.Phone ? L("Phone") : null }.OfType<string>().ToArray();
        if (roles.Length > 0) names.Children.Add(new TextBlock { Text = string.Join(" · ", roles), FontSize = 11, Foreground = new SolidColorBrush(Color.FromArgb(150, 255, 255, 255)) });
        Grid.SetColumn(names, 1);
        row.Children.Add(names);
        var marks = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, VerticalAlignment = VerticalAlignment.Center };
        if (p.Hand) marks.Children.Add(new TextBlock { Text = "✋" });
        if (p.Screen != null) marks.Children.Add(new FontIcon { Glyph = "\uE7F4", FontSize = 13 });
        marks.Children.Add(new MicMark(p.Microphone));
        if (moderator && !p.Own)
        {
            var more = Ui.IconButton("\uE712", L("Moderate"), () => { }, 12);
            more.Flyout = Moderation(p, moderator);
            marks.Children.Add(more);
        }
        Grid.SetColumn(marks, 2);
        row.Children.Add(marks);
        if (moderator && !p.Own) row.ContextFlyout = Moderation(p, moderator);
        return row;
    }

    /// What a moderator may do with someone else.
    internal MenuFlyout Moderation(MeetingPersonView p, bool moderator)
    {
        var menu = new MenuFlyout();
        if (!moderator || p.Own) return menu;
        void Item(string text, Action act)
        {
            var i = new MenuFlyoutItem { Text = text };
            i.Click += (_, _) => act();
            menu.Items.Add(i);
        }
        if (p.Microphone) Item(L("Mute"), () => Engine.MeetingMute(p.Identity, "microphone"));
        if (p.Camera != null) Item(L("Turn off camera"), () => Engine.MeetingMute(p.Identity, "camera"));
        if (p.Screen != null) Item(L("Stop screen sharing"), () => Engine.MeetingMute(p.Identity, "screen"));
        if (p.Hand) Item(L("Lower hand"), () => Engine.MeetingLowerHand(p.Identity));
        menu.Items.Add(new MenuFlyoutSeparator());
        Item(L("Remove from the meeting"), () => Engine.MeetingRemove(p.Identity));
        return menu;
    }

    private void UpdateCaptions(MeetingView v)
    {
        var lines = v.Captions ? v.Lines.TakeLast(3).ToArray() : Array.Empty<CaptionView>();
        captionsBox.Visibility = lines.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
        captionsText.Blocks.Clear();
        foreach (var line in lines)
        {
            var p = new Paragraph();
            p.Inlines.Add(new Run { Text = line.Name + ": ", FontWeight = FontWeights.SemiBold });
            p.Inlines.Add(new Run { Text = line.Text });
            captionsText.Blocks.Add(p);
        }
    }

    private void UpdateReactions(MeetingView v)
    {
        foreach (var r in v.Reactions)
        {
            if (!reactionsShown.Add(r.Id)) continue;
            var item = new StackPanel { Spacing = 2 };
            item.Children.Add(new TextBlock { Text = r.Emoji, FontSize = 40, HorizontalAlignment = HorizontalAlignment.Center });
            item.Children.Add(new Border { Background = Shade, CornerRadius = new CornerRadius(8), Padding = new Thickness(6, 1, 6, 1), HorizontalAlignment = HorizontalAlignment.Center, Child = new TextBlock { Text = r.Name, FontSize = 11, FontWeight = FontWeights.SemiBold } });
            reactionsRow.Children.Add(item);
            item.Loaded += (_, _) =>
            {
                var visual = Microsoft.UI.Xaml.Hosting.ElementCompositionPreview.GetElementVisual(item);
                var c = visual.Compositor;
                var fade = c.CreateScalarKeyFrameAnimation();
                fade.InsertKeyFrame(0f, 1f);
                fade.InsertKeyFrame(0.7f, 1f);
                fade.InsertKeyFrame(1f, 0f);
                fade.Duration = TimeSpan.FromMilliseconds(3200);
                visual.StartAnimation("Opacity", fade);
                if (Ui.Motion)
                {
                    Microsoft.UI.Xaml.Hosting.ElementCompositionPreview.SetIsTranslationEnabled(item, true);
                    var rise = c.CreateScalarKeyFrameAnimation();
                    rise.InsertKeyFrame(0f, 0f);
                    rise.InsertKeyFrame(1f, -70f);
                    rise.Duration = TimeSpan.FromMilliseconds(3200);
                    visual.StartAnimation("Translation.Y", rise);
                }
            };
            _ = Task.Delay(3300).ContinueWith(_ => DispatcherQueue.TryEnqueue(() => reactionsRow.Children.Remove(item)));
        }
        if (reactionsShown.Count > 200) reactionsShown.IntersectWith(v.Reactions.Select(r => r.Id));
    }

    // Dialogs, sharing, the guest link.

    private async Task PickScreen()
    {
        var screens = Engine.MeetingScreenSources(false);
        var windows = Engine.MeetingScreenSources(true);
        var list = new ListView { SelectionMode = ListViewSelectionMode.Single, MaxHeight = 420 };
        var choices = new List<(bool Window, ScreenSourceView Source)>();
        foreach (var s in screens)
        {
            list.Items.Add(new TextBlock { Text = s.Title.Length > 0 ? s.Title : L("Screen %@", (choices.Count + 1).ToString()) });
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
            XamlRoot = root.XamlRoot,
            RequestedTheme = ElementTheme.Dark,
        };
        if (await dialog.ShowAsync() != ContentDialogResult.Primary || list.SelectedIndex < 0) return;
        var (window, source) = choices[list.SelectedIndex];
        Engine.MeetingShareScreen(window, source.Id);
    }

    private async Task DialIn(MeetingView v)
    {
        var panel = new StackPanel { Spacing = 8, MinWidth = 340 };
        if (v.Link is string link)
        {
            panel.Children.Add(new TextBlock { Text = L("Link"), FontSize = 12, FontWeight = FontWeights.SemiBold });
            var row = new Grid { ColumnSpacing = 8 };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.Children.Add(new TextBlock { Text = link, IsTextSelectionEnabled = true, TextTrimming = TextTrimming.CharacterEllipsis, VerticalAlignment = VerticalAlignment.Center });
            var copy = Plain(L("Copy"), () => Copy(link));
            Grid.SetColumn(copy, 1);
            row.Children.Add(copy);
            panel.Children.Add(row);
        }
        if (v.DialIn is DialInView dial)
        {
            panel.Children.Add(new TextBlock { Text = L("By phone"), FontSize = 12, FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 8, 0, 0) });
            foreach (var n in dial.Numbers) panel.Children.Add(new TextBlock { Text = n, IsTextSelectionEnabled = true });
            panel.Children.Add(new TextBlock { Text = L("PIN: %@", dial.Pin), IsTextSelectionEnabled = true });
        }
        var dialog = new ContentDialog { Title = L("Dial-in and link"), Content = panel, CloseButtonText = L("Done"), XamlRoot = root.XamlRoot, RequestedTheme = ElementTheme.Dark };
        await dialog.ShowAsync();
    }

    private void Invite()
    {
        if (view?.GuestLink is string link)
        {
            Copy(link);
            Say(L("The guest link is copied."));
            return;
        }
        inviting = true;
        Engine.MeetingInvite();
    }

    private static void Copy(string text)
    {
        var package = new DataPackage();
        package.SetText(text);
        Clipboard.SetContent(package);
    }

    // The small window.

    public void ShowMini()
    {
        if (!IsIn || mini != null || view == null) return;
        mini = new MiniMeeting(this, Engine, Camera);
        mini.Closed += (_, _) => mini = null;
        mini.Show(view);
        mini.Activate();
    }

    private void HideMini()
    {
        var m = mini;
        mini = null;
        m?.Close();
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(nint hwnd);
}

/// A round button of the meeting's bar: a glyph (or a short text), white on glass when on,
/// red and crossed out when off, in the accent colour while active.
internal sealed class RoundButton : Button
{
    private readonly Microsoft.UI.Xaml.Shapes.Line slash = new() { X1 = 11, Y1 = 11, X2 = 29, Y2 = 29, StrokeThickness = 2, Visibility = Visibility.Collapsed, IsHitTestVisible = false };
    private readonly FrameworkElement face;

    public RoundButton(string glyph, string tip, string? text = null)
    {
        Width = 40;
        Height = 40;
        Padding = new Thickness(0);
        CornerRadius = new CornerRadius(20);
        BorderThickness = new Thickness(0);
        face = text != null
            ? new TextBlock { Text = text, FontSize = text.Length > 1 ? 12 : 17, FontWeight = FontWeights.Bold, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center }
            : new FontIcon { Glyph = glyph, FontSize = 15 };
        var grid = new Grid { Width = 40, Height = 40 };
        grid.Children.Add(face);
        grid.Children.Add(slash);
        Content = grid;
        ToolTipService.SetToolTip(this, tip);
        AutomationProperties.SetName(this, tip);
        Set(on: true);
    }

    public void Set(bool on, bool accent = false)
    {
        var fore = on ? new SolidColorBrush(Colors.White) : new SolidColorBrush(Color.FromArgb(255, 0xD1, 0x34, 0x38));
        Background = accent ? new SolidColorBrush(Color.FromArgb(220, 0x00, 0x78, 0xD4)) : on ? new SolidColorBrush(Color.FromArgb(28, 255, 255, 255)) : new SolidColorBrush(Color.FromArgb(240, 255, 255, 255));
        if (face is FontIcon icon) icon.Foreground = fore;
        if (face is TextBlock t) t.Foreground = fore;
        slash.Stroke = fore;
        slash.Visibility = on ? Visibility.Collapsed : Visibility.Visible;
    }
}

/// A small microphone mark, crossed out in red while muted.
internal sealed class MicMark : Grid
{
    public MicMark(bool on)
    {
        var color = on ? new SolidColorBrush(Color.FromArgb(170, 255, 255, 255)) : new SolidColorBrush(Color.FromArgb(255, 0xE8, 0x48, 0x4C));
        Width = 16;
        Height = 16;
        Children.Add(new FontIcon { Glyph = "\uE720", FontSize = 13, Foreground = color });
        if (!on) Children.Add(new Microsoft.UI.Xaml.Shapes.Line { X1 = 2, Y1 = 2, X2 = 14, Y2 = 14, Stroke = color, StrokeThickness = 1.5 });
    }
}

/// One person of the meeting: their camera, else their face; name, muted, hand and connection.
internal sealed class PersonTile : Grid
{
    private readonly MeetingWindow window;
    private readonly VideoSurface video;
    private readonly Grid faceHost = new();
    private readonly Grid label = new() { HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(8) };
    private readonly TextBlock hand = new() { Text = "✋", FontSize = 20, HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(8) };
    private readonly Border ring = new() { BorderThickness = new Thickness(3), CornerRadius = new CornerRadius(12), IsHitTestVisible = false };
    private MeetingPersonView? person;
    private bool moderator;
    private string faceShown = "";

    public PersonTile(MeetingWindow window, Engine engine, Camera camera)
    {
        this.window = window;
        CornerRadius = new CornerRadius(12);
        video = new VideoSurface(engine, camera);
        Children.Add(faceHost);
        Children.Add(video);
        Children.Add(label);
        Children.Add(hand);
        Children.Add(ring);
        ContextRequested += (_, e) =>
        {
            if (person == null || !moderator || person.Own) return;
            window.Moderation(person, moderator).ShowAt(this, new FlyoutShowOptions { Position = e.TryGetPosition(this, out var at) ? at : (Windows.Foundation.Point?)null });
            e.Handled = true;
        };
    }

    public void Update(MeetingPersonView p, bool moderator)
    {
        var before = person;
        person = p;
        this.moderator = moderator;
        Background = new SolidColorBrush(Color.FromArgb(72, (byte)(p.Color >> 16), (byte)(p.Color >> 8), (byte)p.Color));
        video.Source = p.Camera is string key ? (p.Own ? (VideoSource)new VideoSource.Own() : new VideoSource.Remote(key)) : null;
        video.Mirrored = p.Own;
        video.Visibility = p.Camera != null ? Visibility.Visible : Visibility.Collapsed;
        var face = $"{p.Initials}|{p.Image}|{p.Kind}";
        if (face != faceShown)
        {
            faceShown = face;
            faceHost.Children.Clear();
            var f = Face(p, 72);
            f.HorizontalAlignment = HorizontalAlignment.Center;
            f.VerticalAlignment = VerticalAlignment.Center;
            faceHost.Children.Add(new Viewbox { MaxWidth = 96, MaxHeight = 96, Child = f });
        }
        if (before == null || before.Name != p.Name || before.Microphone != p.Microphone || before.Quality != p.Quality || before.Own != p.Own)
        {
            label.Children.Clear();
            label.Children.Add(NameLabel(p.Own ? L("%@ (you)", p.Name) : p.Name, !p.Microphone, p.Quality is "poor" or "lost"));
        }
        hand.Visibility = p.Hand ? Visibility.Visible : Visibility.Collapsed;
        ring.BorderBrush = p.Speaking ? new SolidColorBrush(Color.FromArgb(255, 0x3B, 0xC4, 0x5A)) : new SolidColorBrush(Colors.Transparent);
        AutomationProperties.SetName(this, p.Name + (p.Microphone ? "" : L(", muted")) + (p.Hand ? L(", hand raised") : ""));
    }

    public void Release() => video.Source = null;

    public static UIElement NameLabel(string text, bool muted, bool weak = false)
    {
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 5 };
        if (muted) row.Children.Add(new MicMark(false));
        row.Children.Add(new TextBlock { Text = text, FontSize = 12, FontWeight = FontWeights.SemiBold, TextTrimming = TextTrimming.CharacterEllipsis, MaxWidth = 220 });
        if (weak)
        {
            var w = new FontIcon { Glyph = "\uE871", FontSize = 12 };
            ToolTipService.SetToolTip(w, L("Weak connection"));
            row.Children.Add(w);
        }
        return new Border { Background = new SolidColorBrush(Color.FromArgb(150, 0, 0, 0)), CornerRadius = new CornerRadius(12), Padding = new Thickness(8, 4, 8, 4), HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(8), Child = row };
    }

    /// A round face: the person's photo, else their initials (a phone for callers).
    public static FrameworkElement Face(MeetingPersonView p, double size)
    {
        var circle = new Grid { Width = size, Height = size };
        circle.Children.Add(new Microsoft.UI.Xaml.Shapes.Ellipse { Fill = Ui.Brush(p.Color) });
        if (p.Kind == ParticipantKind.Phone)
            circle.Children.Add(new FontIcon { Glyph = "\uE717", FontSize = size * 0.38, Foreground = new SolidColorBrush(Colors.White) });
        else
            circle.Children.Add(new TextBlock { Text = p.Initials, FontSize = size * 0.38, FontWeight = FontWeights.SemiBold, Foreground = new SolidColorBrush(Colors.White), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center });
        if (p.Image is string path)
        {
            var photo = new Microsoft.UI.Xaml.Shapes.Ellipse { Fill = new ImageBrush { ImageSource = new BitmapImage(new Uri(path)) { DecodePixelWidth = (int)(size * 2) }, Stretch = Stretch.UniformToFill } };
            circle.Children.Add(photo);
        }
        AutomationProperties.SetName(circle, p.Name);
        return circle;
    }
}

/// Above every window while the meeting's own is minimised: who speaks, mute, camera, screen, leave.
internal sealed class MiniMeeting : Window
{
    private readonly MeetingWindow meeting;
    private readonly Grid root = new() { RequestedTheme = ElementTheme.Dark, Background = new SolidColorBrush(Color.FromArgb(255, 0x16, 0x16, 0x18)) };
    private readonly VideoSurface video;
    private readonly Grid face = new();
    private readonly TextBlock name = new() { FontSize = 12, FontWeight = FontWeights.SemiBold, Margin = new Thickness(10, 8, 10, 0), TextTrimming = TextTrimming.CharacterEllipsis };
    private readonly RoundButton mic = new("\uE720", L("Microphone"));
    private readonly RoundButton cam = new("\uE714", L("Camera"));
    private readonly RoundButton screen = new("\uE7F4", L("Share screen"));
    private string faceShown = "";

    public MiniMeeting(MeetingWindow meeting, Engine engine, Camera camera)
    {
        this.meeting = meeting;
        Title = L("Meeting");
        video = new VideoSurface(engine, camera);
        AppWindow.SetPresenter(AppWindowPresenterKind.CompactOverlay);
        AppWindow.Resize(new SizeInt32(400, 260));
        root.Children.Add(face);
        root.Children.Add(video);
        root.Children.Add(name);
        var bar = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(0, 0, 0, 10) };
        mic.Click += (_, _) => meeting.ToggleMicrophone();
        cam.Click += (_, _) => meeting.ToggleCamera();
        screen.Click += (_, _) => meeting.ToggleScreen();
        var back = new RoundButton("\uE73F", L("Back to meeting"));
        back.Click += (_, _) => meeting.Front();
        var leave = new RoundButton("\uE778", L("Leave"));
        leave.Background = new SolidColorBrush(Color.FromArgb(255, 0xD1, 0x34, 0x38));
        leave.Click += (_, _) => meeting.Leave();
        bar.Children.Add(mic);
        bar.Children.Add(cam);
        bar.Children.Add(screen);
        bar.Children.Add(back);
        bar.Children.Add(leave);
        root.Children.Add(bar);
        root.DoubleTapped += (_, _) => meeting.Front();
        Content = root;
    }

    public void Show(MeetingView v)
    {
        mic.Set(on: v.Microphone);
        cam.Set(on: v.Camera);
        screen.Set(on: true, accent: v.Screen);
        var screenTip = v.Screen ? L("Stop screen sharing") : L("Share screen");
        ToolTipService.SetToolTip(screen, screenTip);
        AutomationProperties.SetName(screen, screenTip);
        if (v.Stage is string stage)
        {
            video.Source = new VideoSource.Remote(stage);
            video.Fit = true;
            video.Visibility = Visibility.Visible;
            name.Text = v.People.FirstOrDefault(p => p.Screen == stage)?.Name ?? "";
            return;
        }
        var person = v.People.FirstOrDefault(p => p.Identity == v.Speaker) ?? v.People.FirstOrDefault(p => !p.Own) ?? v.People.FirstOrDefault();
        if (person == null) return;
        name.Text = person.Own ? L("You") : person.Name;
        video.Fit = false;
        video.Source = person.Camera is string key ? (person.Own ? new VideoSource.Own() : new VideoSource.Remote(key)) : null;
        video.Mirrored = person.Own;
        video.Visibility = person.Camera != null ? Visibility.Visible : Visibility.Collapsed;
        var shownKey = person.Identity + person.Image;
        if (shownKey != faceShown)
        {
            faceShown = shownKey;
            face.Children.Clear();
            var f = PersonTile.Face(person, 72);
            f.HorizontalAlignment = HorizontalAlignment.Center;
            f.VerticalAlignment = VerticalAlignment.Center;
            face.Children.Add(f);
        }
    }
}
