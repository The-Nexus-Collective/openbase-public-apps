using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Windows.ApplicationModel.DataTransfer;
using Windows.UI;

namespace MeetApp;

/// Small pieces every view draws with.
internal static class Ui
{
    public static Brush Theme(string key) => (Brush)Application.Current.Resources[key];

    public static Brush Accent => Theme("AccentFillColorDefaultBrush");
    public static Brush Primary => Theme("TextFillColorPrimaryBrush");
    public static Brush Secondary => Theme("TextFillColorSecondaryBrush");
    public static Brush Tertiary => Theme("TextFillColorTertiaryBrush");
    public static Brush Subtle => Theme("SubtleFillColorSecondaryBrush");
    public static Brush Card => Theme("CardBackgroundFillColorDefaultBrush");
    public static Brush Stroke => Theme("CardStrokeColorDefaultBrush");
    public static Brush Divider => Theme("DividerStrokeColorDefaultBrush");
    public static Brush Critical => Theme("SystemFillColorCriticalBrush");
    public static Brush Layer => Theme("LayerFillColorDefaultBrush");
    public static Brush Clear => new SolidColorBrush(Colors.Transparent);

    /// The brand green of buttons that go into a call, readable with white text in light and dark.
    public static readonly Color Action = Color.FromArgb(255, 0x15, 0x80, 0x3D);
    public static readonly Color Live = Color.FromArgb(255, 0x22, 0xC5, 0x5E);
    public static readonly Color Red = Color.FromArgb(255, 0xD1, 0x34, 0x38);
    public static readonly Color Yellow = Color.FromArgb(255, 0xFA, 0xCC, 0x15);
    public static readonly Color Orange = Color.FromArgb(255, 0xF5, 0x9E, 0x0B);

    public static SolidColorBrush Of(Color color) => new(color);

    /// `0xRRGGBB` as the engine gives colours.
    public static Color Rgb(uint rgb) => Color.FromArgb(255, (byte)(rgb >> 16), (byte)(rgb >> 8), (byte)rgb);

    public static SolidColorBrush Wash(Color color, double alpha) => new(Color.FromArgb((byte)Math.Round(alpha * 255), color.R, color.G, color.B));

    public static FontIcon Icon(string glyph, double size = 14, Brush? color = null)
    {
        var icon = new FontIcon { Glyph = glyph, FontSize = size };
        if (color != null) icon.Foreground = color;
        return icon;
    }

    public static Button IconButton(string glyph, string tip, Action click, double size = 14)
    {
        var b = new Button
        {
            Content = Icon(glyph, size),
            Padding = new Thickness(8, 6, 8, 6),
            Background = Clear,
            BorderThickness = new Thickness(0),
            VerticalAlignment = VerticalAlignment.Center,
        };
        Tip(b, tip);
        b.Click += (_, _) => click();
        return b;
    }

    /// A button with an icon before its words.
    public static Button TextButton(string glyph, string text, Action click, bool accent = false)
    {
        var line = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        line.Children.Add(Icon(glyph, 12));
        line.Children.Add(new TextBlock { Text = text });
        var b = new Button { Content = line, VerticalAlignment = VerticalAlignment.Center };
        if (accent) b.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
        AutomationProperties.SetName(b, text);
        b.Click += (_, _) => click();
        return b;
    }

    /// A button filled with one colour and white words, as Join and Leave are.
    public static Button Filled(object content, Color color, Action click)
    {
        var b = new Button { Content = content, VerticalAlignment = VerticalAlignment.Center };
        var fill = Of(color);
        var hover = Of(Color.FromArgb(230, color.R, color.G, color.B));
        var pressed = Of(Color.FromArgb(200, color.R, color.G, color.B));
        var white = Of(Colors.White);
        b.Resources["ButtonBackground"] = fill;
        b.Resources["ButtonBackgroundPointerOver"] = hover;
        b.Resources["ButtonBackgroundPressed"] = pressed;
        b.Resources["ButtonForeground"] = white;
        b.Resources["ButtonForegroundPointerOver"] = white;
        b.Resources["ButtonForegroundPressed"] = white;
        b.Resources["ButtonBorderBrush"] = fill;
        b.Resources["ButtonBorderBrushPointerOver"] = hover;
        b.Resources["ButtonBorderBrushPressed"] = pressed;
        b.Background = fill;
        b.Foreground = white;
        b.Click += (_, _) => click();
        return b;
    }

