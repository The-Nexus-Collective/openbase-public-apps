namespace CalendarApp;

/// Where the program keeps the engine's store and the few choices of its window (the view, the
/// workspace shown alone): %LOCALAPPDATA%\OpenBase.one\Calendar.
internal static class Store
{
    public static string Folder(bool demo)
    {
        var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OpenBase.one", demo ? "Calendar-Demo" : "Calendar");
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
}
