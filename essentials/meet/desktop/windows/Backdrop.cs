using Microsoft.ML.OnnxRuntime;
using Microsoft.ML.OnnxRuntime.Tensors;
using System.Runtime.InteropServices.WindowsRuntime;
using Windows.Graphics.Imaging;
using Windows.Storage;
using Windows.Storage.Pickers;

namespace MeetApp;

/// What shows behind the person instead of their room: nothing, a blur or a picture, the choices
/// of the web app and the Mac. The computer tells person and room apart itself, so nothing leaves it.
internal static class Backdrop
{
    public const string Slight = "blur-light";
    public const string Strong = "blur-strong";
    public const string Own = "own";
    private const int Width = 1280, Height = 720;

    /// What the camera's thread puts behind the person: a blur of so many pixels at a quarter of
    /// the frame's size, or a picture.
    public sealed record Look(int Blur, byte[]? Picture, int Width, int Height);

    public static (string Id, string Name)[] Pictures =>
        [("dawn", L("Dawn")), ("sea", L("Sea")), ("forest", L("Forest")), ("slate", L("Slate")), ("night", L("Night"))];

    private static volatile Look? current;
    private static string? choice;

    /// Read by the camera for every frame; none leaves the frame as it is.
    public static Look? Current => current;

    /// Empty is no effect. The person's own picture lasts until the program quits.
    public static string Choice => choice ??= Use(Store.Get("backdrop") ?? "");

    public static void Choose(string id)
    {
        choice = Use(id);
        Store.Set("backdrop", choice.Length == 0 ? null : choice);
    }

    private static string Use(string id)
    {
        current = id switch
        {
            Slight => new Look(2, null, 0, 0),
            Strong => new Look(5, null, 0, 0),
            "dawn" => Draw(0xFDE2C4, 0xF6B8A8, 0xC9A7D8),
            "sea" => Draw(0xCFE9F1, 0x7FB8D6, 0x3F6F9A),
            "forest" => Draw(0xDFE9D2, 0x8FB38A, 0x3F6B4F),
            "slate" => Draw(0xE7E9EE, 0x9AA3B2, 0x4B5563),
            "night" => Draw(0x3B3F6B, 0x1F2340, 0x0C0E1D),
            _ => null,
        };
        return current == null ? "" : id;
    }

    /// Lets the person pick a picture of their own and puts it behind them; cancelling leaves the
    /// choice as it was.
    public static async Task<bool> Pick(nint window)
    {
        var picker = new FileOpenPicker { ViewMode = PickerViewMode.Thumbnail, SuggestedStartLocation = PickerLocationId.PicturesLibrary };
        foreach (var type in new[] { ".jpg", ".jpeg", ".png", ".bmp", ".heic", ".webp" }) picker.FileTypeFilter.Add(type);
        WinRT.Interop.InitializeWithWindow.Initialize(picker, window);
        try
        {
            if (await picker.PickSingleFileAsync() is not StorageFile file) return false;
            using var stream = await file.OpenReadAsync();
            var decoder = await BitmapDecoder.CreateAsync(stream);
            var scale = Math.Min(1.0, Math.Max((double)Width / decoder.PixelWidth, (double)Height / decoder.PixelHeight));
            var transform = new BitmapTransform
            {
                ScaledWidth = (uint)Math.Max(1, decoder.PixelWidth * scale),
                ScaledHeight = (uint)Math.Max(1, decoder.PixelHeight * scale),
                InterpolationMode = BitmapInterpolationMode.Fant,
            };
            using var bitmap = await decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Ignore, transform, ExifOrientationMode.RespectExifOrientation, ColorManagementMode.ColorManageToSRgb);
            var pixels = new byte[bitmap.PixelWidth * bitmap.PixelHeight * 4];
            bitmap.CopyToBuffer(pixels.AsBuffer());
            current = new Look(0, pixels, bitmap.PixelWidth, bitmap.PixelHeight);
            choice = Own;
            Store.Set("backdrop", null);
            return true;
        }
        catch (Exception)
        {
            // A picture Windows cannot read stays out; the background does not change.
            return false;
        }
    }

    /// The web app's calm pictures: three colours across, with light falling in at the top right.
    private static Look Draw(int from, int middle, int to)
    {
        var pixels = new byte[Width * Height * 4];
        Parallel.For(0, Height, y =>
        {
            for (var x = 0; x < Width; x++)
            {
                var across = (double)(x * Width + y * Height) / (Width * Width + Height * Height);
                var (a, b, t) = across < 0.55 ? (from, middle, across / 0.55) : (middle, to, (across - 0.55) / 0.45);
                var away = Math.Sqrt((x - 980) * (x - 980) + (y - 160) * (y - 160));
                var light = 0.35 * (1 - Math.Clamp((away - 20) / 600, 0, 1));
                var i = (y * Width + x) * 4;
                for (var c = 0; c < 3; c++)
                {
                    var tone = (a >> (8 * c) & 0xFF) * (1 - t) + (b >> (8 * c) & 0xFF) * t;
                    pixels[i + c] = (byte)(tone + (255 - tone) * light);
                }
                pixels[i + 3] = 255;
            }
        });
        return new Look(0, pixels, Width, Height);
    }
}

/// Puts the chosen look behind the person in a camera's frames, as Teams does: MediaPipe's selfie
/// segmentation tells the person from the room. Used on the camera's thread only.
internal sealed class BackdropFilter
{
    private const int ModelWidth = 256, ModelHeight = 144;
    private readonly InferenceSession? session;
    private readonly string input = "";
    private byte[] small = [];
    private byte[] blurred = [];
    private byte[] behind = [];
    private (Backdrop.Look? Look, int Width, int Height) fitted;

