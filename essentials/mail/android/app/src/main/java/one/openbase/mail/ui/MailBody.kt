package one.openbase.mail.ui

import android.annotation.SuppressLint
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.text.SpannableString
import android.text.style.URLSpan
import android.text.util.Linkify
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.rememberNestedScrollInteropConnection
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.ViewCompat
import org.json.JSONObject
import one.openbase.mail.AppModel
import one.openbase.mail.R
import uniffi.openmail_engine.MessageRef

/** What the page found in the mail. */
data class BodyFacts(val blocked: Int = 0, val quoted: Boolean = false, val designed: Boolean = false)

private data class PageState(val quoted: Boolean, val adapt: Boolean)

/**
 * The text of a mail as the web reader shows it: the quoted part folded behind "···", images
 * from outside held back until asked for, mail laid out by its sender on white paper (turned dark
 * in dark mode unless the person wants the original), and `mailto:` links opening the composer.
 * The mail's own scripts never run (the page's policy forbids every script, form and frame); the
 * page loads nothing but its own images. Only the app's script, given to the page by the app,
 * runs, and it speaks to the reader through `om`.
 */
@Composable
fun MailBody(model: AppModel, html: String?, text: String, reference: MessageRef) {
    val dark = LocalDark.current
    var height by remember(reference) { mutableIntStateOf(120) }
    var facts by remember(reference) { mutableStateOf(BodyFacts()) }
    var images by remember(reference) { mutableStateOf(false) }
    var quoted by remember(reference) { mutableStateOf(false) }
    var light by remember(reference) { mutableStateOf(false) }
    val colors = MaterialTheme.colorScheme
    val scale = LocalDensity.current.fontScale
    // The page is rebuilt only when the mail, the image choice or the look changes; folding and
    // the dark look change it in place.
    val page = remember(html, text, images, dark) { page(html, text, images, colors.onSurface, colors.primary, dark) }
    val state = PageState(quoted, dark && !light)
    val bridge = remember { PageBridge() }
    bridge.onHeight = { if (it != height) height = it }
    bridge.onFacts = { if (it != facts) facts = it }
    val scrolling = rememberNestedScrollInteropConnection()

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (facts.blocked > 0 && !images) {
            Row(
                Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainer, RoundedCornerShape(10.dp)).padding(10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(stringResource(R.string.remote_images_blocked), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
                OutlinedButton(onClick = { images = true }) { Text(stringResource(R.string.show_remote_images), style = MaterialTheme.typography.labelMedium) }
            }
        }
        if (dark && facts.designed) {
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
                OutlinedButton(onClick = { light = !light }) {
                    Text(stringResource(if (light) R.string.adapt_to_dark_mode else R.string.view_light_original), style = MaterialTheme.typography.labelMedium)
                }
            }
        }
        AndroidView(
            factory = { context ->
                @SuppressLint("SetJavaScriptEnabled")
                val view = WebView(context).apply {
                    settings.javaScriptEnabled = true
                    settings.allowFileAccess = false
                    settings.allowContentAccess = false
                    settings.setSupportMultipleWindows(false)
                    settings.setGeolocationEnabled(false)
                    setBackgroundColor(android.graphics.Color.TRANSPARENT)
                    isVerticalScrollBarEnabled = false
                    overScrollMode = View.OVER_SCROLL_NEVER
                    // The page grows to its full height in the reader; drags go to the reader.
                    ViewCompat.setNestedScrollingEnabled(this, true)
                    addJavascriptInterface(bridge, "om")
                }
                view.webViewClient = PageClient(bridge)
                view
            },
            update = { view ->
                view.settings.textZoom = (scale * 100).toInt()
                val client = bridge.client ?: return@AndroidView
                client.mailto = { model.write(it) }
                client.open = { model.browse(it) }
                if (client.shown != page) {
                    client.shown = page
                    client.applied = null
                    client.state = state
                    view.loadDataWithBaseURL(null, page, "text/html", "utf-8", null)
                } else {
                    client.state = state
                    client.apply(view)
                }
            },
            modifier = Modifier.fillMaxWidth().height(height.dp).nestedScroll(scrolling),
        )
        if (facts.quoted) {
            val label = stringResource(R.string.show_trimmed_content)
            Text(
                "···",
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 1.5.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier
                    .widthIn(min = 34.dp)
                    .background(MaterialTheme.colorScheme.surfaceContainerHigh, CircleShape)
                    .clickable(role = Role.Button) { quoted = !quoted }
                    .padding(horizontal = 10.dp, vertical = 2.dp)
                    .semantics { contentDescription = label; selected = quoted },
            )
        }
    }
}

/** What the app's script in the page tells the reader, on the main thread. */
class PageBridge {
    private val main = Handler(Looper.getMainLooper())
    var onHeight: (Int) -> Unit = {}
    var onFacts: (BodyFacts) -> Unit = {}
    var client: PageClient? = null

    @JavascriptInterface
    fun post(json: String) {
        val message = runCatching { JSONObject(json) }.getOrNull() ?: return
        main.post {
            if (message.has("height")) onHeight(message.optDouble("height").coerceIn(40.0, 20_000.0).toInt() + 1)
            if (message.has("quoted")) {
                onFacts(BodyFacts(message.optInt("blocked"), message.optBoolean("quoted"), message.optBoolean("designed")))
                client?.let { c -> c.view?.let { c.apply(it) } }
            }
        }
    }
}

class PageClient(bridge: PageBridge) : WebViewClient() {
    var shown: String? = null
    internal var state: Any? = null
    internal var applied: Any? = null
    var view: WebView? = null
    var mailto: (String) -> Unit = {}
    var open: (Uri) -> Unit = {}
    private var loaded = false

    init {
        bridge.client = this
    }

