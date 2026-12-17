using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.Web.WebView2.Core;
using uniffi.openmail_engine;

namespace MailApp;

/// The text of a mail as the web reader shows it, drawn by WebView2: the quoted part folded
/// behind "···", images from outside held back until asked for, mail laid out by its sender on
/// white paper (turned dark in dark mode unless the person wants the original), and `mailto:`
/// links opening the composer. As on the Mac the mail's own scripts never run (scripts are off;
/// the program's own measuring runs through ExecuteScriptAsync), the page reaches nothing but the
/// images it is allowed, every navigation, window, download and permission is refused, and links
/// open in the browser. The page grows to its full height inside the reader, which scrolls.
internal sealed partial class MailBody
{
    private const string Host = "http://openmail.invalid/";

    private readonly Model model;
    private readonly Action<double> wheel;
    private readonly WebView2 web = new() { Height = 120, MinHeight = 40, HorizontalAlignment = HorizontalAlignment.Stretch };
    private readonly TextBlock fallback = new() { TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true, FontSize = 14, Visibility = Visibility.Collapsed };
    private readonly Border imagesBar = new() { Padding = new Thickness(12, 8, 8, 8), CornerRadius = new CornerRadius(6), Visibility = Visibility.Collapsed };
    private readonly Button adapt = new() { HorizontalAlignment = HorizontalAlignment.Right, FontSize = 12, Visibility = Visibility.Collapsed };
    private readonly Button fold = new()
    {
        Content = "···",
        FontSize = 13,
        FontWeight = FontWeights.Bold,
        Padding = new Thickness(10, 0, 10, 2),
        MinWidth = 34,
        Height = 22,
        CornerRadius = new CornerRadius(11),
        Visibility = Visibility.Collapsed,
    };

    private CoreWebView2? core;
    private bool starting;
    private bool broken;
    private MessageRef? reference;
    private string? html;
    private string text = "";
    private string? shown;
    private byte[] served = [];
    private string pageUri = "";
    private int serial;
    private bool images;
    private bool quoted;
    private bool light;
    private (int Blocked, bool Quoted, bool Designed) facts;

    public StackPanel View { get; } = new() { Spacing = 8 };

    public MailBody(Model model, Action<double> wheel)
    {
        this.model = model;
        this.wheel = wheel;
        var bar = new Grid { ColumnSpacing = 12 };
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var note = Ui.Label(L("Images from outside are not loaded, to protect your privacy."), 12, Ui.Secondary, wrap: true);
        note.VerticalAlignment = VerticalAlignment.Center;
        bar.Children.Add(note);
        var show = new Button { Content = L("Show remote images"), FontSize = 12, VerticalAlignment = VerticalAlignment.Center };
        show.Click += (_, _) =>
        {
            images = true;
            Load();
        };
        Grid.SetColumn(show, 1);
        bar.Children.Add(show);
        imagesBar.Child = bar;
        imagesBar.Background = Ui.Card;
        adapt.Click += (_, _) =>
        {
            light = !light;
            Chrome();
            _ = Apply();
        };
        fold.Click += (_, _) =>
        {
            quoted = !quoted;
            _ = Apply();
        };
        Ui.Tip(fold, L("Show trimmed content"));
        View.Children.Add(imagesBar);
        View.Children.Add(adapt);
        View.Children.Add(web);
        View.Children.Add(fallback);
        View.Children.Add(fold);
        web.SizeChanged += (_, e) =>
        {
            if (Math.Abs(e.NewSize.Width - e.PreviousSize.Width) > 0.5) _ = Measure(serial);
        };
        // The page is as tall as the mail and never scrolls; the wheel scrolls the reader.
        web.AddHandler(UIElement.PointerWheelChangedEvent, new PointerEventHandler((_, e) =>
        {
            var delta = e.GetCurrentPoint(web).Properties.MouseWheelDelta;
            if (delta == 0) return;
            wheel(delta);
            e.Handled = true;
        }), true);
    }

    public void Show(string? html, string text, MessageRef reference)
    {
        if (reference != this.reference)
        {
            this.reference = reference;
            images = false;
            quoted = false;
            light = false;
            facts = default;
        }
        this.html = html;
        this.text = text;
        Load();
    }

    /// The theme changed: the page is drawn again in its colours.
    public void Restyle()
    {
        imagesBar.Background = Ui.Card;
        if (reference != null) Load();
    }

    private void Load()
    {
        var page = Page();
        Chrome();
        if (broken)
        {
            fallback.Text = text;
            return;
        }
        if (page == shown) return;
        shown = page;
        served = Encoding.UTF8.GetBytes(page);
        if (core == null)
        {
            _ = Start();
            return;
        }
        Navigate();
    }

