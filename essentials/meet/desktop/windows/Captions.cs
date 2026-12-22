using System.Globalization;
using uniffi.openmeet_engine;
using Microsoft.UI.Dispatching;
using NAudio.CoreAudioApi;
using NAudio.Wave;
using System.IO.Pipelines;
using System.Speech.AudioFormat;
using System.Speech.Recognition;

namespace MeetApp;

/// The person's speech as text for the call's captions, recognised by Windows, as in Teams. Each
/// speaker's own program turns their speech into lines; the engine sends them to whoever wants
/// captions. Used on the window's thread.
internal sealed class Captions(Engine engine)
{
    /// The languages the web app's captions know too; Windows offers those it can recognise.
    private static readonly string[] Spoken = ["de-DE", "en-US", "en-GB", "fr-FR", "es-ES", "it-IT", "nl-NL", "pl-PL", "nb-NO", "pt-PT", "tr-TR"];

    private readonly DispatcherQueue ui = DispatcherQueue.GetForCurrentThread();
    private SpeechRecognitionEngine? recognizer;
    private WasapiCapture? capture;
    private MMDevice? device;
    private Pipe? pipe;
    private string? microphone;
    private bool wanted;
    private string language = "";
    private int turn;

    /// The language the person speaks in calls; empty follows Windows.
    public static string Language
    {
        get => Store.Get("captionsLanguage") ?? "";
        set => Store.Set("captionsLanguage", value.Length == 0 ? null : value);
    }

    public static (string Id, string Name)[] Languages()
    {
        try
        {
            var known = SpeechRecognitionEngine.InstalledRecognizers().Select(r => r.Culture.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
            return Spoken.Where(known.Contains)
                .Select(tag => (tag, CultureInfo.GetCultureInfo(tag).DisplayName))
                .OrderBy(l => l.DisplayName, StringComparer.Create(Culture, true))
                .ToArray();
        }
        catch (Exception)
        {
            // Windows without speech recognition offers no language.
            return [];
        }
    }

    /// WinRT dictation always opens a default input. Feed Windows dictation the samples
    /// from the same endpoint as the call, including after an in-call microphone change.
    public void Listen(bool on, string? input, Action<string> refused)
    {
        var speaks = Language;
        if (on == wanted && (!on || (speaks == language && input == microphone))) return;
        wanted = on;
        language = speaks;
        microphone = input;
        Stop();
        if (!on) return;
        var mine = turn;
        try
        {
            var installed = SpeechRecognitionEngine.InstalledRecognizers();
            var chosen = installed.FirstOrDefault(r => r.Culture.Name.Equals(speaks, StringComparison.OrdinalIgnoreCase));
            if (installed.Count == 0)
            {
                refused(L("Install a speech language in Windows Settings to use captions."));
                return;
            }
            recognizer = chosen == null ? new SpeechRecognitionEngine() : new SpeechRecognitionEngine(chosen);
            recognizer.LoadGrammar(new DictationGrammar());
            recognizer.SpeechHypothesized += (_, e) => Say(e.Result.Text, false);
            recognizer.SpeechRecognized += (_, e) => Say(e.Result.Text, true);
            recognizer.RecognizeCompleted += (_, _) => ui.TryEnqueue(Failed);

            using var devices = new MMDeviceEnumerator();
            if (string.IsNullOrEmpty(input)) throw new InvalidOperationException();
            device = devices.GetDevice(input);
            capture = new WasapiCapture(device) { WaveFormat = new WaveFormat(16000, 16, 1) };
            var audio = pipe = new Pipe();
            var writer = audio.Writer.AsStream();
            capture.DataAvailable += (_, e) =>
            {
                if (mine != Volatile.Read(ref turn)) return;
                writer.Write(e.Buffer, 0, e.BytesRecorded);
            };
            capture.RecordingStopped += (_, _) => ui.TryEnqueue(Failed);
            recognizer.SetInputToAudioStream(audio.Reader.AsStream(), new SpeechAudioFormatInfo(16000, AudioBitsPerSample.Sixteen, AudioChannel.Mono));
            capture.StartRecording();
            recognizer.RecognizeAsync(RecognizeMode.Multiple);
        }
        catch (Exception)
        {
            Failed();
        }

        void Failed()
        {
            if (mine != turn) return;
            Stop();
            refused(L("Speech recognition is not available on this computer right now."));
        }

        void Say(string text, bool final)
        {
            if (text.Length == 0) return;
            ui.TryEnqueue(() =>
            {
                if (mine != turn) return;
                try { engine.MeetingCaption(text, final); }
                catch (ObjectDisposedException) { }
            });
        }
    }

    private void Stop()
    {
        Interlocked.Increment(ref turn);
        // Release a capture callback waiting for a slow reader before joining its thread.
        pipe?.Writer.CancelPendingFlush();
        capture?.Dispose();
        capture = null;
        device?.Dispose();
        device = null;
        pipe?.Writer.Complete();
        recognizer?.Dispose();
        recognizer = null;
        pipe?.Reader.Complete();
        pipe = null;
    }
}
