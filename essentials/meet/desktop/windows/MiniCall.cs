using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using uniffi.openmeet_engine;
using Windows.Graphics;

namespace MeetApp;

/// The call while its window is minimised or closed, small and over other programs: the shared
/// screen or who speaks, and the controls. A double click brings the call's window back.
internal sealed partial class MiniCall : Window
{
    private readonly Model model;
    private readonly VideoSurface screen;
    private readonly Tile tile;
    private readonly RoundButton mic = new("\uE720");
    private readonly RoundButton cam = new("\uE714");
    private readonly RoundButton stop = new("\uE7F4");

    public MiniCall(Model model, Camera camera, Action front)
    {
        this.model = model;
        Title = L("Picture-in-picture");
        ExtendsContentIntoTitleBar = true;
        AppWindow.SetPresenter(AppWindowPresenterKind.CompactOverlay);
        var scale = GetDpiForWindow(WinRT.Interop.WindowNative.GetWindowHandle(this)) / 96.0;
        AppWindow.Resize(new SizeInt32((int)(360 * scale), (int)(260 * scale)));
        var icon = Path.Combine(AppContext.BaseDirectory, "meet.ico");
        if (File.Exists(icon)) AppWindow.SetIcon(icon);

        var root = new Grid { RequestedTheme = ElementTheme.Dark, Background = new SolidColorBrush(CallWindow.Back) };
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        screen = new VideoSurface(model, camera) { Fit = true };
        tile = new Tile(model, camera, menu => menu, _ => []);
        root.Children.Add(tile);
        root.Children.Add(screen);
        var bar = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 8, 0, 8) };
        mic.Click += (_, _) => Act(v => model.Engine.MeetingMicrophone(!v.Microphone));
        cam.Click += (_, _) => Act(v => model.Engine.MeetingCamera(!v.Camera));
        stop.Click += (_, _) => Act(_ => model.Engine.MeetingStopScreen());
        var back = new RoundButton("\uE740");
        back.Set(true, L("Show the call"));
        back.Click += (_, _) => front();
        var leave = new RoundButton("\uE778");
        leave.Set(true, L("Leave"));
        leave.Background = new SolidColorBrush(Ui.Red);
        leave.Click += (_, _) => Act(_ => model.Engine.LeaveMeeting());
        foreach (var b in new[] { mic, cam, stop, back, leave }) bar.Children.Add(b);
        Grid.SetRow(bar, 1);
        root.Children.Add(bar);
        root.DoubleTapped += (_, _) => front();
        Content = root;
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(nint hwnd);

    private void Act(Action<MeetingView> act)
    {
        if (!model.Closed && model.Meeting is MeetingView v) act(v);
    }

    public void Show(MeetingView v)
    {
        mic.Set(v.Microphone, v.Microphone ? L("Mute") : L("Unmute"));
        cam.Set(v.Camera, v.Camera ? L("Turn camera off") : L("Turn camera on"));
        stop.Set(true, L("Stop sharing"));
        stop.Visibility = v.Screen ? Visibility.Visible : Visibility.Collapsed;
        screen.Source = v.Stage is string stage ? new VideoSource.Remote(stage) : null;
        screen.Visibility = v.Stage != null ? Visibility.Visible : Visibility.Collapsed;
        tile.Visibility = v.Stage == null ? Visibility.Visible : Visibility.Collapsed;
        if (v.Stage != null) tile.Release();
        else if (CallWindow.Featured(v) is MeetingPersonView person) tile.Update(person, false, person.Speaking);
    }
}
