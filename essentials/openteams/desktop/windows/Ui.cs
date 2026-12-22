using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using uniffi.openteams_engine;
using Windows.ApplicationModel.DataTransfer;
using Windows.UI;
using Span = uniffi.openteams_engine.Span;

namespace OpenTeams;

/// Small pieces every pane draws with.
internal static class Ui
{
    public static Color Rgb(uint rgb) => Color.FromArgb(255, (byte)(rgb >> 16), (byte)(rgb >> 8), (byte)rgb);

    public static SolidColorBrush Brush(uint rgb) => new(Rgb(rgb));

    public static Brush Theme(string key) => (Brush)Application.Current.Resources[key];

    public static Brush Accent => Theme("AccentFillColorDefaultBrush");
    public static Brush AccentText => Theme("AccentTextFillColorPrimaryBrush");
    public static Brush Secondary => Theme("TextFillColorSecondaryBrush");
    public static Brush Tertiary => Theme("TextFillColorTertiaryBrush");
    public static Brush Subtle => Theme("SubtleFillColorSecondaryBrush");
    public static Brush Card => Theme("CardBackgroundFillColorDefaultBrush");
    public static Brush Stroke => Theme("CardStrokeColorDefaultBrush");
    public static Brush Divider => Theme("DividerStrokeColorDefaultBrush");

    /// The accent, faint: the fill of what is the person's own or switched on (their reaction,
    /// their question to the assistant, the assistant beside the conversation).
    public static Brush AccentTint
    {
        get
        {
            var accent = ((SolidColorBrush)Theme("AccentFillColorDefaultBrush")).Color;
            return new SolidColorBrush(Color.FromArgb(0x24, accent.R, accent.G, accent.B));
        }
    }

    /// A huddle going on. Fluent has no green to fill a button with, so this one is fixed.
    public static readonly SolidColorBrush HuddleGreen = new(Color.FromArgb(255, 0x1F, 0x9D, 0x55));

    /// A headset, a huddle's sign.
    public const string Headset = "\uE95B";

    /// A person's picture or initials.
    public static FrameworkElement Avatar(PersonView person, double size = 36)
    {
        var corner = new CornerRadius(size / 2);
        var face = new Grid();
        face.Children.Add(new TextBlock
        {
            Text = person.Initials,
            Foreground = new SolidColorBrush(Colors.White),
            FontSize = size * 0.4,
            FontWeight = FontWeights.SemiBold,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        });
        if (person.Image is string path)
        {
            // The initials stay underneath until the picture is decoded, so nothing flashes empty.
            var bitmap = new BitmapImage { DecodePixelWidth = (int)Math.Ceiling(size * 2), DecodePixelType = DecodePixelType.Logical };
            var brush = new ImageBrush { ImageSource = bitmap, Stretch = Stretch.UniformToFill };
            var photo = new Border { CornerRadius = corner, Background = brush, BorderBrush = new SolidColorBrush(Color.FromArgb(20, 0, 0, 0)), BorderThickness = new Thickness(0.5), Opacity = 0 };
            brush.ImageOpened += (_, _) => photo.Opacity = 1;
            photo.Fades(0.25);
            bitmap.UriSource = new Uri(path);
            face.Children.Add(photo);
        }
        var avatar = new Border { Width = size, Height = size, CornerRadius = corner, Background = Brush(person.Color), Child = face };
        AutomationProperties.SetName(avatar, person.Name);
        return avatar;
    }

    /// The emoji of someone's status after their name, as in Slack: on the picture it would be too
    /// small to read and would hide the presence dot.
    public static TextBlock? StatusEmoji(PersonView person, double size = 13) =>
        person.StatusEmoji.Length == 0 ? null : new TextBlock { Text = person.StatusEmoji, FontSize = size, VerticalAlignment = VerticalAlignment.Center };

