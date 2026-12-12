using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Media;
using uniffi.openteams_engine;
using Windows.Foundation;

namespace OpenTeams;

/// Who someone is. The pointer resting on their picture or name brings up a card with their
/// picture, how they are reachable and the status they wrote; a click opens their whole profile
/// beside it, with their role in the workspace and the way into the direct conversation.
internal static class Profile
{
    /// Makes the picture or name of someone show their card and open their profile.
    public static void Link(FrameworkElement element, PersonView person)
    {
        // Filled when it opens, so it shows them as the engine knows them then.
        var card = new StackPanel { Width = 220, Spacing = 10 };
        var tip = new ToolTip { Content = card, Padding = new Thickness(12) };
        tip.Opened += (_, _) =>
        {
            card.Children.Clear();
            if (Model.Current.Engine.Profile(person.Id) is { } p) Fill(card, p, whole: false);
        };
        ToolTipService.SetToolTip(element, tip);
        element.Tapped += (_, e) =>
        {
            e.Handled = true;
            tip.IsOpen = false;
            Show(element, person.Id);
        };
    }

    /// A mention of someone in a message's text: a link that opens their profile where it is
    /// written. A mention left in the link's own colour is shaded by the system while the pointer
    /// is on it, as Slack does.
    public static Hyperlink Mention(RichTextBlock text, string person, Run name)
    {
        var link = new Hyperlink { UnderlineStyle = UnderlineStyle.None };
        link.Inlines.Add(name);
        link.Click += (_, _) =>
        {
            var at = link.ContentStart.GetCharacterRect(LogicalDirection.Forward);
            Show(text, person, new FlyoutShowOptions { Position = new Point(at.Left, at.Bottom) });
        };
        return link;
    }

    private static void Show(FrameworkElement anchor, string person, FlyoutShowOptions? at = null)
    {
        var model = Model.Current;
        if (model.Engine.Profile(person) is not { } shown) return;
        var flyout = new Flyout { Placement = FlyoutPlacementMode.Right };
        var panel = new StackPanel { Width = 260, Spacing = 12 };
        flyout.Content = panel;

        void Draw(ProfileView p)
        {
            panel.Children.Clear();
            Fill(panel, p, whole: true);
            var message = new Button
            {
                Content = L("Message"),
                HorizontalAlignment = HorizontalAlignment.Stretch,
                Style = (Style)Application.Current.Resources["AccentButtonStyle"],
            };
            message.Click += (_, _) =>
            {
                flyout.Hide();
                model.Engine.OpenDirect([p.Person.Id]);
            };
            panel.Children.Add(message);
            if (p.Me) return;
            if (p.Blocked) panel.Children.Add(new TextBlock { Text = L("Blocked: you don't see their messages and get no notifications from them."), TextWrapping = TextWrapping.Wrap, Foreground = Ui.Secondary });
            var block = new HyperlinkButton { Content = p.Blocked ? L("Unblock") : L("Block") };
            block.Click += (_, _) => model.Engine.Block(p.Person.Id, !p.Blocked);
            panel.Children.Add(block);
        }

        // The engine reads them again; the profile follows when it knows more of them.
        void Again()
        {
            if (model.Engine.Profile(person) is { } now && now != shown)
            {
                shown = now;
                Draw(now);
            }
        }

        Draw(shown);
        model.PeopleChanged += Again;
        flyout.Closed += (_, _) => model.PeopleChanged -= Again;
        model.Engine.ShowProfile(person);
        if (at != null) flyout.ShowAt(anchor, at);
        else flyout.ShowAt(anchor);
    }

    /// Their picture, name, how they are reachable and the status they wrote; the whole profile
    /// is larger and also says their role in the workspace.
    private static void Fill(StackPanel panel, ProfileView p, bool whole)
    {
        var avatar = Ui.Avatar(p.Person, whole ? 120 : 64);
        avatar.HorizontalAlignment = HorizontalAlignment.Left;
        panel.Children.Add(avatar);

        var who = new StackPanel { Spacing = 4 };
        who.Children.Add(new TextBlock
        {
            Text = p.Me ? L("%@ (you)", p.Person.Name) : p.Person.Name,
            FontSize = whole ? 20 : 16,
            FontWeight = FontWeights.SemiBold,
            TextWrapping = TextWrapping.Wrap,
        });
        if (whole && p.Role.Length > 0) who.Children.Add(Ui.Label(p.Role, 14, Ui.Secondary));
        var reachable = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        reachable.Children.Add(new Border
        {
            Width = 8,
            Height = 8,
            CornerRadius = new CornerRadius(4),
            Background = p.Person.Online ? new SolidColorBrush(Windows.UI.Color.FromArgb(255, 0x22, 0xC5, 0x5E)) : Ui.Tertiary,
            VerticalAlignment = VerticalAlignment.Center,
        });
        reachable.Children.Add(Ui.Label(p.Availability, 14, Ui.Secondary));
        who.Children.Add(reachable);
        panel.Children.Add(who);

        if (p.Status.Length > 0) panel.Children.Add(new TextBlock { Text = p.Status, TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = whole });
    }
}
