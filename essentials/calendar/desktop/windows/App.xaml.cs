using Microsoft.UI.Xaml;

namespace CalendarApp;

public partial class App : Application
{
    private MainWindow? window;

    public App()
    {
        AppDomain.CurrentDomain.UnhandledException += (_, e) => Crash.Write(e.ExceptionObject as Exception);
        TaskScheduler.UnobservedTaskException += (_, e) => Crash.Write(e.Exception);
        InitializeComponent();
        UnhandledException += (_, e) => Crash.Write(e.Exception);
    }

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        try
        {
            window = new MainWindow();
            window.Activate();
        }
        catch (Exception e)
        {
            Crash.Write(e);
            throw;
        }
    }
}

/// What made the program stop, in the program's folder as crash.log: the exception and where it
/// was thrown, never an event's content.
internal static class Crash
{
    public static void Write(Exception? e)
    {
        if (e == null) return;
        try
        {
            var text = $"{DateTime.UtcNow:O} {e.GetType().FullName}\n{e.StackTrace}\n{e.InnerException?.GetType().FullName}\n{e.InnerException?.StackTrace}\n\n";
            File.AppendAllText(Path.Combine(Store.Folder(false), "crash.log"), text);
        }
        catch (IOException)
        {
        }
    }
}
