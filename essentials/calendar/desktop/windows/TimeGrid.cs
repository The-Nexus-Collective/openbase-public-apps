using Microsoft.UI;
using Microsoft.UI.Input;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Shapes;
using uniffi.calendar_engine;

namespace CalendarApp;

/// The day or the week as columns of hours: all-day events above, timed events where they fall,
/// side by side where they overlap. Dragging down a free column or a double click there starts an
/// event; dragging an event moves it, and its lower edge changes its end.
internal sealed class TimeGrid
{
    public const double Hour = 48;
    public const double Gutter = 56;
    /// Moves and new events snap to quarter hours.
    public const int Step = 15;
    /// Room above midnight, so its hour line is not cut off.
    private const double Top = 14;

    private readonly Model model;
    private readonly Board board;
    private readonly Action<EditorState, FrameworkElement, Action> quick;
    private readonly Grid head = new() { Padding = new Thickness(0, 8, 0, 6) };
    private readonly Grid strip = new() { Padding = new Thickness(0, 0, 0, 4) };
    private readonly Grid hours = new() { Height = Hour * 24, Margin = new Thickness(0, Top, 0, 8) };
    private readonly ScrollViewer scroll = new() { VerticalScrollBarVisibility = ScrollBarVisibility.Auto, HorizontalScrollMode = ScrollMode.Disabled };
    private readonly Canvas now = new() { IsHitTestVisible = false };
    private readonly List<Canvas> columns = [];
    private DateTime[] days = [];
    private bool placed;
    private Gesture? gesture;
    /// The quick editor is open beside a new event, which a redraw would take away from under it.
    private bool editing;
    /// The events changed during a drag or while the quick editor was open; the grid redraws after.
    private bool stale;

    public Grid View { get; } = new();

    private sealed class Gesture(FrameworkElement element, int column, Windows.Foundation.Point from)
    {
        public FrameworkElement Element { get; } = element;
        public int Column { get; } = column;
        public Windows.Foundation.Point From { get; } = from;
        public EventRow? Row { get; init; }
        public bool Resize { get; init; }
        public double Height { get; init; }
        public bool Moved { get; set; }
        public int Minutes { get; set; }
        public int DayShift { get; set; }
        public Border? Sketch { get; set; }
    }

