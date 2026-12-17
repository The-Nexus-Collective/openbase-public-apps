using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace MailApp;

/// The dialogs of one window. One at a time, as WinUI allows.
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

    /// Asks before something that cannot be taken back; true when the person goes ahead.
    public async Task<bool> Confirm(string title, string action)
    {
        var dialog = new ContentDialog
        {
            Title = title,
            PrimaryButtonText = action,
            CloseButtonText = L("Cancel"),
            DefaultButton = ContentDialogButton.Close,
        };
        return await Show(dialog) == ContentDialogResult.Primary;
    }
}