    public static Border Badge(uint count)
    {
        return new Border
        {
            Background = Accent,
            CornerRadius = new CornerRadius(9),
            MinWidth = 18,
            Height = 18,
            Padding = new Thickness(5, 0, 5, 0),
            Child = new TextBlock
            {
                Text = count > 99 ? "99+" : count.ToString(),
                FontSize = 11,
                FontWeight = FontWeights.SemiBold,
                Foreground = Theme("TextOnAccentFillColorPrimaryBrush"),
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
            },
        };
    }

    /// A bookmark, for messages saved for later.
    public const string Bookmark = "\uE8A4";

    public static FontIcon Icon(string glyph, double size = 14) => new() { Glyph = glyph, FontSize = size };

    private static readonly Windows.UI.ViewManagement.UISettings Settings = new();

    /// Off when the person turned animations off in the Windows settings: then nothing moves,
    /// scales or bounces; things only fade.
    public static bool Motion => Settings.AnimationsEnabled;

    /// A short swell, for a count that just rose.
    public static void Pop(UIElement element)
    {
        if (!Motion) return;
        void Run()
        {
            var visual = Microsoft.UI.Xaml.Hosting.ElementCompositionPreview.GetElementVisual(element);
            var c = visual.Compositor;
            if (element is FrameworkElement fe) visual.CenterPoint = new System.Numerics.Vector3((float)fe.ActualWidth / 2, (float)fe.ActualHeight / 2, 0);
            var swell = c.CreateVector3KeyFrameAnimation();
            swell.InsertKeyFrame(0f, System.Numerics.Vector3.One);
            swell.InsertKeyFrame(0.35f, new System.Numerics.Vector3(1.3f, 1.3f, 1f), c.CreateCubicBezierEasingFunction(new(0.3f, 0f), new(0.7f, 1f)));
            swell.InsertKeyFrame(1f, System.Numerics.Vector3.One, c.CreateCubicBezierEasingFunction(new(0.2f, 1.6f), new(0.4f, 1f)));
            swell.Duration = TimeSpan.FromMilliseconds(380);
            visual.StartAnimation("Scale", swell);
        }
        if (element is FrameworkElement { IsLoaded: false } f) f.Loaded += (_, _) => Run();
        else Run();
    }

