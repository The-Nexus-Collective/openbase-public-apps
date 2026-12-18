using System.Collections.ObjectModel;
using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using uniffi.openteams_engine;

namespace OpenTeams;

/// A conversation or a thread: its messages, newest at the bottom, and the composer. The scroll
/// view is anchored at its end, so it stays at the newest while messages arrive and keeps the
/// message in view in place while older ones are paged in above.
internal sealed class ConversationPanel : UserControl
{
    private readonly bool thread;
    private readonly ScrollViewer scroll;
    private readonly ItemsRepeater repeater;
    private readonly ObservableCollection<MessageView> items = [];
    private readonly StackPanel top = new();
    private readonly ProgressRing older = new() { IsActive = true, Width = 20, Height = 20, Margin = new Thickness(12) };
    private readonly ProgressRing newer = new() { IsActive = true, Width = 20, Height = 20, Margin = new Thickness(12) };
    private readonly Button bottom;
    private readonly TextBlock bottomText = new() { FontSize = 12, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center };
    /// The newest message seen at the bottom; what arrived after it while scrolled up is new.
    private string? seen;
    private int shownUnseen = -1;
    private readonly Composer composer;
    private readonly TextBlock typing = new() { FontSize = 12, Height = 18 };
    private readonly StackPanel typingRow = new() { Orientation = Orientation.Horizontal, Spacing = 6, Margin = new Thickness(20, 0, 20, 0) };
    private readonly Grid empty = new();
    private ConversationView? conv;
    private readonly SlackFormDialog form = new();
    private ulong applied;
    private bool atBottom = true;
    /// Follow the newest message. Only the person's own scrolling turns it off: when the content
    /// changes size (rows rewrap, an image arrives) the view changes too, but that is not leaving.
    private bool stick = true;
    private double extent;
    private readonly MessageRow rootRow = new();

    public ConversationPanel(bool thread)
    {
        this.thread = thread;
        repeater = new ItemsRepeater { ItemsSource = items, ItemTemplate = new RowFactory(thread), Layout = new StackLayout() };
        var list = new StackPanel { Padding = new Thickness(0, 0, 0, 8) };
        list.Children.Add(older);
        list.Children.Add(top);
        list.Children.Add(repeater);
        list.Children.Add(newer);
        scroll = new ScrollViewer { Content = list, VerticalAnchorRatio = 1.0, HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled };
        scroll.ViewChanged += (_, _) => Scrolled();
        list.SizeChanged += (_, _) =>
        {
            if (stick && conv is { HasNewer: false }) scroll.ChangeView(null, scroll.ScrollableHeight, null, true);
        };

        var pill = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        pill.Children.Add(Ui.Icon("\uE74B", 11));
        pill.Children.Add(bottomText);
        bottom = new Button
        {
            Content = pill,
            MinWidth = 34,
            Height = 32,
            Padding = new Thickness(10, 0, 10, 0),
            CornerRadius = new CornerRadius(16),
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Bottom,
            Margin = new Thickness(0, 0, 0, 12),
            Translation = new System.Numerics.Vector3(0, 0, 24),
            Shadow = new ThemeShadow(),
        }.Fades(0.15);
        if (Ui.Motion) bottom.TranslationTransition = new Vector3Transition { Duration = TimeSpan.FromMilliseconds(180) };
        ToolTipService.SetToolTip(bottom, L("Jump to the newest messages"));
        bottom.Click += (_, _) =>
        {
            if (conv is { HasNewer: true }) Model.Current.Engine.ShowNewest(thread);
            stick = true;
            scroll.ChangeView(null, scroll.ScrollableHeight, null, false);
        };
        bottom.Show(false);
        bottomText.Visibility = Visibility.Collapsed;

        composer = new Composer(thread);

        var grid = new Grid();
        grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        var messages = new Grid();
        messages.Children.Add(scroll);
        messages.Children.Add(bottom);
        messages.Children.Add(empty);
        grid.Children.Add(messages);
        // Who is writing, right above where the person writes.
        typing.Foreground = Ui.Secondary;
        typingRow.Children.Add(Ui.TypingDots());
        typingRow.Children.Add(typing);
        typingRow.Opacity = 0;
        typingRow.Fades(0.2);
        Grid.SetRow(typingRow, 1);
        grid.Children.Add(typingRow);
        Grid.SetRow(composer, 2);
        grid.Children.Add(composer);
        Content = grid;

        empty.Children.Add(new TextBlock
        {
            Text = L("Pick a channel or direct message on the left."),
            Foreground = Ui.Secondary,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        });
    }

