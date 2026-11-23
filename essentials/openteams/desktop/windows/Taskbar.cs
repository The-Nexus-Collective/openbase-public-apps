using System.Runtime.InteropServices;

namespace OpenTeams;

/// The taskbar while in a meeting: an overlay on the program's button (red while muted) and
/// buttons in its thumbnail to mute, turn the camera off and leave without opening the window.
internal sealed class Taskbar : IDisposable
{
    public const uint Microphone = 1, Camera = 2, Leave = 3;

    private readonly nint hwnd;
    private readonly ITaskbarList3? list;
    private readonly SubclassProc proc;
    private readonly Action<uint> clicked;
    private readonly List<nint> icons = [];
    private bool added;
    private (bool, bool)? shown;

    public Taskbar(nint hwnd, Action<uint> clicked)
    {
        this.hwnd = hwnd;
        this.clicked = clicked;
        proc = Subclass;
        try
        {
            list = (ITaskbarList3)new TaskbarList();
            list.HrInit();
        }
        catch (COMException)
        {
            list = null;
        }
        SetWindowSubclass(hwnd, proc, 1, 0);
    }

    /// Shows the state: microphone and camera on or off; `null` takes the overlay away.
    public void Show((bool Microphone, bool Camera)? state)
    {
        if (list == null || shown == state) return;
        shown = state;
        try
        {
            if (state is null)
            {
                list.SetOverlayIcon(hwnd, 0, "");
                return;
            }
            var (mic, cam) = state.Value;
            list.SetOverlayIcon(hwnd, Icon(mic ? "\uE714" : "\uE720", mic ? 0xFF2E9E44u : 0xFFD13438u, !mic), mic ? L("In a meeting") : L("In a meeting, muted"));
            var buttons = new[]
            {
                Button(Microphone, Icon("\uE720", 0, !mic), mic ? L("Mute") : L("Turn on microphone")),
                Button(Camera, Icon("\uE714", 0, !cam), cam ? L("Turn off camera") : L("Turn on camera")),
                Button(Leave, Icon("\uE778", 0xFFD13438u, false), L("Leave meeting")),
            };
            if (added) list.ThumbBarUpdateButtons(hwnd, (uint)buttons.Length, buttons);
            else list.ThumbBarAddButtons(hwnd, (uint)buttons.Length, buttons);
            added = true;
        }
        catch (COMException)
        {
        }
    }

    public void Dispose()
    {
        RemoveWindowSubclass(hwnd, proc, 1);
        foreach (var icon in icons) DestroyIcon(icon);
        icons.Clear();
    }

    private nint Subclass(nint window, uint message, nint w, nint l, nuint id, nuint data)
    {
        const uint command = 0x0111, thumbClicked = 0x1800;
        if (message == command && ((ulong)w >> 16 & 0xFFFF) == thumbClicked) clicked((uint)((ulong)w & 0xFFFF));
        return DefSubclassProc(window, message, w, l);
    }

    private static ThumbButton Button(uint id, nint icon, string tip) => new()
    {
        Mask = 0x2 | 0x4 | 0x8,
        Id = id,
        Icon = icon,
        Tip = tip,
        Flags = 0,
    };

