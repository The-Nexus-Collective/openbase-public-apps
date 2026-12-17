using Microsoft.UI.Input;
using Microsoft.UI.Text;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using uniffi.openmail_engine;
using Windows.ApplicationModel.DataTransfer;
using Windows.Graphics;
using Windows.Storage;
using Windows.Storage.Pickers;
using Windows.System;
using Windows.UI.Core;

namespace MailApp;

/// A mail written in a window of its own, as on the Mac: the addresses and the subject as lines
/// above the text, Send and the attachments in the command bar. Files dropped on it are attached;
/// Ctrl+Enter sends. Closing the window keeps what was written as a draft.
internal sealed class ComposeWindow : Window
{
    private readonly Model model;
    private readonly ComposerState state;
    private readonly Dialogs dialogs;
    private readonly Grid root = new();
    private readonly AutoSuggestBox to;
    private readonly AutoSuggestBox cc;
    private readonly AutoSuggestBox bcc;
    private readonly Grid bccLine;
    private readonly Button showBcc = new() { Background = Ui.Clear, BorderThickness = new Thickness(0), Padding = new Thickness(8, 4, 8, 4) };
    private readonly TextBox subject = new() { BorderThickness = new Thickness(0), Background = Ui.Clear, VerticalAlignment = VerticalAlignment.Center };
    private readonly TextBox text = new()
    {
        AcceptsReturn = true,
        TextWrapping = TextWrapping.Wrap,
        BorderThickness = new Thickness(0),
        Background = Ui.Clear,
        MinHeight = 240,
        FontSize = 14,
        IsSpellCheckEnabled = true,
    };
    private readonly StackPanel files = new() { Spacing = 8 };
    private readonly Border fromField = new() { VerticalAlignment = VerticalAlignment.Center };
    private readonly Grid fromLine;
    private string? shownSenders;
    private readonly Button send;
    private AutoSuggestBox? suggesting;
    private bool filling;

    /// Every composer open, so the main window can close them before the engine goes.
    public static readonly List<ComposeWindow> Open = [];

