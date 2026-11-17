global using static OpenTeams.Words;
using System.Globalization;
using System.Resources;
using System.Text.RegularExpressions;

namespace OpenTeams;

/// The app's words (Strings.resx in English, Strings.de/pl/nb.resx, keyed by the English text) in
/// the language Windows is set to, or OPENTEAMS_LANGUAGE. Places are `%@`, or `%1$@` and `%2$@`
/// where a language turns them around, as in the Apple apps; check-words.py checks the tables.
internal static partial class Words
{
    private static readonly string[] Spoken = ["de", "pl", "nb"];
    private static readonly ResourceManager Table = new("OpenTeams.Strings", typeof(Words).Assembly);

    /// The language the app speaks, as the engine is told to speak it too: en, de, pl or nb.
    public static string Language { get; } = Pick();

    private static string Pick()
    {
        var wanted = Environment.GetEnvironmentVariable("OPENTEAMS_LANGUAGE") is { Length: > 0 } tag
            ? CultureInfo.GetCultureInfo(tag)
            : CultureInfo.CurrentUICulture;
        for (var c = wanted; c.Name.Length > 0; c = c.Parent)
        {
            var name = c.TwoLetterISOLanguageName is "no" or "nn" ? "nb" : c.TwoLetterISOLanguageName;
            if (Spoken.Contains(name)) return name;
        }
        return "en";
    }

    /// Sets the language for the window's own text and for the engine; before the engine starts.
    public static void Use()
    {
        var culture = CultureInfo.GetCultureInfo(Language);
        CultureInfo.DefaultThreadCurrentUICulture = culture;
        CultureInfo.CurrentUICulture = culture;
        uniffi.openteams_engine.OpenteamsEngineMethods.SetLanguage(Language);
    }

    /// A key combination as the keyboard labels it, "Ctrl+Shift+J" as "Strg+Umschalt+J" in German.
    public static string Shortcut(string keys) => keys.Replace("Ctrl", L("Ctrl")).Replace("Shift", L("Shift"));

    public static string L(string key, params string[] values)
    {
        var text = Table.GetString(key, CultureInfo.GetCultureInfo(Language)) ?? key;
        if (values.Length == 0) return text;
        var next = 0;
        return Place().Replace(text, m => m.Groups[1].Success
            ? values[int.Parse(m.Groups[1].Value) - 1]
            : values[next++]);
    }

    /// A word that changes with a count, as `key|one`, `key|few` and `key|other`, with the count
    /// in the place `%@`. Only Polish uses `few`; the others keep it equal to `other`.
    public static string L(int count, string key) => L($"{key}|{PluralForm(count)}", count.ToString());

    private static string PluralForm(int n)
    {
        if (n == 1) return "one";
        if (Language != "pl") return "other";
        var (ones, tens) = (n % 10, n % 100);
        return ones is >= 2 and <= 4 && tens is not (>= 12 and <= 14) ? "few" : "other";
    }

    [GeneratedRegex(@"%(?:(\d+)\$)?@")]
    private static partial Regex Place();
}
