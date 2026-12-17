using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Windows.ApplicationModel.DataTransfer;
using Windows.UI;

namespace MailApp;

/// Small pieces every view draws with, in the colours of Windows 11: the theme's text and lines,
/// the system's accent and Mail's own layers (App.xaml).
internal static class Ui
{
    /// The window is in dark mode; set by the window when the theme changes, before it redraws.
    public static bool Dark { get; set; }

    public static Brush Theme(string key) => (Brush)Application.Current.Resources[key];

    /// The accent the person picked in Windows; Windows' own blue where none can be read.
    public static Color AccentColor
    {
        get
        {
            try
            {
                if (Application.Current.Resources["SystemAccentColor"] is Color color) return color;
            }
            catch (Exception e) when (e is KeyNotFoundException or System.Runtime.InteropServices.COMException)
            {
            }
            return Color.FromArgb(255, 0x00, 0x5F, 0xB8);
        }
    }

    public static Brush Accent => Theme("AccentFillColorDefaultBrush");
    public static Brush AccentText => Theme("AccentTextFillColorPrimaryBrush");
    public static Brush OnAccent => Theme("TextOnAccentFillColorPrimaryBrush");
    public static Brush Primary => Theme("TextFillColorPrimaryBrush");
    public static Brush Secondary => Theme("TextFillColorSecondaryBrush");
    public static Brush Tertiary => Theme("TextFillColorTertiaryBrush");
    public static Brush Subtle => Theme("SubtleFillColorSecondaryBrush");
    public static Brush Card => Theme("CardBackgroundFillColorSecondaryBrush");
    public static Brush Stroke => Theme("CardStrokeColorDefaultBrush");
    public static Brush Hairline => Theme("MailHairlineBrush");
    public static Brush ListLayer => Theme("MailListLayerBrush");
    public static Brush Paper => Theme("MailPaperBrush");
    public static Brush Picked => Theme("MailPickedBrush");
    public static Brush PickedHover => Theme("MailPickedHoverBrush");
    public static Brush Critical => Theme("SystemFillColorCriticalBrush");
    public static Brush Caution => Theme("SystemFillColorCautionBrush");
    public static Brush Clear => new SolidColorBrush(Colors.Transparent);

    public static SolidColorBrush Wash(Color color, double alpha) => new(Color.FromArgb((byte)Math.Round(alpha * 255), color.R, color.G, color.B));

    public static SolidColorBrush Of(uint rgb) => new(Color.FromArgb(255, (byte)(rgb >> 16), (byte)(rgb >> 8), (byte)rgb));

    /// The colours of the workspaces, to tell apart where a mail lies.
    public static readonly uint[] Tints = [0x5856D6, 0x30B0C7, 0xFF9500, 0xFF2D55, 0x34C759, 0xA2845E, 0x32ADE6, 0xAF52DE];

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

    /// A button of the command bar: its icon and its word side by side.
    public static Button Command(string glyph, string text)
    {
        var content = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        content.Children.Add(Icon(glyph, 14));
        content.Children.Add(new TextBlock { Text = text, FontSize = 13, VerticalAlignment = VerticalAlignment.Center });
        var b = new Button
        {
            Content = content,
            Height = 32,
            Padding = new Thickness(10, 0, 10, 0),
            Background = Clear,
            BorderThickness = new Thickness(0),
            VerticalAlignment = VerticalAlignment.Center,
        };
        Tip(b, text);
        return b;
    }

    /// Sets what the command bar button says.
    public static void Retitle(Button b, string glyph, string text)
    {
        if (b.Content is StackPanel p && p.Children.Count == 2 && p.Children[0] is FontIcon icon && p.Children[1] is TextBlock label)
        {
            icon.Glyph = glyph;
            label.Text = text;
        }
        Tip(b, text);
    }

    public static void Tip(FrameworkElement element, string tip)
    {
        ToolTipService.SetToolTip(element, tip);
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(element, tip);
    }

    public static TextBlock Label(string text, double size = 14, Brush? color = null, bool bold = false, bool wrap = false)
    {
        var t = new TextBlock
        {
            Text = text,
            FontSize = size,
            TextTrimming = TextTrimming.CharacterEllipsis,
            TextWrapping = wrap ? TextWrapping.WrapWholeWords : TextWrapping.NoWrap,
        };
        if (color != null) t.Foreground = color;
        if (bold) t.FontWeight = FontWeights.SemiBold;
        return t;
    }

    public static MenuFlyoutItem Item(string text, Action click, string? glyph = null)
    {
        var item = new MenuFlyoutItem { Text = text };
        if (glyph != null) item.Icon = Icon(glyph);
        item.Click += (_, _) => click();
        return item;
    }

    /// The 3 px accent pill at the left of a picked or unread row.
    public static Border Pill(double height = 16) => new()
    {
        Width = 3,
        Height = height,
        CornerRadius = new CornerRadius(1.5),
        Background = Accent,
        HorizontalAlignment = HorizontalAlignment.Left,
        VerticalAlignment = VerticalAlignment.Center,
    };

    /// The same colour for the same person on every start.
    public static uint ColorOf(string id)
    {
        uint[] palette = [0x1F70EB, 0x7D3BED, 0x2E8C57, 0xD15421, 0x00858F, 0xBF2E6B];
        var hash = id.Aggregate(0u, (h, c) => unchecked(h * 31 + c));
        return palette[hash % (uint)palette.Length];
    }

    public static string InitialsOf(string name)
    {
        var words = name.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Where(w => char.IsLetter(w[0]));
        var letters = string.Concat(words.Take(2).Select(w => char.ToUpper(w[0], Culture)));
        return letters.Length > 0 ? letters : "?";
    }

    /// A person's initials in a round badge of their colour.
    public static Border Initials(string name, string id, double size = 32) => new()
    {
        Width = size,
        Height = size,
        CornerRadius = new CornerRadius(size / 2),
        Background = Of(ColorOf(id)),
        VerticalAlignment = VerticalAlignment.Top,
        Child = new TextBlock
        {
            Text = InitialsOf(name),
            FontSize = Math.Round(size * 0.38),
            FontWeight = FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White),
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        },
    };

    /// A card set apart from the page, as the reader's invitation, booking and question.
    public static Border CardOf(UIElement content, double padding = 14) => new()
    {
        Child = content,
        Padding = new Thickness(padding),
        CornerRadius = new CornerRadius(8),
        Background = Card,
        BorderBrush = Stroke,
        BorderThickness = new Thickness(1),
    };

    public static void Copy(string text)
    {
        var package = new DataPackage();
        package.SetText(text);
        Clipboard.SetContent(package);
    }

    public static Button Accented(string text)
    {
        var b = new Button { Content = text };
        b.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
        return b;
    }
}
