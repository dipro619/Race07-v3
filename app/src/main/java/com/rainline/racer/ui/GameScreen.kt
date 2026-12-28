package com.rainline.racer.ui

import android.view.SurfaceView
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import com.rainline.racer.world.Phase

/** The Filament surface with Compose on top. */
@Composable
fun GameScreen(controller: GameController) {
    val ui = controller.ui

    BackHandler(enabled = ui.panel != Panel.NONE) { controller.closePanel() }
    BackHandler(enabled = ui.panel == Panel.NONE && ui.phase == Phase.RUNNING) { controller.pause() }
    BackHandler(enabled = ui.panel == Panel.NONE && (ui.phase == Phase.PAUSED || ui.gameOver)) { controller.openMenu() }

    Box(Modifier.fillMaxSize()) {
        if (!ui.ready) {
            LoadingScreen(ui.failure)
            return@Box
        }
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { SurfaceView(it).also(controller::attachSurface) },
            onRelease = { controller.detachSurface() },
        )
        if (ui.panel == Panel.SETTINGS) {
            SettingsScreen(ui, controller::closePanel, controller)
            return@Box
        }
        if (ui.panel == Panel.GARAGE) {
            GarageScreen(ui, controller::closePanel, controller)
            return@Box
        }
        AnimatedVisibility(ui.phase == Phase.MENU, enter = fadeIn(), exit = fadeOut()) {
            MainMenu(ui, controller)
        }
        AnimatedVisibility(ui.phase == Phase.RUNNING && !ui.gameOver, enter = fadeIn(), exit = fadeOut()) {
            Hud(ui, controller)
        }
        AnimatedVisibility(ui.phase == Phase.PAUSED, enter = fadeIn(), exit = fadeOut()) {
            PauseOverlay(controller)
        }
        AnimatedVisibility(ui.gameOver, enter = fadeIn(), exit = fadeOut()) {
            GameOverOverlay(ui, controller)
        }
    }
}

/** Shared dimming behind overlays. */
internal fun Modifier.dimmed() = fillMaxSize().background(Palette.Ink.copy(alpha = 0.74f))