    /// A Segoe Fluent glyph in white on a round background (none when `background` is 0),
    /// crossed out when `crossed`.
    private nint Icon(string glyph, uint background, bool crossed)
    {
        const int size = 32;
        var pixels = new uint[size * size];
        if (background != 0)
        {
            var r = size / 2.0;
            for (var y = 0; y < size; y++)
                for (var x = 0; x < size; x++)
                {
                    var d = Math.Sqrt((x + 0.5 - r) * (x + 0.5 - r) + (y + 0.5 - r) * (y + 0.5 - r));
                    var cover = Math.Clamp(r - d, 0, 1);
                    pixels[y * size + x] = Premultiply(background, cover);
                }
        }
        var mask = Glyph(glyph, size, background != 0 ? 0.56 : 0.7);
        for (var i = 0; i < pixels.Length; i++)
        {
            var a = mask[i] / 255.0;
            if (crossed)
            {
                int x = i % size, y = i / size;
                var line = Math.Abs(x - y) / Math.Sqrt(2);
                if (x > 4 && x < size - 4) a = Math.Max(a, Math.Clamp(2.2 - line, 0, 1));
            }
            pixels[i] = Over(0xFFFFFFFFu, a, pixels[i]);
        }
        var color = Bitmap(pixels, size);
        var monochrome = CreateBitmap(size, size, 1, 1, 0);
        var info = new IconInfo { Icon = true, Mask = monochrome, Color = color };
        var icon = CreateIconIndirect(ref info);
        DeleteObject(color);
        DeleteObject(monochrome);
        icons.Add(icon);
        if (icons.Count > 24)
        {
            DestroyIcon(icons[0]);
            icons.RemoveAt(0);
        }
        return icon;
    }

    /// The glyph's coverage (0–255) per pixel: drawn white on black by GDI, which keeps no alpha.
    private static byte[] Glyph(string glyph, int size, double scale)
    {
        var dc = CreateCompatibleDC(0);
        var header = new BitmapInfoHeader { Size = 40, Width = size, Height = -size, Planes = 1, BitCount = 32 };
        var dib = CreateDIBSection(dc, ref header, 0, out var bits, 0, 0);
        var old = SelectObject(dc, dib);
        var font = CreateFontW(-(int)(size * scale), 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 4, 0, "Segoe Fluent Icons");
        var oldFont = SelectObject(dc, font);
        SetBkMode(dc, 1);
        SetTextColor(dc, 0x00FFFFFF);
        var rect = new Rect { Right = size, Bottom = size };
        DrawTextW(dc, glyph, glyph.Length, ref rect, 0x1 | 0x4 | 0x20);
        var raw = new int[size * size];
        Marshal.Copy(bits, raw, 0, raw.Length);
        SelectObject(dc, oldFont);
        DeleteObject(font);
        SelectObject(dc, old);
        DeleteObject(dib);
        DeleteDC(dc);
        return raw.Select(p => (byte)((p >> 8) & 0xFF)).ToArray();
    }

    private static nint Bitmap(uint[] pixels, int size)
    {
        var header = new BitmapInfoHeader { Size = 40, Width = size, Height = -size, Planes = 1, BitCount = 32 };
        var dib = CreateDIBSection(0, ref header, 0, out var bits, 0, 0);
        Marshal.Copy(pixels.Select(p => (int)p).ToArray(), 0, bits, pixels.Length);
        return dib;
    }

    private static uint Premultiply(uint argb, double cover)
    {
        var a = ((argb >> 24) & 0xFF) * cover / 255.0;
        uint C(int shift) => (uint)Math.Round(((argb >> shift) & 0xFF) * a);
        return ((uint)Math.Round(a * 255) << 24) | (C(16) << 16) | (C(8) << 8) | C(0);
    }

    /// `argb` with coverage `a` over the premultiplied pixel `under`.
    private static uint Over(uint argb, double a, uint under)
    {
        uint Mix(int shift) => (uint)Math.Round(((argb >> shift) & 0xFF) * a + ((under >> shift) & 0xFF) * (1 - a));
        return (Mix(24) << 24) | (Mix(16) << 16) | (Mix(8) << 8) | Mix(0);
    }

