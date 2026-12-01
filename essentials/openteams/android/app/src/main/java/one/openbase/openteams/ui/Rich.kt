package one.openbase.openteams.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import uniffi.openteams_engine.Span
import uniffi.openteams_engine.SpanKind

/** The plain text of a message, as copied. */
fun plain(spans: List<Span>): String = spans.joinToString("") { if (it.kind == SpanKind.BREAK) "\n" else it.text }

/**
 * A message's text from the engine's styled runs. Links open in the browser; a mention opens
 * the profile of whom it names.
 */
@Composable
fun rich(spans: List<Span>, onMention: (String) -> Unit = {}): AnnotatedString {
    val colors = MaterialTheme.colorScheme
    val tint = colors.onSurface.copy(alpha = 0.08f)
    val mention = SpanStyle(color = colors.primary, background = colors.primary.copy(alpha = 0.12f), fontWeight = FontWeight.Medium)
    val loud = SpanStyle(color = Color(0xFFB45309), background = Color(0xFFFACC15).copy(alpha = 0.3f), fontWeight = FontWeight.SemiBold)
    return buildAnnotatedString {
        for (span in spans) {
            when (span.kind) {
                SpanKind.TEXT -> append(span.text)
                SpanKind.BREAK -> append("\n")
                SpanKind.BOLD -> withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(span.text) }
                SpanKind.ITALIC -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { append(span.text) }
                SpanKind.STRIKE -> withStyle(SpanStyle(textDecoration = TextDecoration.LineThrough)) { append(span.text) }
                // The text's own colour on a tint: red and pink already mean new, error and delete.
                SpanKind.CODE, SpanKind.CODE_BLOCK -> withStyle(SpanStyle(fontFamily = FontFamily.Monospace, background = tint)) { append(span.text) }
                SpanKind.QUOTE -> withStyle(SpanStyle(color = colors.onSurfaceVariant.copy(alpha = 0.6f))) { append("▍ ") }
                SpanKind.BULLET -> withStyle(SpanStyle(color = colors.onSurfaceVariant)) { append("  •  ") }
                SpanKind.MENTION -> {
                    val id = span.target
                    if (id.isNotEmpty()) withLink(LinkAnnotation.Clickable(id, TextLinkStyles(mention)) { onMention(id) }) { append(span.text) }
                    else withStyle(mention) { append(span.text) }
                }
                SpanKind.MENTION_ME, SpanKind.EVERYONE -> withStyle(loud) { append(span.text) }
                // The accent is neutral, so a link is told from text by its line, as on the web.
                SpanKind.LINK -> withLink(
                    LinkAnnotation.Url(span.target.ifEmpty { span.text }, TextLinkStyles(SpanStyle(color = colors.primary, textDecoration = TextDecoration.Underline))),
                ) { append(span.text) }
                SpanKind.MATCH -> withStyle(SpanStyle(fontWeight = FontWeight.SemiBold, background = Color(0xFFFACC15).copy(alpha = 0.35f))) { append(span.text) }
            }
        }
    }
}
