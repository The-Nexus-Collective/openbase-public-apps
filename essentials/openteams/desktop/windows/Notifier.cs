using Microsoft.Windows.AppNotifications;
using Microsoft.Windows.AppNotifications.Builder;
using uniffi.openteams_engine;

namespace OpenTeams;

/// The engine's alerts as Windows notifications; a click opens the message.
internal static class Notifier
{
    private static bool ready;

    public static void Start(Model model, Microsoft.UI.Dispatching.DispatcherQueue ui)
    {
        try
        {
            AppNotificationManager.Default.NotificationInvoked += (_, args) =>
            {
                var a = args.Arguments;
                string Get(string key) => a.TryGetValue(key, out var v) ? v : "";
                var alert = new AlertView(Get("workspace"), Get("channel"), Get("message"), Get("thread") is { Length: > 0 } t ? t : null, "", "");
                ui.TryEnqueue(() =>
                {
                    model.Engine.OpenAlert(alert);
                    model.Activate?.Invoke();
                });
            };
            AppNotificationManager.Default.Register();
            ready = true;
        }
        catch (Exception e)
        {
            Console.Error.WriteLine($"no notifications: {e.Message}");
        }
    }

    public static void Post(AlertView alert)
    {
        if (!ready) return;
        try
        {
            var n = new AppNotificationBuilder()
                .AddArgument("workspace", alert.Workspace)
                .AddArgument("channel", alert.Channel)
                .AddArgument("message", alert.Message)
                .AddArgument("thread", alert.Thread ?? "")
                .AddText(alert.Title)
                .AddText(alert.Body)
                .BuildNotification();
            n.Group = alert.Channel;
            AppNotificationManager.Default.Show(n);
        }
        catch (Exception e)
        {
            Console.Error.WriteLine($"notification not shown: {e.Message}");
        }
    }

    public static void Stop()
    {
        if (ready) AppNotificationManager.Default.Unregister();
    }
}
