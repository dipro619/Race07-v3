package com.rainline.racer.storage

import android.content.Context
import com.rainline.racer.engine.CameraView
import com.rainline.racer.engine.ControlMode
import com.rainline.racer.engine.QualityPreset
import com.rainline.racer.engine.TimeMode
import com.rainline.racer.world.Mission

/**
 * Best score, progress and every option in SharedPreferences. Local file, no network, survives
 * restarts and app updates.
 */
class GamePreferences(context: Context) {
    private val store = context.applicationContext.getSharedPreferences("rainline", Context.MODE_PRIVATE)

    // ------------------------------------------------------------------------------------- record ---

    val bestScore: Int get() = store.getInt(BEST_SCORE, 0)

    /** Stores the score if it beats the current best. Returns true for a new record. */
    fun submitScore(score: Int): Boolean {
        if (score <= bestScore) return false
        store.edit().putInt(BEST_SCORE, score).apply()
        return true
    }

    // ------------------------------------------------------------------------------------ graphics ---

    var quality: QualityPreset
        get() = QualityPreset.from(store.getString(QUALITY, null))
        set(value) = store.edit().putString(QUALITY, value.name).apply()

    /** 30 or 60. */
    var fpsLimit: Int
        get() = if (store.getInt(FPS, 30) == 30) 30 else 60
        set(value) = store.edit().putInt(FPS, if (value == 30) 30 else 60).apply()

    var landscape: Boolean
        get() = store.getBoolean("landscape", false)
        set(value) = store.edit().putBoolean("landscape", value).apply()

    var rain: Boolean
        get() = store.getBoolean(RAIN, true)
        set(value) = store.edit().putBoolean(RAIN, value).apply()

    var reflection: Boolean
        get() = store.getBoolean(REFLECTION, false)
        set(value) = store.edit().putBoolean(REFLECTION, value).apply()

    var cameraShake: Boolean
        get() = store.getBoolean(SHAKE, true)
        set(value) = store.edit().putBoolean(SHAKE, value).apply()

    var timeMode: TimeMode
        get() = enumOr(store.getString(TIME, null), TimeMode.NIGHT)
        set(value) = store.edit().putString(TIME, value.name).apply()

    // -------------------------------------------------------------------------------------- camera ---

    var cameraView: CameraView
        get() = enumOr(store.getString(VIEW, null), CameraView.CHASE)
        set(value) = store.edit().putString(VIEW, value.name).apply()

    // ------------------------------------------------------------------------------------ controls ---

    var controls: ControlMode
        get() = enumOr(store.getString(CONTROLS, null), ControlMode.TOUCH)
        set(value) = store.edit().putString(CONTROLS, value.name).apply()

    /** Steering gain, 0.6 to 1.6. */
    var sensitivity: Float
        get() = store.getFloat(SENSITIVITY, 1f).coerceIn(0.6f, 1.6f)
        set(value) = store.edit().putFloat(SENSITIVITY, value.coerceIn(0.6f, 1.6f)).apply()

    // --------------------------------------------------------------------------------------- sound ---

    var musicVolume: Int
        get() = store.getInt(MUSIC, 55).coerceIn(0, 100)
        set(value) = store.edit().putInt(MUSIC, value.coerceIn(0, 100)).apply()

    var effectsVolume: Int
        get() = store.getInt(EFFECTS, 85).coerceIn(0, 100)
        set(value) = store.edit().putInt(EFFECTS, value.coerceIn(0, 100)).apply()

    var vibrate: Boolean
        get() = store.getBoolean(VIBRATE, true)
        set(value) = store.edit().putBoolean(VIBRATE, value).apply()

    // ------------------------------------------------------------------------------------- garage ---

    var wallet: Int
        get() = store.getInt(WALLET, 0).coerceAtLeast(0)
        set(value) = store.edit().putInt(WALLET, value.coerceAtLeast(0)).apply()

    /** Owned paint indices. Index 0 is free and always owned. */
    val ownedPaints: MutableSet<Int>
        get() = store.getString(OWNED, "0").orEmpty().split(',').mapNotNull { it.toIntOrNull() }.toMutableSet().apply { add(0) }

    fun own(index: Int): Boolean = index in ownedPaints

    fun addOwnedPaint(index: Int) {
        val own = ownedPaints
        own.add(index)
        store.edit().putString(OWNED, own.sorted().joinToString(",")).apply()
    }

    var paint: Int
        get() = store.getInt(PAINT, 0)
        set(value) = store.edit().putInt(PAINT, value).apply()

    // ----------------------------------------------------------------------------------- missions ---

    fun missionDone(mission: Mission): Boolean = store.getBoolean("mission.${mission.id}.done", false)

    fun missionBest(mission: Mission): Int = store.getInt("mission.${mission.id}.best", 0).coerceIn(0, mission.target)

    fun recordMission(mission: Mission, value: Int): Boolean {
        val done = missionDone(mission)
        val best = maxOf(missionBest(mission), value.coerceIn(0, mission.target))
        store.edit()
            .putInt("mission.${mission.id}.best", best)
            .putBoolean("mission.${mission.id}.done", done || value >= mission.target)
            .apply()
        return !done && value >= mission.target
    }

    private inline fun <reified T : Enum<T>> enumOr(name: String?, fallback: T): T =
        enumValues<T>().firstOrNull { it.name == name } ?: fallback

    private companion object {
        const val BEST_SCORE = "bestScore"
        const val QUALITY = "quality"
        const val FPS = "fps"
        const val RAIN = "rain"
        const val REFLECTION = "reflection"
        const val SHAKE = "shake"
        const val TIME = "timeMode"
        const val VIEW = "cameraView"
        const val CONTROLS = "controls"
        const val SENSITIVITY = "sensitivity"
        const val MUSIC = "musicVolume"
        const val EFFECTS = "effectsVolume"
        const val VIBRATE = "vibrate"
        const val WALLET = "wallet"
        const val OWNED = "ownedPaints"
        const val PAINT = "paint"
    }
}
