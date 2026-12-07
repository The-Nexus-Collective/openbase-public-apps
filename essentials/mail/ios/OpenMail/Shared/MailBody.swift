import SwiftUI
import WebKit

/// The text of a mail as the web reader shows it: the quoted part folded behind "···", images
/// from outside held back until asked for, mail laid out by its sender on white paper (turned
/// dark in dark mode unless the person wants the original), and `mailto:` links opening the
/// composer. The mail's own scripts never run; the page loads nothing but its own images.
struct MailBody: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    let html: String?
    let text: String
    let reference: MessageRef

    @State private var height: CGFloat = 120
    @State private var facts = BodyFacts()
    @State private var images = false
    @State private var quoted = false
    @State private var light = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if facts.blocked > 0 && !images {
                HStack(alignment: .firstTextBaseline) {
                    Text(L("Images from outside are not loaded, to protect your privacy."))
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                    Spacer(minLength: 8)
                    Button(L("Show remote images")) { images = true }
                        .font(.footnote.weight(.medium))
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                }
                .padding(10)
                .background(Platform.card, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            if scheme == .dark && facts.designed {
                HStack {
                    Spacer()
                    Button(light ? L("Adapt to dark mode") : L("View light original")) { light.toggle() }
                        .font(.footnote)
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                }
            }
            MailPage(
                page: page,
                state: PageState(quoted: quoted, adapt: scheme == .dark && !light),
                height: $height,
                facts: $facts,
                mailto: { model.write(to: $0) }
            )
            .frame(height: height)
            if facts.quoted {
                Button { quoted.toggle() } label: {
                    Text("···")
                        .font(.system(size: 13, weight: .bold))
                        .tracking(1.5)
                        .padding(.horizontal, 8)
                        .frame(minWidth: 34, minHeight: 20)
                        .background(Platform.faintFill, in: Capsule())
                }
                .buttonStyle(.plain)
                .foregroundStyle(.secondary)
                .accessibilityLabel(L("Show trimmed content"))
                .accessibilityAddTraits(quoted ? .isSelected : [])
            }
        }
        .onChange(of: reference) { _, _ in
            images = false
            quoted = false
            light = false
            facts = BodyFacts()
        }
    }

    /// The page, rebuilt only when the mail or the image choice changes; folding and the dark
    /// look change the page in place.
    private var page: String {
        let content: String
        if let html, !html.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            content = "<div id=\"om-root\" class=\"mail html\">\(html)</div>"
        } else {
            let (main, rest) = splitQuote(text)
            let tail = rest.isEmpty ? "" : "<div id=\"om-quoted\" class=\"quoted\"><pre class=\"text\">\(linkify(rest))</pre></div>"
            content = "<div id=\"om-root\" class=\"mail text\"><pre class=\"text\">\(linkify(main))</pre>\(tail)</div>"
        }
        let img = images ? "data: cid: https: http:" : "data: cid:"
        return """
        <!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src \(img); style-src 'unsafe-inline'">
        <meta name="referrer" content="no-referrer">
        <style>\(MailPage.css)</style>
        </head><body class="\(images ? "images" : "")"><div id="om-page">\(content)</div></body></html>
        """
    }
}

/// What the page found in the mail.
struct BodyFacts: Equatable {
    var blocked = 0
    var quoted = false
    var designed = false
}

struct PageState: Equatable {
    var quoted: Bool
    var adapt: Bool
}

#if os(iOS)
private typealias PageRepresentable = UIViewRepresentable
#else
private typealias PageRepresentable = NSViewRepresentable

/// The page grows to its full height inside the reader's scroll view, so the wheel scrolls the
/// reader, not the page.
private final class PageView: WKWebView {
    override func scrollWheel(with event: NSEvent) {
        nextResponder?.scrollWheel(with: event)
    }
}
#endif

