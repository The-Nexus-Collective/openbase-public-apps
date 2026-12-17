using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Shapes;
using uniffi.calendar_engine;

namespace CalendarApp;

/// The weeks of the month: each day with as many events as fit, all-day events as bars across the
/// days they cover. A day's number opens it in the day view, its + adds an event at the usual hour
/// and a double click on a free spot adds one for the whole day.
internal sealed class MonthGrid
{
    /// A line of a cell: an event or an all-day lane.
    private const double Line = 17;
    /// The day number and the space above it.
    private const double Head = 25;

    private readonly Model model;
    private readonly Board board;
    private readonly Action<EditorState, FrameworkElement, Action> quick;
    private bool editing;
    private readonly Grid weekdays = new() { Padding = new Thickness(0, 6, 0, 6) };
    private readonly Grid weeks = new();
    private DateTime[][] shown = [];

    public Grid View { get; } = new();

    public MonthGrid(Model model, Board board, Action<EditorState, FrameworkElement, Action> quick)
    {
        this.model = model;
        this.board = board;
        this.quick = quick;
        View.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        View.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1) });
        View.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        for (var i = 0; i < 7; i++) weekdays.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        View.Children.Add(weekdays);
        var rule = new Rectangle { Fill = Ui.Line };
        Grid.SetRow(rule, 1);
        View.Children.Add(rule);
        Grid.SetRow(weeks, 2);
        View.Children.Add(weeks);
        weeks.SizeChanged += (_, e) =>
        {
            if (Math.Abs(e.NewSize.Height - e.PreviousSize.Height) > 0.5) Render(shown);
        };
    }

    public void Render(DateTime[][] month)
    {
        shown = month;
        // The cells are drawn anew; the one the quick editor is open beside stays until it closes.
        if (editing) return;
        weekdays.Children.Clear();
        for (var i = 0; i < 7 && month.Length > 0; i++)
        {
            var name = Ui.Label(Days.WeekdayShort(month[0][i]), 13, Ui.Secondary);
            name.HorizontalAlignment = HorizontalAlignment.Center;
            Grid.SetColumn(name, i);
            weekdays.Children.Add(name);
        }
        weeks.Children.Clear();
        weeks.RowDefinitions.Clear();
        if (month.Length == 0) return;
        var height = weeks.ActualHeight / month.Length;
        var fit = Math.Max(0, (int)((height - Head - 1) / Line));
        var current = model.Day.Month;
        for (var w = 0; w < month.Length; w++)
        {
            weeks.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            var week = month[w];
            var stretches = board.Stretches(week);
            var total = stretches.Count == 0 ? 0 : stretches.Max(s => s.Lane) + 1;
            var lanes = total <= fit ? total : Math.Max(fit - 1, 0);
            var row = new Grid();
            for (var i = 0; i < 7; i++) row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            for (var i = 0; i < 7; i++)
            {
                var index = i;
                var cell = Cell(week[i], week[i].Month == current, fit, lanes, stretches.Count(s => s.Lane >= lanes && s.Covers(index)));
                Grid.SetColumn(cell, i);
                row.Children.Add(cell);
            }
            foreach (var s in stretches.Where(s => s.Lane < lanes))
            {
                var bar = TimeGrid.AllDayChip(model, s.Row, s.Before, s.After);
                bar.Height = Line - 1;
                bar.VerticalAlignment = VerticalAlignment.Top;
                bar.Margin = new Thickness(4, Head + s.Lane * Line, 4, 0);
                Grid.SetColumn(bar, s.First);
                Grid.SetColumnSpan(bar, s.Length);
                row.Children.Add(bar);
            }
            Grid.SetRow(row, w);
            weeks.Children.Add(row);
        }
    }

    private Grid Cell(DateTime day, bool inMonth, int fit, int lanes, int hidden)
    {
        var rows = model.Rows(day).Where(r => !r.AllDay).ToList();
        var room = Math.Max(0, fit - lanes);
        var count = rows.Count + hidden > room ? Math.Max(0, room - 1) : rows.Count;
        var more = rows.Count - count + hidden;
        var today = Days.Key(day) == Days.Key(DateTime.Now);
        var cell = new Grid
        {
            Background = today ? Ui.TodayWash : !inMonth ? Ui.Wash(Ui.Dark ? Colors.White : Colors.Black, 0.04) : Days.Weekend(day) ? Ui.WeekendWash : Ui.Clear,
            BorderBrush = Ui.Line,
            BorderThickness = new Thickness(0, 0, 1, 1),
            Padding = new Thickness(4),
        };
        var stack = new StackPanel { Spacing = 1 };
        var top = new Grid { Height = Head - 5, ColumnSpacing = 4 };
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var number = new Button
        {
            Padding = new Thickness(0),
            MinWidth = 24,
            Height = 20,
            CornerRadius = new CornerRadius(10),
            BorderThickness = new Thickness(0),
            Background = today ? Ui.Accent : Ui.Clear,
            Content = new TextBlock
            {
                Text = Days.Number(day),
                FontSize = 13,
                FontWeight = today ? FontWeights.SemiBold : FontWeights.Normal,
                Margin = new Thickness(4, 0, 4, 0),
                Foreground = today ? new SolidColorBrush(Colors.White) : inMonth ? Ui.Primary : Ui.Secondary,
            },
        };
        ToolTipService.SetToolTip(number, Days.Long(day));
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(number, Days.Long(day));
        number.Click += (_, _) =>
        {
            board.Span = Shown.Day;
            model.Go(day);
        };
        top.Children.Add(number);
        if (model.Holiday(day) is string holiday)
        {
            var name = Ui.Label(holiday, 11, Ui.Secondary);
            name.VerticalAlignment = VerticalAlignment.Center;
            Grid.SetColumn(name, 1);
            top.Children.Add(name);
        }
        var add = Ui.IconButton("\uE710", L("New event"), () =>
        {
            if (model.NewEvent(day.AddHours(9)) is EditorState state) Quick(state, cell);
        }, 10);
        add.Padding = new Thickness(5, 2, 5, 2);
        add.Opacity = 0;
        Grid.SetColumn(add, 2);
        top.Children.Add(add);
        cell.PointerEntered += (_, _) => add.Opacity = 1;
        cell.PointerExited += (_, _) => add.Opacity = 0;
        add.GotFocus += (_, _) => add.Opacity = 1;
        stack.Children.Add(top);
        if (lanes > 0) stack.Children.Add(new Border { Height = lanes * Line - 1 });
        foreach (var row in rows.Take(count)) stack.Children.Add(MonthLine(row));
        if (more > 0)
        {
            var label = Ui.Label(L("+%@ more", N(more)), 11, Ui.Secondary);
            label.Margin = new Thickness(4, 0, 0, 0);
            stack.Children.Add(label);
        }
        cell.Children.Add(stack);
        cell.Tapped += (_, _) => model.Selected = null;
        cell.DoubleTapped += (_, _) =>
        {
            // The first click may have redrawn the month and taken this cell away.
            if (cell.XamlRoot == null) return;
            if (model.NewEvent(day.AddHours(9)) is EditorState state)
            {
                state.AllDay = true;
                state.Start = day;
                state.End = day;
                Quick(state, cell);
            }
        };
        return cell;
    }

    private void Quick(EditorState state, FrameworkElement cell)
    {
        editing = true;
        quick(state, cell, () =>
        {
            editing = false;
            Render(shown);
        });
    }

    private FrameworkElement MonthLine(EventRow row)
    {
        var selected = model.Selected == row.Key;
        var color = new Tint(row.Color).Base;
        var line = new Grid
        {
            Height = Line - 1,
            ColumnSpacing = 4,
            Padding = new Thickness(4, 0, 4, 0),
            CornerRadius = new CornerRadius(4),
            Background = selected ? Ui.Of(color) : Ui.Clear,
            Opacity = row.Response == "DECLINED" || row.Cancelled ? 0.5 : 1,
        };
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        line.Children.Add(Ui.Dot(color, 6));
        var white = new SolidColorBrush(Colors.White);
        var time = Ui.Label(Days.Time(Days.Of(row.Start)), 11, selected ? white : Ui.Secondary);
        time.VerticalAlignment = VerticalAlignment.Center;
        Grid.SetColumn(time, 1);
        line.Children.Add(time);
        var title = Ui.Label(row.Title, 11, selected ? white : Ui.Primary);
        title.VerticalAlignment = VerticalAlignment.Center;
        title.TextDecorations = Ui.Strike(row.Cancelled);
        Grid.SetColumn(title, 2);
        line.Children.Add(title);
        line.Tapped += (_, e) =>
        {
            e.Handled = true;
            model.Selected = row.Key;
        };
        line.DoubleTapped += (_, e) => e.Handled = true;
        ToolTipService.SetToolTip(line, row.Title + "\n" + Texts.TimeText(row));
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(line, row.Title + ", " + Texts.TimeText(row));
        return line;
    }
}
