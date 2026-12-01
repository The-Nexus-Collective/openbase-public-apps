package one.openbase.openteams.ui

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
import one.openbase.openteams.Appearance

// The accent is neutral, as on the iPhone and the Mac: near black on light, near white on dark.
// Colour is kept for what means something: red for new and errors, green for a huddle.
private val Light = lightColorScheme(
    primary = Color(0xFF1D1C1D),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFE8E8E8),
    onPrimaryContainer = Color(0xFF1D1C1D),
    secondary = Color(0xFF5E5D60),
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFEDEDED),
    onSecondaryContainer = Color(0xFF1D1C1D),
    tertiary = Color(0xFF6E5BF6),
    background = Color.White,
    onBackground = Color(0xFF1D1C1D),
    surface = Color.White,
    onSurface = Color(0xFF1D1C1D),
    surfaceVariant = Color(0xFFF2F2F3),
    onSurfaceVariant = Color(0xFF5E5D60),
    surfaceContainerLowest = Color.White,
    surfaceContainerLow = Color(0xFFF7F7F8),
    surfaceContainer = Color(0xFFF2F2F3),
    surfaceContainerHigh = Color(0xFFECECED),
    surfaceContainerHighest = Color(0xFFE6E6E7),
    outline = Color(0xFF8E8D90),
    outlineVariant = Color(0xFFDDDDDF),
    error = Color(0xFFD32F2F),
)

private val Dark = darkColorScheme(
    primary = Color(0xFFF2F2F2),
    onPrimary = Color(0xFF1D1C1D),
    primaryContainer = Color(0xFF2F2F31),
    onPrimaryContainer = Color(0xFFF2F2F2),
    secondary = Color(0xFFB4B3B6),
    onSecondary = Color(0xFF1D1C1D),
    secondaryContainer = Color(0xFF2C2C2E),
    onSecondaryContainer = Color(0xFFF2F2F2),
    tertiary = Color(0xFFB8AEFB),
    background = Color(0xFF121213),
    onBackground = Color(0xFFF2F2F2),
    surface = Color(0xFF121213),
    onSurface = Color(0xFFF2F2F2),
    surfaceVariant = Color(0xFF242426),
    onSurfaceVariant = Color(0xFFB4B3B6),
    surfaceContainerLowest = Color(0xFF0D0D0E),
    surfaceContainerLow = Color(0xFF19191A),
    surfaceContainer = Color(0xFF1E1E20),
    surfaceContainerHigh = Color(0xFF262628),
    surfaceContainerHighest = Color(0xFF2F2F31),
    outline = Color(0xFF8E8D90),
    outlineVariant = Color(0xFF3A3A3C),
    error = Color(0xFFFF6B6B),
)

/** Red as the badges of new things are drawn everywhere. */
val BadgeRed = Color(0xFFE01E5A)

/** A deep green: white words on a bright green fall under 4.5:1. */
val HuddleGreen = Color(0xFF0A7838)

val PresenceGreen = Color(0xFF2BAC76)

@Composable
fun OpenTeamsTheme(appearance: Appearance, content: @Composable () -> Unit) {
    val dark = when (appearance) {
        Appearance.SYSTEM -> isSystemInDarkTheme()
        Appearance.LIGHT -> false
        Appearance.DARK -> true
    }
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
