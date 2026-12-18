using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using uniffi.openteams_engine;

namespace OpenTeams;

/// Slack apps in a conversation: the buttons, choices and dates of their messages, the answers
/// only the person sees, and the form an app opened. The engine and the server do the Slack side.
internal static class Slack
{
    private static Model Model => Model.Current;

    public static UIElement Controls(MessageView m)
    {
        var panel = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Margin = new Thickness(0, 2, 0, 0) };
        foreach (var c in m.Controls)
        {
            switch (c.Kind)
            {
                case ControlKind.Button:
                    var b = new Button { Content = c.Label };
                    if (c.Primary) b.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
                    b.Click += (_, _) => Press(b.XamlRoot, m, c, c.Value);
                    panel.Children.Add(b);
                    break;
                case ControlKind.Choice:
                    // One choice of a list, as Fluent asks for it: a ComboBox.
                    var combo = new ComboBox { PlaceholderText = c.Label.Length > 0 ? c.Label : L("Choose"), MinWidth = 140 };
                    foreach (var o in c.Options)
                    {
                        combo.Items.Add(new ComboBoxItem { Content = o.Label, Tag = o.Value });
                        if (o.Value == c.Initial) combo.SelectedIndex = combo.Items.Count - 1;
                    }
                    if (c.Label.Length > 0) Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(combo, c.Label);
                    combo.SelectionChanged += (_, _) =>
                    {
                        if (combo.SelectedItem is ComboBoxItem { Tag: string value }) Press(combo.XamlRoot, m, c, value);
                    };
                    panel.Children.Add(combo);
                    break;
                case ControlKind.Choices:
                    var menu = new MenuFlyout();
                    var drop = new DropDownButton { Content = c.Options.FirstOrDefault(o => o.Value == c.Initial)?.Label ?? (c.Label.Length > 0 ? c.Label : L("Choose")), Flyout = menu };
                    foreach (var o in c.Options)
                    {
                        var item = new MenuFlyoutItem { Text = o.Label };
                        item.Click += (_, _) => Press(drop.XamlRoot, m, c, o.Value);
                        menu.Items.Add(item);
                    }
                    panel.Children.Add(drop);
                    break;
                case ControlKind.Date:
                    var date = new CalendarDatePicker { PlaceholderText = c.Label.Length > 0 ? c.Label : L("Pick a date") };
                    if (DateTimeOffset.TryParse(c.Initial, out var initial)) date.Date = initial;
                    date.DateChanged += (_, e) =>
                    {
                        if (e.NewDate is DateTimeOffset d) Press(date.XamlRoot, m, c, d.ToString("yyyy-MM-dd"));
                    };
                    panel.Children.Add(date);
                    break;
                case ControlKind.Time:
                    var time = new TimePicker { ClockIdentifier = "24HourClock" };
                    if (TimeSpan.TryParse(c.Initial, out var at)) time.SelectedTime = at;
                    time.SelectedTimeChanged += (_, e) =>
                    {
                        if (e.NewTime is TimeSpan t) Press(time.XamlRoot, m, c, $"{t.Hours:00}:{t.Minutes:00}");
                    };
                    panel.Children.Add(time);
                    break;
            }
        }
        return panel;
    }

    private static async void Press(XamlRoot root, MessageView m, ControlView c, string? value)
    {
        if (c.Confirm is ConfirmView confirm)
        {
            var ask = new ContentDialog
            {
                Title = confirm.Title,
                Content = confirm.Text,
                PrimaryButtonText = confirm.Confirm,
                CloseButtonText = confirm.Deny,
                DefaultButton = ContentDialogButton.Close,
                XamlRoot = root,
            };
            if (await ask.ShowAsync() != ContentDialogResult.Primary) return;
        }
        if (c.Url is string url && Uri.TryCreate(url, UriKind.Absolute, out var uri)) _ = Windows.System.Launcher.LaunchUriAsync(uri);
        Model.Engine.Press(m.Id, c.BlockId, c.ActionId, value);
    }

    public static UIElement OnlyYou(MessageView m)
    {
        var p = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        p.Children.Add(Ui.Label(L("Only visible to you"), 12, Ui.Secondary));
        var dismiss = new HyperlinkButton { Content = L("Hide"), FontSize = 12, Padding = new Thickness(0) };
        dismiss.Click += (_, _) => Model.Engine.Dismiss(m.Id);
        p.Children.Add(dismiss);
        return p;
    }

    public static string Signature(MessageView m) =>
        $"{m.OnlyMe}|" + string.Concat(m.Controls.Select(c => $"{c.BlockId}:{c.ActionId}:{c.Label}:{c.Initial}|"));
}

/// The form an app opened from the open conversation, as a dialog; it follows the engine's view
/// (errors at the fields, the next step) and keeps what the person entered.
internal sealed class SlackFormDialog
{
    private ContentDialog? dialog;
    private FormView? form;
    private readonly Dictionary<string, string[]> values = [];
    private bool closing;

    private static Model Model => Model.Current;