    private void Navigate()
    {
        if (core == null) return;
        serial++;
        pageUri = Host + serial.ToString(System.Globalization.CultureInfo.InvariantCulture);
        try
        {
            core.Navigate(pageUri);
        }
        catch (Exception e) when (e is ArgumentException or System.Runtime.InteropServices.COMException or InvalidOperationException)
        {
            Break();
        }
    }

    private async Task Start()
    {
        if (starting) return;
        starting = true;
        try
        {
            await web.EnsureCoreWebView2Async();
        }
        catch (Exception)
        {
            // No WebView2 runtime on this computer, or it would not start.
            Break();
            return;
        }
        var c = web.CoreWebView2;
        if (c == null)
        {
            Break();
            return;
        }
        var s = c.Settings;
        s.IsScriptEnabled = false;
        s.IsWebMessageEnabled = false;
        s.AreDefaultScriptDialogsEnabled = false;
        s.AreDefaultContextMenusEnabled = false;
        s.AreDevToolsEnabled = false;
        s.AreHostObjectsAllowed = false;
        s.IsStatusBarEnabled = false;
        s.IsZoomControlEnabled = false;
        s.IsBuiltInErrorPageEnabled = false;
        s.IsGeneralAutofillEnabled = false;
        s.IsPasswordAutosaveEnabled = false;
        s.AreBrowserAcceleratorKeysEnabled = false;
        c.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
        c.WebResourceRequested += Requested;
        c.NavigationStarting += (_, e) =>
        {
            if (e.Uri == pageUri) return;
            e.Cancel = true;
            if (e.IsUserInitiated) Follow(e.Uri);
        };
        c.FrameNavigationStarting += (_, e) => e.Cancel = true;
        c.NewWindowRequested += (_, e) =>
        {
            e.Handled = true;
            if (e.IsUserInitiated) Follow(e.Uri);
        };
        c.DownloadStarting += (_, e) => e.Cancel = true;
        c.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
        c.NavigationCompleted += (sender, e) =>
        {
            if (e.IsSuccess) _ = Inspect(serial);
        };
        core = c;
        Navigate();
    }

    /// No WebView2 runtime: the mail as plain text.
    private void Break()
    {
        broken = true;
        web.Visibility = Visibility.Collapsed;
        fallback.Visibility = Visibility.Visible;
        fallback.Text = text;
        facts = default;
        Chrome();
    }

