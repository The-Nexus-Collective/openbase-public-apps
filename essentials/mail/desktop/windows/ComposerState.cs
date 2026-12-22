using uniffi.openmail_engine;

namespace MailApp;

/// What a composer holds and does, as on the Mac: a new mail, an answer or a forward. It goes out
/// from one address of one workspace; an answer starts from the address the mail was sent to.
/// What is written is saved as a draft while writing, and once more when the composer closes.
internal sealed class ComposerState
{
    private readonly Model model;
    private readonly string session = Guid.NewGuid().ToString();
    private string initial;
    private CancellationTokenSource? saving;
    private SenderView? sender;

    public ComposeDraft Draft { get; }
    public string To { get; set; }
    public string Cc { get; set; }
    public string Bcc { get; set; }
    public string Subject { get; set; }
    public string Text { get; set; }
    public List<NewFile> Files { get; }
    public bool ForwardAttachments { get; set; }
    /// Something was written that closing must not lose.
    public bool Touched { get; private set; }
    /// Sent, saved or thrown away: nothing is left to keep.
    public bool Finished { get; private set; }

    public ComposerState(ComposeDraft draft, Model model)
    {
        Draft = draft;
        this.model = model;
        sender = draft.Sender;
        To = string.Join(", ", draft.To);
        Cc = string.Join(", ", draft.Cc);
        Bcc = string.Join(", ", draft.Bcc);
        Subject = draft.Subject;
        Text = draft.Body;
        // A folder the person can only read names no sender: the first one brings its signature.
        if (sender == null && Senders.FirstOrDefault() is SenderView first) Sender = first;
        Files = [.. draft.Attachments];
        ForwardAttachments = draft.ForwardAttachments;
        initial = Fingerprint;
        // A draft opened again or a mail taken back holds writing: closing keeps it.
        Touched = Text.Length > 0 && Text != model.SignatureBlock(sender?.Workspace);
    }

    /// The addresses it can go out from. An answer or a forward stays in the workspace of the mail
    /// it carries: the server reads that mail from the sender's workspace.
    public SenderView[] Senders => Draft.Reply is MessageRef carried
        ? model.Senders.Where(s => s.Workspace == carried.Workspace).ToArray()
        : model.Senders;

    /// The signature follows the sender to another workspace, unless the person changed it; the
    /// first sender puts it below a text not written yet.
    public SenderView? Sender
    {
        get => sender;
        set
        {
            var old = sender;
            sender = value;
            if (old == null)
            {
                if (Text.Trim().Length == 0) Text = model.SignatureBlock(value?.Workspace);
                return;
            }
            if (old == value || old.Workspace == value?.Workspace) return;
            var before = model.SignatureBlock(old.Workspace);
            var after = model.SignatureBlock(value?.Workspace);
            if (before.Length > 0 && Text.EndsWith(before, StringComparison.Ordinal)) Text = Text[..^before.Length] + after;
            else if (before.Length == 0 && Text.Trim().Length == 0) Text = after;
        }
    }

    /// The mailboxes were still loading when the composer opened: it takes the first sender once
    /// there is one. What was written meanwhile is saved now that it has somewhere to go.
    public bool Adopt()
    {
        if (Finished || sender != null || Senders.FirstOrDefault() is not SenderView first) return false;
        Sender = first;
        if (Touched) Changed();
        else initial = Fingerprint;
        return true;
    }

    /// The account signed out: nothing of it is kept or sent.
    public void Abandon()
    {
        saving?.Cancel();
        Finished = true;
    }

    public string Title => Draft.Mode switch
    {
        ComposeMode.New => L("New mail"),
        ComposeMode.Forward => L("Forward"),
        _ => L("Reply"),
    };

    public bool CanSend
    {
        get
        {
            if (sender == null) return false;
            var recipients = Recipients(To).Concat(Recipients(Cc)).Concat(Recipients(Bcc));
            var found = false;
            foreach (var address in recipients)
            {
                if (!System.Net.Mail.MailAddress.TryCreate(address, out _)) return false;
                found = true;
            }
            return found;
        }
    }

