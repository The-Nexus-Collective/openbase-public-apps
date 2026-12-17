using uniffi.calendar_engine;

namespace CalendarApp;

/// How much of the calendar the window shows around the model's day.
internal enum Shown
{
    Day,
    Week,
    Month,
}

/// An all-day event across the days of one row, in the lane it keeps on all of them.
internal sealed record Stretch(EventRow Row, int First, int Last, int Lane, bool Before, bool After)
{
    public int Length => Last - First + 1;
    public bool Covers(int index) => First <= index && index <= Last;
}

/// What the window shows: the span and the days that follow from it and the model's day, as the
/// Mac program's board.
internal sealed class Board(Model model)
{
    private Shown span = Enum.TryParse<Shown>(Store.Get("span"), true, out var kept) ? kept : Shown.Week;

    public event Action? SpanChanged;

    public Shown Span
    {
        get => span;
        set
        {
            if (span == value) return;
            span = value;
            Store.Set("span", value.ToString().ToLowerInvariant());
            SpanChanged?.Invoke();
        }
    }

    /// The days of the day or week view.
    public DateTime[] DaysShown => span == Shown.Day ? [model.Day] : Days.Week(model.Day, model.Prefs.WeekStart);

    public DateTime[][] Weeks => Days.Weeks(model.Day, model.Prefs.WeekStart);

    /// The first day shown and the day after the last, for the events to load.
    public (DateTime From, DateTime To) Range
    {
        get
        {
            if (span == Shown.Month)
            {
                var weeks = Weeks;
                return (weeks[0][0], Days.Add(7 * weeks.Length, weeks[0][0]));
            }
            var days = DaysShown;
            return (days[0], Days.Add(1, days[^1]));
        }
    }

    /// One day, week or month on or back.
    public void Step(int by)
    {
        model.Go(span switch
        {
            Shown.Day => Days.Add(by, model.Day),
            Shown.Week => Days.Add(7 * by, model.Day),
            _ => model.Day.AddMonths(by),
        });
    }

    public string Title
    {
        get
        {
            switch (span)
            {
                case Shown.Day:
                    return Days.Long(model.Day);
                case Shown.Week:
                    var days = DaysShown;
                    var (first, last) = (days[0], days[^1]);
                    if (first.Month == last.Month) return Days.MonthYear(first);
                    if (first.Year == last.Year) return Days.MonthAbbreviated(first) + " – " + Days.MonthAbbreviated(last) + " " + N(last.Year);
                    return Days.MonthAbbreviated(first) + " " + N(first.Year) + " – " + Days.MonthAbbreviated(last) + " " + N(last.Year);
                default:
                    return Days.MonthYear(model.Day);
            }
        }
    }

    /// The number of the week shown, counted from the day the person's weeks start on.
    public string Subtitle => span == Shown.Month ? "" : L("Week %@", N(Days.WeekNumber(DaysShown[0], model.Prefs.WeekStart)));

    /// The shown events in the order the arrow keys go through them.
    public List<EventRow> VisibleRows()
    {
        var (from, to) = Range;
        var (start, end) = (Days.Seconds(from), Days.Seconds(to));
        return model.Events.Items
            .Where(r => model.Shows(r) && r.Start < end && r.End > start)
            .OrderBy(r => r.Start)
            .ThenBy(r => r.Key, StringComparer.Ordinal)
            .ToList();
    }

    /// The loaded events whose title or place has the words searched for.
    public List<EventRow> Results(string query)
    {
        var words = query.Trim();
        if (words.Length == 0) return [];
        bool Has(string text) => Culture.CompareInfo.IndexOf(text, words, System.Globalization.CompareOptions.IgnoreCase | System.Globalization.CompareOptions.IgnoreNonSpace) >= 0;
        return model.Events.Items
            .Where(r => model.Shows(r) && (Has(r.Title) || Has(r.Location)))
            .OrderBy(r => r.Start)
            .Take(12)
            .ToList();
    }

    public void Reveal(EventRow row)
    {
        model.Go(Texts.FirstDay(row));
        model.Selected = row.Key;
    }

    // Moving events

    private (string Key, int Minutes, int Days, bool Resize)? move;

    /// A repeating event was moved: the window asks which of its occurrences the move is for.
    public event Action<EditorState>? ScopeNeeded;

    /// The dragged event lands by whole days and quarter hours, or its end moves; it is saved once
    /// the engine has its details.
    public void Drop(string key, int minutes, int days, bool resize)
    {
        if (minutes == 0 && days == 0) return;
        move = (key, minutes, days, resize);
        model.Selected = key;
        ApplyMove();
    }

    /// Called again whenever the open event changes, until the moved one is there.
    public void ApplyMove()
    {
        if (move is not { } m || model.Event is not EventView ev || ev.Row.Key != m.Key || ev.Loading) return;
        move = null;
        var state = new EditorState(ev);
        if (state.Kind != EditorState.Mode.Edit) return;
        if (m.Resize)
        {
            state.End = state.End.AddMinutes(m.Minutes);
        }
        else
        {
            var length = state.End - state.Start;
            state.Start = Days.Add(m.Days, state.Start).Add(state.Start.TimeOfDay).AddMinutes(m.Minutes);
            state.End = state.Start + length;
        }
        if (!state.Valid) return;
        if (state.Recurring) ScopeNeeded?.Invoke(state);
        else model.Save(state, Scope.All);
    }

    /// The all-day events of the days, each once, in the lowest lane free on all of its days.
    public List<Stretch> Stretches(DateTime[] days)
    {
        var keys = days.Select(Days.Key).ToArray();
        var firstKey = keys[0];
        var lastKey = keys[^1];
        var nextKey = Days.Key(Days.Add(1, days[^1]));
        var rows = model.Events.Items
            .Where(r => r.AllDay && model.Shows(r) && string.CompareOrdinal(r.StartDay, lastKey) <= 0 && string.CompareOrdinal(r.EndDay, firstKey) > 0)
            .OrderBy(r => r.StartDay, StringComparer.Ordinal)
            .ThenByDescending(r => r.EndDay, StringComparer.Ordinal)
            .ThenBy(r => r.Key, StringComparer.Ordinal);
        var ends = new List<int>();
        var stretches = new List<Stretch>();
        foreach (var row in rows)
        {
            var first = Array.FindIndex(keys, k => string.CompareOrdinal(k, row.StartDay) >= 0);
            var last = Array.FindLastIndex(keys, k => string.CompareOrdinal(k, row.EndDay) < 0);
            if (first < 0) first = 0;
            if (last < 0) last = keys.Length - 1;
            var lane = ends.FindIndex(e => e < first);
            if (lane < 0)
            {
                lane = ends.Count;
                ends.Add(last);
            }
            else
            {
                ends[lane] = last;
            }
            stretches.Add(new Stretch(row, first, last, lane, string.CompareOrdinal(row.StartDay, firstKey) < 0, string.CompareOrdinal(row.EndDay, nextKey) > 0));
        }
        return stretches;
    }
}