    /// The page itself comes from the program; images from outside load only when asked for;
    /// nothing else leaves the computer.
    private void Requested(CoreWebView2 sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        var uri = e.Request.Uri;
        if (uri == pageUri)
        {
            e.Response = sender.Environment.CreateWebResourceResponse(new MemoryStream(served).AsRandomAccessStream(), 200, "OK", "Content-Type: text/html; charset=utf-8");
            return;
        }
        var remote = (uri.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || uri.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
            && !uri.StartsWith(Host, StringComparison.OrdinalIgnoreCase);
        if (images && remote && e.ResourceContext == CoreWebView2WebResourceContext.Image) return;
        e.Response = sender.Environment.CreateWebResourceResponse(null, 403, "Forbidden", "");
    }

    private void Follow(string address)
    {
        if (!Uri.TryCreate(address, UriKind.Absolute, out var uri)) return;
        var scheme = uri.Scheme.ToLowerInvariant();
        if (scheme == "mailto")
        {
            var to = address["mailto:".Length..].Split('?')[0];
            model.Write(WebUtility.UrlDecode(to));
        }
        else if (scheme is "http" or "https" or "tel")
        {
            _ = Model.Launch(uri);
        }
    }

    /// What the page found in the mail, and how tall it is.
    private async Task Inspect(int at)
    {
        var result = await Run(Script);
        if (at != serial || result == null) return;
        try
        {
            using var doc = JsonDocument.Parse(result);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return;
            facts = (
                root.TryGetProperty("blocked", out var b) && b.TryGetInt32(out var blocked) ? blocked : 0,
                root.TryGetProperty("quoted", out var q) && q.ValueKind == JsonValueKind.True,
                root.TryGetProperty("designed", out var d) && d.ValueKind == JsonValueKind.True);
        }
        catch (JsonException)
        {
            return;
        }
        Chrome();
        await Apply();
        // Images and fonts settle a little later.
        foreach (var wait in new[] { 250, 800, 2000, 5000 })
        {
            await Task.Delay(wait);
            if (at != serial) return;
            await Measure(at);
        }
    }

    /// Folds or unfolds the quote and turns laid-out mail dark, in place.
    private async Task Apply()
    {
        var adapted = Ui.Dark && !light ? "true" : "false";
        await Run($"document.getElementById('om-quoted')?.classList.toggle('open', {(quoted ? "true" : "false")}); document.body.classList.toggle('adapt', {adapted}); 0");
        await Measure(serial);
    }

    private async Task Measure(int at)
    {
        var result = await Run("(function(){const p=document.getElementById('om-page');return p?p.getBoundingClientRect().height+4:0;})()");
        if (at != serial || result == null) return;
        if (double.TryParse(result, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var height) && height > 0)
        {
            var value = Math.Clamp(Math.Ceiling(height), 40, 20000);
            if (Math.Abs(web.Height - value) > 1) web.Height = value;
        }
    }

    private async Task<string?> Run(string script)
    {
        if (core == null) return null;
        try
        {
            return await core.ExecuteScriptAsync(script);
        }
        catch (Exception e) when (e is System.Runtime.InteropServices.COMException or InvalidOperationException or ObjectDisposedException)
        {
            return null;
        }
    }

    /// The bar about images, the dark-mode switch and the fold, as the page's facts say.
    private void Chrome()
    {
        imagesBar.Visibility = facts.Blocked > 0 && !images ? Visibility.Visible : Visibility.Collapsed;
        adapt.Visibility = Ui.Dark && facts.Designed ? Visibility.Visible : Visibility.Collapsed;
        adapt.Content = light ? L("Adapt to dark mode") : L("View light original");
        fold.Visibility = facts.Quoted ? Visibility.Visible : Visibility.Collapsed;
    }

    /// The page, rebuilt only when the mail, the image choice or the theme changes; folding and
    /// the dark look change it in place.
    private string Page()
    {
        string content;
        if (html is string h && h.Trim().Length > 0)
        {
            content = "<div id=\"om-root\" class=\"mail html\">" + h + "</div>";
        }
        else
        {
            var (main, rest) = Texts.SplitQuote(text);
            var tail = rest.Length == 0 ? "" : "<div id=\"om-quoted\" class=\"quoted\"><pre class=\"text\">" + Linkify(rest) + "</pre></div>";
            content = "<div id=\"om-root\" class=\"mail text\"><pre class=\"text\">" + Linkify(main) + "</pre>" + tail + "</div>";
        }
        var img = images ? "data: cid: https: http:" : "data: cid:";
        var paper = Ui.Dark ? "#1f1f1f" : "#ffffff";
        var ink = Ui.Dark ? "#e4e4e4" : "#1a1a1a";
        var accent = Ui.AccentColor;
        var link = Ui.Dark ? "#99c9ff" : $"#{accent.R:x2}{accent.G:x2}{accent.B:x2}";
        var scheme = Ui.Dark ? "dark" : "light";
        return "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
            + $"<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src {img}; style-src 'unsafe-inline'\">"
            + "<meta name=\"referrer\" content=\"no-referrer\">"
            + $"<style>:root{{color-scheme:{scheme}}} html,body{{background:{paper};color:{ink}}} a{{color:{link}}} {Css}</style>"
            + $"</head><body class=\"{(images ? "images" : "")}\"><div id=\"om-page\">{content}</div></body></html>";
    }

    /// Plain text as HTML, with its addresses and links clickable.
    private static string Linkify(string text)
    {
        var built = new StringBuilder();
        var last = 0;
        foreach (Match m in Links().Matches(text))
        {
            built.Append(WebUtility.HtmlEncode(text[last..m.Index]));
            var value = m.Value.TrimEnd('.', ',', ')', ';', ':', '!', '?');
            var href = value.Contains('@') && !value.Contains("://") ? "mailto:" + value : value;
            built.Append("<a href=\"").Append(WebUtility.HtmlEncode(href)).Append("\">").Append(WebUtility.HtmlEncode(value)).Append("</a>");
            built.Append(WebUtility.HtmlEncode(m.Value[value.Length..]));
            last = m.Index + m.Length;
        }
        built.Append(WebUtility.HtmlEncode(text[last..]));
        return built.ToString();
    }

    [GeneratedRegex(@"https?://[^\s<>""]+|[\w.+-]+@[\w-]+(\.[\w-]+)+")]
    private static partial Regex Links();

    private const string Css = """
    html,body{margin:0;padding:0}
    body{font:14px/1.5 "Segoe UI Variable Text","Segoe UI",sans-serif;overflow-wrap:anywhere;overflow-y:hidden}
    .text{white-space:pre-wrap;margin:0;font:inherit}
    .mail{overflow-x:auto}
    .mail.paper{background:#fff;color:#1f1f1f;border-radius:8px;padding:12px 14px;color-scheme:light;border:1px solid rgba(0,0,0,.06)}
    .mail.paper a{color:#0b57d0}
    body.adapt .mail.paper{filter:invert(.92) hue-rotate(180deg);border-color:rgba(0,0,0,.12)}
    body.adapt .mail.paper img,body.adapt .mail.paper video,body.adapt .mail.paper picture,body.adapt .mail.paper [style*="background-image"]{filter:invert(1) hue-rotate(180deg)}
    .mail.html:not(.paper) *:not(a){color:inherit!important;background-color:transparent!important;font-family:inherit!important}
    .mail img{max-width:100%;height:auto}
    body:not(.images) img[data-blocked]{display:none}
    .mail table{max-width:100%}
    blockquote{margin:4px 0 4px .6ex;border-left:2px solid rgba(127,127,127,.35);padding-left:1.2ex;color:#8a8d91!important}
    #om-quoted{display:none;margin-top:10px;padding-top:8px;border-top:1px dashed rgba(127,127,127,.3);opacity:.8}
    #om-quoted.open{display:block}
    """;

    /// Runs through ExecuteScriptAsync, never as the mail's own script: folds the quote, counts and
    /// hides images from outside, tells laid-out mail apart and answers what it found.
    private const string Script = """
    (function () {
      const root = document.getElementById('om-root');
      const page = document.getElementById('om-page');
      if (!root || !page) return null;
      const blank = (node) => {
        for (let n = node; n; n = n.nextSibling) {
          if (n.nodeType === 3 && n.textContent.trim()) return false;
          if (n.nodeType === 1 && n.textContent.trim()) return false;
        }
        return true;
      };
      const intro = /(wrote|schrieb|a écrit|escribió|ha scritto|schreef|napisał|napisała|skrev)\s*:?\s*$/i;
      const trailing = () => {
        for (const q of root.querySelectorAll('blockquote')) {
          let at = q;
          while (at.parentElement && at.parentElement !== root && blank(at.nextSibling)) at = at.parentElement;
          if (!blank(at.nextSibling)) continue;
          let prev = at.previousElementSibling;
          while (prev && !prev.textContent.trim()) prev = prev.previousElementSibling;
          return prev && intro.test(prev.textContent.trim()) ? prev : at;
        }
        return null;
      };
      let quoted = !!document.getElementById('om-quoted');
      if (!quoted && root.classList.contains('html')) {
        const q = root.querySelector('.gmail_quote, .gmail_extra, blockquote[type="cite"], #appendonsend, div[id^="divRplyFwdMsg"], .moz-cite-prefix, .yahoo_quoted') || trailing();
        if (q && q.parentNode && root.textContent.trim().length - q.textContent.trim().length > 0) {
          const holder = document.createElement('div');
          holder.id = 'om-quoted';
          holder.className = 'mail html';
          let n = q;
          while (n) { const next = n.nextSibling; holder.appendChild(n); n = next; }
          let last = root.lastChild;
          while (last && ((last.nodeType === 3 && !last.textContent.trim()) || (last.nodeType === 1 && last.tagName === 'BR') || (last.nodeType === 1 && !last.textContent.trim() && !last.querySelector('img')))) {
            const prev = last.previousSibling; last.remove(); last = prev;
          }
          page.appendChild(holder);
          quoted = true;
        }
      }
      let blocked = 0;
      const images = document.body.classList.contains('images');
      for (const img of document.querySelectorAll('img')) {
        const src = img.getAttribute('src') || '';
        if (/^https?:/i.test(src)) {
          if (images) { img.setAttribute('referrerpolicy', 'no-referrer'); img.removeAttribute('srcset'); }
          else { blocked++; img.setAttribute('data-blocked', 'remote'); }
        }
      }
      if (!images) for (const el of document.querySelectorAll('[style*="url("]')) blocked++;
      const opaque = /^(?!\s*(transparent|inherit|initial|none|white|#fff(fff)?|rgba?\(\s*255\s*,\s*255\s*,\s*255)\b)/i;
      const designed = root.classList.contains('html') && (Array.from(root.querySelectorAll('[bgcolor], [background], [style*="background"], table')).some((el) => {
        const style = el.getAttribute('style') || '';
        const bg = el.getAttribute('bgcolor') || (style.match(/background(?:-color)?\s*:\s*([^;]+)/i) || [])[1];
        if (bg && opaque.test(bg)) return true;
        if (el.tagName === 'TABLE') {
          const width = parseInt(el.getAttribute('width') || (style.match(/(?:^|;)\s*width\s*:\s*(\d+)px/i) || [])[1] || '', 10);
          if (width >= 400) return true;
        }
        return false;
      }) || Array.from(root.querySelectorAll('style')).some((el) => /background/i.test(el.textContent || '')));
      if (designed) {
        root.classList.add('paper');
        document.getElementById('om-quoted')?.classList.add('paper');
      }
      return { quoted, blocked, designed, height: page.getBoundingClientRect().height + 4 };
    })()
    """;
}