    public TimeGrid(Model model, Board board, Action<EditorState, FrameworkElement, Action> quick)
    {
        this.model = model;
        this.board = board;
        this.quick = quick;
        View.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        View.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        View.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1) });
        View.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        View.Children.Add(head);
        Grid.SetRow(strip, 1);
        View.Children.Add(strip);
        var line = new Rectangle { Fill = Ui.Line };
        Grid.SetRow(line, 2);
        View.Children.Add(line);
        var content = new Grid();
        content.Children.Add(hours);
        scroll.Content = content;
        Grid.SetRow(scroll, 3);
        View.Children.Add(scroll);
        hours.SizeChanged += (_, _) => DrawNow();
        scroll.SizeChanged += (_, e) =>
        {
            // The grid appears before the window has its size; scroll once it shows some hours.
            if (placed || e.NewSize.Height < Hour * 2) return;
            placed = true;
            scroll.ChangeView(null, 7 * Hour, null, true);
        };
        var clock = new DispatcherTimer { Interval = TimeSpan.FromSeconds(30) };
        clock.Tick += (_, _) => DrawNow();
        clock.Start();
    }

    /// Draws the days again from the model.
    public void Render(DateTime[] shown)
    {
        if (gesture is { Moved: true } || editing)
        {
            stale = true;
            return;
        }
        gesture = null;
        stale = false;
        // The same days keep their columns, so a click that selects or deselects is not lost
        // under a column drawn anew.
        var same = days.Length == shown.Length && days.Zip(shown).All(p => p.First == p.Second);
        days = shown;
        Columns(head);
        Columns(strip);
        Head();
        Strip();
        if (same && columns.Count == days.Length)
        {
            for (var i = 0; i < days.Length; i++) columns[i].Background = Shade(days[i]);
            Lay();
            return;
        }
        Columns(hours);
        hours.Children.Clear();
        columns.Clear();
        var labels = new Canvas();
        for (var h = 1; h < 24; h++)
        {
            var label = Ui.Label(Days.Hour(h), 10, Ui.Secondary);
            label.Width = Gutter - 8;
            label.TextAlignment = TextAlignment.Right;
            Canvas.SetTop(label, h * Hour - 7);
            labels.Children.Add(label);
        }
        hours.Children.Add(labels);
        for (var i = 0; i < days.Length; i++)
        {
            var column = new Canvas { Background = Shade(days[i]) };
            Grid.SetColumn(column, i + 1);
            var index = i;
            column.PointerPressed += (_, e) => Press(e, column, index);
            column.PointerMoved += (_, e) => Drag(e);
            column.PointerReleased += (_, e) => Release(e);
            column.PointerCaptureLost += (_, _) => Cancel();
            // A column has its width only once laid out; its events are placed then.
            column.SizeChanged += (_, _) => LayColumn(index);
            column.Tapped += (_, _) => model.Selected = null;
            column.DoubleTapped += (_, e) =>
            {
                var at = Time(index, e.GetPosition(hours).Y, Math.Floor, 30);
                if (model.NewEvent(at) is EditorState state) New(state, index);
            };
            columns.Add(column);
            hours.Children.Add(column);
        }
        Grid.SetColumnSpan(now, days.Length + 1);
        hours.Children.Add(now);
        Lay();
    }

    private void Columns(Grid grid)
    {
        grid.ColumnDefinitions.Clear();
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(Gutter) });
        foreach (var _ in days) grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
    }

    private static Brush Shade(DateTime day) =>
        Days.Key(day) == Days.Key(DateTime.Now) ? Ui.TodayWash : Days.Weekend(day) ? Ui.WeekendWash : Ui.Clear;

    /// Weekday and date over each column; the day view has its date in the title and keeps only a
    /// holiday.
    private void Head()
    {
        head.Children.Clear();
        if (board.Span == Shown.Day)
        {
            var holiday = model.Holiday(days[0]);
            head.Visibility = holiday == null ? Visibility.Collapsed : Visibility.Visible;
            if (holiday == null) return;
            var text = Ui.Label(holiday, 13, Ui.Secondary);
            text.Margin = new Thickness(8, 0, 0, 0);
            Grid.SetColumn(text, 1);
            head.Children.Add(text);
            return;
        }
        head.Visibility = Visibility.Visible;
        for (var i = 0; i < days.Length; i++)
        {
            var day = days[i];
            var today = Days.Key(day) == Days.Key(DateTime.Now);
            var line = new StackPanel { Spacing = 2, HorizontalAlignment = HorizontalAlignment.Center };
            var weekday = Ui.Label(Days.WeekdayShort(day), 12, Ui.Secondary);
            weekday.HorizontalAlignment = HorizontalAlignment.Center;
            line.Children.Add(weekday);
            line.Children.Add(new Border
            {
                MinWidth = 28,
                Height = 28,
                Padding = new Thickness(4, 0, 4, 0),
                CornerRadius = new CornerRadius(14),
                HorizontalAlignment = HorizontalAlignment.Center,
                Background = today ? Ui.Accent : Ui.Clear,
                Child = new TextBlock
                {
                    Text = Days.Number(day),
                    FontSize = 15,
                    FontWeight = FontWeights.SemiBold,
                    HorizontalAlignment = HorizontalAlignment.Center,
                    VerticalAlignment = VerticalAlignment.Center,
                    Foreground = today ? new SolidColorBrush(Colors.White) : Days.Weekend(day) ? Ui.Secondary : Ui.Primary,
                },
            });
            var cell = new StackPanel { Spacing = 2 };
            cell.Children.Add(line);
            var holiday = Ui.Label(model.Holiday(day) ?? " ", 11, Ui.Secondary);
            holiday.HorizontalAlignment = HorizontalAlignment.Center;
            cell.Children.Add(holiday);
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(cell, Days.Long(day));
            Grid.SetColumn(cell, i + 1);
            head.Children.Add(cell);
        }
    }

    /// Three lanes of all-day events at most; each day counts the ones that do not fit.
    private void Strip()
    {
        strip.Children.Clear();
        strip.RowDefinitions.Clear();
        var stretches = board.Stretches(days);
        strip.Visibility = stretches.Count == 0 ? Visibility.Collapsed : Visibility.Visible;
        if (stretches.Count == 0) return;
        var lanes = Math.Min(stretches.Max(s => s.Lane) + 1, 3);
        for (var l = 0; l < lanes; l++) strip.RowDefinitions.Add(new RowDefinition { Height = new GridLength(22) });
        var label = Ui.Label(L("All day"), 10, Ui.Secondary);
        label.HorizontalAlignment = HorizontalAlignment.Right;
        label.Margin = new Thickness(0, 4, 8, 0);
        strip.Children.Add(label);
        foreach (var s in stretches.Where(s => s.Lane < lanes))
        {
            var chip = AllDayChip(model, s.Row, s.Before, s.After);
            chip.Margin = new Thickness(2, 1, 2, 1);
            Grid.SetRow(chip, s.Lane);
            Grid.SetColumn(chip, s.First + 1);
            Grid.SetColumnSpan(chip, s.Length);
            strip.Children.Add(chip);
        }
        var hidden = days.Select((_, i) => stretches.Count(s => s.Lane >= lanes && s.Covers(i))).ToArray();
        if (hidden.All(n => n == 0)) return;
        strip.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        for (var i = 0; i < hidden.Length; i++)
        {
            if (hidden[i] == 0) continue;
            var more = Ui.Label(L("+%@ more", N(hidden[i])), 11, Ui.Secondary);
            more.Margin = new Thickness(6, 0, 0, 0);
            Grid.SetRow(more, lanes);
            Grid.SetColumn(more, i + 1);
            strip.Children.Add(more);
        }
    }

    /// Places the timed events in the columns, which needs their widths.
    private void Lay()
    {
        for (var i = 0; i < columns.Count && i < days.Length; i++) LayColumn(i);
        DrawNow();
    }

    private void LayColumn(int i)
    {
        if (i >= columns.Count || i >= days.Length || gesture is { Moved: true } || editing) return;
        var column = columns[i];
        column.Children.Clear();
        var width = column.ActualWidth;
        for (var h = 1; h < 24; h++)
        {
            var rule = new Rectangle { Width = Math.Max(width, 0), Height = 1, Fill = Ui.Line, IsHitTestVisible = false };
            Canvas.SetTop(rule, h * Hour);
            column.Children.Add(rule);
        }
        var edge = new Rectangle { Width = 1, Height = Hour * 24, Fill = Ui.Line, IsHitTestVisible = false };
        column.Children.Add(edge);
        if (width <= 0) return;
        foreach (var item in Placed(days[i]))
        {
            var slot = (width - 6) / item.Columns;
            var block = new Block(item.Row, item.Height, model.Selected == item.Row.Key);
            block.Width = Math.Max(slot - 2, 8);
            block.Height = item.Height;
            Canvas.SetLeft(block, 1 + slot * item.Column);
            Canvas.SetTop(block, item.Top);
            Wire(block, item.Row, i);
            column.Children.Add(block);
        }
    }

    private sealed record Place(EventRow Row, double Top, double Height)
    {
        public int Column { get; set; }
        public int Columns { get; set; } = 1;
    }

    /// The timed events of the day, each in a column of the group it overlaps with. They stand at
    /// their clock times, as the hour labels, the drags and the line of now do: on a day the clocks
    /// change, elapsed time would put them an hour off.
    private List<Place> Placed(DateTime day)
    {
        var items = model.Rows(day).Where(r => !r.AllDay).Select(r =>
        {
            var top = Math.Max(Y(day, Days.Of(r.Start)), 0);
            var bottom = Math.Min(Y(day, Days.Of(r.End)), 24 * Hour);
            return new Place(r, top, Math.Max(bottom - top, 18));
        }).OrderBy(p => p.Top).ThenByDescending(p => p.Height).ToList();
        var group = new List<Place>();
        var ends = new List<double>();
        var groupEnd = -1.0;
        void Close()
        {
            foreach (var p in group) p.Columns = ends.Count;
            group.Clear();
            ends.Clear();
        }
        foreach (var item in items)
        {
            if (item.Top >= groupEnd) Close();
            var free = ends.FindIndex(e => e <= item.Top);
            if (free >= 0)
            {
                item.Column = free;
                ends[free] = item.Top + item.Height;
            }
            else
            {
                item.Column = ends.Count;
                ends.Add(item.Top + item.Height);
            }
            group.Add(item);
            groupEnd = Math.Max(groupEnd, item.Top + item.Height);
        }
        Close();
        return items;
    }

    private void Wire(Block block, EventRow row, int index)
    {
        block.Tapped += (_, e) =>
        {
            e.Handled = true;
            model.Selected = row.Key;
        };
        block.DoubleTapped += (_, e) => e.Handled = true;
        if (!row.Editable) return;
        block.PointerPressed += (_, e) =>
        {
            if (!e.GetCurrentPoint(block).Properties.IsLeftButtonPressed) return;
            e.Handled = true;
            var at = e.GetCurrentPoint(block).Position;
            var resize = at.Y >= block.ActualHeight - 6;
            gesture = new Gesture(block, index, e.GetCurrentPoint(hours).Position) { Row = row, Resize = resize, Height = block.Height };
        };
        block.PointerMoved += (_, e) =>
        {
            if (gesture == null)
            {
                var y = e.GetCurrentPoint(block).Position.Y;
                block.Cursor(y >= block.ActualHeight - 6 ? InputSystemCursorShape.SizeNorthSouth : InputSystemCursorShape.Arrow);
                return;
            }
            Drag(e);
        };
        block.PointerReleased += (_, e) => Release(e);
        block.PointerCaptureLost += (_, _) => Cancel();
    }

    private void Press(PointerRoutedEventArgs e, Canvas column, int index)
    {
        if (!e.GetCurrentPoint(column).Properties.IsLeftButtonPressed) return;
        gesture = new Gesture(column, index, e.GetCurrentPoint(hours).Position);
    }

    private void Drag(PointerRoutedEventArgs e)
    {
        if (gesture is not Gesture g) return;
        var at = e.GetCurrentPoint(hours).Position;
        var (dx, dy) = (at.X - g.From.X, at.Y - g.From.Y);
        if (!g.Moved && Math.Abs(dx) < 4 && Math.Abs(dy) < 4) return;
        if (!g.Moved)
        {
            // Held only once it is a drag, so a click and a double click stay clicks.
            g.Moved = true;
            g.Element.CapturePointer(e.Pointer);
        }
        var width = columns.Count > 0 ? Math.Max(columns[0].ActualWidth, 1) : 1;
        if (g.Row == null)
        {
            var column = columns[g.Column];
            g.Sketch ??= NewBlock("", true);
            if (g.Sketch.Parent == null) column.Children.Add(g.Sketch);
            var start = Time(g.Column, Math.Min(g.From.Y, at.Y), Math.Floor);
            var end = Later(Time(g.Column, Math.Max(g.From.Y, at.Y), Math.Ceiling), start);
            Fill(g.Sketch, "", start, end);
            g.Sketch.Width = Math.Max(width - 6, 8);
            g.Sketch.Height = Y(g.Column, end) - Y(g.Column, start);
            Canvas.SetLeft(g.Sketch, 1);
            Canvas.SetTop(g.Sketch, Y(g.Column, start));
            return;
        }
        g.Minutes = (int)Math.Round(dy / Hour * 60 / Step) * Step;
        var shift = g.Minutes / 60.0 * Hour;
        if (g.Resize)
        {
            g.Element.Height = Math.Max(g.Height + shift, 12);
            return;
        }
        g.DayShift = Math.Clamp((int)Math.Round(dx / width), -g.Column, days.Length - 1 - g.Column);
        g.Element.RenderTransform = new TranslateTransform { X = g.DayShift * width, Y = shift };
        Canvas.SetZIndex(g.Element, 10);
    }

    private void Release(PointerRoutedEventArgs e)
    {
        if (gesture is not Gesture g) return;
        gesture = null;
        g.Element.ReleasePointerCapture(e.Pointer);
        if (!g.Moved)
        {
            if (g.Row is EventRow clicked) model.Selected = clicked.Key;
            if (stale) Render(days);
            return;
        }
        if (g.Row is EventRow row)
        {
            Render(days);
            board.Drop(row.Key, g.Minutes, g.DayShift, g.Resize);
            return;
        }
        var at = e.GetCurrentPoint(hours).Position;
        var start = Time(g.Column, Math.Min(g.From.Y, at.Y), Math.Floor);
        var end = Later(Time(g.Column, Math.Max(g.From.Y, at.Y), Math.Ceiling), start);
        if (g.Sketch != null) columns[g.Column].Children.Remove(g.Sketch);
        if (model.NewEvent(start) is EditorState state)
        {
            state.End = end;
            New(state, g.Column);
        }
        else if (stale)
        {
            Render(days);
        }
    }

    private void Cancel()
    {
        if (gesture == null) return;
        gesture = null;
        Render(days);
    }

    /// Shows the new event where it will be and opens the quick editor beside it.
    private void New(EditorState state, int index)
    {
        model.Selected = null;
        var column = columns[index];
        var block = NewBlock(state.Title, false);
        Fill(block, state.Title, state.Start, state.End);
        block.Width = Math.Max(column.ActualWidth - 6, 8);
        block.Height = Math.Max(Y(index, state.End) - Y(index, state.Start), 18);
        Canvas.SetLeft(block, 1);
        Canvas.SetTop(block, Y(index, state.Start));
        column.Children.Add(block);
        editing = true;
        quick(state, block, () =>
        {
            column.Children.Remove(block);
            editing = false;
            Render(days);
        });
    }

    private DateTime Time(int index, double y, Func<double, double> round, int step = Step)
    {
        var minutes = Math.Clamp((int)round(y / Hour * 60 / step) * step, 0, 24 * 60);
        return days[index].AddMinutes(minutes);
    }

    private static DateTime Later(DateTime end, DateTime start) => end > start.AddMinutes(Step) ? end : start.AddMinutes(Step);

    private double Y(int index, DateTime time) => Y(days[index], time);

    /// How far down a day's column a time stands, by the clock: local times subtract as they read.
    private static double Y(DateTime day, DateTime time) => (time - day).TotalHours * Hour;

    /// The time now: a red label in the hours, a red line across today and a faint one across the
    /// other days.
    private void DrawNow()
    {
        now.Children.Clear();
        var time = DateTime.Now;
        var index = Array.FindIndex(days, d => Days.Key(d) == Days.Key(time));
        if (index < 0 || columns.Count == 0) return;
        var span = hours.ActualWidth - Gutter;
        if (span <= 0) return;
        var column = span / days.Length;
        var y = (time - days[index]).TotalHours * Hour;
        var red = Windows.UI.Color.FromArgb(255, 0xC4, 0x2B, 0x1C);
        var line = new Rectangle { Width = column, Height = 2, Fill = Ui.Of(red) };
        Canvas.SetLeft(line, Gutter + column * index);
        Canvas.SetTop(line, y - 1);
        now.Children.Add(line);
        var dot = new Ellipse { Width = 8, Height = 8, Fill = Ui.Of(red) };
        Canvas.SetLeft(dot, Gutter + column * index - 4);
        Canvas.SetTop(dot, y - 4);
        now.Children.Add(dot);
    }

    /// The event being made, while the times are dragged out (dashed) and while the quick editor
    /// is open.
    private static Border NewBlock(string title, bool dashed)
    {
        var accent = ((SolidColorBrush)Ui.Accent).Color;
        var block = new Border
        {
            CornerRadius = new CornerRadius(5),
            Background = Ui.Wash(accent, dashed ? 0.08 : 0.16),
            BorderBrush = Ui.Of(accent),
            BorderThickness = new Thickness(dashed ? 1 : 1.5),
            Padding = new Thickness(6, 4, 6, 4),
            IsHitTestVisible = false,
        };
        Fill(block, title, DateTime.Now, DateTime.Now);
        return block;
    }

    private static void Fill(Border block, string title, DateTime start, DateTime end)
    {
        var accent = Ui.AccentText;
        var text = new StackPanel { Spacing = 1 };
        text.Children.Add(Ui.Label(Days.Time(start) + " – " + Days.Time(end), 10, accent));
        text.Children.Add(Ui.Label(title.Length == 0 ? L("New event") : title, 12, accent, bold: true));
        block.Child = text;
    }

    /// An all-day event in its colour; `before` and `after` square the ends, with an arrow, where
    /// it goes on past the row.
    public static FrameworkElement AllDayChip(Model model, EventRow row, bool before, bool after)
    {
        var selected = model.Selected == row.Key;
        var color = new Tint(row.Color).Base;
        var line = new Grid { Padding = new Thickness(6, 0, 6, 0), ColumnSpacing = 3 };
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var white = new SolidColorBrush(Colors.White);
        if (before) line.Children.Add(Ui.Icon("\uE76B", 9, white));
        var title = new TextBlock
        {
            Text = row.Title,
            FontSize = 11,
            FontWeight = FontWeights.SemiBold,
            Foreground = white,
            TextTrimming = TextTrimming.CharacterEllipsis,
            VerticalAlignment = VerticalAlignment.Center,
            TextDecorations = Ui.Strike(row.Cancelled),
        };
        Grid.SetColumn(title, 1);
        line.Children.Add(title);
        if (after)
        {
            var arrow = Ui.Icon("\uE76C", 9, white);
            Grid.SetColumn(arrow, 2);
            line.Children.Add(arrow);
        }
        var chip = new Border
        {
            Background = Ui.Of(color),
            CornerRadius = new CornerRadius(before ? 0 : 4, after ? 0 : 4, after ? 0 : 4, before ? 0 : 4),
            BorderBrush = selected ? Ui.Primary : null,
            BorderThickness = new Thickness(selected ? 1.5 : 0),
            Opacity = row.Response == "DECLINED" || row.Cancelled ? 0.5 : 1,
            Child = line,
        };
        chip.Tapped += (_, e) =>
        {
            e.Handled = true;
            model.Selected = row.Key;
        };
        chip.DoubleTapped += (_, e) => e.Handled = true;
        ToolTipService.SetToolTip(chip, row.Title + "\n" + Texts.TimeText(row));
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(chip, row.Title + ", " + Texts.TimeText(row));
        return chip;
    }
}

