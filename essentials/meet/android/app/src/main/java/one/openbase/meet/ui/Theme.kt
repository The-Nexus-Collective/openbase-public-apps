package one.openbase.meet.ui

import android.app.Activity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat

// Meet's green, as the iPhone app's accent: brighter on dark so it reads.
private val Light = lightColorScheme(
    primary = Color(0xFF15803D),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFD7F5E0),
    onPrimaryContainer = Color(0xFF0B3D1E),
    secondaryContainer = Color(0xFFE5F2E9),
    onSecondaryContainer = Color(0xFF16261B),
    background = Color.White,
    surface = Color.White,
    surfaceContainerLowest = Color.White,
    surfaceContainerLow = Color(0xFFF6F7F9),
    surfaceContainer = Color(0xFFF1F2F5),
    surfaceContainerHigh = Color(0xFFEBECEF),
    surfaceContainerHighest = Color(0xFFE5E6EA),
)

private val Dark = darkColorScheme(
    primary = Color(0xFF4ADE80),
    onPrimary = Color(0xFF052E14),
    primaryContainer = Color(0xFF14532D),
    onPrimaryContainer = Color(0xFFD7F5E0),
    secondaryContainer = Color(0xFF233329),
    onSecondaryContainer = Color(0xFFE0EEE5),
    background = Color(0xFF121214),
    surface = Color(0xFF121214),
    surfaceContainerLowest = Color(0xFF0D0D0F),
    surfaceContainerLow = Color(0xFF19191C),
    surfaceContainer = Color(0xFF1E1E21),
    surfaceContainerHigh = Color(0xFF26262A),
    surfaceContainerHighest = Color(0xFF2F2F33),
)

/** Buttons filled with the brand green carry white text: this shade stays readable in light and dark. */
val Action = Color(0xFF15803D)
val Danger = Color(0xFFE5484D)
val LiveGreen = Color(0xFF22C55E)

@Composable
fun MeetTheme(content: @Composable () -> Unit) {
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

/** `0xRRGGBB` as the engine gives colours. */
fun rgb(value: UInt): Color = Color(0xFF000000L or value.toLong())
