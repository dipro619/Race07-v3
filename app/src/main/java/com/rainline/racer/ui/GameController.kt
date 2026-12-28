package com.rainline.racer.ui

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log
import android.view.SurfaceView
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.rainline.racer.audio.GameAudio
import com.rainline.racer.engine.CameraView
import com.rainline.racer.engine.ChaseCamera
import com.rainline.racer.engine.ControlMode
import com.rainline.racer.engine.GameTextures
import com.rainline.racer.engine.QualityPreset
import com.rainline.racer.engine.RenderLoop
import com.rainline.racer.engine.SceneRenderer
import com.rainline.racer.engine.TimeMode
import com.rainline.racer.storage.GamePreferences
import com.rainline.racer.vehicle.Garage
import com.rainline.racer.world.DriverInput
import com.rainline.racer.world.GameWorld
import com.rainline.racer.world.Mission
import com.rainline.racer.world.Phase
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

enum class Panel { NONE, SETTINGS, GARAGE }

class MissionUi(val mission: Mission, val done: Boolean, val best: Int)

class Reward(val coins: Int, val bonus: Int, val titles: List<String>)

/** Everything Compose reads. Values only change when the rounded number changes. */
@Stable
class UiState {
    var ready by mutableStateOf(false)
        internal set
    var failure by mutableStateOf<String?>(null)
        internal set
    var phase by mutableStateOf(Phase.MENU)
        internal set
    var panel by mutableStateOf(Panel.NONE)
        internal set
    var kmh by mutableIntStateOf(0)
        internal set
    var score by mutableIntStateOf(0)
        internal set
    var coins by mutableIntStateOf(0)
        internal set
    var nitro by mutableFloatStateOf(1f)
        internal set
    var boosting by mutableStateOf(false)
        internal set
    var gameOver by mutableStateOf(false)
        internal set
    var best by mutableIntStateOf(0)
        internal set
    var newBest by mutableStateOf(false)
        internal set
    var reward by mutableStateOf<Reward?>(null)
        internal set

    // Options.
    var quality by mutableStateOf(QualityPreset.MEDIUM)
        internal set
    var fps by mutableIntStateOf(30)
    var landscape by mutableStateOf(false)
        internal set
    var rain by mutableStateOf(true)
        internal set
    var reflection by mutableStateOf(true)
        internal set
    var shake by mutableStateOf(true)
        internal set
    var timeMode by mutableStateOf(TimeMode.NIGHT)
        internal set
    var view by mutableStateOf(CameraView.CHASE)
        internal set
    var controls by mutableStateOf(ControlMode.TOUCH)
        internal set
    var sensitivity by mutableFloatStateOf(1f)
        internal set
    var music by mutableIntStateOf(55)
        internal set
    var effects by mutableIntStateOf(85)
        internal set
    var vibrate by mutableStateOf(true)
        internal set

    // Progress.
    var wallet by mutableIntStateOf(0)
        internal set
    var paint by mutableIntStateOf(0)
        internal set
    var owned by mutableStateOf(setOf(0))
        internal set
    var missions by mutableStateOf(emptyList<MissionUi>())
        internal set
}

/**
 * Connects the simulation, renderer, audio, storage and UI. Lives as long as the activity. Every
 * setter writes through to [GamePreferences], so options and progress survive restarts.
 */
class GameController(private val context: Context, scope: CoroutineScope) : SensorEventListener {
    val ui = UiState()

    private val input = DriverInput()
    private val prefs = GamePreferences(context)
    private val audio = GameAudio()
    private val world = GameWorld(seed = System.nanoTime().toInt())
    private val loop = RenderLoop(::frame)
    private var renderer: SceneRenderer? = null
    private var resumed = false
    private var leftHeld = false
    private var rightHeld = false
    private var drawDebt = 0f

