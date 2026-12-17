using System.Globalization;
using System.Text.RegularExpressions;
using uniffi.calendar_engine;
using CalendarView = uniffi.calendar_engine.CalendarView;

namespace CalendarApp;

/// What the editor holds while the person changes an event, as the iPhone and Mac apps hold it.
/// Guests, repetition, reminders, video and free/busy go to the engine only when the person
/// changed them, so the event keeps what it had.
internal sealed partial class EditorState
{
    public enum Mode
    {
        New,
        Edit,
        /// A copy of another event, saved as a new one.
        Duplicate,
        /// An invitation: the person sets only their own reminders.
        Reminders,
    }

    public const int MaxReminders = 5;

    public Mode Kind { get; }
    public string? Key { get; }
    public string Workspace { get; set; }
    public string Calendar { get; set; }
    public string Title { get; set; } = "";
    public string Location { get; set; } = "";
    public string Notes { get; set; } = "";
    public DateTime Start { get; set; }
    public DateTime End { get; set; }
    public List<GuestDraft> Guests { get; set; } = [];
    public List<uint> Reminders { get; set; } = [];
    public bool Video { get; set; }
    public bool Transparent { get; set; }
    /// The event repeats: a change asks which occurrences it is for.
    public bool Recurring { get; }
    /// The event had guests: it stays in its calendar.
    public bool HadGuests { get; }

    private bool allDay;
    private RepeatRule? rule;
    private bool repeatTouched;
    private readonly uint defaultDuration = 60;
    private readonly uint? defaultReminder = 10;
    private readonly bool defaultVideo = true;
    private readonly GuestDraft[] originalGuests = [];
    private readonly string? originalRrule;
    private readonly uint[] originalReminders = [];
    private readonly bool originalVideo;
    private readonly bool originalTransparent;

    public EditorState(CalendarView calendar, DateTime start, PrefsView prefs)
    {
        Kind = Mode.New;
        Workspace = calendar.Workspace;
        Calendar = calendar.Id;
        Start = start;
        End = start.AddMinutes(prefs.Duration);
        Reminders = prefs.Reminder is uint r ? [r] : [];
        defaultDuration = prefs.Duration;
        defaultReminder = prefs.Reminder;
        defaultVideo = prefs.Video;
    }

    public EditorState(EventView ev) : this(ev, ev.Row.Editable ? Mode.Edit : Mode.Reminders)
    {
    }

    public EditorState(EventView ev, CalendarView into) : this(ev, Mode.Duplicate)
    {
        Workspace = into.Workspace;
        Calendar = into.Id;
    }

    private EditorState(EventView ev, Mode mode)
    {
        var row = ev.Row;
        Kind = mode;
        Key = mode == Mode.Duplicate ? null : row.Key;
        Workspace = row.Workspace;
        Calendar = row.Calendar;
        Title = row.Title;
        Location = row.Location;
        Notes = ev.Description;
        allDay = row.AllDay;
        if (row.AllDay && Days.Date(row.StartDay) is DateTime first && Days.Date(row.EndDay) is DateTime after)
        {
            Start = first;
            End = Days.Add(-1, after) < first ? first : Days.Add(-1, after);
        }
        else
        {
            Start = Days.Of(row.Start);
            End = Days.Of(row.End);
        }
        Guests = ev.Guests.Where(g => !g.Room).Select(g => new GuestDraft(g.Address, g.Name, g.Optional)).ToList();
        rule = ev.Repeat is RepeatView view ? RepeatRule.Of(view) : null;
        Reminders = ev.Reminders.ToList();
        Video = ev.OwnVideo;
        Transparent = row.Transparent;
        Recurring = mode != Mode.Duplicate && row.Recurring;
        HadGuests = mode != Mode.Duplicate && Guests.Count > 0;
        originalGuests = Guests.ToArray();
        originalRrule = ev.Rrule;
        originalReminders = Reminders.ToArray();
        originalVideo = Video;
        originalTransparent = Transparent;
    }

    public bool IsNew => Key == null;

    public bool AllDay
    {
        get => allDay;
        set
        {
            if (allDay == value) return;
            allDay = value;
            AllDayChanged();
        }
    }

    public RepeatRule? Rule
    {
        get => rule;
        set
        {
            rule = value;
            repeatTouched = true;
        }
    }

    public bool Valid => allDay ? string.CompareOrdinal(Days.Key(End), Days.Key(Start)) >= 0 : End > Start;

    /// The repetition changed: a change of only one occurrence then goes to all of them.
    public bool RepeatChanged => IsNew ? rule != null : repeatTouched && rule?.Rrule != originalRrule;

    /// Adds a guest; a new event's first guest brings the video meeting the person wants then.
    public void Add(GuestDraft guest)
    {
        if (Guests.Any(g => g.Address == guest.Address)) return;
        if (Guests.Count == 0 && IsNew && defaultVideo) Video = true;
        Guests.Add(guest);
    }

    /// Invites a mail address; a calendar that sends no invitations gives way to one of the same
    /// workspace that does, unless the event had guests and stays where it is. The event never
    /// moves to another workspace by itself: there the person picks the calendar
    /// (`AwaitsCalendar`). False when the address is none.
    public bool Invite(GuestDraft guest, IReadOnlyList<CalendarView> calendars)
    {
        var address = guest.Address.Trim().ToLowerInvariant();
        if (!Address().IsMatch(address)) return false;
        Add(new GuestDraft(address, guest.Name, guest.Optional));
        if (!HadGuests && Current(calendars) is { CanSend: false } && calendars.FirstOrDefault(c => c.CanSend && c.Workspace == Workspace) is CalendarView sending)
        {
            Calendar = sending.Id;
        }
        return true;
    }

