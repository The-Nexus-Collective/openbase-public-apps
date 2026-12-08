package one.openbase.calendar.ui

import android.app.Activity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat

// Calendar's blue, as the iPhone app's accent: brighter on dark so it reads.
private val Light = lightColorScheme(
    primary = Color(0xFF2563EB),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFDBE6FD),
    onPrimaryContainer = Color(0xFF0B2A6B),
    secondaryContainer = Color(0xFFE6ECF8),
    onSecondaryContainer = Color(0xFF1A2333),
    background = Color.White,
    surface = Color.White,
    surfaceContainerLowest = Color.White,
    surfaceContainerLow = Color(0xFFF6F7F9),
    surfaceContainer = Color(0xFFF1F2F5),
    surfaceContainerHigh = Color(0xFFEBECEF),
    surfaceContainerHighest = Color(0xFFE5E6EA),
)

private val Dark = darkColorScheme(
    primary = Color(0xFF60A5FA),
    onPrimary = Color(0xFF0B1B33),
    primaryContainer = Color(0xFF1E3A66),
    onPrimaryContainer = Color(0xFFDBE6FD),
    secondaryContainer = Color(0xFF26303F),
    onSecondaryContainer = Color(0xFFE2E8F3),
    background = Color(0xFF121214),
    surface = Color(0xFF121214),
    surfaceContainerLowest = Color(0xFF0D0D0F),
    surfaceContainerLow = Color(0xFF19191C),
    surfaceContainer = Color(0xFF1E1E21),
    surfaceContainerHigh = Color(0xFF26262A),
    surfaceContainerHighest = Color(0xFF2F2F33),
)

@Composable
fun CalendarTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window ?: return@SideEffect
            WindowCompat.getInsetsController(window, view).apply {
                isAppearanceLightStatusBars = !dark
                isAppearanceLightNavigationBars = !dark
            }
        }
    }
    MaterialTheme(colorScheme = if (dark) Dark else Light, content = content)
}

/** `#rrggbb` as the engine gives colours. */
fun hex(value: String): Color = Color(0xFF000000 or (value.trimStart('#').toLongOrNull(16) ?: 0x039BE5L))

/** An answer's colour, dark enough to read as text in light mode and light enough in dark mode. */
@Composable
@ReadOnlyComposable
fun answerColor(response: String): Color {
    val dark = isSystemInDarkTheme()
    return when (response) {
        "ACCEPTED" -> if (dark) Color(0xFF4DD17D) else Color(0xFF1C8045)
        "TENTATIVE" -> if (dark) Color(0xFFFFB340) else Color(0xFF995C00)
        "DECLINED" -> if (dark) Color(0xFFFF6B61) else Color(0xFFB52417)
        else -> MaterialTheme.colorScheme.onSurfaceVariant
    }
}

/** Busy guests and the line of now, in the colours the iPhone app uses for them. */
val Warning = Color(0xFFE07A00)
val NowRed = Color(0xFFE53935)