    public ComposeWindow(Model model, ComposeDraft draft)
    {
        this.model = model;
        state = new ComposerState(draft, model);
        dialogs = new Dialogs(root);
        SystemBackdrop = new MicaBackdrop();
        var icon = Path.Combine(AppContext.BaseDirectory, "mail.ico");
        if (File.Exists(icon)) AppWindow.SetIcon(icon);
        Place();

        to = Address(L("To"));
        cc = Address(L("Cc"));
        bcc = Address(L("Bcc"));
        send = new Button { Style = (Style)Application.Current.Resources["AccentButtonStyle"], VerticalAlignment = VerticalAlignment.Center };
        var sendContent = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        sendContent.Children.Add(Ui.Icon("\uE724", 13));
        sendContent.Children.Add(new TextBlock { Text = L("Send") });
        send.Content = sendContent;
        Ui.Tip(send, L("Send"));
        send.Click += (_, _) => Send();

        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        root.Children.Add(Bar());

        var fields = new StackPanel { Padding = new Thickness(20, 0, 20, 0), Background = Ui.Paper };
        fields.Children.Add(Line(L("To"), to));
        showBcc.Content = new TextBlock { Text = L("Bcc"), Foreground = Ui.Secondary };
        showBcc.Click += (_, _) =>
        {
            bccLine.Visibility = Visibility.Visible;
            showBcc.Visibility = Visibility.Collapsed;
            bcc.Focus(FocusState.Programmatic);
        };
        fields.Children.Add(Line(L("Cc"), cc, showBcc));
        bccLine = Line(L("Bcc"), bcc);
        var copies = draft.Bcc.Length > 0;
        bccLine.Visibility = copies ? Visibility.Visible : Visibility.Collapsed;
        showBcc.Visibility = copies ? Visibility.Collapsed : Visibility.Visible;
        fields.Children.Add(bccLine);
        fields.Children.Add(Line(L("Subject"), subject));
        fromLine = Line(L("From"), fromField);
        fields.Children.Add(fromLine);
        From();
        Grid.SetRow(fields, 1);
        root.Children.Add(fields);

        var page = new StackPanel { Spacing = 14, Padding = new Thickness(16, 12, 16, 16) };
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(text, L("Text"));
        page.Children.Add(text);
        page.Children.Add(files);
        if (state.Quoted is { } quoted)
        {
            // The server quotes the original below what is written; this shows what goes along.
            page.Children.Add(new Expander
            {
                Header = Ui.Label(quoted.Header, 13, Ui.Secondary),
                Content = new TextBlock { Text = quoted.Text, FontSize = 13, Foreground = Ui.Secondary, MaxLines = 12, TextWrapping = TextWrapping.Wrap, TextTrimming = TextTrimming.CharacterEllipsis, IsTextSelectionEnabled = true },
                HorizontalAlignment = HorizontalAlignment.Stretch,
                HorizontalContentAlignment = HorizontalAlignment.Left,
            });
        }
        var scroll = new ScrollViewer { Content = page, Background = Ui.Paper };
        Grid.SetRow(scroll, 2);
        root.Children.Add(scroll);
        Content = root;

        filling = true;
        to.Text = state.To;
        cc.Text = state.Cc;
        bcc.Text = state.Bcc;
        subject.Text = state.Subject;
        text.Text = state.Text;
        filling = false;
        subject.TextChanged += (_, _) =>
        {
            state.Subject = subject.Text;
            Changed();
        };
        text.TextChanged += (_, _) =>
        {
            state.Text = text.Text;
            Changed();
        };
        Files();
        Changed();

        root.AllowDrop = true;
        root.DragOver += (_, e) =>
        {
            if (e.DataView.Contains(StandardDataFormats.StorageItems)) e.AcceptedOperation = DataPackageOperation.Copy;
        };
        root.Drop += async (_, e) =>
        {
            if (!e.DataView.Contains(StandardDataFormats.StorageItems)) return;
            var deferral = e.GetDeferral();
            try
            {
                var items = await e.DataView.GetStorageItemsAsync();
                Attach(items.OfType<StorageFile>().Select(f => f.Path).Where(p => p.Length > 0));
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Runtime.InteropServices.COMException)
            {
                // A file that cannot be read is not attached.
            }
            finally
            {
                deferral.Complete();
            }
        };
        root.PreviewKeyDown += (_, e) =>
        {
            if (e.Key != VirtualKey.Enter || !Down(VirtualKey.Control)) return;
            e.Handled = true;
            Send();
        };
        var close = new KeyboardAccelerator { Key = VirtualKey.W, Modifiers = VirtualKeyModifiers.Control };
        close.Invoked += (_, e) =>
        {
            e.Handled = true;
            Close();
        };
        root.KeyboardAccelerators.Add(close);
        root.Loaded += (_, _) => (draft.To.Length == 0 ? (Control)to : text).Focus(FocusState.Programmatic);

        model.SuggestionsChanged += Suggestions;
        model.BoxesChanged += SendersChanged;
        Closed += (_, _) =>
        {
            model.SuggestionsChanged -= Suggestions;
            model.BoxesChanged -= SendersChanged;
            Open.Remove(this);
            // Closed with the button or Ctrl+W: what was written stays as a draft.
            if (state.Touched) state.Close(true);
        };
        Open.Add(this);
        Activate();
    }

