using uniffi.calendar_engine;

namespace CalendarApp;

/// How events read, as the iPhone and Mac apps write them.
internal static class Texts
{
    /// The day an event begins on.
    public static DateTime FirstDay(EventRow row) => row.AllDay ? Days.Date(row.StartDay) ?? Days.Of(row.Start) : Days.Of(row.Start);

    public static string DateText(EventRow row) => Days.Long(FirstDay(row));

    /// When an event is, as the grid and the inspector show it.
    public static string TimeText(EventRow row)
    {
        if (row.AllDay)
        {
            var first = Days.Date(row.StartDay) ?? Days.Of(row.Start);
            var last = Days.Add(-1, Days.Date(row.EndDay) ?? first);
            if (Days.Key(first) == Days.Key(last) || last < first) return L("All day");
            return Days.Short(first) + " – " + Days.Short(last);
        }
        var start = Days.Of(row.Start);
        var end = Days.Of(row.End);
        if (Days.Key(start) == Days.Key(end)) return Days.Time(start) + " – " + Days.Time(end);
        return Days.Short(start) + " " + Days.Time(start) + " – " + Days.Short(end) + " " + Days.Time(end);
    }

    /// How long a timed event is.
    public static string LengthText(EventRow row) => Minutes((uint)Math.Max(0, (row.End - row.Start) / 60));

    /// Minutes as days, hours and minutes, at most two of them: 1 h 30 min.
    public static string Minutes(uint minutes)
    {
        var parts = new List<string>();
        var days = minutes / 1440;
        var hours = minutes % 1440 / 60;
        var rest = minutes % 60;
        if (days > 0) parts.Add(L("%@ d", N(days)));
        if (hours > 0) parts.Add(L("%@ h", N(hours)));
        if (rest > 0) parts.Add(L("%@ min", N(rest)));
        if (parts.Count == 0) parts.Add(L("%@ min", N(0)));
        return string.Join(" ", parts.Take(2));
    }

    public static string ReminderText(uint minutes) => minutes == 0 ? L("At the start") : L("%@ before", Minutes(minutes));

    /// The weekday by its index as .NET counts them (Sunday 0), in the person's language.
    public static string WeekdayName(int index) => Culture.DateTimeFormat.GetDayName((DayOfWeek)index);

    public static string FrequencyText(Frequency frequency, uint interval = 1)
    {
        var n = N(interval);
        return frequency switch
        {
            Frequency.Daily => interval > 1 ? L("Every %@ days", n) : L("Every day"),
            Frequency.Weekly => interval > 1 ? L("Every %@ weeks", n) : L("Every week"),
            Frequency.Monthly => interval > 1 ? L("Every %@ months", n) : L("Every month"),
            _ => interval > 1 ? L("Every %@ years", n) : L("Every year"),
        };
    }

    /// How a repetition reads: the browser's words for its choices, otherwise its parts.
    public static string RepeatText(RepeatRule rule, DateTime start)
    {
        if (RepeatRule.Presets(start).Any(rule.Same))
        {
            var day = WeekdayName((int)start.DayOfWeek);
            switch (rule.Frequency)
            {
                case Frequency.Daily: return L("Daily");
                case Frequency.Weekly: return rule.ByDay.Length > 1 ? L("Every weekday (Monday to Friday)") : L("Weekly on %@", day);
                case Frequency.Yearly: return L("Annually on %@", Days.DayMonth(start));
                default:
                    return rule.Setpos switch
                    {
                        1 => L("Monthly on the first %@", day),
                        2 => L("Monthly on the second %@", day),
                        3 => L("Monthly on the third %@", day),
                        4 => L("Monthly on the fourth %@", day),
                        _ => L("Monthly on the last %@", day),
                    };
            }
        }
        var parts = new List<string> { FrequencyText(rule.Frequency, rule.Interval) };
        if (rule.Frequency == Frequency.Monthly && rule.Setpos == null) parts.Add(L("on day %@", N(start.Day)));
        var days = rule.ByDay.Select(c => Array.IndexOf(RepeatRule.Codes, c)).Where(i => i >= 0)
            .Select(i => Culture.DateTimeFormat.GetAbbreviatedDayName((DayOfWeek)i)).ToArray();
        if (days.Length > 0 && rule.Frequency is Frequency.Weekly or Frequency.Monthly) parts.Add(string.Join(", ", days));
        if (rule.Count is uint count) parts.Add(L("Number of times: %@", N(count)));
        else if (rule.Until is DateTime until) parts.Add(L("until %@", Days.Short(until)));
        return string.Join(" · ", parts);
    }

    /// How many guests said yes, maybe and no, and how many have not answered.
    public static string AnswerSummary(GuestView[] guests)
    {
        string Count(string answer) => N(guests.Count(g => g.Response == answer));
        var awaiting = N(guests.Count(g => g.Response is not ("ACCEPTED" or "TENTATIVE" or "DECLINED")));
        return string.Join(" · ", L("Going: %@", Count("ACCEPTED")), L("Maybe: %@", Count("TENTATIVE")), L("Not going: %@", Count("DECLINED")), L("Awaiting: %@", awaiting));
    }

    public static string AnswerText(string response, bool optional)
    {
        var answer = response switch
        {
            "ACCEPTED" => L("Going"),
            "DECLINED" => L("Not going"),
            "TENTATIVE" => L("Maybe"),
            _ => L("Awaiting"),
        };
        return optional ? L("%@ (optional)", answer) : answer;
    }

    /// A mail to the addresses, with the subject when there is one.
    public static Uri? MailLink(IEnumerable<string> addresses, string subject)
    {
        var to = string.Join(",", addresses.Select(Uri.EscapeDataString));
        var link = "mailto:" + to + (subject.Length > 0 ? "?subject=" + Uri.EscapeDataString(subject) : "");
        return Uri.TryCreate(link, UriKind.Absolute, out var uri) ? uri : null;
    }
}