    public void Update(XamlRoot? root, FormView? next)
    {
        if (next == null || root == null)
        {
            if (dialog != null)
            {
                closing = true;
                dialog.Hide();
            }
            return;
        }
        if (form?.Id != next.Id) values.Clear();
        form = next;
        if (dialog == null)
        {
            dialog = new ContentDialog { XamlRoot = root, DefaultButton = ContentDialogButton.Primary };
            dialog.PrimaryButtonClick += (_, e) =>
            {
                e.Cancel = true;
                if (form is FormView f) Model.Engine.SubmitForm(f.Id, Entered(f));
            };
            dialog.Closed += (_, _) =>
            {
                if (!closing && form is FormView f) Model.Engine.CloseForm(f.Id);
                closing = false;
                dialog = null;
            };
            Fill(next);
            _ = dialog.ShowAsync();
        }
        else
        {
            Fill(next);
        }
    }

    private void Fill(FormView f)
    {
        if (dialog == null) return;
        dialog.Title = f.Title;
        dialog.PrimaryButtonText = f.Submit ?? "";
        dialog.IsPrimaryButtonEnabled = !f.Busy;
        dialog.CloseButtonText = f.Close;
        var panel = new StackPanel { Spacing = 12, MinWidth = 380 };
        if (f.Problem is string problem) panel.Children.Add(new InfoBar { Severity = InfoBarSeverity.Error, Message = problem, IsOpen = true, IsClosable = false });
        if (f.Text.Length > 0) panel.Children.Add(new TextBlock { Text = f.Text, TextWrapping = TextWrapping.Wrap });
        foreach (var field in f.Fields) panel.Children.Add(Field(field));
        foreach (var button in f.Buttons)
        {
            var b = new Button { Content = button.Label };
            b.Click += (_, _) => Model.Engine.PressInForm(f.Id, button.BlockId, button.ActionId, Entered(f));
            panel.Children.Add(b);
        }
        dialog.Content = new ScrollViewer { Content = panel, MaxHeight = 520 };
    }

    private string[] Held(FieldView field) => values.TryGetValue(field.ActionId, out var v) ? v : field.Values;

    private FieldValue[] Entered(FormView f) => f.Fields.Select(x => new FieldValue(x.ActionId, Held(x))).ToArray();

    private UIElement Field(FieldView field)
    {
        var p = new StackPanel { Spacing = 4 };
        p.Children.Add(Ui.Label(field.Optional ? L("%@ (optional)", field.Label) : field.Label, 13, null, true));
        var held = Held(field);
        switch (field.Kind)
        {
            case ControlKind.Text:
                var box = new TextBox { Text = held.FirstOrDefault() ?? "", PlaceholderText = field.Placeholder, AcceptsReturn = field.Multiline, TextWrapping = TextWrapping.Wrap };
                box.TextChanged += (_, _) => values[field.ActionId] = box.Text.Length > 0 ? [box.Text] : [];
                p.Children.Add(box);
                break;
            case ControlKind.Choice:
                var combo = new ComboBox { PlaceholderText = field.Placeholder, ItemsSource = field.Options.Select(o => o.Label).ToList(), MinWidth = 200 };
                combo.SelectedIndex = Array.FindIndex(field.Options, o => held.Contains(o.Value));
                combo.SelectionChanged += (_, _) => values[field.ActionId] = combo.SelectedIndex >= 0 ? [field.Options[combo.SelectedIndex].Value] : [];
                p.Children.Add(combo);
                break;
            case ControlKind.Choices:
                foreach (var o in field.Options)
                {
                    var check = new CheckBox { Content = o.Label, IsChecked = held.Contains(o.Value) };
                    check.Click += (_, _) =>
                    {
                        var now = Held(field).Where(v => v != o.Value);
                        values[field.ActionId] = check.IsChecked == true ? [.. now, o.Value] : [.. now];
                    };
                    p.Children.Add(check);
                }
                break;
            case ControlKind.Date:
                var date = new CalendarDatePicker();
                if (DateTimeOffset.TryParse(held.FirstOrDefault(), out var d)) date.Date = d;
                date.DateChanged += (_, e) => values[field.ActionId] = e.NewDate is DateTimeOffset n ? [n.ToString("yyyy-MM-dd")] : [];
                p.Children.Add(date);
                break;
            case ControlKind.Time:
                var time = new TimePicker { ClockIdentifier = "24HourClock" };
                if (TimeSpan.TryParse(held.FirstOrDefault(), out var t)) time.SelectedTime = t;
                time.SelectedTimeChanged += (_, e) => values[field.ActionId] = e.NewTime is TimeSpan n ? [$"{n.Hours:00}:{n.Minutes:00}"] : [];
                p.Children.Add(time);
                break;
            default:
                p.Children.Add(Ui.Label(L("Teams cannot show this field yet."), 12, Ui.Secondary));
                break;
        }
        if (field.Error is string error) p.Children.Add(Ui.Label(error, 12, new Microsoft.UI.Xaml.Media.SolidColorBrush(Windows.UI.Color.FromArgb(255, 0xE0, 0x1E, 0x1E))));
        else if (field.Hint.Length > 0) p.Children.Add(Ui.Label(field.Hint, 12, Ui.Secondary));
        return p;
    }
}