/// A timed event: its time first, then the title on as many lines as fit. An invitation waits
/// with a dashed edge; a selected event is solid.
internal sealed partial class Block : Grid
{
    /// The title and the time below it need their padding (6), the title's line (16), the spacing
    /// (1) and the time's line (15); a shorter event shows both on one line, or the time is cut off.
    private const double TwoLines = 38;

    public Block(EventRow row, double height, bool selected)
    {
        var tint = new Tint(row.Color);
        var invited = row.Response == "NEEDS-ACTION";
        var ink = selected ? new SolidColorBrush(Colors.White) : Ui.Of(tint.Ink);
        var start = Days.Time(Days.Of(row.Start));
        var video = row.OwnVideo || row.Meeting != null;
        var text = new StackPanel { Spacing = 1, Padding = new Thickness(invited ? 6 : 8, height < TwoLines ? 2 : 4, 4, 2) };
        if (height < TwoLines)
        {
            var line = new Grid { ColumnSpacing = 3 };
            line.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var words = new TextBlock { FontSize = 11, Foreground = ink, TextTrimming = TextTrimming.CharacterEllipsis, MaxLines = 1 };
            words.Inlines.Add(new Microsoft.UI.Xaml.Documents.Run { Text = start + " " });
            words.Inlines.Add(new Microsoft.UI.Xaml.Documents.Run { Text = row.Title, FontWeight = FontWeights.SemiBold, TextDecorations = Ui.Strike(row.Cancelled) });
            line.Children.Add(words);
            if (video)
            {
                var camera = Ui.Icon("\uE714", 10, ink);
                camera.VerticalAlignment = VerticalAlignment.Center;
                Grid.SetColumn(camera, 1);
                line.Children.Add(camera);
            }
            text.Children.Add(line);
        }
        else
        {
            text.Children.Add(new TextBlock
            {
                Text = row.Title,
                FontSize = 12,
                LineHeight = 16,
                FontWeight = FontWeights.SemiBold,
                Foreground = ink,
                TextWrapping = TextWrapping.WrapWholeWords,
                TextTrimming = TextTrimming.CharacterEllipsis,
                MaxLines = Math.Max(1, (int)((height - (invited ? 40 : 22)) / 16)),
                TextDecorations = Ui.Strike(row.Cancelled),
            });
            var bottom = new Grid();
            bottom.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            bottom.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var when = Ui.Label(Texts.TimeText(row), 11, ink);
            when.Opacity = 0.85;
            bottom.Children.Add(when);
            if (video)
            {
                var camera = Ui.Icon("\uE714", 10, ink);
                Grid.SetColumn(camera, 1);
                bottom.Children.Add(camera);
            }
            text.Children.Add(bottom);
            if (invited && height >= 60)
            {
                text.Children.Add(new Border
                {
                    Margin = new Thickness(0, 3, 0, 0),
                    Padding = new Thickness(6, 1, 6, 1),
                    CornerRadius = new CornerRadius(8),
                    HorizontalAlignment = HorizontalAlignment.Left,
                    Background = selected ? Ui.Wash(Colors.White, 0.25) : Ui.Of(tint.Fill),
                    Child = new TextBlock { Text = L("Reply"), FontSize = 10, FontWeight = FontWeights.SemiBold, Foreground = ink },
                });
            }
        }
        var body = this;
        CornerRadius = new CornerRadius(4);
        if (selected)
        {
            Shadow = new ThemeShadow();
            Translation = new System.Numerics.Vector3(0, 0, 16);
        }
        Background = selected ? Ui.Of(tint.Base) : invited ? Ui.Theme("SolidBackgroundFillColorBaseBrush") : Ui.Of(tint.Fill);
        Opacity = row.Response == "DECLINED" || row.Cancelled ? 0.5 : 1;
        if (!selected && !invited) body.Children.Add(new Rectangle { Width = 3, HorizontalAlignment = HorizontalAlignment.Left, Fill = Ui.Of(tint.Base) });
        if (invited && !selected)
        {
            body.Children.Add(new Rectangle { Stroke = Ui.Of(tint.Base), StrokeThickness = 1.5, StrokeDashArray = new DoubleCollection { 3, 2 }, RadiusX = 4, RadiusY = 4 });
        }
        body.Children.Add(text);
        ToolTipService.SetToolTip(body, row.Title + "\n" + Texts.TimeText(row));
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(body, row.Title + ", " + Texts.TimeText(row) + (video ? ", " + L("Video meeting") : ""));
    }

    /// The pointer over the event: the resize arrows over its lower edge.
    public void Cursor(InputSystemCursorShape shape) => ProtectedCursor = InputSystemCursor.Create(shape);
}