    public BackdropFilter()
    {
        try
        {
            using var options = new SessionOptions { GraphOptimizationLevel = GraphOptimizationLevel.ORT_ENABLE_ALL, IntraOpNumThreads = 2 };
            session = new InferenceSession(Path.Combine(AppContext.BaseDirectory, "selfie-segmentation.onnx"), options);
            input = session.InputMetadata.Keys.First();
        }
        catch (Exception e) when (e is OnnxRuntimeException or DllNotFoundException or TypeInitializationException)
        {
            // Without the model the whole frame is covered, see Apply.
        }
    }

    /// The look behind the person in the frame. While the person cannot be told from the room,
    /// the whole frame is covered: the room never shows by accident.
    public void Apply(Backdrop.Look look, byte[] frame, int width, int height)
    {
        var mask = Person(frame, width, height);
        var quarter = look.Picture == null;
        if (quarter) Blur(frame, width, height, look.Blur);
        else Fit(look, width, height);
        var back = quarter ? blurred : behind;
        int bw = quarter ? width / 4 : width, bh = quarter ? height / 4 : height;
        Parallel.For(0, height, y =>
        {
            var my = Math.Min(ModelHeight - 1, y * ModelHeight / height);
            var by = quarter ? Math.Min(bh - 1, y / 4) : y;
            for (var x = 0; x < width; x++)
            {
                var a = mask == null ? 0 : Math.Clamp(mask[my * ModelWidth + Math.Min(ModelWidth - 1, x * ModelWidth / width)], 0f, 1f);
                if (a > 0.98f) continue;
                var i = (y * width + x) * 4;
                var b = (by * bw + (quarter ? Math.Min(bw - 1, x / 4) : x)) * 4;
                for (var c = 0; c < 3; c++) frame[i + c] = (byte)(frame[i + c] * a + back[b + c] * (1 - a));
            }
        });
    }

    /// How much of each point is the person, 0 to 1, in the model's size; none when it failed.
    private float[]? Person(byte[] frame, int width, int height)
    {
        if (session == null) return null;
        var tensor = new DenseTensor<float>(new[] { 1, 3, ModelHeight, ModelWidth });
        for (var y = 0; y < ModelHeight; y++)
        {
            var sy = Math.Min(height - 1, y * height / ModelHeight);
            for (var x = 0; x < ModelWidth; x++)
            {
                var i = (sy * width + Math.Min(width - 1, x * width / ModelWidth)) * 4;
                for (var c = 0; c < 3; c++) tensor[0, c, y, x] = frame[i + 2 - c] / 255f;
            }
        }
        try
        {
            using var results = session.Run(new[] { NamedOnnxValue.CreateFromTensor(input, tensor) });
            var mask = results.First().AsEnumerable<float>().ToArray();
            return mask.Length == ModelWidth * ModelHeight ? mask : null;
        }
        catch (OnnxRuntimeException)
        {
            return null;
        }
    }

    /// The picture over the whole frame, cut where it is wider or taller; kept until either changes.
    private void Fit(Backdrop.Look look, int width, int height)
    {
        if (ReferenceEquals(fitted.Look, look) && fitted.Width == width && fitted.Height == height) return;
        var picture = look.Picture!;
        var scale = Math.Max((double)width / look.Width, (double)height / look.Height);
        double left = (look.Width - width / scale) / 2, top = (look.Height - height / scale) / 2;
        var made = new byte[width * height * 4];
        Parallel.For(0, height, y =>
        {
            var py = Math.Clamp((int)(top + y / scale), 0, look.Height - 1);
            for (var x = 0; x < width; x++)
            {
                var px = Math.Clamp((int)(left + x / scale), 0, look.Width - 1);
                Buffer.BlockCopy(picture, (py * look.Width + px) * 4, made, (y * width + x) * 4, 4);
            }
        });
        behind = made;
        fitted = (look, width, height);
    }

    /// The frame at a quarter of its size, blurred with three box passes each way.
    private void Blur(byte[] frame, int width, int height, int radius)
    {
        int sw = width / 4, sh = height / 4;
        if (small.Length != sw * sh * 4)
        {
            small = new byte[sw * sh * 4];
            blurred = new byte[sw * sh * 4];
        }
        for (var y = 0; y < sh; y++)
            for (var x = 0; x < sw; x++)
                Buffer.BlockCopy(frame, (y * 4 * width + x * 4) * 4, small, (y * sw + x) * 4, 4);
        for (var pass = 0; pass < 3; pass++)
        {
            Box(small, blurred, sw, sh, radius, true);
            Box(blurred, small, sw, sh, radius, false);
        }
        Array.Copy(small, blurred, small.Length);
    }

    private static void Box(byte[] from, byte[] to, int width, int height, int radius, bool across)
    {
        int lines = across ? height : width, length = across ? width : height;
        Parallel.For(0, lines, line =>
        {
            int Index(int at) => across ? (line * width + at) * 4 : (at * width + line) * 4;
            for (var c = 0; c < 3; c++)
            {
                var sum = 0;
                for (var k = -radius; k <= radius; k++) sum += from[Index(Math.Clamp(k, 0, length - 1)) + c];
                for (var at = 0; at < length; at++)
                {
                    to[Index(at) + c] = (byte)(sum / (radius * 2 + 1));
                    sum += from[Index(Math.Min(length - 1, at + radius + 1)) + c] - from[Index(Math.Max(0, at - radius)) + c];
                }
            }
        });
    }
}
