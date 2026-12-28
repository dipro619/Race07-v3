package com.rainline.racer.world

import com.google.android.filament.Box
import com.rainline.racer.engine.CameraShot
import com.rainline.racer.engine.Layers
import com.rainline.racer.engine.MeshBuilder
import com.rainline.racer.engine.QualityPreset
import com.rainline.racer.engine.SceneContext
import kotlin.random.Random

/**
 * Rain in one draw call. Streaks live in a box that wraps around the camera and move entirely in the
 * vertex shader; the CPU only uploads the wind vector and a running offset.
 */
class RainRenderer(private val context: SceneContext) {
    private val material = context.instance("rain").apply {
        setParameter("extent", EXTENT[0], EXTENT[1], EXTENT[2])
        setParameter("opacity", 0.2f)
    }
    /** Streak count -> entity that draws that many streaks. */
    private val variants = LinkedHashMap<Int, Int>()
    private var current: Int? = null
    private val travel = FloatArray(3)

    init {
        val random = Random(4242)
        val streaks = QualityPreset.entries.maxOf { it.rainStreaks }
        val m = MeshBuilder()
        repeat(streaks) {
            val x = random.nextFloat()
            val y = random.nextFloat()
            val z = random.nextFloat()
            val base = m.vertices
            for (c in 0 until 4) {
                val u = if (c == 1 || c == 2) 1f else -1f
                val v = if (c >= 2) 1f else 0f
                m.vertex(x, y, z, 0f, 0f, 1f, 1f, 0f, 0f, u, v)
            }
            m.triangle(base, base + 1, base + 2)
            m.triangle(base, base + 2, base + 3)
        }
        val mesh = m.build(context.engine)
        // Each preset draws a prefix of the same mesh.
        // Built in descending order so the mesh is long enough for every preset: one cached entity
        // per distinct streak count, each drawing a prefix of the same mesh.
        for (preset in QualityPreset.entries.sortedByDescending { it.rainStreaks }) {
            if (variants.containsKey(preset.rainStreaks)) continue
            variants[preset.rainStreaks] = context.renderable(
                mesh, material, Box(0f, 4f, -10f, 20f, 20f, 40f),
                layer = Layers.EFFECTS, culling = false, indexCount = preset.rainStreaks * 6, addToScene = false,
            )
        }
    }

    /** Shows the streak count for [preset], or nothing when rain is switched off. */
    fun setQuality(preset: QualityPreset, enabled: Boolean) {
        current?.let(context.scene::removeEntity)
        current = if (enabled) variants[preset.rainStreaks] else null
        current?.let(context.scene::addEntity)
    }

    fun update(shot: CameraShot, carSpeed: Float, dt: Float) {
        // Falls at 11 m/s and rushes the lens at road speed.
        val vx = 0.7f
        val vy = -11f
        val vz = carSpeed * 0.85f
        travel[0] = (travel[0] + vx * dt) % EXTENT[0]
        travel[1] = (travel[1] + vy * dt) % EXTENT[1]
        travel[2] = (travel[2] + vz * dt) % EXTENT[2]
        material.setParameter("travel", travel[0], travel[1], travel[2])
        material.setParameter("velocity", vx, vy, vz)
        material.setParameter("centre", shot.eyeX.toFloat(), shot.eyeY.toFloat() + 0.5f, shot.eyeZ.toFloat() - 13f)
    }

    private companion object {
        val EXTENT = floatArrayOf(18f, 13f, 34f)
    }
}
