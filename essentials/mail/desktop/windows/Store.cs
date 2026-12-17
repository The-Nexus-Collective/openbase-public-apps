using uniffi.openmail_engine;

namespace MailApp;

/// Where the program keeps the engine's store, the files it attaches and the few choices of its
/// window (the folded workspaces, the workspace shown alone): %LOCALAPPDATA%\OpenBase.one\Mail.
internal static class Store
{
    public static string Folder(bool demo)
    {
        var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OpenBase.one", demo ? "Mail-Demo" : "Mail");
        Directory.CreateDirectory(dir);
        return dir;
    }

    private static string File(string name) => Path.Combine(Folder(false), name + ".txt");

    public static string? Get(string name)
    {
        try
        {
            var path = File(name);
            return System.IO.File.Exists(path) ? System.IO.File.ReadAllText(path).Trim() : null;
        }
        catch (IOException)
        {
            return null;
        }
    }

    public static void Set(string name, string? value)
    {
        try
        {
            if (value == null) System.IO.File.Delete(File(name));
            else System.IO.File.WriteAllText(File(name), value);
        }
        catch (IOException)
        {
        }
    }

    /// Copies a file the person picked into a folder of its own; the engine moves it into its
    /// outbox from there.
    public static NewFile? Adopt(string source, bool demo)
    {
        try
        {
            var dir = Path.Combine(Folder(demo), "incoming", Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(dir);
            var cleaned = Path.GetFileName(source).Trim();
            var name = cleaned.Length > 0 ? cleaned : L("File");
            var target = Path.Combine(dir, name);
            System.IO.File.Copy(source, target);
            return new NewFile(target, name);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
        {
            return null;
        }
    }
}
