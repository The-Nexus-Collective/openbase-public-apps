using Microsoft.UI.Xaml;

namespace OpenTeams;

public partial class App : Application
{
    private MainWindow? window;

    public App()
    {
        AppDomain.CurrentDomain.UnhandledException += (_, e) => Crash.Write(e.ExceptionObject as Exception);
        TaskScheduler.UnobservedTaskException += (_, e) => Crash.Write(e.Exception);
        InitializeComponent();
        if (Environment.GetEnvironmentVariable("OPENTEAMS_THEME") is "dark") RequestedTheme = ApplicationTheme.Dark;
        else if (Environment.GetEnvironmentVariable("OPENTEAMS_THEME") is "light") RequestedTheme = ApplicationTheme.Light;
        UnhandledException += (_, e) => Crash.Write(e.Exception);
    }

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        try
        {
            window = new MainWindow();
            window.Activate();
            Tour.Log("window");
        }
        catch (Exception e)
        {
            Crash.Write(e);
            throw;
        }
    }
}

/// What made the program stop, in %LOCALAPPDATA%\OpenTeams\crash.log: the exception and where
/// it was thrown, never message content.
internal static class Crash
{
    public static void Write(Exception? e)
    {
        if (e == null) return;
        try
        {
            var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OpenTeams");
            Directory.CreateDirectory(dir);
            var text = $"{DateTime.UtcNow:O} {e.GetType().FullName}\n{e.StackTrace}\n{e.InnerException?.GetType().FullName}\n{e.InnerException?.StackTrace}\n\n";
            File.AppendAllText(Path.Combine(dir, "crash.log"), text);
            Tour.Log("crash " + text);
        }
        catch (IOException)
        {
        }
    }
}