private struct MailPage: PageRepresentable {
    let page: String
    let state: PageState
    @Binding var height: CGFloat
    @Binding var facts: BodyFacts
    let mailto: (String) -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    private func make(_ coordinator: Coordinator) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = false
        let content = configuration.userContentController
        content.addUserScript(WKUserScript(source: Self.script, injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: .defaultClient))
        content.add(coordinator, contentWorld: .defaultClient, name: "om")
        #if os(iOS)
        configuration.dataDetectorTypes = [.link, .phoneNumber, .address, .calendarEvent]
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.scrollView.isScrollEnabled = false
        view.isOpaque = false
        view.backgroundColor = .clear
        #else
        let view = PageView(frame: .zero, configuration: configuration)
        view.setValue(false, forKey: "drawsBackground")
        #endif
        view.navigationDelegate = coordinator
        return view
    }

    private func update(_ view: WKWebView, _ coordinator: Coordinator) {
        coordinator.parent = self
        if coordinator.shown != page {
            coordinator.shown = page
            coordinator.applied = nil
            view.loadHTMLString(page, baseURL: nil)
        } else {
            coordinator.apply(state, to: view)
        }
    }

    #if os(iOS)
    func makeUIView(context: Context) -> WKWebView { make(context.coordinator) }

    func updateUIView(_ view: WKWebView, context: Context) { update(view, context.coordinator) }

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.configuration.userContentController.removeAllScriptMessageHandlers()
    }
    #else
    func makeNSView(context: Context) -> WKWebView { make(context.coordinator) }

    func updateNSView(_ view: WKWebView, context: Context) { update(view, context.coordinator) }

    static func dismantleNSView(_ view: WKWebView, coordinator: Coordinator) {
        view.configuration.userContentController.removeAllScriptMessageHandlers()
    }
    #endif

    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        var parent: MailPage?
        var shown: String?
        var applied: PageState?

        func apply(_ state: PageState, to view: WKWebView) {
            guard applied != state else { return }
            applied = state
            let js = "document.getElementById('om-quoted')?.classList.toggle('open', \(state.quoted)); document.body.classList.toggle('adapt', \(state.adapt));"
            view.evaluateJavaScript(js, in: nil, in: .defaultClient) { _ in }
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let parent, let body = message.body as? [String: Any] else { return }
            if let height = body["height"] as? Double {
                let value = max(40, min(20_000, CGFloat(height.rounded(.up))))
                if abs(parent.height - value) > 1 { parent.height = value }
            }
            if let quoted = body["quoted"] as? Bool {
                let facts = BodyFacts(blocked: body["blocked"] as? Int ?? 0, quoted: quoted, designed: body["designed"] as? Bool ?? false)
                if parent.facts != facts { parent.facts = facts }
                if let view = message.webView { apply(parent.state, to: view) }
            }
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard action.navigationType == .linkActivated, let url = action.request.url else { return .allow }
            if url.scheme?.lowercased() == "mailto" {
                let address = url.absoluteString.dropFirst("mailto:".count).split(separator: "?").first.map(String.init) ?? ""
                let decoded = address.removingPercentEncoding ?? address
                await MainActor.run { parent?.mailto(decoded) }
            } else if ["http", "https", "tel"].contains(url.scheme?.lowercased() ?? "") {
                await MainActor.run { Platform.open(url) }
            }
            return .cancel
        }
    }

    static let css = """
    :root{color-scheme:light dark}
    html,body{margin:0;padding:0;background:transparent}
    body{font:-apple-system-body;overflow-wrap:anywhere;-webkit-text-size-adjust:100%}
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

    /// Runs in the app's own script world, never the mail's: folds the quote, counts and hides
    /// images from outside, tells laid-out mail apart and reports the page's height.
    static let script = """
    (function () {
      const root = document.getElementById('om-root');
      const page = document.getElementById('om-page');
      if (!root || !page) return;
      const post = (m) => window.webkit.messageHandlers.om.postMessage(m);
      const blank = (node) => {
        for (let n = node; n; n = n.nextSibling) {
          if (n.nodeType === 3 && n.textContent.trim()) return false;
          if (n.nodeType === 1 && n.textContent.trim()) return false;
        }
        return true;
      };
      const intro = /(wrote|schrieb|a écrit|escribió|ha scritto|schreef|napisał|napisała|skrev)\\s*:?\\s*$/i;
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
      const opaque = /^(?!\\s*(transparent|inherit|initial|none|white|#fff(fff)?|rgba?\\(\\s*255\\s*,\\s*255\\s*,\\s*255)\\b)/i;
      const designed = root.classList.contains('html') && (Array.from(root.querySelectorAll('[bgcolor], [background], [style*="background"], table')).some((el) => {
        const style = el.getAttribute('style') || '';
        const bg = el.getAttribute('bgcolor') || (style.match(/background(?:-color)?\\s*:\\s*([^;]+)/i) || [])[1];
        if (bg && opaque.test(bg)) return true;
        if (el.tagName === 'TABLE') {
          const width = parseInt(el.getAttribute('width') || (style.match(/(?:^|;)\\s*width\\s*:\\s*(\\d+)px/i) || [])[1] || '', 10);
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
}

/// Splits plain text at its first quoted block: an "On … wrote:" line followed by `>` lines,
/// or `>` lines to the end, as the web reader splits it.
func splitQuote(_ text: String) -> (main: String, quoted: String) {
    let lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
    let quoteLine = { (line: String) in line.trimmingCharacters(in: .whitespaces).hasPrefix(">") }
    for (i, line) in lines.enumerated() {
        let next = i + 1 < lines.count ? lines[i + 1] : ""
        let intro = line.trimmingCharacters(in: .whitespaces).range(of: #"^(On|Am)\s.+(wrote|schrieb)\s?.*:\s*$"#, options: [.regularExpression, .caseInsensitive]) != nil && quoteLine(next)
        let quote = quoteLine(line) && lines[i...].filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }.allSatisfy(quoteLine)
        if (intro || quote) && lines[..<i].contains(where: { !$0.trimmingCharacters(in: .whitespaces).isEmpty }) {
            let main = lines[..<i].joined(separator: "\n")
            return (String(main.reversed().drop(while: \.isWhitespace).reversed()), lines[i...].joined(separator: "\n"))
        }
    }
    return (String(text.reversed().drop(while: \.isWhitespace).reversed()), "")
}

/// Plain text as HTML, with its addresses and links clickable.
private func linkify(_ text: String) -> String {
    func escape(_ s: Substring) -> String {
        s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;")
    }
    guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return escape(text[...]) }
    var out = ""
    var last = text.startIndex
    for match in detector.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
        guard let range = Range(match.range, in: text), let url = match.url, ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") else { continue }
        out += escape(text[last..<range.lowerBound])
        out += "<a href=\"\(escape(url.absoluteString[...]))\">\(escape(text[range]))</a>"
        last = range.upperBound
    }
    return out + escape(text[last...])
}
