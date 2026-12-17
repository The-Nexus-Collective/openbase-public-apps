using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using uniffi.openmail_engine;

namespace MailApp;

/// Trips, stays and reservations the open mail confirms, as the web reader shows them: the main
/// journey on top (route, times, facts, its legs), the others folded in below, each ready for
/// the calendar.
internal sealed class Bookings(Model model)
{
    public UIElement Card(BookingsView bookings)
    {
        if (bookings.Hidden)
        {
            var show = new HyperlinkButton { Content = L("Show recognised booking"), FontSize = 12 };
            show.Click += (_, _) => model.Engine.HideBookings(false);
            return show;
        }
        var main = bookings.Groups.FirstOrDefault();
        if (main == null || main.Legs.Length == 0) return new Border();
        var stack = new StackPanel { Spacing = 14 };
        stack.Children.Add(Heading(main));
        stack.Children.Add(Body(main.Legs));
        var actions = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 12 };
        if (CalendarButton(bookings.Groups.Length > 1 ? bookings.Groups.SelectMany(g => g.Legs).ToArray() : main.Legs, bookings, false) is UIElement add) actions.Children.Add(add);
        if (bookings.ManageUrl is string manage && Uri.TryCreate(manage, UriKind.Absolute, out var link) && link.Scheme is "https" or "http")
        {
            var b = new Button { Content = L("Manage booking") };
            b.Click += (_, _) => _ = Model.Launch(link);
            actions.Children.Add(b);
        }
        if (actions.Children.Count > 0) stack.Children.Add(actions);
        foreach (var group in bookings.Groups.Skip(1).Where(g => g.Legs.Length > 0))
        {
            stack.Children.Add(new Border { Height = 1, Background = Ui.Hairline });
            var head = new StackPanel { Spacing = 2 };
            head.Children.Add(Ui.Label(group.Title, 13, Ui.Primary, bold: true));
            head.Children.Add(Ui.Label(Span(group.Legs[0], group.Legs[^1]), 12, Ui.Secondary));
            var inside = new StackPanel { Spacing = 12 };
            inside.Children.Add(Body(group.Legs));
            if (CalendarButton(group.Legs, bookings, true) is UIElement small) inside.Children.Add(small);
            stack.Children.Add(new Expander
            {
                Header = head,
                Content = inside,
                HorizontalAlignment = HorizontalAlignment.Stretch,
                HorizontalContentAlignment = HorizontalAlignment.Stretch,
            });
        }
        stack.Children.Add(new Border { Height = 1, Background = Ui.Hairline });
        var foot = new Grid();
        foot.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        foot.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var source = Ui.Label(bookings.Ai ? L("Recognised with AI from this email") : L("Based on this email"), 12, Ui.Secondary);
        source.VerticalAlignment = VerticalAlignment.Center;
        foot.Children.Add(source);
        var wrong = new HyperlinkButton { Content = L("Not correct"), FontSize = 12, Foreground = Ui.Secondary };
        wrong.Click += (_, _) => model.Engine.HideBookings(true);
        Grid.SetColumn(wrong, 1);
        foot.Children.Add(wrong);
        stack.Children.Add(foot);
        return Ui.CardOf(stack);
    }

    private static StackPanel Heading(BookingGroupView group)
    {
        var first = group.Legs[0];
        var last = group.Legs[^1];
        var stay = first.Kind == BookingKind.Hotel ? Nights(first) : null;
        var place = first.Kind is BookingKind.Hotel or BookingKind.Car;
        var stack = new StackPanel { Spacing = 2 };
        var title = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        title.Children.Add(Ui.Label(group.Title, 15, Ui.Primary, bold: true));
        if (group.Legs.All(l => l.Cancelled))
        {
            title.Children.Add(new Border
            {
                Padding = new Thickness(6, 1, 6, 2),
                CornerRadius = new CornerRadius(8),
                Background = Ui.Wash(Microsoft.UI.Colors.Red, 0.12),
                VerticalAlignment = VerticalAlignment.Center,
                Child = Ui.Label(L("Cancelled"), 11, Ui.Critical, bold: true),
            });
        }
        stack.Children.Add(title);
        var parts = (place ? new[] { first.Place?.City ?? first.From?.City ?? first.From?.Name, stay } : new[] { Span(first, last), stay })
            .Where(p => !string.IsNullOrEmpty(p)).ToArray();
        if (parts.Length > 0) stack.Children.Add(Ui.Label(string.Join(" · ", parts), 13, Ui.Secondary));
        return stack;
    }

    /// The route or the stay, the facts and, for a journey with a change, its legs.
    private static StackPanel Body(BookingLegView[] legs)
    {
        var first = legs[0];
        var stack = new StackPanel { Spacing = 14 };
        if (Leg(first.Kind)) stack.Children.Add(Hero(legs));
        else if (first.Kind is BookingKind.Hotel or BookingKind.Car) stack.Children.Add(Stay(first));
        if (Facts(legs) is UIElement facts) stack.Children.Add(facts);
        if (legs.Length > 1)
        {
            var carriers = !SameProvider(legs);
            var list = new StackPanel { Spacing = 8 };
            foreach (var leg in legs)
            {
                var line = new Grid { ColumnSpacing = 8 };
                line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                line.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                line.Children.Add(Ui.Icon(Glyph(leg.Kind), 12, Ui.Secondary));
                var operated = string.Join(" ", new[] { carriers ? leg.Provider : null, leg.Number }.Where(s => !string.IsNullOrEmpty(s)));
                var route = (leg.From?.Code ?? leg.From?.Name ?? "") + " → " + (leg.To?.Code ?? leg.To?.Name ?? "") + (operated.Length > 0 ? " · " + operated : "");
                var lines = new StackPanel { Spacing = 1 };
                lines.Children.Add(Ui.Label(route, 13));
                lines.Children.Add(Ui.Label(Span(leg, leg), 12, Ui.Secondary));
                Grid.SetColumn(lines, 1);
                line.Children.Add(lines);
                if (leg.Seat is string seat)
                {
                    var s = Ui.Label(seat, 12, Ui.Secondary);
                    Grid.SetColumn(s, 2);
                    line.Children.Add(s);
                }
                list.Children.Add(line);
            }
            stack.Children.Add(list);
        }
        return stack;
    }

    private static Grid Hero(BookingLegView[] legs)
    {
        var first = legs[0];
        var last = legs[^1];
        var stops = legs.SkipLast(1).Select(l => l.To?.Code ?? l.To?.City ?? l.To?.Name).Where(s => !string.IsNullOrEmpty(s)).ToArray();
        var via = stops.Length == 0
            ? (first.Kind == BookingKind.Flight ? L("Nonstop") : null)
            : (stops.Length == 1 ? L("1 stop") : L("%@ stops", N(stops.Length))) + " · " + string.Join(", ", stops);
        var grid = new Grid { ColumnSpacing = 8 };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.Children.Add(Endpoint(first.From, Clock(first.StartLocal, first.Start), HorizontalAlignment.Left));
        var middle = new StackPanel { Spacing = 2, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        var icon = Ui.Icon(Glyph(first.Kind), 16, Ui.AccentText);
        middle.Children.Add(icon);
        if (Duration(first, last) is string length) middle.Children.Add(Centered(Ui.Label(length, 12)));
        if (via != null) middle.Children.Add(Centered(Ui.Label(via, 11, Ui.Secondary, wrap: true)));
        Grid.SetColumn(middle, 1);
        grid.Children.Add(middle);
        var end = Endpoint(last.To, last.End is long e ? Clock(last.EndLocal, e) : "", HorizontalAlignment.Right);
        Grid.SetColumn(end, 2);
        grid.Children.Add(end);
        return grid;
    }

    private static TextBlock Centered(TextBlock t)
    {
        t.HorizontalAlignment = HorizontalAlignment.Center;
        t.TextAlignment = TextAlignment.Center;
        return t;
    }

    private static StackPanel Endpoint(BookingPlaceView? place, string time, HorizontalAlignment alignment)
    {
        var name = place?.City ?? place?.Name ?? "";
        var stack = new StackPanel { Spacing = 1, HorizontalAlignment = alignment };
        var big = Ui.Label(place?.Code ?? name, 22, Ui.Primary, bold: true);
        big.HorizontalAlignment = alignment;
        stack.Children.Add(big);
        var small = Ui.Label(place?.Code != null ? time + " · " + name : time, 12, Ui.Secondary);
        small.HorizontalAlignment = alignment;
        stack.Children.Add(small);
        return stack;
    }

    private static Grid Stay(BookingLegView item)
    {
        var car = item.Kind == BookingKind.Car;
        var grid = new Grid();
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.Children.Add(Side(item, car ? L("Pick-up") : L("Check-in"), item.StartLocal, item.Start, HorizontalAlignment.Left));
        var icon = Ui.Icon(Glyph(item.Kind), 16, Ui.AccentText);
        Grid.SetColumn(icon, 1);
        grid.Children.Add(icon);
        if (item.End is long end)
        {
            var side = Side(item, car ? L("Drop-off") : L("Check-out"), item.EndLocal, end, HorizontalAlignment.Right);
            Grid.SetColumn(side, 2);
            grid.Children.Add(side);
        }
        return grid;
    }

    private static StackPanel Side(BookingLegView item, string label, string? local, long instant, HorizontalAlignment alignment)
    {
        var stack = new StackPanel { Spacing = 1, HorizontalAlignment = alignment };
        stack.Children.Add(Ui.Label(label, 12, Ui.Secondary));
        stack.Children.Add(Ui.Label(Day(local, instant), 15, Ui.Primary, bold: true));
        if (!item.AllDay) stack.Children.Add(Ui.Label(Clock(local, instant), 12, Ui.Secondary));
        return stack;
    }

    private static Grid? Facts(BookingLegView[] legs)
    {
        var first = legs[0];
        var numbers = legs.Select(l => l.Number).OfType<string>().Distinct().ToArray();
        var seats = legs.Select(l => l.Seat).OfType<string>().Distinct().ToArray();
        var facts = new List<(string Label, string Value, string Glyph)>();
        if (first.Confirmation is string confirmation) facts.Add((L("Confirmation"), confirmation, "\uE8EC"));
        // Legs flown by different carriers name theirs on each leg; one name here would be wrong.
        if (SameProvider(legs) && (first.Provider != null || numbers.Length > 0))
        {
            facts.Add((first.Provider ?? Name(first.Kind), numbers.Length == 0 ? Name(first.Kind) : string.Join(" · ", numbers), Glyph(first.Kind)));
        }
        if (!Leg(first.Kind) && first.Place?.Address is string address) facts.Add((L("Address"), address, "\uE707"));
        if (first.Kind == BookingKind.Car && first.From is BookingPlaceView from) facts.Add((L("Pick-up"), from.Name, "\uE707"));
        if (first.Kind == BookingKind.Car && first.To is BookingPlaceView to && to.Name != first.From?.Name) facts.Add((L("Drop-off"), to.Name, "\uE707"));
        if (seats.Length > 0) facts.Add((L("Seat"), string.Join(", ", seats), "\uE77B"));
        if (first.Travellers.Length > 0) facts.Add((L("Travellers"), string.Join(", ", first.Travellers), "\uE716"));
        if (facts.Count == 0) return null;
        var grid = new Grid { ColumnSpacing = 16, RowSpacing = 10 };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        for (var i = 0; i < facts.Count; i++)
        {
            if (i % 2 == 0) grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            var (label, value, glyph) = facts[i];
            var cell = new Grid { ColumnSpacing = 6 };
            cell.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            cell.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            var icon = Ui.Icon(glyph, 11, Ui.Secondary);
            icon.VerticalAlignment = VerticalAlignment.Top;
            icon.Margin = new Thickness(0, 3, 0, 0);
            cell.Children.Add(icon);
            var lines = new StackPanel { Spacing = 1 };
            var title = Ui.Label(label, 12);
            title.FontWeight = FontWeights.SemiBold;
            lines.Children.Add(title);
            lines.Children.Add(new TextBlock { Text = value, FontSize = 12, Foreground = Ui.Secondary, TextWrapping = TextWrapping.WrapWholeWords, IsTextSelectionEnabled = true });
            Grid.SetColumn(lines, 1);
            cell.Children.Add(lines);
            Grid.SetRow(cell, i / 2);
            Grid.SetColumn(cell, i % 2);
            grid.Children.Add(cell);
        }
        return grid;
    }

    /// Adds the legs to the calendar, or says they are there with a way to take them out again.
    private UIElement? CalendarButton(BookingLegView[] legs, BookingsView bookings, bool small)
    {
        if (!bookings.Calendar) return null;
        var any = legs.Any(l => l.InCalendar);
        var keysIn = legs.Where(l => l.InCalendar).Select(l => l.Key).ToArray();
        if (legs.All(l => l.Cancelled))
        {
            if (!any) return null;
            var remove = new Button { Content = L("Remove from calendar"), IsEnabled = !bookings.Busy };
            remove.Click += (_, _) => model.Engine.RemoveBookings(keysIn);
            return remove;
        }
        if (legs.All(l => l.InCalendar))
        {
            var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10 };
            var done = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6, VerticalAlignment = VerticalAlignment.Center };
            done.Children.Add(Ui.Icon("\uE73E", 12, Ui.AccentText));
            done.Children.Add(Ui.Label(L("In calendar"), 13, Ui.Primary, bold: true));
            row.Children.Add(done);
            var remove = new HyperlinkButton { Content = L("Remove from calendar"), IsEnabled = !bookings.Busy };
            remove.Click += (_, _) => model.Engine.RemoveBookings(keysIn);
            row.Children.Add(remove);
            return row;
        }
        var content = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        content.Children.Add(Ui.Icon("\uE787", 13));
        content.Children.Add(new TextBlock { Text = L("Add to calendar") });
        var add = new Button { Content = content, IsEnabled = !bookings.Busy };
        if (!small) add.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
        var keysOut = legs.Where(l => !l.InCalendar).Select(l => l.Key).ToArray();
        add.Click += (_, _) => model.Engine.AddBookings(keysOut);
        return add;
    }

    private static bool Leg(BookingKind kind) => kind is BookingKind.Flight or BookingKind.Train or BookingKind.Bus or BookingKind.Boat;

    private static bool SameProvider(BookingLegView[] legs) => legs.Select(l => l.Provider).Distinct().Count() <= 1;

    private static string Glyph(BookingKind kind) => kind switch
    {
        BookingKind.Flight => "\uE709",
        BookingKind.Train or BookingKind.Bus or BookingKind.Boat => "\uE7C0",
        BookingKind.Hotel => "\uE80F",
        BookingKind.Car => "\uE804",
        _ => "\uE787",
    };

    private static string Name(BookingKind kind) => kind switch
    {
        BookingKind.Flight => L("Flight"),
        BookingKind.Train => L("Train"),
        BookingKind.Bus => L("Bus"),
        BookingKind.Boat => L("Ferry"),
        BookingKind.Hotel => L("Hotel"),
        BookingKind.Car => L("Rental car"),
        BookingKind.Restaurant => L("Table reservation"),
        _ => L("Ticket"),
    };

    // Times where they happen

    /// A wall-clock time as written for the place (`YYYY-MM-DDTHH:mm`), shown as written; without
    /// it, the instant in the reader's zone.
    private static DateTime Wall(string? local, long instant)
    {
        if (local != null)
        {
            var parts = local.Split('-', 'T', ':').Select(p => int.TryParse(p, System.Globalization.NumberStyles.Integer, System.Globalization.CultureInfo.InvariantCulture, out var n) ? n : -1).ToArray();
            if (parts.Length >= 3 && parts.Take(3).All(p => p >= 0))
            {
                try
                {
                    return new DateTime(parts[0], parts[1], parts[2], parts.Length > 3 && parts[3] >= 0 ? parts[3] : 12, parts.Length > 4 && parts[4] >= 0 ? parts[4] : 0, 0, DateTimeKind.Unspecified);
                }
                catch (ArgumentOutOfRangeException)
                {
                }
            }
        }
        return Texts.Local(instant);
    }

    private static string Clock(string? local, long instant) => Wall(local, instant).ToString("t", Culture);

    private static string Day(string? local, long instant) => Texts.DayMonth(Wall(local, instant));

    private static string Span(BookingLegView first, BookingLegView last)
    {
        if (first.AllDay)
        {
            var from = Day(first.StartLocal, first.Start);
            var to = Day(last.EndLocal ?? last.StartLocal, last.End ?? last.Start);
            return from == to ? from : from + " – " + to;
        }
        var startDay = Day(first.StartLocal, first.Start);
        var begins = startDay + " · " + Clock(first.StartLocal, first.Start);
        if (last.End is not long end) return begins;
        var endDay = Day(last.EndLocal, end);
        return begins + " – " + (endDay == startDay ? "" : endDay + " · ") + Clock(last.EndLocal, end);
    }

    private static string? Duration(BookingLegView first, BookingLegView last) =>
        last.End is long end && end > first.Start ? Texts.Length(end - first.Start) : null;

    private static string? Nights(BookingLegView item)
    {
        if (item.End is not long end) return null;
        var from = Wall(item.StartLocal is string s && s.Length >= 10 ? s[..10] : null, item.Start).Date;
        var to = Wall(item.EndLocal is string e && e.Length >= 10 ? e[..10] : null, end).Date;
        var n = (int)Math.Round((to - from).TotalDays);
        if (n <= 0) return null;
        return n == 1 ? L("1 night") : L("%@ nights", N(n));
    }
}
