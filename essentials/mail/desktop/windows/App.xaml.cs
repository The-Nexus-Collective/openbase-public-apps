using Microsoft.UI.Xaml;

namespace MailApp;

public partial class App : Application
{
    private MainWindow? window;

    public App()
    {
        AppDomain.CurrentDomain.UnhandledException += (_, e) => Crash.Write(e.ExceptionObject as Exception);
        TaskScheduler.UnobservedTaskException += (_, e) => Crash.Write(e.Exception);
        // WebView2 keeps its profile beside the program by default, which is not writable where
        // the installer puts it.
        Environment.SetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER", Path.Combine(Store.Folder(false), "WebView2"));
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
/// was thrown, never a mail's content.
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
