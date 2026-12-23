using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using uniffi.openmail_engine;

namespace MailApp;

/// The left pane on Mica: New mail on top, the lists that join every workspace (every inbox,
/// unread and starred mail, every sent, drafts, archive, spam and trash folder), then each
/// workspace under its name with its mail accounts, each account's inbox a row whose other
/// folders fold out beneath it, and you at the foot, as in Teams and Calendar.
internal sealed class Sidebar
{
    private readonly Model model;
    private readonly Dialogs dialogs;
    private readonly StackPanel rows = new() { Spacing = 2, Padding = new Thickness(8, 4, 8, 12) };
    private readonly Button account = new()
    {
        HorizontalAlignment = HorizontalAlignment.Stretch,
        HorizontalContentAlignment = HorizontalAlignment.Stretch,
        Background = Ui.Clear,
        BorderThickness = new Thickness(0),
        Padding = new Thickness(8, 6, 8, 6),
        Margin = new Thickness(8, 4, 8, 10),
    };
    private readonly MenuFlyout menu = new() { Placement = FlyoutPlacementMode.TopEdgeAlignedLeft };
    /// The accounts whose folders are shown.
    private readonly HashSet<string> open = [];
    private bool opened;

    public Grid View { get; } = new() { Width = 232 };

    /// Opens the settings; the window owns them.
    public event Action? SettingsRequested;

    public Sidebar(Model model, Dialogs dialogs)
    {
        this.model = model;
        this.dialogs = dialogs;
        View.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        View.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        View.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        var content = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        content.Children.Add(Ui.Icon("\uE70F", 14, Ui.OnAccent));
        content.Children.Add(new TextBlock { Text = L("New mail"), VerticalAlignment = VerticalAlignment.Center });
        var write = new Button
        {
            Content = content,
            Height = 36,
            HorizontalAlignment = HorizontalAlignment.Stretch,
            Margin = new Thickness(12, 8, 12, 8),
            Style = (Style)Application.Current.Resources["AccentButtonStyle"],
        };
        write.Click += (_, _) => model.Compose(ComposeMode.New);
        View.Children.Add(write);

        var scroll = new ScrollViewer { Content = rows };
        Grid.SetRow(scroll, 1);
        View.Children.Add(scroll);
        Grid.SetRow(account, 2);
        View.Children.Add(account);
        Ui.Tip(account, L("You and your workspaces"));
        menu.Opening += (_, _) => Menu();
        account.Flyout = menu;
    }

    public void Render()
    {
        Rows();
        Account();
    }

    private void Rows()
    {
        rows.Children.Clear();
        var boxes = model.Boxes;
        rows.Children.Add(Row("\uE715", boxes.InboxTitle, boxes.InboxUnread, new Place.AllInboxes()));
        rows.Children.Add(Row("\uEA3B", L("Unread"), boxes.InboxUnread, new Place.AllUnread(), glyphSize: 9));
        rows.Children.Add(Row("\uE734", L("Starred"), 0, new Place.AllFlagged()));
        foreach (var joined in boxes.Joined)
        {
            rows.Children.Add(Row(joined.Role.Glyph(), joined.Title, joined.Count, new Place.AllOf(joined.Role)));
        }

        var accounts = boxes.Sections.SelectMany(s => s.Accounts).ToList();
        if (!opened && accounts.Count > 0)
        {
            opened = true;
            // An account that is the only one opens with its folders shown.
            if (accounts.Count == 1) open.Add(Key(accounts[0]));
        }
        var folded = Folded();
        foreach (var section in boxes.Sections)
        {
            rows.Children.Add(Heading(section, folded.Contains(section.Workspace)));
            if (folded.Contains(section.Workspace)) continue;
            if (section.State == SpaceState.Unavailable) Note(L("Mail is not set up in this workspace."));
            else if (section.State == SpaceState.Failed && section.Accounts.Length == 0) Note(L("Could not load the mailboxes."));
            else if (section.State == SpaceState.Loading && section.Accounts.Length == 0)
            {
                rows.Children.Add(new ProgressRing { IsActive = true, Width = 16, Height = 16, Margin = new Thickness(12, 6, 0, 6), HorizontalAlignment = HorizontalAlignment.Left });
            }
            else foreach (var a in section.Accounts) Account(a);
        }
    }

