using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using uniffi.openmeet_engine;

namespace MeetApp;

/// What the hosts do with a meeting's people, and what is left of its earlier calls.
internal sealed partial class Dialogs
{
    /// Colleagues of the workspace to invite, several at once.
    public async Task Invite(Model model, RoomView room)
    {
        var problem = Problem();
        var chosen = new List<RoomPersonView>();
        var there = room.Cohosts.Concat(room.Members).Select(p => p.Id).ToHashSet();
        var query = new TextBox { Header = L("Search"), PlaceholderText = L("Name or email address") };
        var list = new StackPanel { Spacing = 2 };
        var form = new StackPanel { Spacing = 12, Width = 400, MinHeight = 320 };
        form.Children.Add(query);
        form.Children.Add(Ui.Label(L("Invited people see the meeting on their home page and come in without asking."), 12, Ui.Secondary, wrap: true));
        form.Children.Add(problem);
        form.Children.Add(list);
        var turn = 0;
        ContentDialog? dialog = null;
        query.TextChanged += (_, _) => _ = Search(180);
        query.Loaded += (_, _) => query.Focus(FocusState.Programmatic);
        await Ask(L("Invite colleagues"), form, L("Invite"), problem, () =>
        {
            model.Engine.Invite(room.Key, chosen.Select(p => p.Id).ToArray());
            return Task.FromResult<string?>(null);
        }, d =>
        {
            dialog = d;
            d.IsPrimaryButtonEnabled = false;
            _ = Search(0);
        });

        async Task Search(int pause)
        {
            var mine = ++turn;
            if (pause > 0) await Task.Delay(pause);
            if (mine != turn) return;
            var text = query.Text.Trim();
            var (found, why) = await model.Ask(engine => engine.FindPeople(room.Workspace, text));
            if (mine != turn) return;
            Tell(problem, why);
            list.Children.Clear();
            var others = (found ?? []).Where(p => !there.Contains(p.Id) && p.Name != room.Host && chosen.All(c => c.Id != p.Id));
            foreach (var person in chosen.Concat(others).ToArray())
            {
                var box = new CheckBox { Content = person.Name, IsChecked = chosen.Any(c => c.Id == person.Id) };
                box.Checked += (_, _) => Pick(person, true);
                box.Unchecked += (_, _) => Pick(person, false);
                list.Children.Add(box);
            }
        }

        void Pick(RoomPersonView person, bool on)
        {
            chosen.RemoveAll(c => c.Id == person.Id);
            if (on) chosen.Add(person);
            if (dialog != null) dialog.IsPrimaryButtonEnabled = chosen.Count > 0;
        }
    }

    /// Sends the guest link and the dial-in from the person's own mailbox.
    public async Task MailGuests(Model model, RoomView room)
    {
        var problem = Problem();
        var addresses = new TextBox { Header = L("Email addresses"), PlaceholderText = L("name@example.com, …"), TextWrapping = TextWrapping.Wrap };
        var note = new TextBox { Header = L("Message (optional)"), AcceptsReturn = true, TextWrapping = TextWrapping.Wrap, MinHeight = 80, MaxHeight = 200 };
        var form = new StackPanel { Spacing = 12, Width = 420 };
        form.Children.Add(problem);
        form.Children.Add(addresses);
        form.Children.Add(note);
        form.Children.Add(Ui.Label(L("Sends the guest link and dial-in from your mailbox."), 12, Ui.Secondary, wrap: true));
        addresses.Loaded += (_, _) => addresses.Focus(FocusState.Programmatic);
        await Ask(L("Invite by email"), form, L("Send"), problem, () =>
        {
            var (to, text) = (addresses.Text, note.Text.Replace('\r', '\n'));
            return model.Do(engine => engine.MailGuests(room.Key, to, text));
        }, dialog =>
        {
            dialog.IsPrimaryButtonEnabled = false;
            addresses.TextChanged += (_, _) => dialog.IsPrimaryButtonEnabled = addresses.Text.Trim().Length > 0;
        });
    }

    /// The calls that took place in a meeting: when, how long, and who was in when.
    public Task History(Model model, RoomView room)
    {
        var body = new StackPanel { Spacing = 16, Width = 460 };
        body.Children.Add(Loading());
        _ = Fill();
        return Sheet(L("History"), body);

        async Task Fill()
        {
            var (past, why) = await model.Ask(engine => engine.PastMeetings(room.Key));
            body.Children.Clear();
            if (past == null) body.Children.Add(Ui.Label(why ?? "", 14, Ui.Critical, wrap: true));
            else if (past.Length == 0) body.Children.Add(Ui.Label(L("No meeting has taken place in this room yet."), 14, Ui.Secondary, wrap: true));
            foreach (var call in past ?? [])
            {
                var block = new StackPanel { Spacing = 6 };
                var began = Texts.Local(call.Started);
                block.Children.Add(Ui.Label(L("%1$@, %2$@", began.ToString("D", Culture), Texts.Time(began)), 14, bold: true));
                var length = call.Ended is long ended ? Texts.Length(ended - call.Started) : L("In progress");
                block.Children.Add(Ui.Label(L("%1$@ · %2$@", length, L("up to %@ at once", N(call.Peak))), 12, Ui.Secondary));
                foreach (var person in call.People)
                {
                    var row = new Grid { ColumnSpacing = 12 };
                    row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                    row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                    row.Children.Add(Ui.Label(person.Name));
                    var stay = Ui.Label(Stay(person), 13, Ui.Secondary);
                    Grid.SetColumn(stay, 1);
                    row.Children.Add(stay);
                    block.Children.Add(row);
                }
                body.Children.Add(block);
            }
        }

        static string Stay(PastPersonView person)
        {
            var times = person.Left is long left ? Texts.Times(person.Joined, left) : Texts.Time(Texts.Local(person.Joined));
            return person.Kind switch
            {
                ParticipantKind.Guest => L("%1$@ · %2$@", L("Guest"), times),
                ParticipantKind.Phone => L("%1$@ · %2$@", L("By phone"), times),
                _ => times,
            };
        }
    }
}
