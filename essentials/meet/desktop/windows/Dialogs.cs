using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using uniffi.openmeet_engine;
using Windows.System;

namespace MeetApp;

/// The questions a window asks: a new meeting, joining with a code, planning one, its people and
/// recordings, and whether a meeting goes or ends for everyone. One dialog at a time, as WinUI allows.
internal sealed partial class Dialogs(FrameworkElement root)
{
    private bool open;

    public bool Open => open;

    /// Shows a dialog over the window; none while another is open.
    public async Task<ContentDialogResult> Show(ContentDialog dialog)
    {
        if (open || root.XamlRoot == null) return ContentDialogResult.None;
        open = true;
        dialog.XamlRoot = root.XamlRoot;
        dialog.RequestedTheme = root.ActualTheme;
        try
        {
            return await dialog.ShowAsync();
        }
        finally
        {
            open = false;
        }
    }

    /// Asks before something that others notice or that cannot be taken back.
    public async Task<bool> Confirm(string question, string? consequence, string yes)
    {
        var dialog = new ContentDialog
        {
            Title = question,
            Content = consequence == null ? null : Ui.Label(consequence, 14, Ui.Secondary, wrap: true),
            PrimaryButtonText = yes,
            CloseButtonText = L("Cancel"),
            DefaultButton = ContentDialogButton.Close,
        };
        return await Show(dialog) == ContentDialogResult.Primary;
    }

    /// Something to fill in that the server may refuse: it closes once `save` went through, else
    /// it stays open and says why.
    private async Task Ask(string title, FrameworkElement form, string yes, TextBlock problem, Func<Task<string?>> save, Action<ContentDialog>? opened = null)
    {
        var dialog = new ContentDialog
        {
            Title = title,
            Content = new ScrollViewer { Content = form, MaxHeight = 560, Padding = new Thickness(0, 0, 16, 0) },
            PrimaryButtonText = yes,
            CloseButtonText = L("Cancel"),
            DefaultButton = ContentDialogButton.Primary,
        };
        dialog.Resources["ContentDialogMaxWidth"] = 600.0;
        dialog.PrimaryButtonClick += async (_, e) =>
        {
            var wait = e.GetDeferral();
            dialog.IsPrimaryButtonEnabled = false;
            var why = await save();
            e.Cancel = why != null;
            Tell(problem, why);
            dialog.IsPrimaryButtonEnabled = true;
            wait.Complete();
        };
        opened?.Invoke(dialog);
        await Show(dialog);
    }

    /// Something to read, or to change on the spot.
    private Task Sheet(string title, FrameworkElement content, Action<ContentDialog>? opened = null)
    {
        var dialog = new ContentDialog
        {
            Title = title,
            Content = new ScrollViewer { Content = content, MaxHeight = 560, Padding = new Thickness(0, 0, 16, 0) },
            CloseButtonText = L("Done"),
            DefaultButton = ContentDialogButton.Close,
        };
        dialog.Resources["ContentDialogMaxWidth"] = 640.0;
        opened?.Invoke(dialog);
        return Show(dialog);
    }

    private static TextBlock Problem()
    {
        var text = Ui.Label("", 14, Ui.Critical, wrap: true);
        text.Visibility = Visibility.Collapsed;
        return text;
    }

    private static void Tell(TextBlock problem, string? why)
    {
        problem.Text = why ?? "";
        problem.Visibility = why == null ? Visibility.Collapsed : Visibility.Visible;
    }

    private static ProgressRing Loading() => new() { IsActive = true, Width = 28, Height = 28, Margin = new Thickness(0, 24, 0, 24) };

    /// The workspaces to pick from when there are several; none with one.
    private static ComboBox? Workspaces(Model model)
    {
        var spaces = model.Workspaces;
        if (spaces.Length < 2) return null;
        var box = new ComboBox { Header = L("Workspace"), HorizontalAlignment = HorizontalAlignment.Stretch };
        foreach (var space in spaces) box.Items.Add(new ComboBoxItem { Content = space.Name, Tag = space.Id });
        var wanted = model.ShownWorkspace ?? spaces[0].Id;
        box.SelectedIndex = Math.Max(0, Array.FindIndex(spaces, s => s.Id == wanted));
        return box;
    }