    // Tilt steering: the accelerometer's x axis is zeroed at the start of each run.
    private val sensors = context.getSystemService(SensorManager::class.java)
    private var tiltZero = Float.NaN
    private var tilt = 0f
    private val vibrator: Vibrator? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) context.getSystemService(VibratorManager::class.java)?.defaultVibrator
        else @Suppress("DEPRECATION") context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator

    init {
        ui.quality = prefs.quality
        ui.fps = prefs.fpsLimit
        ui.landscape = prefs.landscape
        ui.rain = prefs.rain
        ui.reflection = prefs.reflection
        ui.shake = prefs.cameraShake
        ui.timeMode = prefs.timeMode
        ui.view = prefs.cameraView
        ui.controls = prefs.controls
        ui.sensitivity = prefs.sensitivity
        ui.music = prefs.musicVolume
        ui.effects = prefs.effectsVolume
        ui.vibrate = prefs.vibrate
        ui.wallet = prefs.wallet
        ui.paint = prefs.paint.takeIf { prefs.own(it) } ?: 0
        ui.owned = prefs.ownedPaints
        ui.best = prefs.bestScore
        ui.missions = readMissions()
        audio.setVolumes(ui.music, ui.effects)

        scope.launch {
            try {
                val started = SystemClock.elapsedRealtime()
                val textures = GameTextures.generate()
                val generated = SystemClock.elapsedRealtime()
                renderer = SceneRenderer(context, textures).also { applyAll(it) }
                Log.i("Rainline", "textures ${generated - started} ms, scene ${SystemClock.elapsedRealtime() - generated} ms")
                ui.ready = true
                if (resumed) begin()
            } catch (e: RuntimeException) {
                Log.e("Rainline", "could not start the renderer", e)
                ui.failure = "This device could not start the 3D engine. OpenGL ES 3.0 is required."
            }
        }
    }

    /** Pushes every stored option into a freshly built renderer. */
    private fun applyAll(scene: SceneRenderer) {
        scene.setQuality(ui.quality)
        scene.setRainEnabled(ui.rain)
        scene.setReflectionEnabled(ui.reflection)
        scene.setTimeMode(ui.timeMode)
        scene.viewMode = ui.view
        scene.shakeEnabled = ui.shake
        scene.setPaint(Garage.paint(ui.paint).rgb)
        tuneCar()
    }

    private fun tuneCar() {
        val paint = Garage.paint(ui.paint)
        world.player.tune(paint.topSpeedKmh, paint.climb)
    }

    private fun readMissions(): List<MissionUi> = Mission.entries.map { MissionUi(it, prefs.missionDone(it), prefs.missionBest(it)) }

    // ---------------------------------------------------------------------------------- lifecycle ---

    fun onResume() {
        resumed = true
        if (ui.ready) begin()
        sensors?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)?.let { sensors.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME) }
    }

    /** Frames and sound start together, once there is a scene to show. */
    private fun begin() {
        loop.start()
        if (ui.effects > 0 || ui.music > 0) audio.start()
    }

    fun onPause() {
        resumed = false
        pause()
        loop.stop()
        audio.stop()
        sensors?.unregisterListener(this)
    }

    fun onDestroy() {
        loop.stop()
        audio.stop()
        sensors?.unregisterListener(this)
        renderer?.destroy()
        renderer = null
    }

    fun attachSurface(view: SurfaceView) = renderer?.attach(view)

    fun detachSurface() = renderer?.detach()

    // ------------------------------------------------------------------------------------ actions ---

    fun play() {
        releasePedals()
        tiltZero = Float.NaN
        ui.newBest = false
        ui.reward = null
        ui.panel = Panel.NONE
        tuneCar()
        world.start()
        publish()
    }

    fun pause() {
        releasePedals()
        world.pause()
        publish()
    }

    fun resume() {
        world.resume()
        publish()
    }

    fun openMenu() {
        releasePedals()
        ui.panel = Panel.NONE
        world.toMenu()
        publish()
    }

    fun openPanel(panel: Panel) {
        releasePedals()
        ui.panel = panel
    }

    fun closePanel() {
        ui.panel = Panel.NONE
        if (ui.phase == Phase.PAUSED) loop.start()
    }

    // ------------------------------------------------------------------------------------ options ---

    fun chooseQuality(preset: QualityPreset) {
        ui.quality = preset
        prefs.quality = preset
        renderer?.setQuality(preset)
    }

    fun chooseLandscape(on: Boolean) {
        ui.landscape = on
        prefs.landscape = on
    }

    fun chooseFps(fps: Int) {
        ui.fps = if (fps == 30) 30 else 60
        prefs.fpsLimit = ui.fps
        drawDebt = 0f
    }

    fun setRain(enabled: Boolean) {
        ui.rain = enabled
        prefs.rain = enabled
        renderer?.setRainEnabled(enabled)
    }

    fun setReflection(enabled: Boolean) {
        ui.reflection = enabled
        prefs.reflection = enabled
        renderer?.setReflectionEnabled(enabled)
    }

    fun setShake(enabled: Boolean) {
        ui.shake = enabled
        prefs.cameraShake = enabled
        renderer?.shakeEnabled = enabled
    }

    fun setTimeMode(mode: TimeMode) {
        ui.timeMode = mode
        prefs.timeMode = mode
        renderer?.setTimeMode(mode)
    }

    fun setView(view: CameraView) {
        ui.view = view
        prefs.cameraView = view
        renderer?.viewMode = view
    }

    fun setControls(mode: ControlMode) {
        releasePedals()
        ui.controls = mode
        prefs.controls = mode
        tiltZero = Float.NaN
        tilt = 0f
    }

    fun setSensitivity(value: Float) {
        ui.sensitivity = value.coerceIn(0.6f, 1.6f)
        prefs.sensitivity = ui.sensitivity
    }

    fun setMusic(value: Int) {
        ui.music = value.coerceIn(0, 100)
        prefs.musicVolume = ui.music
        audio.setVolumes(ui.music, ui.effects)
        if ((ui.music > 0 || ui.effects > 0) && ui.ready) audio.start()
    }

    fun setEffects(value: Int) {
        ui.effects = value.coerceIn(0, 100)
        prefs.effectsVolume = ui.effects
        audio.setVolumes(ui.music, ui.effects)
        if ((ui.music > 0 || ui.effects > 0) && ui.ready) audio.start()
    }

    fun setVibrate(enabled: Boolean) {
        ui.vibrate = enabled
        prefs.vibrate = enabled
    }

    // ------------------------------------------------------------------------------------- garage ---

    fun buyPaint(index: Int) {
        val paint = Garage.paint(index)
        if (index in ui.owned || ui.wallet < paint.price) return
        ui.wallet -= paint.price
        prefs.wallet = ui.wallet
        prefs.addOwnedPaint(index)
        ui.owned = prefs.ownedPaints
        selectPaint(index)
    }

    fun selectPaint(index: Int) {
        if (index !in ui.owned) return
        ui.paint = index
        prefs.paint = index
        renderer?.setPaint(Garage.paint(index).rgb)
        tuneCar()
    }

    // ------------------------------------------------------------------------------------ controls ---

    fun holdLeft(held: Boolean) {
        leftHeld = held
        steer()
    }

    fun holdRight(held: Boolean) {
        rightHeld = held
        steer()
    }

    fun holdBrake(held: Boolean) {
        input.brake = held
    }

    fun holdNitro(held: Boolean) {
        input.nitro = held
    }

    private fun steer() {
        input.steer = if (ui.controls == ControlMode.TILT) tilt else (if (rightHeld) 1f else 0f) - (if (leftHeld) 1f else 0f)
    }

    private fun releasePedals() {
        leftHeld = false
        rightHeld = false
        input.release()
    }

    override fun onSensorChanged(event: SensorEvent) {
        if (ui.controls != ControlMode.TILT) return
        val x = event.values.getOrElse(0) { 0f }
        if (tiltZero.isNaN()) tiltZero = x
        // Tilting about 14 degrees gives full lock; the setting scales the response.
        val raw = ((x - tiltZero) / SensorManager.GRAVITY_EARTH / 0.24f).coerceIn(-1f, 1f) * ui.sensitivity
        tilt = if (abs(raw) < 0.07f) 0f else raw.coerceIn(-1f, 1f)
        if (world.phase == Phase.RUNNING) input.steer = tilt
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit

    private fun buzz(ms: Long) {
        if (!ui.vibrate) return
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) vibrator?.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE))
            else @Suppress("DEPRECATION") vibrator?.vibrate(ms)
        } catch (_: RuntimeException) {
            // Devices without a vibrator simply skip this.
        }
    }

    // --------------------------------------------------------------------------------------- frame ---

    private fun frame(frameTimeNanos: Long, dt: Float) {
        val scene = renderer ?: return
        world.update(dt, input)

        if (world.coinsThisFrame > 0) {
            audio.coin()
            buzz(8)
        }
        if (world.crashedThisFrame) {
            scene.jolt()
            audio.crash()
            buzz(120)
            settleRun()
        }
        val car = world.player
        audio.drive(
            speed = car.speed,
            load = if (car.brake > 0.3f) 0f else 0.55f + 0.45f * car.boost,
            boost = car.boost,
            level = when (world.phase) {
                Phase.RUNNING -> 1f
                Phase.MENU -> 0.35f
                Phase.CRASHED -> 0.25f
                Phase.PAUSED -> 0f
            },
        )

        // At 30 fps the world still updates every vsync but the GPU only draws every other one.
        drawDebt += dt
        if (drawDebt >= (if (ui.fps == 60) 0.015f else 0.030f)) {
            scene.render(world, frameTimeNanos, if (world.phase == Phase.PAUSED) 0f else drawDebt)
            drawDebt = 0f
        }
        publish()
    }

    /** Wallet, missions and record are written the moment a run ends. */
    private fun settleRun() {
        val player = world.player
        val kmh = player.kmh
        var bonus = 0
        val earned = ArrayList<String>()
        for (mission in Mission.entries) {
            val value = when (mission) {
                Mission.COINS -> world.coinCount
                Mission.SPEED -> kmh.roundToInt()
                Mission.DISTANCE -> player.distance.toInt()
            }
            if (prefs.recordMission(mission, value)) {
                bonus += mission.reward
                earned += "${mission.title} +${mission.reward}"
            }
        }
        val coins = world.coinCount
        if (coins + bonus > 0) {
            ui.wallet += coins + bonus
            prefs.wallet = ui.wallet
        }
        ui.newBest = prefs.submitScore(world.score)
        ui.best = prefs.bestScore
        ui.reward = Reward(coins, bonus, earned)
        ui.missions = readMissions()
    }

    private fun publish() {
        val car = world.player
        ui.phase = world.phase
        ui.kmh = car.kmh.roundToInt()
        ui.score = world.score
        ui.coins = world.coinCount
        ui.nitro = (car.nitro * 100f).roundToInt() / 100f
        ui.boosting = car.boosting
        // Let the crash play out before covering it.
        ui.gameOver = world.phase == Phase.CRASHED && car.crashTime > 1.1f
    }
}