    /// Grey lines where messages will be, while a conversation loads for the first time.
    public static StackPanel Skeleton()
    {
        var panel = new StackPanel { Spacing = 20, Padding = new Thickness(16, 24, 16, 24) };
        (double, double, bool)[] lines = [(96, 380, true), (120, 260, false), (84, 420, false), (140, 300, true), (104, 340, false), (112, 210, false), (76, 360, true)];
        foreach (var (name, text, more) in lines)
        {
            var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 12 };
            row.Children.Add(new Border { Width = 36, Height = 36, CornerRadius = new CornerRadius(18), Background = Subtle, VerticalAlignment = VerticalAlignment.Top });
            var bars = new StackPanel { Spacing = 8, Margin = new Thickness(0, 2, 0, 0) };
            bars.Children.Add(new Border { Width = name, Height = 10, CornerRadius = new CornerRadius(5), Background = Subtle, HorizontalAlignment = HorizontalAlignment.Left });
            bars.Children.Add(new Border { Width = text, Height = 10, CornerRadius = new CornerRadius(5), Background = Subtle, HorizontalAlignment = HorizontalAlignment.Left });
            if (more) bars.Children.Add(new Border { Width = text * 0.6, Height = 10, CornerRadius = new CornerRadius(5), Background = Subtle, HorizontalAlignment = HorizontalAlignment.Left });
            row.Children.Add(bars);
            panel.Children.Add(row);
        }
        AutomationProperties.SetName(panel, L("Loading"));
        if (Motion)
        {
            panel.Loaded += (_, _) =>
            {
                var visual = Microsoft.UI.Xaml.Hosting.ElementCompositionPreview.GetElementVisual(panel);
                var breathe = visual.Compositor.CreateScalarKeyFrameAnimation();
                breathe.InsertKeyFrame(0f, 1f);
                breathe.InsertKeyFrame(0.5f, 0.45f);
                breathe.InsertKeyFrame(1f, 1f);
                breathe.Duration = TimeSpan.FromMilliseconds(1600);
                breathe.IterationBehavior = Microsoft.UI.Composition.AnimationIterationBehavior.Forever;
                visual.StartAnimation("Opacity", breathe);
            };
        }
        return panel;
    }

    public static T? Find<T>(DependencyObject parent) where T : DependencyObject
    {
        for (var i = 0; i < VisualTreeHelper.GetChildrenCount(parent); i++)
        {
            var child = VisualTreeHelper.GetChild(parent, i);
            if (child is T hit) return hit;
            if (Find<T>(child) is T deeper) return deeper;
        }
        return null;
    }

    /// Three dots that rise in turn while someone writes.
    public static StackPanel TypingDots()
    {
        var dots = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 3, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 2, 0, 0) };
        for (var i = 0; i < 3; i++)
        {
            var dot = new Microsoft.UI.Xaml.Shapes.Ellipse { Width = 4, Height = 4, Fill = Secondary };
            var delay = TimeSpan.FromMilliseconds(150 * i);
            dot.Loaded += (_, _) =>
            {
                if (!Motion) return;
                var visual = Microsoft.UI.Xaml.Hosting.ElementCompositionPreview.GetElementVisual(dot);
                Microsoft.UI.Xaml.Hosting.ElementCompositionPreview.SetIsTranslationEnabled(dot, true);
                var c = visual.Compositor;
                var rise = c.CreateScalarKeyFrameAnimation();
                rise.InsertKeyFrame(0f, 0f);
                rise.InsertKeyFrame(0.25f, -3f);
                rise.InsertKeyFrame(0.5f, 0f);
                rise.InsertKeyFrame(1f, 0f);
                rise.Duration = TimeSpan.FromMilliseconds(1100);
                rise.DelayTime = delay;
                rise.IterationBehavior = Microsoft.UI.Composition.AnimationIterationBehavior.Forever;
                visual.StartAnimation("Translation.Y", rise);
            };
            dots.Children.Add(dot);
        }
        return dots;
    }

    /// Shrinks a little while pressed and springs back, so a tap is felt.
    public static T Springy<T>(T element) where T : UIElement
    {
        if (!Motion) return element;
        element.ScaleTransition = new Vector3Transition { Duration = TimeSpan.FromMilliseconds(140) };
        if (element is FrameworkElement fe)
            fe.SizeChanged += (_, e) => element.CenterPoint = new System.Numerics.Vector3((float)e.NewSize.Width / 2, (float)e.NewSize.Height / 2, 0);
        element.AddHandler(UIElement.PointerPressedEvent, new Microsoft.UI.Xaml.Input.PointerEventHandler((_, _) => element.Scale = new System.Numerics.Vector3(0.9f, 0.9f, 1)), true);
        void Release() => element.Scale = System.Numerics.Vector3.One;
        element.AddHandler(UIElement.PointerReleasedEvent, new Microsoft.UI.Xaml.Input.PointerEventHandler((_, _) => Release()), true);
        element.AddHandler(UIElement.PointerCaptureLostEvent, new Microsoft.UI.Xaml.Input.PointerEventHandler((_, _) => Release()), true);
        element.AddHandler(UIElement.PointerExitedEvent, new Microsoft.UI.Xaml.Input.PointerEventHandler((_, _) => Release()), true);
        return element;
    }

    public static Button IconButton(string glyph, string tip, Action click, double size = 14)
    {
        var b = new Button
        {
            Content = Icon(glyph, size),
            Padding = new Thickness(6),
            Background = new SolidColorBrush(Colors.Transparent),
            BorderThickness = new Thickness(0),
        };
        ToolTipService.SetToolTip(b, tip);
        AutomationProperties.SetName(b, tip);
        b.Click += (_, _) => click();
        return b;
    }

    public static TextBlock Label(string text, double size = 14, Brush? color = null, bool bold = false)
    {
        var t = new TextBlock { Text = text, FontSize = size, TextTrimming = TextTrimming.CharacterEllipsis };
        if (color != null) t.Foreground = color;
        if (bold) t.FontWeight = FontWeights.SemiBold;
        return t;
    }

    /// A message's text from the engine's styled runs; a code block gets a paragraph and a box of
    /// its own, a quoted line a bar and quieter text. A right click on a link offers to copy or
    /// open it, as in Slack.
    public static RichTextBlock Rich(Span[] spans, Brush? color = null, int maxLines = 0)
    {
        var block = new RichTextBlock { IsTextSelectionEnabled = true, TextWrapping = TextWrapping.Wrap, FontSize = 14, LineHeight = 21, MaxLines = maxLines };
        if (color != null) block.Foreground = color;
        var mono = new FontFamily("Cascadia Mono, Consolas");
        var p = new Paragraph();
        var quoted = false;
        var afterCode = false;
        var links = new List<(Hyperlink Link, string Target, Uri Uri)>();
        foreach (var span in spans)
        {
            if (afterCode && span.Kind == SpanKind.Break) continue;
            afterCode = false;
            switch (span.Kind)
            {
                case SpanKind.Text:
                    p.Inlines.Add(quoted ? new Run { Text = span.Text, Foreground = Secondary } : new Run { Text = span.Text });
                    break;
                case SpanKind.Bold:
                    p.Inlines.Add(new Run { Text = span.Text, FontWeight = FontWeights.Bold });
                    break;
                case SpanKind.Italic:
                    p.Inlines.Add(new Run { Text = span.Text, FontStyle = Windows.UI.Text.FontStyle.Italic });
                    break;
                case SpanKind.Strike:
                    p.Inlines.Add(new Run { Text = span.Text, TextDecorations = Windows.UI.Text.TextDecorations.Strikethrough });
                    break;
                case SpanKind.Code:
                    p.Inlines.Add(new Run { Text = span.Text, FontFamily = mono, Foreground = new SolidColorBrush(Color.FromArgb(255, 0xC0, 0x26, 0x6D)) });
                    break;
                case SpanKind.CodeBlock:
                    while (p.Inlines.LastOrDefault() is LineBreak) p.Inlines.RemoveAt(p.Inlines.Count - 1);
                    if (p.Inlines.Count > 0) block.Blocks.Add(p);
                    var code = new Paragraph { Margin = new Thickness(0, 4, 0, 4) };
                    code.Inlines.Add(new InlineUIContainer
                    {
                        Child = new Border
                        {
                            Child = new TextBlock { Text = span.Text, FontFamily = mono, FontSize = 13, IsTextSelectionEnabled = true, TextWrapping = TextWrapping.Wrap },
                            Background = Subtle,
                            BorderBrush = Stroke,
                            BorderThickness = new Thickness(1),
                            CornerRadius = new CornerRadius(6),
                            Padding = new Thickness(10, 8, 10, 8),
                        },
                    });
                    block.Blocks.Add(code);
                    p = new Paragraph();
                    afterCode = true;
                    break;
                case SpanKind.Quote:
                    quoted = true;
                    p.Inlines.Add(new Run { Text = "\u258D ", Foreground = Tertiary });
                    break;
                case SpanKind.Bullet:
                    p.Inlines.Add(new Run { Text = "  \u2022  ", Foreground = Secondary });
                    break;
                case SpanKind.Mention:
                    var named = new Run { Text = span.Text, FontWeight = FontWeights.SemiBold };
                    if (span.Target.Length > 0) p.Inlines.Add(Profile.Mention(block, span.Target, named));
                    else
                    {
                        named.Foreground = AccentText;
                        p.Inlines.Add(named);
                    }
                    break;
                case SpanKind.MentionMe:
                case SpanKind.Everyone:
                    var loud = new Run { Text = span.Text, FontWeight = FontWeights.Bold, Foreground = new SolidColorBrush(Color.FromArgb(255, 0xD9, 0x77, 0x06)) };
                    p.Inlines.Add(span.Kind == SpanKind.MentionMe && span.Target.Length > 0 ? Profile.Mention(block, span.Target, loud) : loud);
                    break;
                case SpanKind.Link:
                    var link = new Hyperlink();
                    if (Uri.TryCreate(span.Target, UriKind.Absolute, out var uri))
                    {
                        link.NavigateUri = uri;
                        links.Add((link, span.Target, uri));
                    }
                    link.Inlines.Add(new Run { Text = span.Text });
                    p.Inlines.Add(link);
                    break;
                case SpanKind.Break:
                    quoted = false;
                    p.Inlines.Add(new LineBreak());
                    break;
                case SpanKind.Match:
                    p.Inlines.Add(new Run { Text = span.Text, FontWeight = FontWeights.Bold, Foreground = AccentText });
                    break;
            }
        }
        if (p.Inlines.Count > 0 || block.Blocks.Count == 0) block.Blocks.Add(p);
        if (links.Count > 0)
        {
            // Also when the text took the click for itself; handled, the message's own menu
            // stays shut.
            block.AddHandler(UIElement.RightTappedEvent, new RightTappedEventHandler((_, e) =>
            {
                var at = e.GetPosition(block);
                var offset = block.GetPositionFromPoint(at).Offset;
                foreach (var (link, target, uri) in links)
                {
                    if (offset < link.ContentStart.Offset || offset > link.ContentEnd.Offset) continue;
                    e.Handled = true;
                    LinkMenu(target, uri).ShowAt(block, at);
                    return;
                }
            }), true);
        }
        return block;
    }

    private static MenuFlyout LinkMenu(string target, Uri uri)
    {
        var menu = new MenuFlyout();
        var copy = new MenuFlyoutItem { Text = L("Copy link"), Icon = new FontIcon { Glyph = "\uE8C8" } };
        copy.Click += (_, _) =>
        {
            var data = new DataPackage();
            data.SetText(target);
            data.SetWebLink(uri);
            Clipboard.SetContent(data);
        };
        var open = new MenuFlyoutItem { Text = L("Open link"), Icon = new FontIcon { Glyph = "\uE8A7" } };
        open.Click += (_, _) => _ = Windows.System.Launcher.LaunchUriAsync(uri);
        menu.Items.Add(copy);
        menu.Items.Add(open);
        return menu;
    }

    /// Fades an element in and out instead of popping it, while it is in the window. With Windows'
    /// animation effects on, an opacity change that starts a transition on an element outside the
    /// window crashes WinUI (an access violation in set_Opacity, so Teams did not start); before it
    /// is shown there is nothing to fade from anyway.
    public static T Fades<T>(this T element, double seconds = 0.12) where T : FrameworkElement
    {
        var fade = new ScalarTransition { Duration = TimeSpan.FromSeconds(seconds) };
        if (element.IsLoaded) element.OpacityTransition = fade;
        element.Loaded += (_, _) => element.OpacityTransition = fade;
        element.Unloaded += (_, _) => element.OpacityTransition = null;
        return element;
    }

    public static void Show(this UIElement element, bool visible)
    {
        element.Opacity = visible ? 1 : 0;
        element.IsHitTestVisible = visible;
    }

    public static readonly string[] Emoji =
    [
        "👍", "👎", "❤️", "😂", "🎉", "👀", "🙏", "💯", "🚀", "✅", "❌", "🔥", "😊", "😅", "🤔", "😮",
        "😢", "😍", "🙌", "👏", "💪", "🤝", "👋", "✨", "⭐", "💡", "📌", "📎", "📅", "⏰", "☕", "🍕",
        "🎂", "🥳", "😎", "🤗", "🙈", "😬", "🤯", "😴", "🤒", "🏖️", "🏠", "💻", "📈", "📉", "⚠️", "🐛",
        "🔒", "💬", "📣", "🎯", "🏆", "🌟", "☀️", "🌧️", "❄️", "🐢", "⚡", "🧠", "👌", "🤞", "🫡", "🙃",
    ];
}

