using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using uniffi.openmeet_engine;
using CalendarView = uniffi.openmeet_engine.CalendarView;

namespace MeetApp;

/// A meeting for the calendar: its name, when, how often, in which calendar, with whom. Saving
/// writes the event and invites the guests.
internal sealed partial class Dialogs
{
    /// Schedules a new meeting in the workspace shown, or the first.
    public async Task Plan(Model model)
    {
        if ((model.ShownWorkspace ?? model.Workspaces.FirstOrDefault()?.Id) is string workspace) await Plan(model, workspace, null);
    }

    /// Schedules a new meeting in a workspace or, with a key, changes the event of that meeting.
    public async Task Plan(Model model, string workspace, string? key, string title = "")
    {
        var problem = Problem();
        var form = new PlanForm(model, workspace, key, title, problem);
        await Ask(key == null ? L("Schedule a meeting") : L("Edit event"), form.View, key == null ? L("Schedule") : L("Save"), problem, form.Save, dialog =>
        {
            dialog.IsPrimaryButtonEnabled = false;
            form.Loaded += ready => dialog.IsPrimaryButtonEnabled = ready;
            _ = form.Load();
        });
    }

    private sealed class PlanForm
    {
        private static readonly Repeat[] Rhythms = [Repeat.Once, Repeat.Daily, Repeat.Weekdays, Repeat.Weekly, Repeat.Monthly];

        private readonly Model model;
        private readonly string? key;
        private readonly TextBlock problem;
        private readonly TextBox title = new() { Header = L("Title"), MaxLength = 200 };
        private readonly ComboBox spaces = new() { Header = L("Workspace"), HorizontalAlignment = HorizontalAlignment.Stretch };
        private readonly CalendarDatePicker day = new() { Header = L("Start"), HorizontalAlignment = HorizontalAlignment.Stretch };
        private readonly TimePicker from = new() { Header = " ", MinWidth = 0 };
        private readonly TimePicker until = new() { Header = L("End"), MinWidth = 0 };
        private readonly ComboBox repeats = new() { Header = L("Repeat"), HorizontalAlignment = HorizontalAlignment.Stretch };
        private readonly ComboBox calendars = new() { Header = L("Calendar"), HorizontalAlignment = HorizontalAlignment.Stretch };
        private readonly GuestField guests;
        private readonly TextBlock cannotSend = Ui.Label(L("Invitations cannot be sent from this calendar."), 14, Ui.Secondary, wrap: true);
        private readonly TextBox notes = new() { Header = L("Notes"), AcceptsReturn = true, TextWrapping = TextWrapping.Wrap, MinHeight = 72, MaxHeight = 160 };
        private readonly TextBlock none = Ui.Label(L("You have no calendar. Scheduling needs a mailbox with a calendar."), 14, Ui.Secondary, wrap: true);
        private readonly ProgressRing loading = Loading();
        private readonly StackPanel fields = new() { Spacing = 14, Visibility = Visibility.Collapsed };
        private string workspace;
        private PlanDraft? draft;
        private DateTime start;
        private DateTime end;
        private bool filling;

        public StackPanel View { get; } = new() { Spacing = 14, Width = 500 };

        /// The form can be saved (true), or loads or has no calendar (false).
        public event Action<bool>? Loaded;

        public PlanForm(Model model, string workspace, string? key, string title, TextBlock problem)
        {
            this.model = model;
            this.workspace = workspace;
            this.key = key;
            this.problem = problem;
            this.title.Text = title;
            guests = new GuestField(model, () => this.workspace);
            none.Visibility = Visibility.Collapsed;
            View.Children.Add(problem);
            View.Children.Add(this.title);
            if (key == null && model.Workspaces.Length > 1)
            {
                foreach (var space in model.Workspaces) spaces.Items.Add(space.Name);
                spaces.SelectedIndex = Array.FindIndex(model.Workspaces, w => w.Id == workspace);
                var ids = model.Workspaces.Select(w => w.Id).ToArray();
                spaces.SelectionChanged += (_, _) =>
                {
                    if (spaces.SelectedIndex < 0) return;
                    this.workspace = ids[spaces.SelectedIndex];
                    guests.WorkspaceChanged();
                    _ = Load();
                };
                View.Children.Add(spaces);
            }
            View.Children.Add(loading);
            View.Children.Add(none);
            View.Children.Add(fields);

            var when = new Grid { ColumnSpacing = 8 };
            when.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            when.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            when.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            Grid.SetColumn(from, 1);
            Grid.SetColumn(until, 2);
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(from, L("Start"));
            when.Children.Add(day);
            when.Children.Add(from);
            when.Children.Add(until);
            fields.Children.Add(when);
            fields.Children.Add(repeats);
            fields.Children.Add(calendars);
            fields.Children.Add(Ui.Label(L("Guests")));
            fields.Children.Add(guests.View);
            fields.Children.Add(cannotSend);
            fields.Children.Add(Ui.Label(L("In the workspace the event lands in their calendar; everyone else gets an email invitation with the guest link."), 12, Ui.Secondary, wrap: true));
            fields.Children.Add(notes);

            day.DateChanged += (_, e) =>
            {
                if (filling) return;
                if (e.NewDate is DateTimeOffset picked) Move(picked.Date + start.TimeOfDay);
                else ShowTimes();
            };
            from.SelectedTimeChanged += (_, e) =>
            {
                if (!filling && e.NewTime is TimeSpan time) Move(start.Date + time);
            };
            until.SelectedTimeChanged += (_, e) =>
            {
                if (filling || e.NewTime is not TimeSpan time) return;
                end = start.Date + time;
                // A time before the start is on the next day.
                if (end <= start) end = end.AddDays(1);
            };
            calendars.SelectionChanged += (_, _) => ShowGuests();
        }

