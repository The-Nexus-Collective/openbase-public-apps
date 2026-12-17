using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using uniffi.openmeet_engine;
using Windows.System;

namespace MeetApp;

/// The questions a window asks: a new meeting, joining with a code, and whether a meeting goes
/// or ends for everyone. One dialog at a time, as WinUI allows.
internal sealed class Dialogs(FrameworkElement root)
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
        var answer = await Show(dialog);
        if (answer == ContentDialogResult.None || Picked(model, spaces) is not string workspace) return;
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
        var dialog = new ContentDialog
        {
            Title = L("Delete this meeting?"),
            Content = Ui.Label(L("Its links stop working."), 14, Ui.Secondary, wrap: true),
            PrimaryButtonText = L("Delete"),
            CloseButtonText = L("Cancel"),
            DefaultButton = ContentDialogButton.Close,
        };
        if (await Show(dialog) == ContentDialogResult.Primary) model.Engine.Remove(room.Key);
    }

    /// Asks before a running meeting ends for everyone in it.
    public async Task End(Model model, RoomView room)
    {
        var dialog = new ContentDialog
        {
            Title = L("End the meeting for everyone?"),
            PrimaryButtonText = L("End for everyone"),
            CloseButtonText = L("Cancel"),
            DefaultButton = ContentDialogButton.Close,
        };
        if (await Show(dialog) == ContentDialogResult.Primary) model.Engine.End(room.Key);
    }
}