/// The selection of a list as a mark behind the rows: the subtle fill and the accent pill of
/// Fluent's navigation. It moves at once, as in Slack; the list's own selected background is off.
internal sealed class Glide
{
    private readonly ListView list;
    private readonly Border mark;

    public Grid Host { get; } = new();

    public Glide(ListView list, Brush fill, bool pill)
    {
        this.list = list;
        var clear = new SolidColorBrush(Colors.Transparent);
        foreach (var key in new[] { "ListViewItemBackgroundSelected", "ListViewItemBackgroundSelectedPointerOver", "ListViewItemBackgroundSelectedPressed" })
            list.Resources[key] = clear;
        list.Resources["ListViewItemSelectionIndicatorVisualEnabled"] = false;
        mark = new Border { Background = fill, CornerRadius = new CornerRadius(4), HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Top, IsHitTestVisible = false, Opacity = 0 };
        if (pill)
        {
            mark.Child = new Border { Width = 3, Height = 16, CornerRadius = new CornerRadius(1.5), Background = Ui.Accent, HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Center };
        }
        Host.Children.Add(mark);
        Host.Children.Add(list);
        Host.SizeChanged += (_, e) => Host.Clip = new RectangleGeometry { Rect = new Windows.Foundation.Rect(0, 0, e.NewSize.Width, e.NewSize.Height) };
        list.SelectionChanged += (_, _) => Later();
        list.SizeChanged += (_, _) => Later();
        list.Loaded += (_, _) =>
        {
            if (Ui.Find<ScrollViewer>(list) is ScrollViewer scroller) scroller.ViewChanging += (_, _) => Place();
        };
    }

