using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using uniffi.calendar_engine;

namespace CalendarApp;

/// The questions the window asks before a change: which occurrences of a repeating event, and
/// whether an event goes. One dialog at a time, as WinUI allows.
internal sealed class Dialogs(FrameworkElement root)
{
    private bool open;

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

    /// Which occurrences a change to a repeating event is for; none when the person cancels. A
    /// changed repetition is never for one occurrence.
    public async Task<Scope?> AskScope(bool repeatChanged)
    {
        var choices = new RadioButtons();
        var scopes = new List<Scope>();
        if (!repeatChanged)
        {
            choices.Items.Add(L("This event"));
            scopes.Add(uniffi.calendar_engine.Scope.One);
        }
        choices.Items.Add(L("This and following events"));
        scopes.Add(uniffi.calendar_engine.Scope.Following);
        choices.Items.Add(L("All events"));
        scopes.Add(uniffi.calendar_engine.Scope.All);
        choices.SelectedIndex = 0;
        var dialog = new ContentDialog
        {
            Title = L("Change which events?"),
            Content = choices,
            PrimaryButtonText = L("Save"),
            CloseButtonText = L("Cancel"),
            DefaultButton = ContentDialogButton.Primary,
        };
        return await Show(dialog) == ContentDialogResult.Primary ? scopes[Math.Max(choices.SelectedIndex, 0)] : null;
    }

    /// Asks before the event goes: for a repeating one which occurrences, and says who is told.
    public async Task Delete(Model model, EventView ev)
    {
        var row = ev.Row;
        var panel = new StackPanel { Spacing = 12, MinWidth = 320 };
        var note = !row.Editable ? L("You will not attend; the organizer is told.")
            : ev.Guests.Any(g => !g.Room) ? L("Guests are told it is cancelled.")
            : null;
        if (note != null) panel.Children.Add(Ui.Label(note, 14, Ui.Secondary, wrap: true));
        RadioButtons? choices = null;
        Scope[] scopes = [uniffi.calendar_engine.Scope.One, uniffi.calendar_engine.Scope.Following, uniffi.calendar_engine.Scope.All];
        if (row.Recurring && row.Editable)
        {
            choices = new RadioButtons { SelectedIndex = 0 };
            choices.Items.Add(L("This event"));
            choices.Items.Add(L("This and following events"));
            choices.Items.Add(L("All events"));
            panel.Children.Add(choices);
        }
        var dialog = new ContentDialog
        {
            Title = L("Delete this event?"),
            Content = panel,
            PrimaryButtonText = L("Delete"),
            CloseButtonText = L("Cancel"),
            DefaultButton = ContentDialogButton.Close,
        };
        if (await Show(dialog) != ContentDialogResult.Primary) return;
        var scope = choices == null ? uniffi.calendar_engine.Scope.All : scopes[Math.Max(choices.SelectedIndex, 0)];
        model.Engine.Remove(row.Key, scope);
    }

    /// Saves the editor's event, after asking which occurrences when it repeats.
    public async Task Save(Model model, EditorState state)
    {
        if (state.Recurring && state.Kind == EditorState.Mode.Edit)
        {
            if (await AskScope(state.RepeatChanged) is Scope scope) model.Save(state, scope);
            return;
        }
        model.Save(state, uniffi.calendar_engine.Scope.All);
    }
}
