namespace MeetApp;

/// Where the program keeps the engine's store and the few choices of its windows (the workspace
/// shown alone, the microphone, speaker and camera of the last call): %LOCALAPPDATA%\OpenBase.one\Meet.
internal static class Store
{
    public static string Folder(bool demo)
    {
        var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OpenBase.one", demo ? "Meet-Demo" : "Meet");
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
