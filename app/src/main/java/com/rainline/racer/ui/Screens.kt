package com.rainline.racer.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.unit.min
import com.rainline.racer.engine.CameraView
import com.rainline.racer.engine.ControlMode
import com.rainline.racer.engine.QualityPreset
import com.rainline.racer.engine.TimeMode
import com.rainline.racer.vehicle.Garage
import com.rainline.racer.world.Mission
import kotlin.math.roundToInt

@Composable
internal fun Wordmark() {
    // Sized from the screen width, not the font scale, so it always stays on one line.
    BoxWithConstraints {
        val size = with(LocalDensity.current) { min(78.dp, maxWidth * 0.26f).toSp() }
        Column {
            Text("Rainline", style = Type.Display.copy(fontSize = size, lineHeight = size * 0.88f), maxLines = 1, softWrap = false)
            Box(Modifier.clip(Slant).background(Palette.Yellow).padding(horizontal = 20.dp)) {
                Text("07", style = Type.Display.copy(fontSize = size * 0.74f, lineHeight = size * 0.74f, color = Palette.Ink))
            }
        }
    }
}

@Composable
fun LoadingScreen(failure: String?) {
    Column(
        Modifier.fillMaxSize().background(Palette.Ink).safeDrawingPadding().padding(24.dp),
        verticalArrangement = Arrangement.SpaceBetween,
    ) {
        Wordmark()
        if (failure != null) {
            Text(failure, style = Type.Label.copy(color = Palette.Paper))
        } else {
            Row(verticalAlignment = Alignment.CenterVertically) {
                CircularProgressIndicator(Modifier.size(22.dp), color = Palette.Yellow, strokeWidth = 3.dp)
                Spacer(Modifier.width(14.dp))
                Text("Building the city", style = Type.Label)
            }
        }
    }
}

// --------------------------------------------------------------------------------- small controls ---

@Composable
private fun Chip(label: String, selected: Boolean, modifier: Modifier = Modifier, role: Role = Role.RadioButton, onClick: () -> Unit) {
    Box(
        modifier.heightIn(min = 44.dp).clip(Slant)
            .background(if (selected) Palette.Paper else Palette.Paper.copy(alpha = 0.15f))
            .selectable(selected, role = role, onClick = onClick).padding(horizontal = 12.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = Type.Action.copy(fontSize = 19.sp, color = if (selected) Palette.Ink else Palette.Paper), maxLines = 1)
    }
}

@Composable
private fun <T> SegRow(label: String, value: T, options: List<Pair<T, String>>, onSelect: (T) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = Type.Label, modifier = Modifier.width(84.dp))
        Row(Modifier.weight(1f).selectableGroup(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            for ((v, text) in options) Chip(text, selected = v == value, modifier = Modifier.weight(1f)) { onSelect(v) }
        }
    }
}

@Composable
private fun ToggleRow(label: String, value: Boolean, onChange: (Boolean) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = Type.Label, modifier = Modifier.width(84.dp))
        Box(
            Modifier.heightIn(min = 44.dp).clip(Slant)
                .background(if (value) Palette.Paper else Palette.Paper.copy(alpha = 0.15f))
                .toggleable(value, role = Role.Switch) { onChange(!value) }.padding(horizontal = 20.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(if (value) "On" else "Off", style = Type.Action.copy(fontSize = 19.sp, color = if (value) Palette.Ink else Palette.Paper))
        }
    }
}

@Composable
private fun SliderRow(label: String, value: Float, min: Float, max: Float, display: String, onChange: (Float) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = Type.Label, modifier = Modifier.width(84.dp))
        Slider(
            value = value, onValueChange = onChange, valueRange = min..max,
            modifier = Modifier.weight(1f),
            colors = SliderDefaults.colors(thumbColor = Palette.Yellow, activeTrackColor = Palette.Yellow, inactiveTrackColor = Palette.Paper.copy(alpha = 0.2f)),
        )
        Text(display, style = Type.Action.copy(fontSize = 18.sp), modifier = Modifier.width(52.dp).padding(start = 8.dp))
    }
}

@Composable
private fun Section(title: String, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(title.uppercase(), style = Type.Action.copy(fontSize = 17.sp, color = Palette.Yellow, letterSpacing = 1.sp))
        content()
    }
}

/** Full screen panel with a Done button. Used for Options and the Garage. */
@Composable
private fun FullPanel(title: String, onClose: () -> Unit, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxSize().background(Palette.Ink.copy(alpha = 0.97f)).safeDrawingPadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(title, style = Type.Display.copy(fontSize = 42.sp), modifier = Modifier.weight(1f))
            Box(
                Modifier.heightIn(min = 44.dp).clip(Slant).background(Palette.Paper).clickable(role = Role.Button, onClick = onClose).padding(horizontal = 22.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text("Done", style = Type.Action.copy(fontSize = 20.sp, color = Palette.Ink))
            }
        }
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(top = 8.dp, bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(22.dp),
        ) { content() }
    }
}

