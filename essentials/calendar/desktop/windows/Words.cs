global using static CalendarApp.Words;
using System.Globalization;
using System.Text.RegularExpressions;

namespace CalendarApp;

/// The app's words: the iPhone and Mac apps' own Localizable.strings (keyed by the English text,
/// in Words\<language>.strings beside the program), in the language the person picked for every
/// OpenBase.one program in the launcher, else the one Windows is set to. Places are `%@`, or
/// `%1$@` and `%2$@` where a language turns them around. scripts/ios/check-words.py checks that
/// every key this code uses is in every language.
internal static partial class Words
{
    private static readonly string[] Spoken = ["en", "de", "pl", "nb"];

    /// The language the app speaks, as the engine is told to speak it too: en, de, pl or nb.
    public static string Language { get; } = Pick();

    /// Dates, times and numbers: the person's own formats when Windows speaks the app's language,
    /// else the language's usual ones.
    public static CultureInfo Culture { get; } = PickCulture();

    private static Dictionary<string, string>? table;

    private static string Pick()
    {
        foreach (var tag in Wanted())
        {
            if (Of(tag) is string spoken) return spoken;
        }
        return "en";
    }

    private static IEnumerable<string> Wanted()
    {
        if (Environment.GetEnvironmentVariable("OPENBASE_LANGUAGE") is { Length: > 0 } forced) yield return forced;
        // The launcher's choice for every OpenBase.one program on the computer.
        var chosen = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "openbase", "language");
        string? text = null;
        try
        {
            if (File.Exists(chosen)) text = File.ReadAllText(chosen).Trim();
        }
        catch (IOException)
        {
        }
        if (!string.IsNullOrEmpty(text)) yield return text;
        for (var c = CultureInfo.CurrentUICulture; c.Name.Length > 0; c = c.Parent) yield return c.Name;
    }

    private static string? Of(string tag)
    {
        var primary = tag.Trim().Split('-', '_', '.')[0].ToLowerInvariant();
        primary = primary is "no" or "nn" ? "nb" : primary;
        return Spoken.Contains(primary) ? primary : null;
    }

    private static CultureInfo PickCulture()
    {
        var own = CultureInfo.CurrentCulture;
        if (Of(own.Name) == Language) return own;
        return CultureInfo.CreateSpecificCulture(Language == "nb" ? "nb-NO" : Language);
    }

    /// Sets the language for the window's own text and for the engine; before the engine starts.
    public static void Use()
    {
        CultureInfo.DefaultThreadCurrentCulture = Culture;
        CultureInfo.DefaultThreadCurrentUICulture = Culture;
        CultureInfo.CurrentCulture = Culture;
        CultureInfo.CurrentUICulture = Culture;
        uniffi.calendar_engine.CalendarEngineMethods.SetLanguage(Language);
    }

    public static string L(string key, params string[] values)
    {
        table ??= Load();
        var text = table.TryGetValue(key, out var found) ? found : key;
        if (values.Length == 0) return text;
        var next = 0;
        return Place().Replace(text, m => m.Groups[1].Success
            ? values[int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture) - 1]
            : values[Math.Min(next++, values.Length - 1)]);
    }

    private static Dictionary<string, string> Load()
    {
        var words = new Dictionary<string, string>();
        var path = Path.Combine(AppContext.BaseDirectory, "Words", Language + ".strings");
        if (!File.Exists(path)) return words;
        foreach (var line in File.ReadLines(path))
        {
            var m = Entry().Match(line);
            if (m.Success) words[Unescape(m.Groups[1].Value)] = Unescape(m.Groups[2].Value);
        }
        return words;
    }

    private static string Unescape(string text) =>
        Escaped().Replace(text, m => m.Groups[1].Value switch { "n" => "\n", "t" => "\t", var other => other });

    /// A number as the person's language writes it.
    public static string N(long value) => value.ToString(Culture);

    [GeneratedRegex(@"%(?:(\d)\$)?@")]
    private static partial Regex Place();

    [GeneratedRegex(@"^""((?:[^""\\]|\\.)*)""\s*=\s*""((?:[^""\\]|\\.)*)"";\s*$")]
    private static partial Regex Entry();

    [GeneratedRegex(@"\\(.)")]
    private static partial Regex Escaped();
}
