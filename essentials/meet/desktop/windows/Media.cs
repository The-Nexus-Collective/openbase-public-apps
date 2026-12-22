using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using uniffi.openmeet_engine;
using Windows.Devices.Enumeration;
using Windows.Graphics.Imaging;
using Windows.Media.Capture;
using Windows.Media.Capture.Frames;
using Windows.Media.MediaProperties;
using VideoFrame = uniffi.openmeet_engine.VideoFrame;

namespace MeetApp;

/// The sound every Openbase.one call client plays when someone else raises a hand.
internal static class HandSound
{
    private static Windows.Media.Playback.MediaPlayer? player;

    public static void Play()
    {
        try
        {
            player ??= new Windows.Media.Playback.MediaPlayer
            {
                Source = Windows.Media.Core.MediaSource.CreateFromUri(new Uri(Path.Combine(AppContext.BaseDirectory, "hand-raised.wav"))),
            };
            player.PlaybackSession.Position = TimeSpan.Zero;
            player.Play();
        }
        catch (Exception)
        {
            // A sound that cannot play must never disturb the call.
        }
    }
}

/// A picture of a video: BGRA rows, upright.
internal sealed record Picture(byte[] Bgra, int Width, int Height, ulong Serial);

/// The computer's camera for calls: frames in BGRA, at most fifteen a second, handed to the
/// engine while the camera is on in a call and kept for the person's own tile and the preview.
internal sealed class Camera
{
    private readonly object gate = new();
    private BackdropFilter? filter;
    private MediaCapture? capture;
    private MediaFrameReader? reader;
    private Picture? latest;
    private ulong serial;
    private Action<uint, uint, uint, byte[]>? push;
    private int processing;
    private DateTime last;
    /// Starts and stops run one after the other in the order they were asked for, so a stop
    /// asked while a start is still opening the camera closes what that start opened.
    private Task queue = Task.CompletedTask;

    public bool Running { get; private set; }

    /// Where the frames go besides the own tile: the engine while the person is in the call.
    public Action<uint, uint, uint, byte[]>? Push
    {
        get { lock (gate) return push; }
        set { lock (gate) push = value; }
    }

    public static async Task<(string Id, string Name)[]> Devices()
    {
        try
        {
            var found = await DeviceInformation.FindAllAsync(DeviceClass.VideoCapture);
            return found.Where(d => d.IsEnabled).Select(d => (d.Id, d.Name)).ToArray();
        }
        catch (Exception e) when (e is COMException or UnauthorizedAccessException)
        {
            return [];
        }
    }

    /// Starts the camera (the given one while it is there, else the system's choice); false
    /// without permission or camera.
    public Task<bool> Start(string? device) => InTurn(() => Open(device));

    public Task Stop() => InTurn(async () =>
    {
        await Close();
        return true;
    });

    private Task<T> InTurn<T>(Func<Task<T>> step)
    {
        var next = After(queue, step);
        queue = next;
        return next;

        static async Task<T> After(Task before, Func<Task<T>> step)
        {
            try
            {
                await before;
            }
            catch (Exception)
            {
                // A step that failed leaves the camera as it found it; the next one goes on.
            }
            return await step();
        }
    }

    private async Task<bool> Open(string? device)
    {
        await Close();
        if (device != null && !(await Devices()).Any(d => d.Id == device)) device = null;
        var capture = new MediaCapture();
        try
        {
            await capture.InitializeAsync(new MediaCaptureInitializationSettings
            {
                VideoDeviceId = device ?? "",
                StreamingCaptureMode = StreamingCaptureMode.Video,
                MemoryPreference = MediaCaptureMemoryPreference.Cpu,
                SharingMode = MediaCaptureSharingMode.SharedReadOnly,
            });
            var source = capture.FrameSources.Values.FirstOrDefault(s => s.Info.SourceKind == MediaFrameSourceKind.Color && s.Info.MediaStreamType == MediaStreamType.VideoRecord)
                ?? capture.FrameSources.Values.FirstOrDefault(s => s.Info.SourceKind == MediaFrameSourceKind.Color);
            if (source == null)
            {
                capture.Dispose();
                return false;
            }
            var reader = await capture.CreateFrameReaderAsync(source, MediaEncodingSubtypes.Bgra8);
            reader.AcquisitionMode = MediaFrameReaderAcquisitionMode.Realtime;
            reader.FrameArrived += Arrived;
            if (await reader.StartAsync() != MediaFrameReaderStartStatus.Success)
            {
                reader.FrameArrived -= Arrived;
                reader.Dispose();
                capture.Dispose();
                return false;
            }
            this.capture = capture;
            this.reader = reader;
            Running = true;
            return true;
        }
        catch (Exception e) when (e is UnauthorizedAccessException or COMException or InvalidOperationException)
        {
            capture.Dispose();
            return false;
        }
    }

    private async Task Close()
    {
        Running = false;
        var (reader, capture) = (this.reader, this.capture);
        this.reader = null;
        this.capture = null;
        if (reader != null)
        {
            reader.FrameArrived -= Arrived;
            try
            {
                await reader.StopAsync();
            }
            catch (COMException)
            {
            }
            reader.Dispose();
        }
        capture?.Dispose();
        lock (gate)
        {
            latest = null;
            serial++;
        }
    }

    /// The newest frame for the own tile, when there is one newer than `after`.
    public Picture? Frame(ulong after)
    {
        lock (gate) return latest is { } p && p.Serial > after ? p : null;
    }