// ----------------------------------------------------------------------------------- main menu ---

@Composable
fun MainMenu(ui: UiState, controller: GameController) {
    Box(Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxWidth().height(300.dp).background(Brush.verticalGradient(listOf(Palette.Ink.copy(alpha = 0.85f), Color.Transparent))))
        Box(Modifier.fillMaxWidth().height(380.dp).align(Alignment.BottomCenter).background(Brush.verticalGradient(listOf(Color.Transparent, Palette.Ink.copy(alpha = 0.94f)))))
        Column(Modifier.fillMaxSize().safeDrawingPadding().padding(horizontal = 24.dp, vertical = 16.dp)) {
            Wordmark()
            Spacer(Modifier.height(12.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (ui.best > 0) Text("Best ${formatScore(ui.best)}", style = Type.Action)
                Spacer(Modifier.width(20.dp))
                CoinIcon(Modifier.size(18.dp))
                Spacer(Modifier.width(7.dp))
                Text(formatScore(ui.wallet), style = Type.Action.copy(color = Palette.Yellow))
            }
            Spacer(Modifier.height(14.dp))
            Box(Modifier.widthIn(max = 380.dp).background(Palette.Ink.copy(alpha = 0.45f)).padding(horizontal = 10.dp, vertical = 8.dp)) {
                MissionsCard(ui)
            }
            Spacer(Modifier.weight(1f))
            PrimaryButton("Play", controller::play)
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SecondaryButton("Garage", Modifier.weight(1f)) { controller.openPanel(Panel.GARAGE) }
                SecondaryButton("Options", Modifier.weight(1f)) { controller.openPanel(Panel.SETTINGS) }
            }
        }
    }
}

@Composable
fun MissionsCard(ui: UiState) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("MISSIONS", style = Type.Action.copy(fontSize = 16.sp, color = Palette.Yellow, letterSpacing = 1.sp))
        for (m in ui.missions) {
            val target = m.mission.target
            val fraction = (m.best.toFloat() / target).coerceIn(0f, 1f)
            Column {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(m.mission.title, style = Type.Action.copy(fontSize = 18.sp, color = if (m.done) Palette.Mist else Palette.Paper), modifier = Modifier.weight(1f))
                    Text(if (m.done) "Done" else "+${m.mission.reward}", style = Type.Label.copy(fontSize = 15.sp))
                }
                Spacer(Modifier.height(4.dp))
                Box(Modifier.fillMaxWidth().height(6.dp).background(Palette.Paper.copy(alpha = 0.15f))) {
                    Box(Modifier.fillMaxWidth(fraction).height(6.dp).background(if (m.done) Palette.Paper.copy(alpha = 0.5f) else Palette.Yellow))
                }
            }
        }
    }
}

// ------------------------------------------------------------------------------------- options ---

@Composable
fun SettingsScreen(ui: UiState, onClose: () -> Unit, controller: GameController) {
    FullPanel("Options", onClose) {
        Section("Graphics") {
            SegRow("Quality", ui.quality, QualityPreset.entries.map { it to it.label }, controller::chooseQuality)
            SegRow("Screen", ui.landscape, listOf(false to "Portrait", true to "Landscape"), controller::chooseLandscape)
            SegRow("Frame rate", ui.fps, listOf(30 to "30", 60 to "60"), controller::chooseFps)
            ToggleRow("Rain", ui.rain, controller::setRain)
            ToggleRow("Road mirror", ui.reflection, controller::setReflection)
            ToggleRow("Camera shake", ui.shake, controller::setShake)
            Text("Heavy effects switch themselves off on Low. The road mirror needs Medium or High.", style = Type.Label.copy(fontSize = 16.sp))
        }
        Section("Camera") {
            SegRow("View", ui.view, CameraView.entries.map { it to it.label }, controller::setView)
        }
        Section("Controls") {
            SegRow("Steering", ui.controls, ControlMode.entries.map { it to it.label }, controller::setControls)
            SliderRow("Sensitivity", ui.sensitivity, 0.6f, 1.6f, "${(ui.sensitivity * 100).roundToInt()}%") { controller.setSensitivity((it * 10).roundToInt() / 10f) }
            if (ui.controls == ControlMode.TILT) {
                Text("Hold the phone level when the run starts; that angle is straight ahead.", style = Type.Label.copy(fontSize = 16.sp))
            }
        }
        Section("Sound and feel") {
            SliderRow("Music", ui.music.toFloat(), 0f, 100f, "${ui.music}%") { controller.setMusic(it.roundToInt()) }
            SliderRow("Effects", ui.effects.toFloat(), 0f, 100f, "${ui.effects}%") { controller.setEffects(it.roundToInt()) }
            ToggleRow("Vibrate", ui.vibrate, controller::setVibrate)
        }
        Section("World") {
            SegRow("Weather", ui.timeMode, TimeMode.entries.map { it to it.label }, controller::setTimeMode)
        }
    }
}

