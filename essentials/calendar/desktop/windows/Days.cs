using System.Globalization;
using uniffi.calendar_engine;

namespace CalendarApp;

/// Days in the person's time zone, as local midnights. The engine counts seconds since 1970 and
/// names all-day events by their dates in the Gregorian calendar (`yyyy-mm-dd`).
internal static class Days
{
    /// The local midnight of a time. A time of no kind, as the date pickers give, is already the
    /// person's own: read as UTC it would be the day before west of Greenwich.
    public static DateTime Start(DateTime time) =>
        DateTime.SpecifyKind((time.Kind == DateTimeKind.Utc ? time.ToLocalTime() : time).Date, DateTimeKind.Local);

    /// A day a date picker gave, as a local midnight.
    public static DateTime Picked(DateTimeOffset picked) => DateTime.SpecifyKind(picked.Date, DateTimeKind.Local);

    public static DateTime Today => Start(DateTime.Now);

    public static DateTime Add(int days, DateTime day) => DateTime.SpecifyKind(day.Date.AddDays(days), DateTimeKind.Local);

    public static string Key(DateTime time) => Start(time).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    public static DateTime? Date(string key) =>
        DateTime.TryParseExact(key, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var day)
            ? DateTime.SpecifyKind(day, DateTimeKind.Local)
            : null;

    public static DateTime Of(long seconds) => DateTimeOffset.FromUnixTimeSeconds(seconds).LocalDateTime;

    public static long Seconds(DateTime time) => new DateTimeOffset(DateTime.SpecifyKind(time, DateTimeKind.Local)).ToUnixTimeSeconds();

    public static bool Weekend(DateTime day) => day.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday;

    /// The weekday a week starts on, as .NET counts them.
    public static DayOfWeek First(WeekStart start) => start switch
    {
        WeekStart.Sunday => DayOfWeek.Sunday,
        WeekStart.Saturday => DayOfWeek.Saturday,
        _ => DayOfWeek.Monday,
    };

    /// The seven days of the week the day is in, from the day the person's weeks start on.
    public static DateTime[] Week(DateTime day, WeekStart start)
    {
        var back = ((int)day.DayOfWeek - (int)First(start) + 7) % 7;
        var first = Add(-back, Start(day));
        return Enumerable.Range(0, 7).Select(i => Add(i, first)).ToArray();
    }

    /// The weeks that touch the month of the day.
    public static DateTime[][] Weeks(DateTime day, WeekStart start)
    {
        var first = new DateTime(day.Year, day.Month, 1, 0, 0, 0, DateTimeKind.Local);
        var next = first.AddMonths(1);
        var weeks = new List<DateTime[]>();
        for (var begin = Week(first, start)[0]; begin < next; begin = Add(7, begin))
        {
            var from = begin;
            weeks.Add(Enumerable.Range(0, 7).Select(i => Add(i, from)).ToArray());
        }
        return weeks.ToArray();
    }

    /// The week's number, counted from the day the person's weeks start on: ISO weeks for Monday.
    public static int WeekNumber(DateTime day, WeekStart start) => start == WeekStart.Monday
        ? ISOWeek.GetWeekOfYear(day)
        : CultureInfo.InvariantCulture.Calendar.GetWeekOfYear(day, CalendarWeekRule.FirstDay, First(start));

    // How the person's language writes days and times.

    public static string Time(DateTime time) => time.ToString("t", Culture);

    public static string Long(DateTime day) => day.ToString("D", Culture);

    public static string Short(DateTime day) => day.ToString("d", Culture);

    public static string MonthYear(DateTime day) => day.ToString("Y", Culture);

    public static string DayMonth(DateTime day) => day.ToString("M", Culture);

    public static string Number(DateTime day) => day.Day.ToString(Culture);

    public static string Weekday(DateTime day) => Culture.DateTimeFormat.GetDayName(day.DayOfWeek);

    public static string WeekdayShort(DateTime day) => Culture.DateTimeFormat.GetAbbreviatedDayName(day.DayOfWeek);

    public static string WeekdayNarrow(DateTime day) => Culture.DateTimeFormat.GetShortestDayName(day.DayOfWeek);

    /// A month's name as it stands alone (December), not as it is in a date.
    public static string MonthAbbreviated(DateTime day) => Culture.DateTimeFormat.GetAbbreviatedMonthName(day.Month);

    /// The hour as the person's language writes a time: 08:00, or 8:00 AM.
    public static string Hour(int hour) => Time(Today.AddHours(hour));
}