        /// The start moves and the meeting keeps its length.
        private void Move(DateTime to)
        {
            end = to + (end - start);
            start = to;
            ShowTimes();
        }

        private void ShowTimes()
        {
            filling = true;
            day.Date = new DateTimeOffset(start.Date);
            from.SelectedTime = start.TimeOfDay;
            until.SelectedTime = end.TimeOfDay;
            var chosen = repeats.SelectedIndex;
            var weekday = Culture.DateTimeFormat.GetDayName(start.DayOfWeek);
            repeats.Items.Clear();
            foreach (var text in new[] { L("Does not repeat"), L("Daily"), L("Every weekday (Mon–Fri)"), L("Weekly on %@", weekday), L("Monthly") }) repeats.Items.Add(text);
            if (draft?.Plan.Repeat == Repeat.Kept) repeats.Items.Add(L("As set in the calendar"));
            repeats.SelectedIndex = Math.Max(0, chosen);
            filling = false;
        }

        private CalendarView? Calendar =>
            draft != null && calendars.SelectedIndex >= 0 && calendars.SelectedIndex < draft.Calendars.Length ? draft.Calendars[calendars.SelectedIndex] : null;

        private void ShowGuests()
        {
            var sends = Calendar?.CanSend ?? false;
            guests.View.Visibility = sends ? Visibility.Visible : Visibility.Collapsed;
            cannotSend.Visibility = sends ? Visibility.Collapsed : Visibility.Visible;
        }

        public async Task Load()
        {
            var asked = workspace;
            Loaded?.Invoke(false);
            var (answer, why) = await model.Ask(engine => engine.PlanDraft(asked, key));
            if (asked != workspace) return;
            loading.Visibility = Visibility.Collapsed;
            Tell(problem, why);
            if (answer == null) return;
            // Another workspace changes the calendars; what the person wrote stays.
            var first = draft == null;
            draft = answer;
            if (first)
            {
                if (title.Text.Length == 0) title.Text = answer.Plan.Title;
                start = Texts.Local(answer.Plan.Start);
                end = Texts.Local(answer.Plan.End);
                guests.Fill(answer.Plan.Guests);
                notes.Text = answer.Plan.Notes;
                ShowTimes();
                repeats.SelectedIndex = answer.Plan.Repeat == Repeat.Kept ? Rhythms.Length : Array.IndexOf(Rhythms, answer.Plan.Repeat);
            }
            calendars.Items.Clear();
            foreach (var calendar in answer.Calendars) calendars.Items.Add(calendar.Label);
            calendars.SelectedIndex = answer.Calendars.Length == 0 ? -1 : Math.Max(0, Array.FindIndex(answer.Calendars, c => c.Id == answer.Plan.Calendar));
            calendars.Visibility = answer.Calendars.Length > 1 ? Visibility.Visible : Visibility.Collapsed;
            fields.Visibility = answer.Calendars.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
            none.Visibility = answer.Calendars.Length > 0 ? Visibility.Collapsed : Visibility.Visible;
            ShowGuests();
            Loaded?.Invoke(answer.Calendars.Length > 0);
        }

        /// Writes the event; the answer is why it was refused.
        public async Task<string?> Save()
        {
            if (draft == null || Calendar is not CalendarView calendar) return null;
            if (calendar.CanSend && guests.TakeTyped() is string wrong) return wrong;
            var repeat = repeats.SelectedIndex < Rhythms.Length ? Rhythms[Math.Max(0, repeats.SelectedIndex)] : Repeat.Kept;
            var plan = new MeetingPlan(
                title.Text.Trim(), Seconds(start), Seconds(end), calendar.Id,
                calendar.CanSend ? guests.Chosen : [], repeat, draft.Plan.Rule, notes.Text.Replace("\r\n", "\n").Replace('\r', '\n'));
            var to = workspace;
            return await model.Do(engine => engine.Plan(to, key, plan));
        }