    private void Later() =>
        list.DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, Place);

    private void Place()
    {
        if (list.SelectedItem == null || list.ContainerFromItem(list.SelectedItem) is not ListViewItem item || item.ActualHeight <= 0)
        {
            mark.Opacity = 0;
            return;
        }
        var at = item.TransformToVisual(Host).TransformPoint(new Windows.Foundation.Point(0, 0));
        mark.Width = Math.Max(0, item.ActualWidth - 8);
        mark.Height = Math.Max(0, item.ActualHeight - 4);
        mark.Translation = new System.Numerics.Vector3((float)at.X + 4, (float)at.Y + 2, 0);
        mark.Opacity = 1;
    }
}

/// Brings an observable list to the state of `source` with the fewest changes, so the repeater
/// keeps the elements that did not change and animates only what came or went.
internal static class Diff
{
    public static void Sync<T>(System.Collections.ObjectModel.ObservableCollection<T> target, IReadOnlyList<T> source, Func<T, string> id, Func<T, T, bool> same)
    {
        var wanted = new HashSet<string>(source.Select(id));
        for (var i = target.Count - 1; i >= 0; i--)
        {
            if (!wanted.Contains(id(target[i]))) target.RemoveAt(i);
        }
        for (var i = 0; i < source.Count; i++)
        {
            var key = id(source[i]);
            if (i < target.Count && id(target[i]) == key)
            {
                if (!same(target[i], source[i])) target[i] = source[i];
                continue;
            }
            var at = -1;
            for (var j = i + 1; j < target.Count; j++)
            {
                if (id(target[j]) == key) { at = j; break; }
            }
            if (at >= 0)
            {
                target.Move(at, i);
                if (!same(target[i], source[i])) target[i] = source[i];
            }
            else
            {
                target.Insert(i, source[i]);
            }
        }
        while (target.Count > source.Count) target.RemoveAt(target.Count - 1);
    }
}
