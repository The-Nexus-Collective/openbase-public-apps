using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using Microsoft.ML.OnnxRuntime;
using Microsoft.ML.OnnxRuntime.Tensors;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using uniffi.openteams_engine;
using Windows.Devices.Enumeration;
using Windows.Graphics.Imaging;
using Windows.Media.Capture;
using Windows.Media.Capture.Frames;
using Windows.Media.MediaProperties;
using Windows.Media.SpeechRecognition;

namespace OpenTeams;

/// A picture of a video: BGRA rows, upright.
internal sealed record Picture(byte[] Bgra, int Width, int Height, ulong Serial);

/// The computer's camera for meetings: frames in BGRA, the background blurred on request, handed
/// to the engine and kept for the own tile.
internal sealed class Camera
{
    private readonly object gate = new();
    private MediaCapture? capture;
    private MediaFrameReader? reader;
    private Picture? latest;
    private ulong serial;
    private Segmenter? segmenter;
    private bool blur;
    private Action<uint, uint, uint, byte[]>? push;
    private int processing;

    public bool Running { get; private set; }

    public bool Blur
    {
        get { lock (gate) return blur; }
        set { lock (gate) blur = value; }
    }

    /// Where the frames go besides the own tile: the engine while the camera is published.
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
        catch (Exception)
        {
            return [];
        }
    }

    /// Starts the camera (the given one, else the system's choice); false without permission or camera.
    public async Task<bool> Start(string? device)
    {
        await Stop();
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

    public async Task Stop()
    {
        Running = false;
        var (reader, capture) = (this.reader, this.capture);
        this.reader = null;
        this.capture = null;
        if (reader != null)
        {
            reader.FrameArrived -= Arrived;
            try { await reader.StopAsync(); } catch (COMException) { }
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
            var bitmap = frame?.VideoMediaFrame?.SoftwareBitmap;
            if (bitmap == null) return;
            using var bgra = bitmap.BitmapPixelFormat == BitmapPixelFormat.Bgra8 ? null : SoftwareBitmap.Convert(bitmap, BitmapPixelFormat.Bgra8);
            var source = bgra ?? bitmap;
            int width = source.PixelWidth, height = source.PixelHeight;
            var pixels = new byte[width * height * 4];
            source.CopyToBuffer(pixels.AsBuffer());
            if (Blur)
            {
                segmenter ??= Segmenter.Load();
                segmenter?.Blur(pixels, width, height);
            }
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

/// Blurs what is behind the person: MediaPipe's selfie segmentation (Apache-2.0) finds the
/// person, a blurred copy of the frame shows through everywhere else.
internal sealed class Segmenter
{
    private const int ModelWidth = 256, ModelHeight = 144;
    private readonly InferenceSession session;
    private readonly string input;
    private float[] mask = new float[ModelWidth * ModelHeight];
    private byte[] small = [];
    private byte[] blurred = [];

    private Segmenter(InferenceSession session)
    {
        this.session = session;
        input = session.InputMetadata.Keys.First();
    }

    public static Segmenter? Load()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "selfie-segmentation.onnx");
        if (!File.Exists(path)) return null;
        try
        {
            using var options = new SessionOptions { GraphOptimizationLevel = GraphOptimizationLevel.ORT_ENABLE_ALL, IntraOpNumThreads = 2 };
            return new Segmenter(new InferenceSession(path, options));
        }
        catch (OnnxRuntimeException)
        {
            return null;
        }
    }

    public void Blur(byte[] frame, int width, int height)
    {
        var tensor = new DenseTensor<float>(new[] { 1, 3, ModelHeight, ModelWidth });
        for (var y = 0; y < ModelHeight; y++)
        {
            var sy = Math.Min(height - 1, y * height / ModelHeight);
            for (var x = 0; x < ModelWidth; x++)
            {
                var i = (sy * width + Math.Min(width - 1, x * width / ModelWidth)) * 4;
                tensor[0, 0, y, x] = frame[i + 2] / 255f;
                tensor[0, 1, y, x] = frame[i + 1] / 255f;
                tensor[0, 2, y, x] = frame[i] / 255f;
            }
        }
        using (var results = session.Run(new[] { NamedOnnxValue.CreateFromTensor(input, tensor) }))
        {
            var alphas = results.First().AsEnumerable<float>().ToArray();
            if (alphas.Length == mask.Length) mask = alphas;
        }
        Background(frame, width, height);
        var m = mask;
        var bg = blurred;
        int sw = width / 4, sh = height / 4;
        Parallel.For(0, height, y =>
        {
            var my = Math.Min(ModelHeight - 1, y * ModelHeight / height);
            var by = Math.Min(sh - 1, y / 4);
            for (var x = 0; x < width; x++)
            {
                var a = m[my * ModelWidth + Math.Min(ModelWidth - 1, x * ModelWidth / width)];
                if (a > 0.98f) continue;
                var i = (y * width + x) * 4;
                var b = (by * sw + Math.Min(sw - 1, x / 4)) * 4;
                frame[i] = (byte)(frame[i] * a + bg[b] * (1 - a));
                frame[i + 1] = (byte)(frame[i + 1] * a + bg[b + 1] * (1 - a));
                frame[i + 2] = (byte)(frame[i + 2] * a + bg[b + 2] * (1 - a));
            }
        });
    }

    /// The frame at a quarter of its size, blurred with three box passes each way.
    private void Background(byte[] frame, int width, int height)
    {
        int sw = width / 4, sh = height / 4;
        if (small.Length != sw * sh * 4)
        {
            small = new byte[sw * sh * 4];
            blurred = new byte[sw * sh * 4];
        }
        for (var y = 0; y < sh; y++)
            for (var x = 0; x < sw; x++)
            {
                var i = ((y * 4) * width + x * 4) * 4;
                var o = (y * sw + x) * 4;
                small[o] = frame[i];
                small[o + 1] = frame[i + 1];
                small[o + 2] = frame[i + 2];
            }
        for (var pass = 0; pass < 3; pass++)
        {
            Box(small, blurred, sw, sh, 6, true);
            Box(blurred, small, sw, sh, 6, false);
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

/// The person's speech as text for the meeting's captions, recognised by Windows. Each speaker's
/// own program turns their speech into lines; the engine sends them to whoever wants captions.
internal sealed class Captions(Engine engine)
{
    private SpeechRecognizer? recognizer;
    private bool wanted;

    /// Listens while `on`; `refused` gets why Windows does not allow it.
    public async void Listen(bool on, Action<string> refused)
    {
        if (on == wanted) return;
        wanted = on;
        if (!on)
        {
            await Stop();
            return;
        }
        try
        {
            var r = new SpeechRecognizer(SpeechRecognizer.SystemSpeechLanguage);
            r.Constraints.Add(new SpeechRecognitionTopicConstraint(SpeechRecognitionScenario.Dictation, "dictation"));
            var compiled = await r.CompileConstraintsAsync();
            if (compiled.Status != SpeechRecognitionResultStatus.Success || !wanted)
            {
                r.Dispose();
                if (wanted) refused(L("Speech recognition is not available on this computer right now."));
                wanted = false;
                return;
            }
            r.HypothesisGenerated += (_, e) =>
            {
                if (e.Hypothesis.Text is { Length: > 0 } text) engine.MeetingCaption(text, false);
            };
            r.ContinuousRecognitionSession.ResultGenerated += (_, e) =>
            {
                if (e.Result.Status == SpeechRecognitionResultStatus.Success && e.Result.Text is { Length: > 0 } text) engine.MeetingCaption(text, true);
            };
            r.ContinuousRecognitionSession.Completed += async (_, _) =>
            {
                if (!wanted || recognizer != r) return;
                try { await r.ContinuousRecognitionSession.StartAsync(); } catch (Exception) { }
            };
            recognizer = r;
            await r.ContinuousRecognitionSession.StartAsync();
        }
        catch (Exception e) when ((uint)e.HResult == 0x80045509)
        {
            wanted = false;
            refused(L("Captions need online speech recognition – turn it on in Windows Settings under Privacy & security > Speech."));
        }
        catch (Exception)
        {
            wanted = false;
            refused(L("Speech recognition is not available on this computer right now."));
        }
    }

    private async Task Stop()
    {
        var r = recognizer;
        recognizer = null;
        if (r == null) return;
        try { await r.ContinuousRecognitionSession.StopAsync(); } catch (Exception) { }
        r.Dispose();
    }
}

/// Where a tile's picture comes from: a video of the meeting by its key, or the own camera.
internal abstract record VideoSource
{
    public sealed record Remote(string Key) : VideoSource;
    public sealed record Own : VideoSource;
}

/// A video of the meeting. It asks for frames only while shown and at the size it shows them, so
/// the engine receives each video in the quality it is seen in.
internal sealed class VideoSurface : Grid
{
    private readonly Engine engine;
    private readonly Camera camera;
    private readonly Image image = new() { Stretch = Stretch.UniformToFill, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
    private WriteableBitmap? bitmap;
    private VideoSource? source;
    private ulong serial;
    private bool busy;
    private bool hooked;
    private DateTime last;

    public VideoSurface(Engine engine, Camera camera)
    {
        this.engine = engine;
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
            }
            if (IsLoaded) Hook();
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
        if (busy || source is not { } wanted || ActualWidth < 2 || (DateTime.UtcNow - last).TotalMilliseconds < 30) return;
        busy = true;
        last = DateTime.UtcNow;
        var scale = XamlRoot?.RasterizationScale ?? 1;
        uint width = (uint)Math.Max(16, ActualWidth * scale), height = (uint)Math.Max(16, ActualHeight * scale);
        var after = serial;
        var queue = DispatcherQueue;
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
