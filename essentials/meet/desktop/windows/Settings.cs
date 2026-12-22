using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using uniffi.openmeet_engine;

namespace MeetApp;

/// How the person goes into the calls of a workspace, kept by Meet for every device; for the
/// workspace's admins also which apps may write along and how long their sound stays.
internal sealed partial class Dialogs
{
    /// 0 deletes the sound once the transcript is written.
    private static readonly uint[] SoundDays = [0, 7, 30, 90, 365];

    public Task Settings(Model model)
    {
        var body = new StackPanel { Spacing = 14, Width = 500 };
        var spaces = Workspaces(model);
        var own = new StackPanel { Spacing = 10 };
        var admin = new StackPanel { Spacing = 10 };
        if (spaces != null) body.Children.Add(spaces);
        body.Children.Add(own);
        body.Children.Add(admin);
        if (spaces != null) spaces.SelectionChanged += (_, _) => Draw();
        Draw();
        return Sheet(L("Settings"), body);

        void Draw()
        {
            own.Children.Clear();
            admin.Children.Clear();
            if (Picked(model, spaces) is not string workspace) return;
            own.Children.Add(Ui.Label(L("When joining"), 16, bold: true));
            var now = model.Workspaces.FirstOrDefault(w => w.Id == workspace)?.Preferences ?? new JoinPreferences(true, true, false, false);
            void Change(Func<JoinPreferences, JoinPreferences> change) => model.Engine.SavePreferences(workspace, now = change(now));
            own.Children.Add(Switch(L("Camera on"), now.Camera, on => Change(p => p with { Camera = on })));
            own.Children.Add(Switch(L("Microphone on"), now.Microphone, on => Change(p => p with { Microphone = on })));
            own.Children.Add(Switch(L("Join without the preview"), now.SkipPreview, on => Change(p => p with { SkipPreview = on })));
            own.Children.Add(Ui.Label(L("Straight into the meeting with your default devices."), 12, Ui.Secondary, wrap: true));
            var layout = new ComboBox { Header = L("Layout"), MinWidth = 220 };
            layout.Items.Add(L("Tiles"));
            layout.Items.Add(L("Speaker view"));
            layout.SelectedIndex = now.SpeakerLayout ? 1 : 0;
            layout.SelectionChanged += (_, _) => Change(p => p with { SpeakerLayout = layout.SelectedIndex == 1 });
            own.Children.Add(layout);
            _ = Admin(workspace, null);
        }

        // Only the workspace's admins get an answer; for everyone else the section stays away.
        async Task Admin(string workspace, string? problem)
        {
            var (writers, _) = await model.Ask(engine => engine.Transcribers(workspace));
            if (Picked(model, spaces) != workspace) return;
            admin.Children.Clear();
            if (writers == null) return;
            admin.Children.Add(Ui.Label(L("Apps that may transcribe meetings"), 16, bold: true));
            if (writers.Apps.Length == 0) admin.Children.Add(Ui.Label(L("No app in the workspace asks for this."), 14, Ui.Secondary, wrap: true));
            foreach (var app in writers.Apps)
            {
                admin.Children.Add(Switch(app.Name, app.Allowed, on => _ = Save(workspace, engine => engine.AllowTranscriber(workspace, app.Id, on))));
            }
            admin.Children.Add(Ui.Label(L("An allowed app can capture each person’s sound in meetings and turn it into a transcript. Everyone in the meeting then sees “Transcript”."), 12, Ui.Secondary, wrap: true));
            uint[] days = SoundDays.Contains(writers.SoundDays) ? SoundDays : [.. SoundDays, writers.SoundDays];
            var keep = new ComboBox { Header = L("Keep the sound"), MinWidth = 220 };
            foreach (var d in days) keep.Items.Add(d switch { 0 => L("Only until the transcript is done"), 365 => L("One year"), _ => L("%@ days", N(d)) });
            keep.SelectedIndex = Array.IndexOf(days, writers.SoundDays);
            keep.SelectionChanged += (_, _) =>
            {
                var chosen = days[keep.SelectedIndex];
                _ = Save(workspace, engine => engine.KeepSound(workspace, chosen));
            };
            admin.Children.Add(keep);
            admin.Children.Add(Ui.Label(L("The sound of a transcript is deleted after this; the transcript stays.") + " " + L("Only workspace admins see and change this."), 12, Ui.Secondary, wrap: true));
            if (problem != null) admin.Children.Add(Ui.Label(problem, 14, Ui.Critical, wrap: true));
        }

        async Task Save(string workspace, Action<Engine> work) => await Admin(workspace, await model.Do(work));

        static ToggleSwitch Switch(string text, bool on, Action<bool> changed)
        {
            var toggle = new ToggleSwitch { Header = text, IsOn = on };
            toggle.Toggled += (_, _) => changed(toggle.IsOn);
            return toggle;
        }
    }
}
