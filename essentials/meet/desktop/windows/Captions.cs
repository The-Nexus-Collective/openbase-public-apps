using System.Globalization;
using uniffi.openmeet_engine;
using Windows.Media.SpeechRecognition;

namespace MeetApp;

/// The person's speech as text for the call's captions, recognised by Windows, as in Teams. Each
/// speaker's own program turns their speech into lines; the engine sends them to whoever wants
/// captions. Used on the window's thread.
internal sealed class Captions(Engine engine)
{
    /// The languages the web app's captions know too; Windows offers those it can recognise.
    private static readonly string[] Spoken = ["de-DE", "en-US", "en-GB", "fr-FR", "es-ES", "it-IT", "nl-NL", "pl-PL", "nb-NO", "pt-PT", "tr-TR"];

    private SpeechRecognizer? recognizer;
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
            var known = SpeechRecognizer.SupportedTopicLanguages.Select(l => l.LanguageTag).ToHashSet(StringComparer.OrdinalIgnoreCase);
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

    /// Listens while `on`, in the chosen language; `refused` gets why Windows does not allow it.
    public async void Listen(bool on, Action<string> refused)
    {
        var speaks = Language;
        if (on == wanted && (!on || speaks == language)) return;
        wanted = on;
        language = speaks;
        var mine = ++turn;
        Stop();
        if (!on) return;
        SpeechRecognizer? r = null;
        try
        {
            r = new SpeechRecognizer(speaks.Length == 0 ? SpeechRecognizer.SystemSpeechLanguage : new Windows.Globalization.Language(speaks));
            r.Constraints.Add(new SpeechRecognitionTopicConstraint(SpeechRecognitionScenario.Dictation, "dictation"));
            var compiled = await r.CompileConstraintsAsync();
            if (mine != turn)
            {
                r.Dispose();
                return;
            }
            if (compiled.Status != SpeechRecognitionResultStatus.Success)
            {
                Refuse(L("Speech recognition is not available on this computer right now."));
                return;
            }
            r.HypothesisGenerated += (_, e) => Say(e.Hypothesis.Text, false);
            r.ContinuousRecognitionSession.ResultGenerated += (_, e) =>
            {
                if (e.Result.Status == SpeechRecognitionResultStatus.Success) Say(e.Result.Text, true);
            };
            r.ContinuousRecognitionSession.Completed += async (_, _) =>
            {
                // Windows ends a session after a silence; the call goes on listening.
                if (mine != turn) return;
                try
                {
                    await r.ContinuousRecognitionSession.StartAsync();
                }
                catch (Exception)
                {
                }
            };
            recognizer = r;
            await r.ContinuousRecognitionSession.StartAsync();
        }
        catch (Exception e)
        {
            if (mine != turn) return;
            const uint speechOff = 0x80045509;
            Refuse((uint)e.HResult == speechOff
                ? L("Captions need online speech recognition – turn it on in Windows Settings under Privacy & security > Speech.")
                : L("Speech recognition is not available on this computer right now."));
        }

        // It stays wanted, so the reason is told once and not on every change of the call.
        void Refuse(string why)
        {
            turn++;
            recognizer = null;
            r?.Dispose();
            refused(why);
        }

        void Say(string text, bool final)
        {
            if (mine != turn || text.Length == 0) return;
            try
            {
                engine.MeetingCaption(text, final);
            }
            catch (ObjectDisposedException)
            {
            }
        }
    }

    private async void Stop()
    {
        var r = recognizer;
        recognizer = null;
        if (r == null) return;
        try
        {
            await r.ContinuousRecognitionSession.StopAsync();
        }
        catch (Exception)
        {
        }
        r.Dispose();
    }
}