    public static void Tip(FrameworkElement element, string tip)
    {
        ToolTipService.SetToolTip(element, tip);
        AutomationProperties.SetName(element, tip);
    }

    public static TextBlock Label(string text, double size = 14, Brush? color = null, bool bold = false, bool wrap = false)
    {
        var t = new TextBlock
        {
            Text = text,
            FontSize = size,
            TextTrimming = TextTrimming.CharacterEllipsis,
            TextWrapping = wrap ? TextWrapping.WrapWholeWords : TextWrapping.NoWrap,
            IsTextSelectionEnabled = false,
        };
        if (color != null) t.Foreground = color;
        if (bold) t.FontWeight = FontWeights.SemiBold;
        return t;
    }

    public static Border Dot(Color color, double size = 8) => new()
    {
        Width = size,
        Height = size,
        CornerRadius = new CornerRadius(size / 2),
        Background = new SolidColorBrush(color),
        VerticalAlignment = VerticalAlignment.Center,
    };

    public static MenuFlyoutItem Item(string text, Action click, string? glyph = null)
    {
        var item = new MenuFlyoutItem { Text = text };
        if (glyph != null) item.Icon = Icon(glyph);
        item.Click += (_, _) => click();
        return item;
    }

    /// A heading over a group of rows.
    public static TextBlock Heading(string text) => new()
    {
        Text = text,
        FontSize = 13,
        FontWeight = FontWeights.SemiBold,
        Foreground = Secondary,
        Margin = new Thickness(0, 12, 0, 4),
        TextTrimming = TextTrimming.CharacterEllipsis,
    };

    /// A round badge with letters in a colour, as a person or a workspace shows.
    public static Border Badge(string letters, Color color, double size = 28) => new()
    {
        Width = size,
        Height = size,
        CornerRadius = new CornerRadius(size / 2),
        Background = new SolidColorBrush(color),
        Child = new TextBlock
        {
            Text = letters,
            FontSize = size * 0.38,
            FontWeight = FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White),
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        },
    };

    private static readonly Color[] Palette =
    [
        Color.FromArgb(255, 0x1F, 0x70, 0xEB), Color.FromArgb(255, 0x7D, 0x3B, 0xED),
        Color.FromArgb(255, 0x2E, 0x8C, 0x57), Color.FromArgb(255, 0xD1, 0x54, 0x21),
        Color.FromArgb(255, 0x00, 0x85, 0x8F), Color.FromArgb(255, 0xBF, 0x2E, 0x6B),
    ];

    /// The same colour for the same workspace or person on every start, as on the Mac.
    public static Color ColorOf(string id) => Palette[id.Aggregate(0u, (h, c) => unchecked(h * 31 + c)) % (uint)Palette.Length];

    /// The first letters of the first two words, in capitals.
    public static string InitialsOf(string name)
    {
        var words = name.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Where(w => char.IsLetter(w[0]));
        var letters = string.Concat(words.Take(2).Select(w => char.ToUpper(w[0], Culture)));
        return letters.Length == 0 ? "?" : letters;
    }

    public static void Copy(string text)
    {
        var package = new DataPackage();
        package.SetText(text);
        Clipboard.SetContent(package);
    }

    /// Opens a link in the app Windows picks for it: the browser, or the phone for a number.
    public static void Open(string link)
    {
        if (Uri.TryCreate(link, UriKind.Absolute, out var uri)) _ = Model.Launch(uri);
    }
}
