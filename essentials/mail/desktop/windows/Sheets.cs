using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using uniffi.openmail_engine;

namespace MailApp;

/// The open mail as it came, as mail programs show it: the facts on top, then every header and
/// part. It opens while the engine holds the original and closes it again.
internal sealed class SourceDialog(Model model, Dialogs dialogs)
{
    private ContentDialog? dialog;
    private string? read;
    private string text = "";

    /// Opens, fills or closes the dialog as the open mail's original says.
    public void Follow()
    {
        if (model.Message?.Original is not OriginalView original)
        {
            dialog?.Hide();
            return;
        }
        if (dialog == null) _ = Show();
        else dialog.Content = Content(model.Message, original);
    }

    private async Task Show()
    {
        if (model.Message?.Original is not OriginalView original || dialogs.Open)
        {
            model.Engine.CloseOriginal();
            return;
        }
        var opened = new ContentDialog
        {
            Title = L("Original message"),
            SecondaryButtonText = L("Copy"),
            CloseButtonText = L("Done"),
            DefaultButton = ContentDialogButton.Close,
        };
        opened.Resources["ContentDialogMaxWidth"] = 900.0;
        opened.SecondaryButtonClick += (_, e) =>
        {
            e.Cancel = true;
            if (text.Length > 0) Ui.Copy(text);
        };
        dialog = opened;
        opened.Content = Content(model.Message, original);
        await dialogs.Show(opened);
        dialog = null;
        read = null;
        text = "";
        if (!model.Closed && model.Message?.Original != null) model.Engine.CloseOriginal();
    }

    private UIElement Content(MessageView message, OriginalView original)
    {
        var stack = new StackPanel { Spacing = 12, Width = 760 };
        var facts = new Grid { ColumnSpacing = 12, RowSpacing = 4 };
        facts.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        facts.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        void Fact(string label, string value)
        {
            var row = facts.RowDefinitions.Count;
            facts.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            var name = Ui.Label(label, 12, Ui.Secondary);
            Grid.SetRow(name, row);
            facts.Children.Add(name);
            var content = new TextBlock { Text = value, FontSize = 12, IsTextSelectionEnabled = true, TextWrapping = TextWrapping.Wrap, MaxLines = 3 };
            Grid.SetRow(content, row);
            Grid.SetColumn(content, 1);
            facts.Children.Add(content);
        }
        Fact(L("Message ID"), message.MessageId ?? "—");
        Fact(L("Created at"), Texts.FullDate(message.Date));
        Fact(L("From"), string.Join(", ", message.From.Select(p => p.Full())));
        Fact(L("To"), string.Join(", ", message.To.Select(p => p.Full())));
        Fact(L("Subject"), message.Subject);
        foreach (var check in original.Checks)
        {
            Fact(check.Method.ToUpperInvariant(), check.Domain is string domain ? check.Result.ToUpperInvariant() + " · " + domain : check.Result.ToUpperInvariant());
        }
        stack.Children.Add(facts);
        if (original.Loading)
        {
            stack.Children.Add(new ProgressRing { IsActive = true, Width = 24, Height = 24 });
        }
        else if (original.Path is string path)
        {
            if (read != path)
            {
                read = path;
                try
                {
                    text = File.ReadAllText(path);
                }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException)
                {
                    text = "";
                }
            }
            stack.Children.Add(new TextBox
            {
                Text = text,
                IsReadOnly = true,
                AcceptsReturn = true,
                TextWrapping = TextWrapping.NoWrap,
                FontFamily = new FontFamily("Cascadia Mono, Consolas"),
                FontSize = 12,
                Height = 420,
                IsSpellCheckEnabled = false,
            });
            ScrollViewer.SetHorizontalScrollBarVisibility(stack.Children[^1], ScrollBarVisibility.Auto);
            ScrollViewer.SetVerticalScrollBarVisibility(stack.Children[^1], ScrollBarVisibility.Auto);
        }
        else
        {
            stack.Children.Add(Ui.Label(original.TooLarge ? L("This mail is larger than 10 MB, too large to show its original here.") : original.Error ?? L("Could not load the mail."), 13, Ui.Secondary, wrap: true));
        }
        return stack;
    }
}

/// Where in Drive something of the open mail is saved: the person's own files and their folders.
internal sealed class DrivePicker(Model model, Dialogs dialogs)
{
    private ContentDialog? dialog;