    /// A workspace's name, 12 px semibold and grey; a click folds its mailboxes away.
    private Button Heading(SectionView section, bool folded)
    {
        var line = new Grid();
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        line.Children.Add(Ui.Label(section.Name, 12, Ui.Secondary, bold: true));
        var chevron = Ui.Icon(folded ? "\uE76C" : "\uE70D", 8, Ui.Tertiary);
        Grid.SetColumn(chevron, 1);
        line.Children.Add(chevron);
        var b = new Button
        {
            Content = line,
            HorizontalAlignment = HorizontalAlignment.Stretch,
            HorizontalContentAlignment = HorizontalAlignment.Stretch,
            Background = Ui.Clear,
            BorderThickness = new Thickness(0),
            Padding = new Thickness(12, 4, 8, 4),
            Margin = new Thickness(0, 14, 0, 2),
        };
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(b, section.Name);
        b.Click += (_, _) =>
        {
            var set = Folded();
            if (!set.Remove(section.Workspace)) set.Add(section.Workspace);
            Store.Set("folded", set.Count == 0 ? null : string.Join("\n", set.Order()));
            Rows();
        };
        return b;
    }

    private static HashSet<string> Folded() =>
        (Store.Get("folded") ?? "").Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToHashSet();

    private void Note(string text)
    {
        var note = Ui.Label(text, 12, Ui.Secondary, wrap: true);
        note.Margin = new Thickness(12, 2, 8, 4);
        rows.Children.Add(note);
    }

    private static string Key(MailAccountView a) => a.Workspace + "/" + a.Id;

    /// The account's inbox, and its other folders beneath it when they are shown.
    private void Account(MailAccountView a)
    {
        var others = a.Folders.Where(f => f.Role != FolderRole.Inbox).ToArray();
        var shown = open.Contains(Key(a));
        if (a.Folders.FirstOrDefault(f => f.Role == FolderRole.Inbox) is FolderView inbox)
        {
            var row = Row(a.Shared ? "\uE716" : "\uE715", a.Name, inbox.Unseen, new Place.Folder(inbox.Workspace, inbox.Id), tip: a.Address, trailing: others.Length > 0 ? 22 : 0);
            if (others.Length > 0)
            {
                var holder = new Grid();
                holder.Children.Add(row);
                var toggle = new Button
                {
                    Content = Ui.Icon(shown ? "\uE70D" : "\uE76C", 9, Ui.Secondary),
                    Width = 24,
                    Height = 24,
                    Padding = new Thickness(0),
                    Background = Ui.Clear,
                    BorderThickness = new Thickness(0),
                    HorizontalAlignment = HorizontalAlignment.Right,
                    VerticalAlignment = VerticalAlignment.Center,
                    Margin = new Thickness(0, 0, 4, 0),
                };
                Ui.Tip(toggle, shown ? L("Hide folders") : L("Show folders"));
                toggle.Click += (_, _) =>
                {
                    if (!open.Remove(Key(a))) open.Add(Key(a));
                    Rows();
                };
                holder.Children.Add(toggle);
                rows.Children.Add(holder);
            }
            else
            {
                rows.Children.Add(row);
            }
        }
        if (!shown) return;
        foreach (var folder in others)
        {
            rows.Children.Add(Row(folder.Role.Glyph(), folder.Name, folder.Unseen, new Place.Folder(folder.Workspace, folder.Id), indent: 18));
        }
    }

