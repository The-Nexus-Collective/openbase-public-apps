using uniffi.openmeet_engine;

namespace MeetApp;

/// How meetings and calls read, as the iPhone and Mac apps write them.
internal static class Texts
{
    public static DateTime Local(long seconds) => DateTimeOffset.FromUnixTimeSeconds(seconds).LocalDateTime;

    public static string Time(DateTime time) => time.ToString("t", Culture);

    /// Today, tomorrow, or the weekday with the date, in the person's language.
    public static string Day(DateTime day)
    {
        var today = DateTime.Today;
        if (day.Date == today) return L("Today");
        if (day.Date == today.AddDays(1)) return L("Tomorrow");
        return Culture.DateTimeFormat.GetAbbreviatedDayName(day.DayOfWeek) + " " + day.ToString("M", Culture);
    }

    /// When a meeting is, as the lists and the meeting show it.
    public static string When(long start, long end, bool allDay = false)
    {
        var from = Local(start);
        if (allDay) return from.ToString("D", Culture);
        return L("%1$@, %2$@", Day(from), Time(from) + " – " + Time(Local(end)));
    }

    /// The times alone, for a row under a day's heading.
    public static string Times(long start, long end) => Time(Local(start)) + " – " + Time(Local(end));

    /// Where the call stands, in a line.
    public static string CallState(MeetingView m) => m.Phase switch
    {
        MeetingPhase.Prejoin => L("Ready to join"),
        MeetingPhase.Joining or MeetingPhase.Connecting => L("Connecting …"),
        MeetingPhase.Asking or MeetingPhase.Waiting => L("Waiting for a host to let you in …"),
        MeetingPhase.Reconnecting => L("Connection lost – connecting again …"),
        MeetingPhase.Declined => m.Ended ?? L("A host did not let you in."),
        MeetingPhase.Ended => m.Ended ?? L("The meeting ended."),
        _ => L("In the call: %@", N(m.People.Length)),
    };

    /// What everyone in the call is told is being kept: the video, the transcript or both.
    public static string? CaptureLabel(MeetingView m) => (m.Recording == Recording.On, m.Transcript) switch
    {
        (true, true) => L("Recording and transcript"),
        (true, false) => L("Recording"),
        (false, true) => L("Transcript"),
        _ => null,
    };

    /// What sets someone apart in the people of a call: hosting, how they are in it, speaking now.
    public static string? Note(MeetingPersonView p)
    {
        var parts = new List<string>();
        if (p.Moderator) parts.Add(L("Host"));
        if (p.Kind == ParticipantKind.Guest) parts.Add(L("Guest"));
        if (p.Kind == ParticipantKind.Phone) parts.Add(L("By phone"));
        if (p.Speaking) parts.Add(L("Speaking"));
        return parts.Count == 0 ? null : string.Join(" · ", parts);
    }

    /// How long the call runs: 4:05 or 1:04:05.
    public static string Running(DateTime since)
    {
        var t = DateTime.Now - since;
        if (t < TimeSpan.Zero) t = TimeSpan.Zero;
        var minutes = t.Minutes.ToString("00", Culture);
        var seconds = t.Seconds.ToString("00", Culture);
        var separator = Culture.DateTimeFormat.TimeSeparator;
        return t.TotalHours >= 1
            ? N((long)t.TotalHours) + separator + minutes + separator + seconds
            : N(t.Minutes) + separator + seconds;
    }

    /// Names joined as a list: Ana, Ben, Cleo.
    public static string Names(IEnumerable<string> names) => names.DefaultIfEmpty("").Aggregate((a, b) => L("%1$@, %2$@", a, b));
}