    public void Update(ConversationView? next)
    {
        var switched = conv?.Channel != next?.Channel || conv?.Thread != next?.Thread;
        conv = next;
        empty.Visibility = next == null ? Visibility.Visible : Visibility.Collapsed;
        composer.Visibility = next is { Member: true } ? Visibility.Visible : Visibility.Collapsed;
        if (next == null)
        {
            items.Clear();
            top.Children.Clear();
            return;
        }
        if (switched)
        {
            // The new conversation replaces the old one at once, as in Slack: no crossfade.
            stick = true;
            items.Clear();
            composer.Reset((thread ? "thread:" : "") + next.Channel);
            applied = 0;
            seen = next.Messages.LastOrDefault()?.Key;
        }
        if (!thread) form.Update(XamlRoot, next.Form);
        composer.Placeholder(next.Placeholder);
        composer.Files(next.Attachments);
        older.Visibility = next.HasOlder ? Visibility.Visible : Visibility.Collapsed;
        newer.Visibility = next.HasNewer ? Visibility.Visible : Visibility.Collapsed;
        top.Children.Clear();
        if (!next.Fresh && next.Messages.Length == 0 && next.Root == null) top.Children.Add(Ui.Skeleton());
        else if (!next.HasOlder && !thread) top.Children.Add(Start(next));
        if (thread && next.Root is MessageView rootMessage)
        {
            rootRow.Show(rootMessage, true, true);
            top.Children.Add(rootRow);
            var replies = new Grid { ColumnSpacing = 10, Margin = new Thickness(20, 8, 20, 8) };
            replies.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            replies.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            replies.Children.Add(new TextBlock { Text = L(count: next.Messages.Length, "%@ replies"), FontSize = 12, Foreground = Ui.Secondary });
            var line = new Border { Height = 1, Background = Ui.Divider, VerticalAlignment = VerticalAlignment.Center };
            Grid.SetColumn(line, 1);
            replies.Children.Add(line);
            top.Children.Add(replies);
        }
        var lastBefore = items.Count > 0 ? items[^1].Key : null;
        Diff.Sync(items, next.Messages, m => m.Key, (a, b) => a.Signature() == b.Signature());
        if (!switched && lastBefore != null && items.Count > 0 && items[^1].Key != lastBefore) Arrive(items.Count - 1);
        if (atBottom || seen == null) seen = items.LastOrDefault()?.Key;
        ShowBottom();
        typing.Text = next.Typing ?? "";
        typingRow.Opacity = next.Typing == null ? 0 : 1;
        if (next.Scroll.Serial != applied)
        {
            applied = next.Scroll.Serial;
            Jump(next.Scroll.Message);
        }
    }

