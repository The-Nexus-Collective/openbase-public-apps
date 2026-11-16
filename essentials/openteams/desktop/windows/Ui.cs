using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Media;
using uniffi.openteams_engine;
using Windows.UI;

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

    public static Border Avatar(PersonView person, double size = 36)
    {
        return new Border
        {
            Width = size,
            Height = size,
            CornerRadius = new CornerRadius(size * 0.28),
            Background = Brush(person.Color),
            Child = new TextBlock
            {
                Text = person.Initials,
                Foreground = new SolidColorBrush(Colors.White),
                FontSize = size * 0.4,
                FontWeight = FontWeights.SemiBold,
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
            },
        };
    }

    public static Border Badge(uint count)
    {
        return new Border
        {
            Background = new SolidColorBrush(Color.FromArgb(255, 0xE0, 0x1E, 0x1E)),
            CornerRadius = new CornerRadius(9),
            MinWidth = 18,
            Height = 18,
            Padding = new Thickness(5, 0, 5, 0),
            Child = new TextBlock
            {
                Text = count > 99 ? "99+" : count.ToString(),
                FontSize = 11,
                FontWeight = FontWeights.Bold,
                Foreground = new SolidColorBrush(Colors.White),
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
            },
        };
    }

    public static FontIcon Icon(string glyph, double size = 14) => new() { Glyph = glyph, FontSize = size };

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

    /// A message's text from the engine's styled runs.
    public static RichTextBlock Rich(Span[] spans, Brush? color = null, int maxLines = 0)
    {
        var block = new RichTextBlock { IsTextSelectionEnabled = true, TextWrapping = TextWrapping.Wrap, FontSize = 14, MaxLines = maxLines };
        if (color != null) block.Foreground = color;
        var p = new Paragraph();
        foreach (var span in spans)
        {
            switch (span.Kind)
            {
                case SpanKind.Text:
                    p.Inlines.Add(new Run { Text = span.Text });
                    break;
                case SpanKind.Bold:
                    p.Inlines.Add(new Run { Text = span.Text, FontWeight = FontWeights.Bold });
                    break;
                case SpanKind.Code:
                    p.Inlines.Add(new Run { Text = span.Text, FontFamily = new FontFamily("Cascadia Mono, Consolas"), Foreground = new SolidColorBrush(Color.FromArgb(255, 0xC0, 0x26, 0x6D)) });
                    break;
                case SpanKind.Mention:
                case SpanKind.Everyone:
                    p.Inlines.Add(new Run { Text = span.Text, FontWeight = FontWeights.SemiBold, Foreground = AccentText });
                    break;
                case SpanKind.MentionMe:
                    p.Inlines.Add(new Run { Text = span.Text, FontWeight = FontWeights.Bold, Foreground = new SolidColorBrush(Color.FromArgb(255, 0xD9, 0x77, 0x06)) });
                    break;
                case SpanKind.Link:
                    var link = new Hyperlink();
                    if (Uri.TryCreate(span.Target, UriKind.Absolute, out var uri)) link.NavigateUri = uri;
                    link.Inlines.Add(new Run { Text = span.Text });
                    p.Inlines.Add(link);
                    break;
                case SpanKind.Break:
                    p.Inlines.Add(new LineBreak());
                    break;
            }
        }
        block.Blocks.Add(p);
        return block;
    }

    /// Fades an element in and out instead of popping it.
    public static T Fades<T>(this T element, double seconds = 0.12) where T : UIElement
    {
        element.OpacityTransition = new ScalarTransition { Duration = TimeSpan.FromSeconds(seconds) };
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