// -------------------------------------------------------------------------------------- garage ---

@Composable
fun GarageScreen(ui: UiState, onClose: () -> Unit, controller: GameController) {
    FullPanel("Garage", onClose) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Wallet ", style = Type.Action.copy(fontSize = 22.sp, color = Palette.Mist))
            Text("${formatScore(ui.wallet)} coins", style = Type.Action.copy(fontSize = 22.sp, color = Palette.Yellow))
        }
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Garage.PAINTS.forEachIndexed { i, paint ->
                val owned = i in ui.owned
                val equipped = ui.paint == i
                Row(
                    Modifier.fillMaxWidth().background(Palette.Paper.copy(alpha = 0.08f)).padding(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.size(44.dp).clip(CircleShape).background(Color(paint.rgb[0], paint.rgb[1], paint.rgb[2])))
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text("${paint.name} 07", style = Type.Action.copy(fontSize = 22.sp), maxLines = 1)
                        Text(
                            "Top ${paint.topSpeedKmh.roundToInt()} km/h · Pull ${(paint.climb * 100).roundToInt()}%",
                            style = Type.Label.copy(fontSize = 15.sp),
                        )
                    }
                    when {
                        equipped -> Text("Equipped", style = Type.Action.copy(fontSize = 19.sp, color = Palette.Yellow), modifier = Modifier.padding(horizontal = 6.dp))
                        owned -> SmallButton("Use", enabled = true) { controller.selectPaint(i) }
                        else -> SmallButton(formatScore(paint.price), enabled = ui.wallet >= paint.price) { controller.buyPaint(i) }
                    }
                }
            }
        }
        Text("Coins you collect on a run go into the wallet, win or crash. Faster liveries climb a little harder.", style = Type.Label.copy(fontSize = 16.sp))
    }
}

@Composable
private fun SmallButton(label: String, enabled: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.heightIn(min = 44.dp).clip(Slant)
            .background(if (enabled) Palette.Yellow else Palette.Paper.copy(alpha = 0.15f))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick).padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = Type.Action.copy(fontSize = 19.sp, color = if (enabled) Palette.Ink else Palette.Mist), maxLines = 1)
    }
}

// ------------------------------------------------------------------------------------- buttons ---

@Composable
internal fun PrimaryButton(label: String, onClick: () -> Unit) {
    Box(
        Modifier.fillMaxWidth().height(66.dp).clip(Slant).background(Palette.Yellow).clickable(role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = Type.Display.copy(fontSize = 34.sp, color = Palette.Ink))
    }
}

@Composable
internal fun SecondaryButton(label: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Box(
        modifier.fillMaxWidth().heightIn(min = 52.dp).clip(Slant).background(Palette.Paper.copy(alpha = 0.15f)).clickable(role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = Type.Action.copy(fontSize = 22.sp), maxLines = 1)
    }
}

@Composable
private fun Overlay(content: @Composable () -> Unit) {
    Box(Modifier.dimmed(), contentAlignment = Alignment.Center) {
        Column(
            Modifier.widthIn(max = 420.dp).fillMaxWidth().safeDrawingPadding().padding(28.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) { content() }
    }
}

@Composable
fun PauseOverlay(controller: GameController) {
    Overlay {
        Text("Paused", style = Type.Display.copy(fontSize = 60.sp, lineHeight = 60.sp))
        Spacer(Modifier.height(12.dp))
        PrimaryButton("Resume", controller::resume)
        SecondaryButton("Restart", onClick = controller::play)
        SecondaryButton("Options", onClick = { controller.openPanel(Panel.SETTINGS) })
        SecondaryButton("Main menu", onClick = controller::openMenu)
    }
}

@Composable
fun GameOverOverlay(ui: UiState, controller: GameController) {
    Overlay {
        Text(if (ui.newBest) "New best" else "Wrecked", style = Type.Action.copy(fontSize = 28.sp, color = if (ui.newBest) Palette.Yellow else Palette.Mist))
        Text(formatScore(ui.score), style = Type.Display.copy(fontSize = 92.sp, lineHeight = 84.sp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            CoinIcon(Modifier.size(20.dp))
            Spacer(Modifier.width(8.dp))
            Text("${ui.coins}", style = Type.Action)
            Spacer(Modifier.width(28.dp))
            Text("Best ${formatScore(ui.best)}", style = Type.Action)
        }
        ui.reward?.let { r ->
            if (r.coins + r.bonus > 0) {
                val bonus = if (r.titles.isEmpty()) "" else " (${r.titles.joinToString(", ")})"
                Text("+${formatScore(r.coins + r.bonus)} coins to your wallet$bonus", style = Type.Label)
            }
        }
        Spacer(Modifier.height(12.dp))
        PrimaryButton("Restart", controller::play)
        SecondaryButton("Main menu", onClick = controller::openMenu)
    }
}