    public bool OffersOriginalAttachments => Draft.Mode == ComposeMode.Forward && Draft.HasOriginalAttachments;

    /// The mail answered or forwarded, when it is the one open in the reader.
    public (string Header, string Text)? Quoted
    {
        get
        {
            if (Draft.Mode == ComposeMode.New || model.Message is not MessageView message || message.Reference != Draft.Reply || message.Text.Length == 0) return null;
            var from = string.Join(", ", message.From.Select(p => p.Label()));
            var when = Texts.Local(message.Date).ToString("g", Culture);
            var header = Draft.Mode == ComposeMode.Forward ? L("Forwarded message") : L("On %1$@, %2$@ wrote:", when, from);
            return (header, message.Text.Trim());
        }
    }

    /// Everything a draft keeps, to tell whether it changed.
    private string Fingerprint => string.Join("\u0001", sender?.Address ?? "", To, Cc, Bcc, Subject, Text, string.Join("|", Files.Select(f => f.Path)));

    /// Called after every change: the draft is saved a moment after writing stops.
    public void Changed()
    {
        if (Finished || Fingerprint == initial) return;
        Touched = true;
        saving?.Cancel();
        var mine = saving = new CancellationTokenSource();
        _ = SaveSoon(mine.Token);
    }

    private async Task SaveSoon(CancellationToken token)
    {
        try
        {
            await Task.Delay(2000, token);
        }
        catch (TaskCanceledException)
        {
            return;
        }
        if (token.IsCancellationRequested || Finished || model.Closed || Outgoing() is not OutgoingMail mail) return;
        model.Engine.SaveDraft(session, mail, false);
    }

    /// Closes the composer: what was written stays as a draft, or the draft is thrown away.
    public void Close(bool keeping)
    {
        if (Finished) return;
        saving?.Cancel();
        Finished = true;
        if (model.Closed) return;
        if (!keeping) model.Engine.DiscardDraft(session, Draft.Draft);
        else if (Outgoing() is OutgoingMail mail) model.Engine.SaveDraft(session, mail, true);
    }

    public void Send()
    {
        if (Finished || model.Closed || Outgoing() is not OutgoingMail mail) return;
        saving?.Cancel();
        Finished = true;
        model.Send(session, mail);
    }

    public static string[] Recipients(string value) =>
        value.Split([',', ';']).Select(p => p.Trim()).Where(p => p.Length > 0).ToArray();

    /// The last address being typed into a field.
    private static string Last(string value) => value.Split(',', ';')[^1].Trim();

    /// Asks for addresses that start like the last one typed into a field.
    public void Suggest(string value)
    {
        if (sender == null || model.Closed) return;
        var last = Last(value);
        if (last.Length >= 2) model.Engine.Suggest(sender.Workspace, last);
    }

    /// The field with its last address replaced by the suggestion picked.
    public static string Picking(SuggestionView suggestion, string value)
    {
        var parts = value.Split(',', ';').Select(p => p.Trim()).ToList();
        if (parts.Count > 0) parts.RemoveAt(parts.Count - 1);
        parts.Add(suggestion.Address);
        return string.Join(", ", parts.Where(p => p.Length > 0)) + ", ";
    }

    public void Attach(IEnumerable<string> paths)
    {
        foreach (var path in paths)
        {
            if (Store.Adopt(path, model.Demo) is NewFile file) Files.Add(file);
        }
        Changed();
    }

    public void Remove(NewFile file)
    {
        Files.RemoveAll(f => f.Path == file.Path);
        Changed();
    }

    private OutgoingMail? Outgoing()
    {
        if (sender == null) return null;
        return new OutgoingMail(
            sender.Workspace,
            sender.Account,
            sender.Address,
            Recipients(To),
            Recipients(Cc),
            Recipients(Bcc),
            Subject,
            Text,
            Draft.Mode,
            Draft.Reply,
            [.. Files],
            OffersOriginalAttachments && ForwardAttachments,
            Draft.Draft);
    }
}