        private static long Seconds(DateTime time) => new DateTimeOffset(DateTime.SpecifyKind(time, DateTimeKind.Local)).ToUnixTimeSeconds();
    }
}

/// The guests of a planned meeting: colleagues and contacts come up while typing, any address
/// goes in with Enter.
internal sealed class GuestField
{
    /// A person the box suggests; it shows this as a line.
    private sealed record Suggestion(string Name, string Address)
    {
        public override string ToString() => Name.Length > 0 ? L("%1$@ · %2$@", Name, Address) : Address;
    }

    private readonly Model model;
    private readonly Func<string> workspace;
    private readonly AutoSuggestBox box = new() { PlaceholderText = L("Name or email address"), HorizontalAlignment = HorizontalAlignment.Stretch, UpdateTextOnSelect = false };
    private readonly TextBlock problem = Ui.Label("", 12, Ui.Critical, wrap: true);
    private readonly StackPanel list = new() { Spacing = 4 };
    private readonly List<PlanGuest> guests = [];
    private List<Suggestion> found = [];
    private (string Workspace, string Query)? matched;
    private int turn;

    public StackPanel View { get; } = new() { Spacing = 8 };

    public PlanGuest[] Chosen => [.. guests];

    public GuestField(Model model, Func<string> workspace)
    {
        this.model = model;
        this.workspace = workspace;
        problem.Visibility = Visibility.Collapsed;
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(box, L("Guests"));
        View.Children.Add(box);
        View.Children.Add(problem);
        View.Children.Add(list);
        box.TextChanged += async (_, e) =>
        {
            if (e.Reason == AutoSuggestionBoxTextChangeReason.UserInput) await Search();
        };
        box.QuerySubmitted += (_, e) =>
        {
            if (matched != (workspace(), box.Text.Trim())) TakeTyped();
            else if (e.ChosenSuggestion is Suggestion picked)
            {
                if (found.Contains(picked)) Take(picked.Address, picked.Name);
            }
            else if (!box.Text.Contains('@') && found.Count > 0) Take(found[0].Address, found[0].Name);
            else TakeTyped();
        };
    }

    public void Fill(PlanGuest[] people)
    {
        guests.Clear();
        guests.AddRange(people);
        Draw();
    }

    /// Adds the addresses that are still in the box; the answer is why they are not any.
    public string? TakeTyped()
    {
        var typed = box.Text.Trim();
        if (typed.Length == 0) return null;
        try
        {
            foreach (var address in OpenmeetEngineMethods.MailAddresses(typed)) Take(address, "");
            return null;
        }
        catch (Failed e)
        {
            problem.Text = e.Message;
            problem.Visibility = Visibility.Visible;
            return e.Message;
        }
    }

    public void WorkspaceChanged() => _ = Search();

    private async Task Search()
    {
        problem.Visibility = Visibility.Collapsed;
        var mine = ++turn;
        var query = box.Text.Trim();
        var from = workspace();
        matched = null;
        Suggest([]);
        if (query.Length < 2) return;
        await Task.Delay(180);
        if (mine != turn) return;
        // Suggestions only help; without them an address still goes in by hand.
        var (people, _) = await model.Ask(engine => engine.SuggestGuests(from, query));
        if (mine != turn || from != workspace() || query != box.Text.Trim()) return;
        matched = (from, query);
        Suggest((people ?? []).Where(p => !Has(p.Address)).Select(p => new Suggestion(p.Name, p.Address)).ToList());
    }

    private void Suggest(List<Suggestion> people)
    {
        found = people;
        box.ItemsSource = people;
    }

    private bool Has(string address) => guests.Any(g => string.Equals(g.Address, address, StringComparison.OrdinalIgnoreCase));

    private void Take(string address, string name)
    {
        turn++;
        if (!Has(address)) guests.Add(new PlanGuest(address, name));
        box.Text = "";
        matched = null;
        Suggest([]);
        problem.Visibility = Visibility.Collapsed;
        Draw();
    }

    private void Draw()
    {
        list.Children.Clear();
        foreach (var guest in guests)
        {
            var row = new Grid { ColumnSpacing = 8 };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var words = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            words.Children.Add(Ui.Label(guest.Name.Length > 0 ? guest.Name : guest.Address));
            if (guest.Name.Length > 0) words.Children.Add(Ui.Label(guest.Address, 12, Ui.Secondary));
            row.Children.Add(words);
            var remove = Ui.IconButton("\uE711", L("Remove"), () =>
            {
                guests.Remove(guest);
                Draw();
            }, 11);
            Grid.SetColumn(remove, 1);
            row.Children.Add(remove);
            list.Children.Add(row);
        }
    }
}