    public void Follow()
    {
        if (model.Drive is not DriveView drive)
        {
            dialog?.Hide();
            return;
        }
        if (dialog == null) _ = Show();
        else Fill(dialog, drive);
    }

    private async Task Show()
    {
        if (model.Drive is not DriveView drive || dialogs.Open)
        {
            model.Engine.CloseDrive();
            return;
        }
        var opened = new ContentDialog
        {
            PrimaryButtonText = L("Save here"),
            CloseButtonText = L("Cancel"),
            DefaultButton = ContentDialogButton.Primary,
        };
        opened.PrimaryButtonClick += (_, _) =>
        {
            if (model.DriveItem is DriveItem item && model.Drive is DriveView now) model.Engine.SaveToDrive(item, now.Folder);
        };
        dialog = opened;
        Fill(opened, drive);
        var result = await dialogs.Show(opened);
        dialog = null;
        if (!model.Closed && result != ContentDialogResult.Primary && model.Drive != null) model.Engine.CloseDrive();
    }

    private void Fill(ContentDialog d, DriveView drive)
    {
        d.Title = drive.Path.LastOrDefault()?.Name ?? L("My files");
        d.IsPrimaryButtonEnabled = !drive.Loading && drive.Writable && model.DriveItem != null;
        var stack = new StackPanel { Spacing = 2, Width = 400, MinHeight = 280 };
        if (drive.Folder != null)
        {
            var parent = drive.Path.Length >= 2 ? drive.Path[^2].Id : null;
            var back = new HyperlinkButton { Margin = new Thickness(0, 0, 0, 6) };
            var line = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
            line.Children.Add(Ui.Icon("\uE72B", 12));
            line.Children.Add(new TextBlock { Text = L("Back") });
            back.Content = line;
            back.Click += (_, _) => model.Engine.BrowseDrive(parent);
            stack.Children.Add(back);
        }
        if (drive.Loading) stack.Children.Add(new ProgressRing { IsActive = true, Width = 24, Height = 24, Margin = new Thickness(0, 20, 0, 0) });
        else if (drive.Error is string error) stack.Children.Add(Ui.Label(error, 13, Ui.Secondary, wrap: true));
        else if (drive.Folders.Length == 0) stack.Children.Add(Ui.Label(L("No folders here"), 13, Ui.Secondary));
        foreach (var folder in drive.Folders)
        {
            var line = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10 };
            line.Children.Add(Ui.Icon("\uE8B7", 14, Ui.AccentText));
            line.Children.Add(new TextBlock { Text = folder.Name, TextTrimming = TextTrimming.CharacterEllipsis });
            var b = new Button
            {
                Content = line,
                HorizontalAlignment = HorizontalAlignment.Stretch,
                HorizontalContentAlignment = HorizontalAlignment.Left,
                Background = Ui.Clear,
                BorderThickness = new Thickness(0),
                Padding = new Thickness(8, 6, 8, 6),
            };
            var id = folder.Id;
            b.Click += (_, _) => model.Engine.BrowseDrive(id);
            stack.Children.Add(b);
        }
        d.Content = new ScrollViewer { Content = stack, MaxHeight = 460 };
    }
}

/// The person's Mail settings, as on the web: how long a sent mail can be taken back, how the
/// list looks, and per workspace the signature, recognising bookings and the mailboxes they can
/// use.
internal sealed class SettingsDialog(Model model, Dialogs dialogs)
{
    /// Signatures typed but not saved yet, by workspace.
    private readonly Dictionary<string, string> typed = [];
    private CancellationTokenSource? saving;