    /// 760 by 640, beside the middle of the screen.
    private void Place()
    {
        var area = DisplayArea.GetFromWindowId(AppWindow.Id, DisplayAreaFallback.Primary).WorkArea;
        var scale = GetDpiForWindow(WinRT.Interop.WindowNative.GetWindowHandle(this)) / 96.0;
        var size = new SizeInt32(Math.Min((int)(760 * scale), (int)(area.Width * 0.9)), Math.Min((int)(640 * scale), (int)(area.Height * 0.9)));
        var offset = (int)(32 * scale * (Open.Count % 6));
        AppWindow.MoveAndResize(new RectInt32(area.X + (area.Width - size.Width) / 2 + offset, area.Y + (area.Height - size.Height) / 2 + offset / 2, size.Width, size.Height));
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(nint hwnd);

    private static bool Down(VirtualKey key) =>
        InputKeyboardSource.GetKeyStateForCurrentThread(key).HasFlag(CoreVirtualKeyStates.Down);

    /// Send, then attaching and throwing the draft away.
    private Grid Bar()
    {
        var bar = new Grid { Padding = new Thickness(16, 10, 16, 10), ColumnSpacing = 4 };
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        bar.Children.Add(send);
        var attach = Ui.Command("\uE723", L("Attach file"));
        attach.Click += (_, _) => _ = Pick();
        Grid.SetColumn(attach, 2);
        bar.Children.Add(attach);
        var discard = Ui.Command("\uE74D", L("Delete draft"));
        discard.Click += async (_, _) =>
        {
            if (!await dialogs.Confirm(L("Delete draft"), L("Delete draft"))) return;
            state.Close(false);
            Close();
        };
        Grid.SetColumn(discard, 3);
        bar.Children.Add(discard);
        return bar;
    }

    private static Grid Line(string label, FrameworkElement field, FrameworkElement? trailing = null)
    {
        var line = new Grid { MinHeight = 40, ColumnSpacing = 8, BorderBrush = Ui.Hairline, BorderThickness = new Thickness(0, 0, 0, 1) };
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(64) });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var name = Ui.Label(label, 14, Ui.Secondary);
        name.HorizontalAlignment = HorizontalAlignment.Right;
        name.VerticalAlignment = VerticalAlignment.Center;
        line.Children.Add(name);
        Grid.SetColumn(field, 1);
        line.Children.Add(field);
        if (trailing != null)
        {
            Grid.SetColumn(trailing, 2);
            trailing.VerticalAlignment = VerticalAlignment.Center;
            line.Children.Add(trailing);
        }
        return line;
    }

    /// An address field: typing two letters of the last address asks for suggestions.
    private AutoSuggestBox Address(string label)
    {
        var box = new AutoSuggestBox
        {
            UpdateTextOnSelect = false,
            BorderThickness = new Thickness(0),
            Background = Ui.Clear,
            VerticalAlignment = VerticalAlignment.Center,
        };
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(box, label);
        box.TextChanged += (_, e) =>
        {
            Keep(box);
            if (filling || e.Reason != AutoSuggestionBoxTextChangeReason.UserInput) return;
            suggesting = box;
            box.ItemsSource = null;
            state.Suggest(box.Text);
        };
        box.QuerySubmitted += (_, e) =>
        {
            if (e.ChosenSuggestion is not FrameworkElement { Tag: SuggestionView chosen }) return;
            box.Text = ComposerState.Picking(chosen, box.Text);
            box.ItemsSource = null;
        };
        box.LostFocus += (_, _) =>
        {
            if (suggesting == box) suggesting = null;
        };
        return box;
    }

    private void Keep(AutoSuggestBox box)
    {
        if (filling) return;
        if (box == to) state.To = box.Text;
        else if (box == cc) state.Cc = box.Text;
        else state.Bcc = box.Text;
        Changed();
    }

    /// Addresses that start like the last one typed, under the field being written.
    private void Suggestions()
    {
        if (suggesting is not AutoSuggestBox box) return;
        box.ItemsSource = model.Suggestions.Take(6).Select(s =>
        {
            var line = new StackPanel { Tag = s, Padding = new Thickness(0, 2, 0, 2) };
            line.Children.Add(Ui.Label(s.Name.Length > 0 ? s.Name : s.Address, 14));
            if (s.Name.Length > 0) line.Children.Add(Ui.Label(s.Address, 12, Ui.Secondary));
            return (FrameworkElement)line;
        }).ToList();
        box.IsSuggestionListOpen = model.Suggestions.Length > 0;
    }

    /// The address it goes out from, a choice when the person has several; drawn again only when
    /// they change, so an open choice stays open.
    private void From()
    {
        var senders = state.Senders;
        var shown = string.Join("\u0001", senders.Select(s => s.Workspace + "/" + s.Account + "/" + s.Address)) + "\u0002" + state.Sender?.Address;
        if (shown == shownSenders) return;
        shownSenders = shown;
        fromLine.Visibility = state.Sender == null ? Visibility.Collapsed : Visibility.Visible;
        if (senders.Length > 1)
        {
            var pick = new ComboBox { BorderThickness = new Thickness(0), Background = Ui.Clear, VerticalAlignment = VerticalAlignment.Center };
            foreach (var s in senders) pick.Items.Add(new ComboBoxItem { Content = s.Label, Tag = s });
            pick.SelectedItem = pick.Items.OfType<ComboBoxItem>().FirstOrDefault(i => Equals(i.Tag, state.Sender));
            pick.SelectionChanged += (_, _) =>
            {
                if (pick.SelectedItem is not ComboBoxItem { Tag: SenderView sender }) return;
                state.Sender = sender;
                if (text.Text != state.Text) text.Text = state.Text;
                Changed();
            };
            fromField.Child = pick;
            return;
        }
        fromField.Child = state.Sender is SenderView only ? Ui.Label(only.Address, 14, Ui.Secondary) : null;
    }

    /// The mailboxes changed: the addresses it can go out from may have come or gone.
    private void SendersChanged()
    {
        if (state.Finished) return;
        if (state.Adopt())
        {
            filling = true;
            text.Text = state.Text;
            filling = false;
        }
        From();
        send.IsEnabled = state.CanSend;
    }

    /// The account signed out: the window closes without keeping what was written.
    public void Abandon()
    {
        state.Abandon();
        Close();
    }

    /// The attached files as chips, each with a button that takes it off again.
    private void Files()
    {
        files.Children.Clear();
        if (state.OffersOriginalAttachments)
        {
            var include = new CheckBox { Content = L("Include the original attachments"), IsChecked = state.ForwardAttachments };
            include.Click += (_, _) => state.ForwardAttachments = include.IsChecked == true;
            files.Children.Add(include);
        }
        if (state.Files.Count == 0) return;
        var chips = new VariableSizedWrapGrid { Orientation = Orientation.Horizontal, ItemWidth = 208, ItemHeight = 44 };
        foreach (var file in state.Files)
        {
            var chip = new Grid { ColumnSpacing = 8, Padding = new Thickness(10, 6, 4, 6), CornerRadius = new CornerRadius(8), Background = Ui.Card, BorderBrush = Ui.Stroke, BorderThickness = new Thickness(1), Width = 200 };
            chip.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            chip.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            chip.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var kind = Ui.Icon("\uE7C3", 14, Ui.AccentText);
            kind.VerticalAlignment = VerticalAlignment.Center;
            chip.Children.Add(kind);
            var name = Ui.Label(file.Name, 13);
            name.VerticalAlignment = VerticalAlignment.Center;
            Ui.Tip(name, file.Name);
            Grid.SetColumn(name, 1);
            chip.Children.Add(name);
            var remove = Ui.IconButton("\uE711", L("Remove %@", file.Name), () =>
            {
                state.Remove(file);
                Files();
            }, 10);
            Grid.SetColumn(remove, 2);
            chip.Children.Add(remove);
            chips.Children.Add(chip);
        }
        files.Children.Add(chips);
    }

    private async Task Pick()
    {
        var picker = new FileOpenPicker();
        picker.FileTypeFilter.Add("*");
        WinRT.Interop.InitializeWithWindow.Initialize(picker, WinRT.Interop.WindowNative.GetWindowHandle(this));
        try
        {
            var picked = await picker.PickMultipleFilesAsync();
            Attach(picked.Select(f => f.Path).Where(p => p.Length > 0));
        }
        catch (System.Runtime.InteropServices.COMException)
        {
            // The picker could not open; nothing is attached.
        }
    }

    private void Attach(IEnumerable<string> paths)
    {
        state.Attach(paths);
        Files();
    }

    private void Changed()
    {
        if (filling) return;
        state.Changed();
        send.IsEnabled = state.CanSend;
        Title = state.Subject.Trim().Length > 0 ? state.Subject : state.Title;
    }

    private void Send()
    {
        if (!state.CanSend) return;
        state.Send();
        Close();
    }
}