    /// A message that just came in rises into place.
    private void Arrive(int index)
    {
        if (!Ui.Motion) return;
        DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, () =>
        {
            if (repeater.TryGetElement(index) is not UIElement element) return;
            var visual = Microsoft.UI.Xaml.Hosting.ElementCompositionPreview.GetElementVisual(element);
            var compositor = visual.Compositor;
            Microsoft.UI.Xaml.Hosting.ElementCompositionPreview.SetIsTranslationEnabled(element, true);
            var rise = compositor.CreateVector3KeyFrameAnimation();
            rise.InsertKeyFrame(0, new System.Numerics.Vector3(0, 14, 0));
            rise.InsertKeyFrame(1, System.Numerics.Vector3.Zero, compositor.CreateCubicBezierEasingFunction(new(0.2f, 0.8f), new(0.2f, 1f)));
            rise.Duration = TimeSpan.FromMilliseconds(240);
            var fade = compositor.CreateScalarKeyFrameAnimation();
            fade.InsertKeyFrame(0, 0);
            fade.InsertKeyFrame(1, 1);
            fade.Duration = TimeSpan.FromMilliseconds(180);
            visual.StartAnimation("Translation", rise);
            visual.StartAnimation("Opacity", fade);
        });
    }

    private static UIElement Start(ConversationView c)
    {
        var direct = c.Kind is RowKind.Direct or RowKind.Group;
        var p = new StackPanel { Padding = new Thickness(20, 28, 20, 12), Spacing = 6 };
        p.Children.Add(new TextBlock { Text = direct ? c.Title : $"#{c.Title}", FontSize = 24, FontWeight = FontWeights.Bold });
        p.Children.Add(new TextBlock
        {
            Text = direct ? L("This is the beginning of your direct messages.") : L("This is the beginning of %1$@. %2$@", $"#{c.Title}", c.Topic),
            Foreground = Ui.Secondary,
            TextWrapping = TextWrapping.Wrap,
        });
        return p;
    }

    private void Jump(string? message)
    {
        DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, () =>
        {
            UpdateLayout();
            if (message == null)
            {
                stick = true;
                scroll.ChangeView(null, scroll.ScrollableHeight, null, true);
                return;
            }
            stick = false;
            var index = items.ToList().FindIndex(m => m.Id == message);
            if (index < 0) return;
            var element = repeater.GetOrCreateElement(index);
            element.UpdateLayout();
            element.StartBringIntoView(new BringIntoViewOptions { VerticalAlignmentRatio = 0.5, AnimationDesired = true });
        });
    }

    private void Scrolled()
    {
        if (conv == null) return;
        var engine = Model.Current.Engine;
        if (scroll.VerticalOffset < 400 && conv.HasOlder && !conv.LoadingOlder) engine.LoadOlder(thread);
        var nearEnd = scroll.ScrollableHeight - scroll.VerticalOffset < 400;
        if (nearEnd && conv.HasNewer && !conv.LoadingNewer) engine.LoadNewer(thread);
        var now = scroll.ScrollableHeight - scroll.VerticalOffset < 12;
        var grew = Math.Abs(scroll.ExtentHeight - extent) > 0.5;
        extent = scroll.ExtentHeight;
        if (now) stick = true;
        else if (!grew) stick = false;
        if (now != atBottom)
        {
            atBottom = now;
            engine.SetAtBottom(thread, now);
        }
        if (now) seen = items.LastOrDefault()?.Key;
        ShowBottom();
    }

    /// The way back to the newest messages, saying how many arrived while the person read further up.
    private void ShowBottom()
    {
        if (conv == null) return;
        var visible = !atBottom || conv.HasNewer;
        var unseen = 0;
        var from = items.ToList().FindLastIndex(m => m.Key == seen);
        if (from >= 0) unseen = items.Skip(from + 1).Count(m => !m.Mine && !m.Notice);
        if (unseen != shownUnseen)
        {
            shownUnseen = unseen;
            bottomText.Text = L(count: unseen, "%@ new messages");
            bottomText.Visibility = unseen > 0 ? Visibility.Visible : Visibility.Collapsed;
            bottom.Style = unseen > 0 ? (Style)Application.Current.Resources["AccentButtonStyle"] : null;
            ToolTipService.SetToolTip(bottom, unseen > 0 ? bottomText.Text : L("Jump to the newest messages"));
        }
        bottom.Show(visible);
        bottom.Translation = new System.Numerics.Vector3(0, visible ? 0 : 10, 24);
    }

    public void FocusComposer() => composer.FocusText();

    public void Compose(string text) => composer.SetText(text);

    /// A draft of the assistant: into the composer, after what the person had begun.
    public void Draft(string text) => composer.AddDraft(text.Replace("\r\n", "\n").Replace('\n', '\r'));

    public void Formatting(bool shown) => composer.Formatting(shown);
}
