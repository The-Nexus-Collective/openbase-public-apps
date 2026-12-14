using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using uniffi.openteams_engine;
using Windows.Storage.Pickers;
using Windows.System;
using Windows.UI;

namespace OpenTeams;

/// The image the viewer shows over the window, and whether it is one of the open thread's.
internal sealed record ImageViewing(string File, bool Thread);

/// An image of a conversation as the viewer steps through them, with the message it came in.
internal sealed record ViewerImage(FileView File, MessageView Message, string Path)
{
    /// The images on this computer of a conversation or thread, in the order they were sent.
    public static List<ViewerImage> Of(ConversationView? conv) =>
        conv == null
            ? []
            : (conv.Root is MessageView root ? new[] { root } : Array.Empty<MessageView>()).Concat(conv.Messages)
                .Where(m => !m.Deleted && !m.Notice)
                .SelectMany(m => m.Files.Where(f => f.Image && f.Preview != null).Select(f => new ViewerImage(f, m, f.Preview!)))
                .ToList();
}

/// An image over the whole window, as in Slack: who sent it and when on top, the image fitted in
/// the middle (a click shows it at its own size), arrows and ← → to the conversation's other
/// images, Esc or a click beside it to close.
internal sealed class ImageViewer : UserControl
{
    private readonly Grid frame = new() { Background = new SolidColorBrush(Color.FromArgb(242, 0, 0, 0)), TabFocusNavigation = KeyboardNavigationMode.Cycle };
    private readonly Grid header = new() { Padding = new Thickness(16, 10, 12, 10), ColumnSpacing = 10 };
    private readonly ScrollViewer scroller = new() { HorizontalContentAlignment = HorizontalAlignment.Center, VerticalContentAlignment = VerticalAlignment.Center, ZoomMode = ZoomMode.Disabled };
    private readonly Image picture = new() { HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
    private readonly Button previous;
    private readonly Button next;
    private readonly Button close;
    private readonly Border avatar = new() { VerticalAlignment = VerticalAlignment.Center };
    private readonly TextBlock sender = new() { FontWeight = FontWeights.SemiBold, TextTrimming = TextTrimming.CharacterEllipsis };
    private readonly TextBlock detail = new() { FontSize = 12, Opacity = 0.7, TextTrimming = TextTrimming.CharacterEllipsis };
    private List<ViewerImage> images = [];
    private ViewerImage? shown;
    private bool actual;
    private Control? before;

    private static Model Model => Model.Current;

    public ImageViewer()
    {
        RequestedTheme = ElementTheme.Dark;
        Visibility = Visibility.Collapsed;
        AutomationProperties.SetIsDialog(this, true);
        Content = frame;
        frame.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        frame.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        frame.Children.Add(header);

        close = Tool("\uE711", L("Close image (Esc)"), () => Model.View(null));
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        header.Children.Add(avatar);
        var text = new StackPanel { Spacing = 1, VerticalAlignment = VerticalAlignment.Center };
        text.Children.Add(sender);
        text.Children.Add(detail);
        Grid.SetColumn(text, 1);
        header.Children.Add(text);
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 4 };
        buttons.Children.Add(Tool("\uE896", L("Save"), () => { if (shown != null) _ = Save(shown); }));
        buttons.Children.Add(Tool("\uE8A7", L("Open"), () => { if (shown != null) Model.Engine.OpenFile(shown.File.Id, shown.File.Name); }));
        buttons.Children.Add(close);
        Grid.SetColumn(buttons, 2);
        header.Children.Add(buttons);
        previous = Step("\uE76B", L("Previous image"), -1, HorizontalAlignment.Left);
        next = Step("\uE76C", L("Next image"), 1, HorizontalAlignment.Right);

        scroller.Content = picture;
        var stage = new Grid();
        stage.Children.Add(scroller);
        stage.Children.Add(previous);
        stage.Children.Add(next);
        Grid.SetRow(stage, 1);
        frame.Children.Add(stage);

        picture.Tapped += (_, e) =>
        {
            e.Handled = true;
            actual = !actual;
            Fit();
        };
        frame.Tapped += (_, e) =>
        {
            if (!OnControl(e.OriginalSource as DependencyObject)) Model.View(null);
        };
        frame.KeyDown += (_, e) =>
        {
            if (Held(VirtualKey.Menu) || Held(VirtualKey.Control)) return;
            if (e.Key == VirtualKey.Left) e.Handled = Go(-1);
            else if (e.Key == VirtualKey.Right) e.Handled = Go(1);
        };

        Model.ViewingChanged += Refresh;
        Model.ConversationChanged += Refresh;
        Model.ThreadChanged += Refresh;
    }