    private delegate nint SubclassProc(nint hwnd, uint message, nint w, nint l, nuint id, nuint data);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct ThumbButton
    {
        public uint Mask;
        public uint Id;
        public uint Bitmap;
        public nint Icon;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Tip;
        public uint Flags;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IconInfo
    {
        [MarshalAs(UnmanagedType.Bool)] public bool Icon;
        public int HotspotX;
        public int HotspotY;
        public nint Mask;
        public nint Color;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct BitmapInfoHeader
    {
        public uint Size;
        public int Width;
        public int Height;
        public ushort Planes;
        public ushort BitCount;
        public uint Compression;
        public uint SizeImage;
        public int XPelsPerMeter;
        public int YPelsPerMeter;
        public uint ClrUsed;
        public uint ClrImportant;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect
    {
        public int Left, Top, Right, Bottom;
    }

    [ComImport, Guid("ea1afb91-9e28-4b86-90e9-9e9f8a5eefaf"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ITaskbarList3
    {
        void HrInit();
        void AddTab(nint hwnd);
        void DeleteTab(nint hwnd);
        void ActivateTab(nint hwnd);
        void SetActiveAlt(nint hwnd);
        void MarkFullscreenWindow(nint hwnd, [MarshalAs(UnmanagedType.Bool)] bool fullscreen);
        void SetProgressValue(nint hwnd, ulong completed, ulong total);
        void SetProgressState(nint hwnd, int flags);
        void RegisterTab(nint tab, nint mdi);
        void UnregisterTab(nint tab);
        void SetTabOrder(nint tab, nint before);
        void SetTabActive(nint tab, nint mdi, uint reserved);
        void ThumbBarAddButtons(nint hwnd, uint count, [MarshalAs(UnmanagedType.LPArray)] ThumbButton[] buttons);
        void ThumbBarUpdateButtons(nint hwnd, uint count, [MarshalAs(UnmanagedType.LPArray)] ThumbButton[] buttons);
        void ThumbBarSetImageList(nint hwnd, nint images);
        void SetOverlayIcon(nint hwnd, nint icon, [MarshalAs(UnmanagedType.LPWStr)] string description);
        void SetThumbnailTooltip(nint hwnd, [MarshalAs(UnmanagedType.LPWStr)] string tip);
        void SetThumbnailClip(nint hwnd, nint clip);
    }

    [ComImport, Guid("56FDF344-FD6D-11d0-958A-006097C9A090"), ClassInterface(ClassInterfaceType.None)]
    private class TaskbarList
    {
    }

    [DllImport("comctl32.dll")]
    private static extern bool SetWindowSubclass(nint hwnd, SubclassProc proc, nuint id, nuint data);

    [DllImport("comctl32.dll")]
    private static extern bool RemoveWindowSubclass(nint hwnd, SubclassProc proc, nuint id);

    [DllImport("comctl32.dll")]
    private static extern nint DefSubclassProc(nint hwnd, uint message, nint w, nint l);

    [DllImport("gdi32.dll")]
    private static extern nint CreateCompatibleDC(nint dc);

    [DllImport("gdi32.dll")]
    private static extern bool DeleteDC(nint dc);

    [DllImport("gdi32.dll")]
    private static extern nint CreateDIBSection(nint dc, ref BitmapInfoHeader header, uint usage, out nint bits, nint section, uint offset);

    [DllImport("gdi32.dll")]
    private static extern nint CreateBitmap(int width, int height, uint planes, uint bitCount, nint bits);

    [DllImport("gdi32.dll")]
    private static extern nint SelectObject(nint dc, nint obj);

    [DllImport("gdi32.dll")]
    private static extern bool DeleteObject(nint obj);

    [DllImport("gdi32.dll", CharSet = CharSet.Unicode)]
    private static extern nint CreateFontW(int height, int width, int escapement, int orientation, int weight, uint italic, uint underline,
        uint strike, uint charset, uint outPrecision, uint clipPrecision, uint quality, uint pitch, string face);

    [DllImport("gdi32.dll")]
    private static extern int SetBkMode(nint dc, int mode);

    [DllImport("gdi32.dll")]
    private static extern uint SetTextColor(nint dc, uint color);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int DrawTextW(nint dc, string text, int count, ref Rect rect, uint format);

    [DllImport("user32.dll")]
    private static extern nint CreateIconIndirect(ref IconInfo info);

    [DllImport("user32.dll")]
    private static extern bool DestroyIcon(nint icon);
}
