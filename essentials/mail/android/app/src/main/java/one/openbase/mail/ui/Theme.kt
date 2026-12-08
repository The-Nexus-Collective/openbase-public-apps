package one.openbase.mail.ui

import android.app.Activity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat

// Material's standard look in neutral greys: the accent is a dark grey (a light one in dark
// mode), so colour is left to what means something: the workspaces, flags and errors.
private val Light = lightColorScheme(
    primary = Color(0xFF4C4D52),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFE1E2E8),
    onPrimaryContainer = Color(0xFF1B1B1F),
    secondary = Color(0xFF5D5E62),
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFE5E4E3),
    onSecondaryContainer = Color(0xFF1C1B1A),
    tertiary = Color(0xFF665E52),
    onTertiary = Color.White,
    tertiaryContainer = Color(0xFFECE3D6),
    onTertiaryContainer = Color(0xFF241C10),
    background = Color(0xFFFAFAFB),
    onBackground = Color(0xFF1B1B1D),
    surface = Color(0xFFFAFAFB),
    onSurface = Color(0xFF1B1B1D),
    surfaceVariant = Color(0xFFE8E8EB),
    onSurfaceVariant = Color(0xFF47474B),
    surfaceContainerLowest = Color.White,
    surfaceContainerLow = Color(0xFFF3F3F5),
    surfaceContainer = Color(0xFFEFEFF1),
    surfaceContainerHigh = Color(0xFFE8E8EB),
    surfaceContainerHighest = Color(0xFFE2E2E5),
    outline = Color(0xFF77777B),
    outlineVariant = Color(0xFFC8C8CC),
    error = Color(0xFFBA1A1A),
)

private val Dark = darkColorScheme(
    primary = Color(0xFFC7C7CC),
    onPrimary = Color(0xFF2F3034),
    primaryContainer = Color(0xFF45464B),
    onPrimaryContainer = Color(0xFFE3E3E8),
    secondary = Color(0xFFC6C6C4),
    onSecondary = Color(0xFF2F2F2E),
    secondaryContainer = Color(0xFF474645),
    onSecondaryContainer = Color(0xFFE6E4E2),
    tertiary = Color(0xFFD2C5B5),
    onTertiary = Color(0xFF382F24),
    tertiaryContainer = Color(0xFF4E463A),
    onTertiaryContainer = Color(0xFFEFE3D2),
    background = Color(0xFF131315),
    onBackground = Color(0xFFE4E4E6),
    surface = Color(0xFF131315),
    onSurface = Color(0xFFE4E4E6),
    surfaceVariant = Color(0xFF2A2A2D),
    onSurfaceVariant = Color(0xFFC7C7CB),
    surfaceContainerLowest = Color(0xFF0E0E10),
    surfaceContainerLow = Color(0xFF1B1B1D),
    surfaceContainer = Color(0xFF1F1F21),
    surfaceContainerHigh = Color(0xFF2A2A2D),
    surfaceContainerHighest = Color(0xFF353538),
    outline = Color(0xFF919195),
    outlineVariant = Color(0xFF47474B),
    error = Color(0xFFFFB4AB),
)

/** Whether the app draws dark, for what it draws outside Compose (the mail's page). */
val LocalDark = staticCompositionLocalOf { false }

val FlagOrange = Color(0xFFFF9500)

/** Tell workspaces apart in the joined lists, as the iPhone app does. */
val OriginTints = listOf(
    Color(0xFF5856D6), Color(0xFF30B0C7), Color(0xFFFF9500), Color(0xFFFF2D55),
    Color(0xFF34C759), Color(0xFFA2845E), Color(0xFF32ADE6), Color(0xFFAF52DE),
)

@Composable
fun OpenMailTheme(content: @Composable () -> Unit) {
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
    androidx.compose.runtime.CompositionLocalProvider(LocalDark provides dark) {
        MaterialTheme(colorScheme = if (dark) Dark else Light, content = content)
    }
}
