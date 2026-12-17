using System.Globalization;
using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Windows.UI;

namespace CalendarApp;

/// A calendar's colour as events draw it: a soft fill with dark text in light mode, a deep fill
/// with light text in dark mode, as on the Mac.
internal sealed class Tint
{
    public Color Base { get; }
    public Color Fill { get; }
    public Color Ink { get; }

    public Tint(string hex)
    {
        var value = uint.TryParse(hex.TrimStart('#'), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out var parsed) ? parsed : 0x039BE5;
        double[] rgb = [((value >> 16) & 0xFF) / 255.0, ((value >> 8) & 0xFF) / 255.0, (value & 0xFF) / 255.0];
        Color Mix(double toward, double amount)
        {
            var c = rgb.Select(v => (byte)Math.Round((v * (1 - amount) + toward * amount) * 255)).ToArray();
            return Color.FromArgb(255, c[0], c[1], c[2]);
        }
        Base = Mix(0, 0);
        Fill = Ui.Dark ? Mix(0.12, 0.66) : Mix(1, 0.84);
        Ink = Ui.Dark ? Mix(1, 0.6) : Mix(0, 0.55);
    }
}

/// Small pieces every view draws with.
internal static class Ui
{
    /// The window is in dark mode; set by the window when the theme changes, before it redraws.
    public static bool Dark { get; set; }

    public static Brush Theme(string key) => (Brush)Application.Current.Resources[key];

    public static Brush Accent => Theme("AccentFillColorDefaultBrush");
    public static Brush AccentText => Theme("AccentTextFillColorPrimaryBrush");
    public static Brush Primary => Theme("TextFillColorPrimaryBrush");
    public static Brush Secondary => Theme("TextFillColorSecondaryBrush");
    public static Brush Tertiary => Theme("TextFillColorTertiaryBrush");
    public static Brush Subtle => Theme("SubtleFillColorSecondaryBrush");
    public static Brush Card => Theme("CardBackgroundFillColorDefaultBrush");
    public static Brush Stroke => Theme("CardStrokeColorDefaultBrush");
    public static Brush Divider => Theme("DividerStrokeColorDefaultBrush");
    public static Brush Critical => Theme("SystemFillColorCriticalBrush");
    public static Brush Clear => new SolidColorBrush(Colors.Transparent);
    /// The layer the days and the open event sit on: white in light mode, over the Mica window.
    public static Brush Paper => Theme("SolidBackgroundFillColorQuarternaryBrush");

    /// The canvas: hour lines, today's column and weekends, faint over the window's background.
    public static Brush Line => Wash(Dark ? Colors.White : Colors.Black, 0.08);
    public static Brush WeekendWash => Wash(Dark ? Colors.White : Colors.Black, 0.025);
    public static Brush TodayWash => Wash(((SolidColorBrush)Accent).Color, 0.05);

    public static SolidColorBrush Wash(Color color, double alpha) => new(Color.FromArgb((byte)Math.Round(alpha * 255), color.R, color.G, color.B));

    public static SolidColorBrush Of(Color color) => new(color);

    public static Windows.UI.Text.TextDecorations Strike(bool on) =>
        on ? Windows.UI.Text.TextDecorations.Strikethrough : Windows.UI.Text.TextDecorations.None;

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
        ToolTipService.SetToolTip(b, tip);
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(b, tip);
        b.Click += (_, _) => click();
        return b;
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

    public static Border Dot(Color color, double size = 10) => new()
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

    /// A line of the inspector: an icon and what it says beside it.
    public static Grid Row(string glyph, UIElement content)
    {
        var row = new Grid { ColumnSpacing = 12 };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(18) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        var icon = Icon(glyph, 14, Secondary);
        icon.VerticalAlignment = VerticalAlignment.Top;
        icon.Margin = new Thickness(0, 3, 0, 0);
        row.Children.Add(icon);
        Grid.SetColumn((FrameworkElement)content, 1);
        row.Children.Add(content);
        return row;
    }

    /// A person's initials in a round badge.
    public static Border Initials(string name, string fallback, double size = 28)
    {
        var words = (name.Trim().Length > 0 ? name : fallback).Split([' ', '.', '@', '_', '-'], StringSplitOptions.RemoveEmptyEntries);
        var letters = string.Concat(words.Take(2).Select(w => char.ToUpper(w[0], Culture)));
        var hash = (fallback.Length > 0 ? fallback : name).Aggregate(17u, (h, c) => h * 31 + c);
        uint[] palette = [0x039BE5, 0x7986CB, 0x33B679, 0x8E24AA, 0xE67C73, 0xF6BF26, 0xF4511E, 0x0B8043, 0x3F51B5, 0xD50000];
        var rgb = palette[hash % (uint)palette.Length];
        return new Border
        {
            Width = size,
            Height = size,
            CornerRadius = new CornerRadius(size / 2),
            Background = new SolidColorBrush(Color.FromArgb(255, (byte)(rgb >> 16), (byte)(rgb >> 8), (byte)rgb)),
            Child = new TextBlock
            {
                Text = letters,
                FontSize = size * 0.4,
                FontWeight = FontWeights.SemiBold,
                Foreground = new SolidColorBrush(Colors.White),
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
            },
        };
    }

    /// Opens a link from an event in the app Windows picks for it: the browser, mail or maps.
    public static void Open(string link)
    {
        if (Uri.TryCreate(link, UriKind.Absolute, out var uri)) _ = Model.Launch(uri);
    }
}