    /// A row 34 px high: a light fill and the accent pill when its list shows, the count of unread
    /// mail in the accent on the right.
    private Button Row(string glyph, string text, uint count, Place place, double indent = 0, string? tip = null, double trailing = 0, double glyphSize = 14)
    {
        var selected = model.Listing.Place == place;
        var line = new Grid { ColumnSpacing = 10, Height = 34 };
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(3) });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(16 + indent) });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(trailing) });
        if (selected) line.Children.Add(Ui.Pill());
        var icon = Ui.Icon(glyph, glyphSize, selected ? Ui.AccentText : Ui.Secondary);
        icon.HorizontalAlignment = HorizontalAlignment.Right;
        Grid.SetColumn(icon, 1);
        line.Children.Add(icon);
        var name = Ui.Label(text, 14);
        name.VerticalAlignment = VerticalAlignment.Center;
        if (selected) name.FontWeight = FontWeights.SemiBold;
        Grid.SetColumn(name, 2);
        line.Children.Add(name);
        if (count > 0)
        {
            var badge = Ui.Label(N(count), 12, Ui.AccentText, bold: true);
            badge.VerticalAlignment = VerticalAlignment.Center;
            Grid.SetColumn(badge, 3);
            line.Children.Add(badge);
        }
        var b = new Button
        {
            Content = line,
            HorizontalAlignment = HorizontalAlignment.Stretch,
            HorizontalContentAlignment = HorizontalAlignment.Stretch,
            Background = selected ? Ui.Subtle : Ui.Clear,
            BorderThickness = new Thickness(0),
            Padding = new Thickness(0, 0, 10, 0),
            CornerRadius = new CornerRadius(4),
        };
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(b, text);
        if (tip != null) ToolTipService.SetToolTip(b, tip);
        b.Click += (_, _) => model.Show(place);
        return b;
    }

    /// You, with the workspace in front or how many your mail comes from; the menu switches between
    /// the workspaces, adds one, and holds the settings and signing out.
    private void Account()
    {
        var spaces = model.Workspaces;
        var line = new Grid { ColumnSpacing = 9 };
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var badge = Ui.Initials(model.Account.Name, model.Account.Email, 32);
        badge.VerticalAlignment = VerticalAlignment.Center;
        line.Children.Add(badge);
        var who = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        who.Children.Add(Ui.Label(model.Account.Name, 14, bold: true));
        who.Children.Add(Ui.Label(model.Workspace?.Name ?? (spaces.Length == 1 ? L("1 workspace") : L("%@ workspaces", N(spaces.Length))), 12, Ui.Secondary));
        Grid.SetColumn(who, 1);
        line.Children.Add(who);
        if (model.UnreadElsewhere > 0)
        {
            var elsewhere = Ui.Label(N(model.UnreadElsewhere), 12, Ui.AccentText, bold: true);
            elsewhere.VerticalAlignment = VerticalAlignment.Center;
            ToolTipService.SetToolTip(elsewhere, L("New in your other workspaces"));
            Grid.SetColumn(elsewhere, 2);
            line.Children.Add(elsewhere);
        }
        var chevron = Ui.Icon("\uE70E", 10, Ui.Secondary);
        Grid.SetColumn(chevron, 3);
        line.Children.Add(chevron);
        account.Content = line;
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(account, L("You and your workspaces"));
    }

    /// Built as it opens, so a redraw never takes away what the open menu shows.
    private void Menu()
    {
        menu.Items.Clear();
        var spaces = model.Workspaces;
        if (spaces.Length > 1)
        {
            foreach (var space in spaces)
            {
                var item = new RadioMenuFlyoutItem
                {
                    Text = space.Unread > 0 && model.Workspace?.Id != space.Id ? space.Name + "   " + N(space.Unread) : space.Name,
                    GroupName = "workspace",
                    IsChecked = model.Workspace?.Id == space.Id,
                };
                item.Click += (_, _) => model.Engine.SelectWorkspace(space.Id);
                menu.Items.Add(item);
            }
            menu.Items.Add(new MenuFlyoutSeparator());
            var all = new RadioMenuFlyoutItem { Text = L("All workspaces"), GroupName = "workspace", IsChecked = model.Workspace == null };
            all.Click += (_, _) => model.Engine.SelectWorkspace(null);
            menu.Items.Add(all);
        }
        if (!model.Demo) menu.Items.Add(Ui.Item(L("Add workspace"), () => model.Engine.AddWorkspaceWithBrowser(), "\uE710"));
        if (menu.Items.Count > 0) menu.Items.Add(new MenuFlyoutSeparator());
        menu.Items.Add(new MenuFlyoutItem { Text = model.Account.Email, IsEnabled = false });
        menu.Items.Add(Ui.Item(L("Settings"), () => SettingsRequested?.Invoke(), "\uE713"));
        if (model.Demo) return;
        if (spaces.Length > 1 && model.Workspace is WorkspaceView shown)
        {
            menu.Items.Add(Ui.Item(L("Sign out of %@", shown.Name), () => _ = SignOutOf(shown), "\uF3B1"));
        }
        menu.Items.Add(Ui.Item(L("Sign out"), () => _ = SignOut(), "\uF3B1"));
    }

    private async Task SignOutOf(WorkspaceView workspace)
    {
        if (await dialogs.Confirm(L("Sign out of %@ on this device?", workspace.Name), L("Sign out"))) model.Engine.SignOutOf(workspace.Id);
    }

    private async Task SignOut()
    {
        if (await dialogs.Confirm(L("Sign out of OpenBase.one on this device?"), L("Sign out"))) model.Engine.SignOut();
    }
}
