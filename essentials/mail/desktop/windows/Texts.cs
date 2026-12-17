using uniffi.openmail_engine;

namespace MailApp;

/// How mail reads, as the iPhone and Mac apps write it: dates, sizes, names and the icons of
/// folders.
internal static class Texts
{
    public static DateTime Local(long seconds) => DateTimeOffset.FromUnixTimeSeconds(seconds).LocalDateTime;

    /// Today the time, yesterday the word, this week the weekday, otherwise the date.
    public static string ShortDate(long seconds)
    {
        var date = Local(seconds);
        var today = DateTime.Today;
        if (date.Date == today) return date.ToString("t", Culture);
        if (date.Date == today.AddDays(-1)) return L("Yesterday");
        if ((today - date.Date).TotalDays < 7 && date.Date <= today) return date.ToString("dddd", Culture);
        return date.ToString("d", Culture);
    }

    /// The day a row of the list falls under: today, yesterday, or the date.
    public static string DayHeading(long seconds)
    {
        var day = Local(seconds).Date;
        var today = DateTime.Today;
        if (day == today) return L("Today");
        if (day == today.AddDays(-1)) return L("Yesterday");
        return DayMonth(day, true) + (day.Year != today.Year ? " " + day.Year.ToString(Culture) : "");
    }

    /// The weekday, the day and the month, as the person's language orders them.
    public static string DayMonth(DateTime day, bool longNames = false)
    {
        var pattern = Culture.DateTimeFormat.MonthDayPattern;
        if (!longNames) pattern = pattern.Replace("MMMM", "MMM");
        return day.ToString(longNames ? "dddd" : "ddd", Culture) + ", " + day.ToString(pattern, Culture);
    }

    /// When a mail came, in full: the date and the time.
    public static string FullDate(long seconds)
    {
        var date = Local(seconds);
        return date.ToString("D", Culture) + " " + date.ToString("t", Culture);
    }

    /// A file's size in bytes, kilobytes or megabytes.
    public static string Size(ulong bytes)
    {
        if (bytes < 1000) return N((long)bytes) + " B";
        if (bytes < 1000 * 1000) return (bytes / 1000.0).ToString("0", Culture) + " KB";
        if (bytes < 1000UL * 1000 * 1000) return (bytes / 1e6).ToString("0.#", Culture) + " MB";
        return (bytes / 1e9).ToString("0.##", Culture) + " GB";
    }

    /// Minutes as hours and minutes: 1 h 30 min.
    public static string Length(long seconds)
    {
        var minutes = Math.Max(0, seconds / 60);
        var hours = minutes / 60;
        var rest = minutes % 60;
        if (hours == 0) return L("%@ min", N(rest));
        return rest == 0 ? L("%@ h", N(hours)) : L("%@ h", N(hours)) + " " + L("%@ min", N(rest));
    }

    /// What deleting is called where the mail lies: from the trash it is gone for good.
    public static string TrashLabel(FolderRole? role) => role == FolderRole.Trash ? L("Delete forever") : L("Trash");

    public static string Label(this PersonView p) => p.Name.Trim().Length == 0 ? p.Address : p.Name;

    public static string Full(this PersonView p) => p.Name.Trim().Length == 0 ? p.Address : p.Name + " <" + p.Address + ">";

    /// The Segoe icon of a folder.
    public static string Glyph(this FolderRole role) => role switch
    {
        FolderRole.Inbox => "\uE715",
        FolderRole.Drafts => "\uE8A5",
        FolderRole.Sent => "\uE724",
        FolderRole.Archive => "\uE7B8",
        FolderRole.Junk => "\uE730",
        FolderRole.Trash => "\uE74D",
        _ => "\uE8B7",
    };

    /// How a request is answered.
    public static string Answer(string response) => response switch
    {
        "ACCEPTED" => L("Accept"),
        "TENTATIVE" => L("Maybe"),
        _ => L("Decline"),
    };

    /// Plain text split at its first quoted block: an "On … wrote:" line followed by `>` lines,
    /// or `>` lines to the end, as the web reader splits it.
    public static (string Main, string Quoted) SplitQuote(string text)
    {
        var lines = text.Replace("\r\n", "\n").Split('\n');
        static bool QuoteLine(string line) => line.TrimStart().StartsWith('>');
        var intro = new System.Text.RegularExpressions.Regex(@"^(On|Am)\s.+(wrote|schrieb)\s?.*:\s*$", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
        for (var i = 0; i < lines.Length; i++)
        {
            var next = i + 1 < lines.Length ? lines[i + 1] : "";
            var opens = intro.IsMatch(lines[i].Trim()) && QuoteLine(next);
            var quote = QuoteLine(lines[i]) && lines.Skip(i).Where(l => l.Trim().Length > 0).All(QuoteLine);
            if ((opens || quote) && lines.Take(i).Any(l => l.Trim().Length > 0))
            {
                return (string.Join("\n", lines.Take(i)).TrimEnd(), string.Join("\n", lines.Skip(i)));
            }
        }
        return (text.TrimEnd(), "");
    }
}