    public async Task Show()
    {
        var settings = model.Settings;
        var panel = new StackPanel { Spacing = 16, Width = 460 };

        var undo = new ComboBox { Header = L("Undo send"), HorizontalAlignment = HorizontalAlignment.Stretch };
        foreach (var seconds in new uint[] { 0, 5, 10, 20, 30 }.Append(settings.UndoSeconds).Distinct().Order())
        {
            var item = new ComboBoxItem { Content = seconds == 0 ? L("Off") : L("%@ seconds", N(seconds)), Tag = seconds };
            undo.Items.Add(item);
            if (seconds == settings.UndoSeconds) undo.SelectedItem = item;
        }
        undo.SelectionChanged += (_, _) =>
        {
            if (undo.SelectedItem is ComboBoxItem { Tag: uint seconds }) model.Engine.SetPreferences(seconds, model.Settings.Density, model.Settings.ReadingPane);
        };
        panel.Children.Add(undo);
        panel.Children.Add(Ui.Label(L("How long you can take a mail back after sending it."), 12, Ui.Secondary, wrap: true));

        var density = new ComboBox { Header = L("List density"), HorizontalAlignment = HorizontalAlignment.Stretch };
        foreach (var (value, text) in new[] { (Density.Comfortable, L("Default")), (Density.Compact, L("Compact")) })
        {
            var item = new ComboBoxItem { Content = text, Tag = value };
            density.Items.Add(item);
            if (value == settings.Density) density.SelectedItem = item;
        }
        density.SelectionChanged += (_, _) =>
        {
            if (density.SelectedItem is ComboBoxItem { Tag: Density value }) model.Engine.SetPreferences(model.Settings.UndoSeconds, value, model.Settings.ReadingPane);
        };
        panel.Children.Add(density);

        foreach (var workspace in settings.Workspaces) panel.Children.Add(Workspace(workspace));

        await dialogs.Show(new ContentDialog
        {
            Title = L("Settings"),
            Content = new ScrollViewer { Content = panel, MaxHeight = 580, Padding = new Thickness(0, 0, 16, 0) },
            CloseButtonText = L("Done"),
            DefaultButton = ContentDialogButton.Close,
        });
        Flush();
    }

    /// One workspace's signature, bookings and mailboxes.
    private StackPanel Workspace(WorkspaceSettingsView workspace)
    {
        var id = workspace.Workspace;
        var section = new StackPanel { Spacing = 10, Margin = new Thickness(0, 8, 0, 0) };
        section.Children.Add(new Border { Height = 1, Background = Ui.Hairline, Margin = new Thickness(0, 0, 0, 6) });
        section.Children.Add(Ui.Label(workspace.Name, 15, Ui.Primary, bold: true));
        var signature = new TextBox
        {
            Header = L("Signature"),
            Text = workspace.Signature,
            AcceptsReturn = true,
            TextWrapping = TextWrapping.Wrap,
            MinHeight = 90,
        };
        signature.TextChanged += (_, _) =>
        {
            typed[id] = signature.Text;
            _ = SaveSoon();
        };
        section.Children.Add(signature);
        var ai = new ToggleSwitch { Header = L("Recognise bookings with AI"), IsOn = workspace.AiBookings };
        ai.Toggled += (_, _) => model.Engine.SetAiBookings(id, ai.IsOn);
        section.Children.Add(ai);
        var accounts = model.Boxes.Sections.FirstOrDefault(s => s.Workspace == id)?.Accounts ?? [];
        foreach (var account in accounts)
        {
            var line = new Grid();
            line.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var who = new StackPanel();
            who.Children.Add(Ui.Label(account.Shared ? account.Name : L("Your mailbox"), 13));
            who.Children.Add(Ui.Label(account.Address, 12, Ui.Secondary));
            line.Children.Add(who);
            if (!account.CanSend)
            {
                var only = Ui.Label(L("read only"), 12, Ui.Secondary);
                only.VerticalAlignment = VerticalAlignment.Center;
                Grid.SetColumn(only, 1);
                line.Children.Add(only);
            }
            section.Children.Add(line);
        }
        section.Children.Add(Ui.Label(L("The signature is added below every new mail you write. Flights, trains, hotels, rental cars, tables and tickets from confirmations show as a card above the mail. With “Recognise bookings with AI” on, the subject, sender and text of other mail you open are sent to Anthropic’s Claude AI through OpenRouter."), 12, Ui.Secondary, wrap: true));
        return section;
    }

    /// Saves the signatures a moment after typing stops.
    private async Task SaveSoon()
    {
        saving?.Cancel();
        var mine = saving = new CancellationTokenSource();
        try
        {
            await Task.Delay(1000, mine.Token);
        }
        catch (TaskCanceledException)
        {
            return;
        }
        Flush();
    }

    private void Flush()
    {
        saving?.Cancel();
        saving = null;
        if (model.Closed) return;
        foreach (var (workspace, signature) in typed)
        {
            var saved = model.Settings.Workspaces.FirstOrDefault(w => w.Workspace == workspace)?.Signature;
            if (saved != signature) model.Engine.SetWorkspaceSettings(workspace, signature);
        }
        typed.Clear();
    }
}
