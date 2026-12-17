using System.IO.Pipes;
using System.Security.Principal;
using Microsoft.UI.Xaml;

namespace MeetApp;

public partial class App : Application
{
    private MainWindow? window;
    private Instance? instance;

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
            var link = Instance.LinkIn(Environment.GetCommandLineArgs());
            instance = Instance.Claim();
            if (instance == null)
            {
                // One Meet runs at a time, as on the Mac: a link Calendar opened goes to it.
                Instance.Hand(link);
                Exit();
                return;
            }
            var main = new MainWindow();
            window = main;
            instance.Listen(text => main.DispatcherQueue.TryEnqueue(() => main.Arrived(text)));
            main.Activate();
            if (link != null) main.Arrived(link);
        }
        catch (Exception e)
        {
            Crash.Write(e);
            throw;
        }
    }
}

/// The one Meet of the person on the computer: the first to start holds a mutex and listens on a
/// pipe only the same user can open; one started later (Calendar opening an `openmeet://` link)
/// hands its link over and quits.
internal sealed class Instance
{
    private const int Longest = 4096;
    private readonly Mutex mutex;

    private Instance(Mutex mutex)
    {
        this.mutex = mutex;
    }

    private static string Name => "OpenBase.one.Meet." + (WindowsIdentity.GetCurrent().User?.Value ?? "person");

    public static Instance? Claim()
    {
        var mutex = new Mutex(true, "Local\\" + Name, out var created);
        if (created) return new Instance(mutex);
        mutex.Dispose();
        return null;
    }

    public static string? LinkIn(string[] args) =>
        args.Skip(1).FirstOrDefault(a => a.StartsWith("openmeet:", StringComparison.OrdinalIgnoreCase));

    /// Hands the link, or nothing to bring the window forward, to the Meet that runs already.
    public static void Hand(string? link)
    {
        try
        {
            // The running Meet may come to the front for the person who just asked for it.
            AllowSetForegroundWindow(-1);
            using var pipe = new NamedPipeClientStream(".", Name, PipeDirection.Out, PipeOptions.CurrentUserOnly);
            pipe.Connect(3000);
            using var writer = new StreamWriter(pipe);
            writer.Write(link ?? "");
        }
        catch (Exception e) when (e is IOException or TimeoutException or UnauthorizedAccessException)
        {
        }
    }

    /// Hears the Meets started later, each with its link or nothing, until the program quits.
    public void Listen(Action<string> arrived)
    {
        GC.KeepAlive(mutex);
        _ = Task.Run(async () =>
        {
            while (true)
            {
                try
                {
                    await using var pipe = new NamedPipeServerStream(Name, PipeDirection.In, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
                    await pipe.WaitForConnectionAsync();
                    using var reader = new StreamReader(pipe);
                    var buffer = new char[Longest];
                    var read = await reader.ReadBlockAsync(buffer, 0, Longest);
                    arrived(new string(buffer, 0, read).Trim());
                }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException)
                {
                    await Task.Delay(1000);
                }
            }
        });
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool AllowSetForegroundWindow(int processId);
}

/// What made the program stop, in the program's folder as crash.log: the exception and where it
/// was thrown, never a meeting's content.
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
