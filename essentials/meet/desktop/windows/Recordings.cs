using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using uniffi.openmeet_engine;
using Windows.Graphics;
using Windows.Storage.Pickers;

namespace MeetApp;

internal sealed partial class Dialogs
{
    /// The recordings of the person's meetings, the newest first.
    public Task Recordings(Model model)
    {
        var body = new StackPanel { Spacing = 12, Width = 520 };
        ContentDialog? dialog = null;
        var rooms = model.Home.Meetings.Where(m => m.HasRecording).OrderByDescending(m => m.Recent).ToArray();
        if (rooms.Length == 0)
        {
            body.Children.Add(Ui.Label(L("No recordings yet"), 14, bold: true));
            body.Children.Add(Ui.Label(L("Hosts record a meeting with the record button in the call. Finished recordings show up here, and you are notified."), 14, Ui.Secondary, wrap: true));
        }
        foreach (var room in rooms)
        {
            body.Children.Add(MeetApp.Recordings.Row(model, room.Key, room.Title.Length > 0 ? room.Title : room.Code, room.Origin, null, () =>
            {
                dialog?.Hide();
                model.Selected = room.Key;
            }));
        }
        return Sheet(L("Recordings"), body, d => dialog = d);
    }
}

/// One recording: watching it, saving it as a file and, in the list of all, opening its meeting.
internal static class Recordings
{
    private static readonly HttpClient Http = new();

    public static Grid Row(Model model, string key, string title, string? detail, RecordingView? recording, Action? open)
    {
        var row = new Grid { ColumnSpacing = 10 };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var icon = Ui.Icon("\uE8B2", 16, Ui.Secondary);
        icon.VerticalAlignment = VerticalAlignment.Center;
        row.Children.Add(icon);
        var words = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        words.Children.Add(Ui.Label(open == null ? L("Recording") : title));
        if (recording != null)
        {
            var size = Texts.Size(recording.Size);
            detail = recording.At is long at ? L("%1$@ · %2$@", Texts.Local(at).ToString("g", Culture), size) : size;
        }
        if (detail is { Length: > 0 }) words.Children.Add(Ui.Label(detail, 12, Ui.Secondary));
        Grid.SetColumn(words, 1);
        row.Children.Add(words);
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 2, VerticalAlignment = VerticalAlignment.Center };
        var busy = new ProgressRing { Width = 16, Height = 16, IsActive = false, Margin = new Thickness(0, 0, 6, 0) };
        buttons.Children.Add(busy);
        void Add(string glyph, string text, Func<Task> work)
        {
            buttons.Children.Add(Ui.IconButton(glyph, text, async () =>
            {
                if (busy.IsActive) return;
                busy.IsActive = true;
                await work();
                busy.IsActive = false;
            }));
        }
        Add("\uE768", L("Play"), () => Play(model, key, title));
        Add("\uE896", L("Download"), () => Save(model, key, recording?.Name ?? title + ".mp4"));
        if (open != null) buttons.Children.Add(Ui.IconButton("\uE8A7", L("Open meeting"), open));
        Grid.SetColumn(buttons, 2);
        row.Children.Add(buttons);
        return row;
    }

    private static async Task<Uri?> Link(Model model, string key)
    {
        var (link, why) = await model.Ask(engine => engine.RecordingLink(key));
        if (why != null) model.Say(why);
        return Uri.TryCreate(link, UriKind.Absolute, out var uri) ? uri : null;
    }

    private static async Task Play(Model model, string key, string title)
    {
        if (await Link(model, key) is Uri uri && !model.Closed) new Player(title, uri).Activate();
    }

    private static async Task Save(Model model, string key, string name)
    {
        var safe = string.Concat(name.Select(c => Path.GetInvalidFileNameChars().Contains(c) ? '-' : c));
        var extension = Path.GetExtension(safe) is { Length: > 1 } own ? own : ".mp4";
        var picker = new FileSavePicker { SuggestedFileName = Path.GetFileNameWithoutExtension(safe), SuggestedStartLocation = PickerLocationId.Downloads };
        picker.FileTypeChoices.Add(L("Recording"), [extension]);
        WinRT.Interop.InitializeWithWindow.Initialize(picker, MainWindow.Handle);
        try
        {
            if (await Link(model, key) is not Uri uri || await picker.PickSaveFileAsync() is not { } to) return;
            // Beside the file first: a download that stops halfway leaves no broken recording.
            var part = to.Path + ".part";
            try
            {
                using var answer = await Http.GetAsync(uri, HttpCompletionOption.ResponseHeadersRead);
                answer.EnsureSuccessStatusCode();
                await using var from = await answer.Content.ReadAsStreamAsync();
                await using (var file = File.Create(part)) await from.CopyToAsync(file);
                File.Move(part, to.Path, true);
            }
            finally
            {
                File.Delete(part);
                // The picker made an empty file; one that got no recording goes again.
                if (new FileInfo(to.Path) is { Exists: true, Length: 0 } empty) empty.Delete();
            }
            model.Say(L("Saved"));
        }
        catch (Exception e) when (e is HttpRequestException or IOException or UnauthorizedAccessException or TaskCanceledException or System.Runtime.InteropServices.COMException)
        {
            model.Say(L("The recording could not be saved."));
        }
    }
}

/// A recording playing in a window of its own.
internal sealed partial class Player : Window
{
    public Player(string title, Uri recording)
    {
        Title = title;
        var icon = Path.Combine(AppContext.BaseDirectory, "meet.ico");
        if (File.Exists(icon)) AppWindow.SetIcon(icon);
        var area = DisplayArea.GetFromWindowId(AppWindow.Id, DisplayAreaFallback.Nearest).WorkArea;
        AppWindow.Resize(new SizeInt32(Math.Min(area.Width * 2 / 3, 1280), Math.Min(area.Height * 2 / 3, 780)));
        var player = new Windows.Media.Playback.MediaPlayer { Source = Windows.Media.Core.MediaSource.CreateFromUri(recording), AutoPlay = true };
        var view = new MediaPlayerElement { AreTransportControlsEnabled = true };
        view.SetMediaPlayer(player);
        Content = new Grid { RequestedTheme = ElementTheme.Dark, Background = new Microsoft.UI.Xaml.Media.SolidColorBrush(Microsoft.UI.Colors.Black), Children = { view } };
        Closed += (_, _) =>
        {
            view.SetMediaPlayer(null);
            player.Dispose();
        };
    }
}