    private void Arrived(MediaFrameReader sender, MediaFrameArrivedEventArgs args)
    {
        if (Interlocked.Exchange(ref processing, 1) == 1) return;
        try
        {
            using var frame = sender.TryAcquireLatestFrame();
            if ((DateTime.UtcNow - last).TotalMilliseconds < 66) return;
            var bitmap = frame?.VideoMediaFrame?.SoftwareBitmap;
            if (bitmap == null) return;
            last = DateTime.UtcNow;
            using var bgra = bitmap.BitmapPixelFormat == BitmapPixelFormat.Bgra8 ? null : SoftwareBitmap.Convert(bitmap, BitmapPixelFormat.Bgra8);
            var source = bgra ?? bitmap;
            int width = source.PixelWidth, height = source.PixelHeight;
            var pixels = new byte[width * height * 4];
            source.CopyToBuffer(pixels.AsBuffer());
            if (Backdrop.Current is { } look) (filter ??= new BackdropFilter()).Apply(look, pixels, width, height);
            Push?.Invoke((uint)width, (uint)height, (uint)width * 4, pixels);
            lock (gate)
            {
                serial++;
                latest = new Picture(pixels, width, height, serial);
            }
        }
        catch (Exception e) when (e is COMException or ObjectDisposedException)
        {
        }
        finally
        {
            Volatile.Write(ref processing, 0);
        }
    }
}

/// Where a tile's picture comes from: a video of the call by its key, or the own camera.
internal abstract record VideoSource
{
    public sealed record Remote(string Key) : VideoSource;
    public sealed record Own : VideoSource;
}

/// A video of the call. It asks for frames only while shown and at the size it shows them, so
/// the engine receives each video in the quality it is seen in.
internal sealed partial class VideoSurface : Grid
{
    private readonly Model model;
    private readonly Camera camera;
    private readonly Image image = new() { Stretch = Stretch.UniformToFill, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
    private WriteableBitmap? bitmap;
    private VideoSource? source;
    private ulong serial;
    private bool busy;
    private bool hooked;
    private DateTime last;

    public VideoSurface(Model model, Camera camera)
    {
        this.model = model;
        this.camera = camera;
        image.RenderTransformOrigin = new Windows.Foundation.Point(0.5, 0.5);
        Children.Add(image);
        Loaded += (_, _) => Hook();
        Unloaded += (_, _) => Unhook();
    }

    public VideoSource? Source
    {
        get => source;
        set
        {
            if (source == value) return;
            source = value;
            serial = 0;
            if (value == null)
            {
                image.Source = null;
                bitmap = null;
                Unhook();
            }
            else if (IsLoaded)
            {
                Hook();
            }
        }
    }

    public bool Fit
    {
        set => image.Stretch = value ? Stretch.Uniform : Stretch.UniformToFill;
    }

    public bool Mirrored
    {
        set => image.RenderTransform = value ? new ScaleTransform { ScaleX = -1 } : null;
    }

    private void Hook()
    {
        if (hooked || source == null) return;
        hooked = true;
        CompositionTarget.Rendering += Render;
    }

    private void Unhook()
    {
        if (!hooked) return;
        hooked = false;
        CompositionTarget.Rendering -= Render;
    }

    private void Render(object? sender, object e)
    {
        if (busy || model.Closed || source is not { } wanted || ActualWidth < 2 || (DateTime.UtcNow - last).TotalMilliseconds < 30) return;
        busy = true;
        last = DateTime.UtcNow;
        var scale = XamlRoot?.RasterizationScale ?? 1;
        uint width = (uint)Math.Max(16, ActualWidth * scale), height = (uint)Math.Max(16, ActualHeight * scale);
        var after = serial;
        var queue = DispatcherQueue;
        var engine = model.Engine;
        _ = Task.Run(() =>
        {
            Picture? next = null;
            try
            {
                next = wanted switch
                {
                    VideoSource.Remote r => engine.MeetingFrame(r.Key, width, height, after) is { } f ? Upright(f) : null,
                    _ => camera.Frame(after),
                };
            }
            catch (Exception)
            {
                // The engine closed with the program; the picture stays as it was.
            }
            queue.TryEnqueue(() =>
            {
                busy = false;
                if (next != null && source == wanted) Show(next);
            });
        });
    }

    private void Show(Picture p)
    {
        serial = p.Serial;
        if (bitmap == null || bitmap.PixelWidth != p.Width || bitmap.PixelHeight != p.Height)
        {
            bitmap = new WriteableBitmap(p.Width, p.Height);
            image.Source = bitmap;
        }
        using (var stream = bitmap.PixelBuffer.AsStream()) stream.Write(p.Bgra, 0, Math.Min(p.Bgra.Length, (int)stream.Length));
        bitmap.Invalidate();
    }

    /// A frame of the engine, turned upright.
    private static Picture Upright(VideoFrame f)
    {
        int w = (int)f.Width, h = (int)f.Height;
        if (f.Rotation % 360 == 0) return new Picture(f.Bgra, w, h, f.Serial);
        var turned = new byte[f.Bgra.Length];
        var quarter = f.Rotation % 360 / 90;
        var (tw, th) = quarter == 2 ? (w, h) : (h, w);
        for (var y = 0; y < h; y++)
            for (var x = 0; x < w; x++)
            {
                var (nx, ny) = quarter switch
                {
                    1 => (h - 1 - y, x),
                    2 => (w - 1 - x, h - 1 - y),
                    _ => (y, w - 1 - x),
                };
                Buffer.BlockCopy(f.Bgra, (y * w + x) * 4, turned, (ny * tw + nx) * 4, 4);
            }
        return new Picture(turned, tw, th, f.Serial);
    }
}