    private static string? Picked(Model model, ComboBox? box) =>
        box?.SelectedItem is ComboBoxItem { Tag: string id } ? id : model.Workspaces.FirstOrDefault()?.Id;

    /// A new meeting the person hosts, in one of their workspaces; at once or for later.
    public async Task NewMeeting(Model model)
    {
        if (model.Workspaces.Length == 0) return;
        var panel = new StackPanel { Spacing = 14, MinWidth = 360 };
        var title = new TextBox { Header = L("Title"), PlaceholderText = L("Title (optional)"), MaxLength = 200 };
        panel.Children.Add(title);
        var spaces = Workspaces(model);
        if (spaces != null) panel.Children.Add(spaces);
        panel.Children.Add(Ui.Label(L("You host it. Colleagues join with the link or the code."), 12, Ui.Secondary, wrap: true));
        var plans = false;
        var plan = new HyperlinkButton { Content = L("Schedule in the calendar"), Padding = new Thickness(0) };
        panel.Children.Add(plan);
        var dialog = new ContentDialog
        {
            Title = L("New meeting"),
            Content = panel,
            PrimaryButtonText = L("Start now"),
            SecondaryButtonText = L("Create for later"),
            CloseButtonText = L("Cancel"),
            DefaultButton = ContentDialogButton.Primary,
        };
        title.Loaded += (_, _) => title.Focus(FocusState.Programmatic);
        plan.Click += (_, _) =>
        {
            plans = true;
            dialog.Hide();
        };
        var answer = await Show(dialog);
        if (Picked(model, spaces) is not string workspace) return;
        if (plans) await Plan(model, workspace, null, title.Text.Trim());
        if (answer == ContentDialogResult.None) return;
        model.Engine.Create(workspace, title.Text.Trim(), answer == ContentDialogResult.Primary);
    }

    /// Getting into a meeting by its code or link.
    public async Task Join(Model model)
    {
        if (model.Workspaces.Length == 0) return;
        var panel = new StackPanel { Spacing = 14, MinWidth = 360 };
        var code = new TextBox { Header = L("Code"), PlaceholderText = L("abc-defg-hij or a link"), IsSpellCheckEnabled = false, IsTextPredictionEnabled = false };
        panel.Children.Add(code);
        panel.Children.Add(Ui.Label(L("The code is in the meeting's link."), 12, Ui.Secondary, wrap: true));
        var spaces = Workspaces(model);
        if (spaces != null) panel.Children.Add(spaces);
        var dialog = new ContentDialog
        {
            Title = L("Join with a code"),
            Content = panel,
            PrimaryButtonText = L("Join"),
            CloseButtonText = L("Cancel"),
            DefaultButton = ContentDialogButton.Primary,
            IsPrimaryButtonEnabled = false,
        };
        code.TextChanged += (_, _) => dialog.IsPrimaryButtonEnabled = code.Text.Trim().Length > 0;
        code.KeyDown += (_, e) =>
        {
            if (e.Key != VirtualKey.Enter || code.Text.Trim().Length == 0) return;
            e.Handled = true;
            dialog.Hide();
            Enter(model, code.Text, spaces);
        };
        code.Loaded += (_, _) => code.Focus(FocusState.Programmatic);
        if (await Show(dialog) == ContentDialogResult.Primary) Enter(model, code.Text, spaces);
    }

    private static void Enter(Model model, string code, ComboBox? spaces)
    {
        var text = code.Trim();
        if (text.Length > 0 && Picked(model, spaces) is string workspace) model.Engine.Enter(workspace, text, false);
    }

    /// Asks before the meeting goes; its links stop working.
    public async Task Delete(Model model, RoomView room)
    {
        var consequence = room.Planned ? L("The event is cancelled in the calendar and everyone invited is told. This cannot be undone.") : L("Its links stop working.");
        if (await Confirm(L("Delete this meeting?"), consequence, L("Delete"))) model.Engine.Remove(room.Key);
    }

    /// Asks before a running meeting ends for everyone in it.
    public async Task End(Model model, RoomView room)
    {
        if (await Confirm(L("End the meeting for everyone?"), L("Everyone in it is disconnected."), L("End for everyone"))) model.Engine.End(room.Key);
    }
}