    private void Refresh()
    {
        var viewing = Model.Viewing;
        images = viewing == null ? [] : ViewerImage.Of(viewing.Thread ? Model.Thread : Model.Conversation);
        var index = viewing == null ? -1 : images.FindIndex(i => i.File.Id == viewing.File);
        if (index < 0)
        {
            // The image went away (deleted, another conversation opened): nothing left to show.
            if (viewing != null)
            {
                Model.View(null);
                return;
            }
            if (shown == null) return;
            shown = null;
            Visibility = Visibility.Collapsed;
            picture.Source = null;
            if (before?.XamlRoot != null) before.Focus(FocusState.Programmatic);
            before = null;
            return;
        }

        var now = images[index];
        var opening = shown == null;
        if (opening) before = FocusManager.GetFocusedElement(XamlRoot) as Control;
        if (shown?.File.Id != now.File.Id || shown.Path != now.Path)
        {
            picture.MaxWidth = double.PositiveInfinity;
            picture.MaxHeight = double.PositiveInfinity;
            var bitmap = new BitmapImage(new Uri(now.Path));
            bitmap.ImageOpened += (_, _) =>
            {
                picture.MaxWidth = bitmap.PixelWidth;
                picture.MaxHeight = bitmap.PixelHeight;
            };
            picture.Source = bitmap;
            AutomationProperties.SetName(picture, now.File.Name);
            actual = false;
            Fit();
        }
        shown = now;
        avatar.Child = Ui.Avatar(now.Message.Author, 32);
        sender.Text = now.Message.Bot ?? now.Message.Author.Name;
        detail.Text = $"{now.Message.When} · {now.File.Name}";
        previous.Visibility = index > 0 ? Visibility.Visible : Visibility.Collapsed;
        next.Visibility = index + 1 < images.Count ? Visibility.Visible : Visibility.Collapsed;
        Visibility = Visibility.Visible;
        if (opening) close.Focus(FocusState.Programmatic);
    }

    /// Fitted into the window, never larger than the image itself; or at its own size, scrolled to
    /// its middle.
    private void Fit()
    {
        var mode = actual ? ScrollMode.Enabled : ScrollMode.Disabled;
        var bars = actual ? ScrollBarVisibility.Auto : ScrollBarVisibility.Disabled;
        scroller.HorizontalScrollMode = mode;
        scroller.VerticalScrollMode = mode;
        scroller.HorizontalScrollBarVisibility = bars;
        scroller.VerticalScrollBarVisibility = bars;
        picture.Stretch = actual ? Stretch.None : Stretch.Uniform;
        picture.Margin = actual ? new Thickness(0) : new Thickness(24, 0, 24, 24);
        ToolTipService.SetToolTip(picture, actual ? L("Fit to window") : L("Show at actual size"));
        if (!actual) return;
        scroller.UpdateLayout();
        scroller.ChangeView(Math.Max(0, (scroller.ExtentWidth - scroller.ViewportWidth) / 2), Math.Max(0, (scroller.ExtentHeight - scroller.ViewportHeight) / 2), null, true);
    }

    private bool Go(int step)
    {
        if (shown == null) return false;
        var to = images.FindIndex(i => i.File.Id == shown.File.Id) + step;
        if (to < 0 || to >= images.Count) return false;
        Model.View(Model.Viewing! with { File = images[to].File.Id });
        return true;
    }

    private async Task Save(ViewerImage image)
    {
        var extension = System.IO.Path.GetExtension(image.File.Name);
        if (extension.Length == 0) extension = "." + image.File.ContentType.Split('/').Last();
        var picker = new FileSavePicker { SuggestedFileName = System.IO.Path.GetFileNameWithoutExtension(image.File.Name) };
        picker.FileTypeChoices.Add(extension.TrimStart('.').ToUpperInvariant(), [extension]);
        WinRT.Interop.InitializeWithWindow.Initialize(picker, MainWindow.Handle);
        try
        {
            if (await picker.PickSaveFileAsync() is { } to) File.Copy(image.Path, to.Path, true);
        }
        catch (Exception)
        {
            Model.Say(L("Could not save the file."));
        }
    }

    private Button Step(string glyph, string label, int step, HorizontalAlignment side)
    {
        var b = new Button
        {
            Content = Ui.Icon(glyph, 18),
            Width = 44,
            Height = 44,
            Padding = new Thickness(0),
            CornerRadius = new CornerRadius(22),
            Background = new SolidColorBrush(Color.FromArgb(128, 0, 0, 0)),
            BorderThickness = new Thickness(0),
            HorizontalAlignment = side,
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(16, 0, 16, 0),
        };
        ToolTipService.SetToolTip(b, label);
        AutomationProperties.SetName(b, label);
        b.Click += (_, _) => Go(step);
        return b;
    }

    private static Button Tool(string glyph, string label, Action click)
    {
        var b = Ui.IconButton(glyph, label, click, 16);
        AutomationProperties.SetName(b, label);
        return b;
    }

    /// Whether a click landed on the image or a button, rather than beside them.
    private bool OnControl(DependencyObject? d)
    {
        for (; d != null && d != frame; d = VisualTreeHelper.GetParent(d))
            if (d == picture || d is ButtonBase or ScrollBar) return true;
        return false;
    }

    private static bool Held(VirtualKey key) =>
        Microsoft.UI.Input.InputKeyboardSource.GetKeyStateForCurrentThread(key).HasFlag(Windows.UI.Core.CoreVirtualKeyStates.Down);
}