    /// Guests wait for a calendar that sends their invitations, and only another workspace has
    /// one: the event saves once the person picks it.
    public bool AwaitsCalendar(IReadOnlyList<CalendarView> calendars) =>
        !HadGuests && Guests.Count > 0 && Current(calendars) is { CanSend: false } && calendars.Any(c => c.CanSend);

    private CalendarView? Current(IReadOnlyList<CalendarView> calendars) =>
        calendars.FirstOrDefault(c => c.Workspace == Workspace && c.Id == Calendar);

    public void ToggleOptional(string address)
    {
        var at = Guests.FindIndex(g => g.Address == address);
        if (at >= 0) Guests[at] = Guests[at] with { Optional = !Guests[at].Optional };
    }

    /// An all-day event reminds a day before, a timed one as the person set; times go back to the
    /// person's usual length.
    private void AllDayChanged()
    {
        if (allDay)
        {
            Reminders = defaultReminder == null ? [] : [1440];
            if (IsNew) Transparent = true;
        }
        else
        {
            Start = Days.Start(Start).AddHours(9);
            End = Start.AddMinutes(defaultDuration);
            Reminders = defaultReminder is uint r ? [r] : [];
            if (IsNew) Transparent = false;
        }
    }

    public EventDraft Draft(Scope scope)
    {
        var fresh = IsNew;
        string Iso(DateTime t) => new DateTimeOffset(DateTime.SpecifyKind(t, DateTimeKind.Local)).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
        return new EventDraft(
            Workspace,
            Calendar,
            Key,
            Title.Trim(),
            allDay ? Days.Key(Start) : Iso(Start),
            allDay ? Days.Key(Days.Add(1, End)) : Iso(End),
            allDay,
            Location.Trim(),
            Notes,
            fresh || !Guests.SequenceEqual(originalGuests) ? Guests.ToArray() : null,
            RepeatChanged,
            rule?.Rrule,
            fresh || !Reminders.SequenceEqual(originalReminders) ? Reminders.ToArray() : null,
            fresh || Video != originalVideo ? Video : null,
            fresh || Transparent != originalTransparent ? Transparent : null,
            RepeatChanged && scope == Scope.One ? Scope.All : scope,
            TimeZone());
    }

    /// The IANA name of the person's time zone; Windows names its zones its own way.
    public static string TimeZone()
    {
        var local = TimeZoneInfo.Local;
        if (local.HasIanaId) return local.Id;
        return TimeZoneInfo.TryConvertWindowsIdToIanaId(local.Id, out var iana) && iana != null ? iana : "UTC";
    }

    [GeneratedRegex(@"^[^\s@<>()"",;:]+@[^\s@<>()"",;:]+\.[^\s@<>()"",;:]+$")]
    private static partial Regex Address();
}

/// A repetition as the editor builds it, written as the browser writes it. Two rules are the
/// same when they write the same.
internal sealed record RepeatRule(Frequency Frequency, uint Interval, string[] ByDay, int? Setpos, DateTime? Until, uint? Count)
{
    public static readonly string[] Codes = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

    public static RepeatRule Of(RepeatView view) =>
        new(view.Frequency, Math.Max(1, view.Interval), view.ByDay, view.Setpos, view.Until is string until ? Days.Date(until) : null, view.Count);

    public static RepeatRule Simple(Frequency frequency, string[]? byDay = null, int? setpos = null) => new(frequency, 1, byDay ?? [], setpos, null, null);

    public string Rrule
    {
        get
        {
            var parts = new List<string> { "FREQ=" + Code(Frequency) };
            if (Interval > 1) parts.Add("INTERVAL=" + Interval.ToString(CultureInfo.InvariantCulture));
            switch (Frequency)
            {
                case Frequency.Weekly or Frequency.Daily when ByDay.Length > 0:
                    parts.Add("BYDAY=" + string.Join(",", ByDay));
                    break;
                case Frequency.Monthly when Setpos is int pos && ByDay.Length > 0:
                    parts.Add("BYDAY=" + pos.ToString(CultureInfo.InvariantCulture) + ByDay[0]);
                    break;
            }
            if (Count is uint count) parts.Add("COUNT=" + count.ToString(CultureInfo.InvariantCulture));
            else if (Until is DateTime until) parts.Add("UNTIL=" + Days.Key(until).Replace("-", "") + "T235959Z");
            return string.Join(";", parts);
        }
    }

    public bool Same(RepeatRule? other) => other != null && other.Rrule == Rrule;

    public static string Code(Frequency f) => f switch
    {
        Frequency.Daily => "DAILY",
        Frequency.Weekly => "WEEKLY",
        Frequency.Monthly => "MONTHLY",
        _ => "YEARLY",
    };

    /// The weekday code of a day.
    public static string Code(DateTime day) => Codes[(int)day.DayOfWeek];

    /// Which weekday of its month a day is (1 to 5), and whether it is the last.
    public static (int N, bool Last) Place(DateTime day)
    {
        var days = DateTime.DaysInMonth(day.Year, day.Month);
        return ((day.Day - 1) / 7 + 1, day.Day + 7 > days);
    }

    /// The choices offered for an event starting on a day, as the browser offers them.
    public static List<RepeatRule> Presets(DateTime day)
    {
        var code = Code(day);
        var (n, last) = Place(day);
        var list = new List<RepeatRule> { Simple(Frequency.Daily), Simple(Frequency.Weekly, [code]) };
        if (n <= 4) list.Add(Simple(Frequency.Monthly, [code], n));
        if (last) list.Add(Simple(Frequency.Monthly, [code], -1));
        list.Add(Simple(Frequency.Yearly));
        list.Add(Simple(Frequency.Weekly, ["MO", "TU", "WE", "TH", "FR"]));
        return list;
    }
}