    override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
        loaded = false
    }

    override fun onPageFinished(view: WebView, url: String?) {
        this.view = view
        loaded = true
        view.evaluateJavascript(SCRIPT, null)
        apply(view)
    }

    /** Folds or unfolds the quote and turns the paper dark, without loading the page again. */
    fun apply(view: WebView) {
        val state = state as? PageState ?: return
        if (!loaded || applied == state) return
        applied = state
        view.evaluateJavascript("document.getElementById('om-quoted')?.classList.toggle('open', ${state.quoted}); document.body.classList.toggle('adapt', ${state.adapt});", null)
    }

    /** No page ever navigates: a link the person tapped opens where it belongs. */
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        if (!request.hasGesture()) return true
        val url = request.url
        when (url.scheme?.lowercase()) {
            "mailto" -> url.schemeSpecificPart.substringBefore('?').trim().takeIf { it.isNotEmpty() }?.let(mailto)
            "http", "https", "tel" -> open(url)
        }
        return true
    }
}

private fun hex(color: Color): String = String.format("#%06X", color.toArgb() and 0xFFFFFF)

private fun page(html: String?, text: String, images: Boolean, ink: Color, link: Color, dark: Boolean): String {
    val content = if (!html.isNullOrBlank()) {
        "<div id=\"om-root\" class=\"mail html\">$html</div>"
    } else {
        val (main, rest) = splitQuote(text)
        val tail = if (rest.isEmpty()) "" else "<div id=\"om-quoted\" class=\"quoted\"><pre class=\"text\">${linkify(rest)}</pre></div>"
        "<div id=\"om-root\" class=\"mail text\"><pre class=\"text\">${linkify(main)}</pre>$tail</div>"
    }
    val img = if (images) "data: cid: https: http:" else "data: cid:"
    val look = ":root{color-scheme:${if (dark) "dark" else "light"}}body{color:${hex(ink)}}a{color:${hex(link)}}"
    return """<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src $img; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<meta name="referrer" content="no-referrer">
<style>$CSS$look</style>
</head><body class="${if (images) "images" else ""}"><div id="om-page">$content</div></body></html>"""
}

/**
 * Splits plain text at its first quoted block: an "On … wrote:" line followed by `>` lines, or
 * `>` lines to the end, as the web reader splits it.
 */
fun splitQuote(text: String): Pair<String, String> {
    val lines = text.replace("\r\n", "\n").split("\n")
    val quoteLine = { line: String -> line.trim().startsWith(">") }
    val intro = Regex("""^(On|Am)\s.+(wrote|schrieb)\s?.*:\s*$""", RegexOption.IGNORE_CASE)
    val lastUnquotedLine = lines.indexOfLast { it.isNotBlank() && !quoteLine(it) }
    var hasContent = false
    for ((i, line) in lines.withIndex()) {
        val next = lines.getOrElse(i + 1) { "" }
        val introduces = intro.containsMatchIn(line.trim()) && quoteLine(next)
        val quote = i > lastUnquotedLine && quoteLine(line)
        if ((introduces || quote) && hasContent) {
            return lines.take(i).joinToString("\n").trimEnd() to lines.drop(i).joinToString("\n")
        }
        hasContent = hasContent || line.isNotBlank()
    }
    return text.trimEnd() to ""
}

private fun escape(s: String): String = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

/** Plain text as HTML, with its addresses and links clickable. */
private fun linkify(text: String): String {
    val spannable = SpannableString(text)
    Linkify.addLinks(spannable, Linkify.WEB_URLS or Linkify.EMAIL_ADDRESSES)
    val out = StringBuilder()
    var last = 0
    for (span in spannable.getSpans(0, text.length, URLSpan::class.java).sortedBy { spannable.getSpanStart(it) }) {
        val start = spannable.getSpanStart(span)
        val end = spannable.getSpanEnd(span)
        val scheme = span.url.substringBefore(':').lowercase()
        if (start < last || scheme !in setOf("http", "https", "mailto")) continue
        out.append(escape(text.substring(last, start)))
        out.append("<a href=\"").append(escape(span.url)).append("\">").append(escape(text.substring(start, end))).append("</a>")
        last = end
    }
    return out.append(escape(text.substring(last))).toString()
}

private const val CSS = """
html,body{margin:0;padding:0;background:transparent}
body{font:16px/1.45 sans-serif;overflow-wrap:anywhere;-webkit-text-size-adjust:100%}
.text{white-space:pre-wrap;margin:0;font:inherit}
.mail{overflow-x:auto}
.mail.paper{background:#fff;color:#1f1f1f;border-radius:10px;padding:12px 14px;color-scheme:light;border:1px solid rgba(0,0,0,.06)}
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
"""

/**
 * The app's script, the iPhone app's: folds the quote, counts and hides images from outside,
 * tells laid-out mail apart and reports the page's height.
 */
private const val SCRIPT = """
(function () {
  const root = document.getElementById('om-root');
  const page = document.getElementById('om-page');
  if (!root || !page || window.__om) return;
  window.__om = true;
  const post = (m) => window.om.post(JSON.stringify(m));
  const blank = (node) => {
    for (let n = node; n; n = n.nextSibling) {
      if (n.nodeType === 3 && n.textContent.trim()) return false;
      if (n.nodeType === 1 && n.textContent.trim()) return false;
    }
    return true;
  };
  const intro = /(wrote|schrieb|a écrit|escribió|ha scritto|schreef|napisał|napisała|skrev)\s*:?\s*${'$'}/i;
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
  post({ quoted, blocked, designed });
  const report = () => post({ height: page.getBoundingClientRect().height + 4 });
  new ResizeObserver(report).observe(page);
  for (const img of document.querySelectorAll('img')) img.addEventListener('load', report);
  report();
})();
"""
