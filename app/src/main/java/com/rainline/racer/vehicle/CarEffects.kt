package com.rainline.racer.vehicle

import com.google.android.filament.Box
import com.google.android.filament.LightManager
import com.rainline.racer.engine.Layers
import com.rainline.racer.engine.MeshBuilder
import com.rainline.racer.engine.SceneContext
import com.rainline.racer.engine.TimeMode
import com.rainline.racer.engine.Transform
import kotlin.math.cos
import kotlin.math.sin
import kotlin.random.Random

/**
 * Everything around the car that is not the car: lights, beams, nitro flames, tyre spray, contact
 * shadow, brake flares and the smoke and sparks of a crash.
 */
class CarEffects(private val context: SceneContext, model: CarModel) {
    private val pose = Transform()

    private val flameMaterial = context.instance("flame")
    private val sprayMaterial = context.instance("spray")
    private val beamMaterial = context.instance("shaft")
    private val flareMaterial = context.instance("glow")
    private val smokeMaterial = context.instance("smoke")
    private val sparksMaterial = context.instance("sparks")
    private val flames: IntArray
    private val nozzles = model.nozzles
    private val flares: IntArray
    private val beam: Int
    private val spray: Int
    private val shadow: Int
    private val smoke: Int
    private val sparks: Int
    private val headlight = context.entity()
    private val keyLight = context.entity()
    private val nitroLight = context.entity()

    init {
        val engine = context.engine

        val flame = MeshBuilder()
            .tube(floatArrayOf(0.045f, 0f, 0.085f, 0.18f, 0.075f, 0.5f, 0.045f, 0.95f, 0.004f, 1.45f), 14, MeshBuilder.Axis.Z)
            .build(engine)
        flames = IntArray(nozzles.size) {
            context.renderable(flame, flameMaterial, Box(0f, 0f, 0.8f, 0.4f, 0.4f, 1.2f), culling = false)
        }

        // Two additive halos that swell when the brakes are on.
        flareMaterial.setParameter("color", 1f, 0.07f, 0.03f)
        flareMaterial.setParameter("size", 0.42f)
        flareMaterial.setParameter("opacity", 0.08f)
        val quad = MeshBuilder().quad(
            floatArrayOf(-1f, -1f, 0f), floatArrayOf(1f, -1f, 0f), floatArrayOf(1f, 1f, 0f), floatArrayOf(-1f, 1f, 0f),
        ).build(engine)
        flares = IntArray(2) {
            context.renderable(quad, flareMaterial, Box(0f, 0f, 2.1f, 1.2f, 1f, 0.4f), layer = Layers.EFFECTS, priority = 1, culling = false)
        }

        val beams = MeshBuilder()
        for (x in floatArrayOf(-0.68f, 0.68f)) {
            beams.tube(floatArrayOf(0.07f, -2.15f, 0.55f, -5.5f, 1.15f, -10f, 1.9f, -16f), 20, MeshBuilder.Axis.Z, cx = x, cy = 0.56f)
        }
        beamMaterial.setParameter("offset", 0f, 0f, 0f)
        beamMaterial.setParameter("spacing", 0f)
        beamMaterial.setParameter("falloff", 2.4f)
        beamMaterial.setParameter("color", 0.09f, 0.105f, 0.12f)
        beam = context.renderable(beams.build(engine), beamMaterial, Box(0f, 0.6f, -9f, 3f, 3f, 9f), layer = Layers.EFFECTS, culling = false)

        sprayMaterial.setParameter("wheel", 0.82f, 0.08f, 1.55f)
        sprayMaterial.setParameter("tint", 0.3f, 0.35f, 0.38f)
        spray = context.renderable(sprayMesh().build(engine), sprayMaterial, Box(0f, 1f, 6f, 4f, 3f, 8f), layer = Layers.EFFECTS, culling = false)

        shadow = context.renderable(
            shadowQuad().build(engine),
            context.instance("shadow").apply { setParameter("opacity", 0.82f) },
            Box(0f, 0f, 0f, 1f, 0.1f, 1f), layer = Layers.EFFECTS, priority = 5,
        )

        // Crash smoke (soft fading puffs) and sparks (short hot streaks), both GPU-animated.
        smokeMaterial.setParameter("tint", 0.36f, 0.37f, 0.39f)
        smokeMaterial.setParameter("age", 99f)
        smokeMaterial.setParameter("opacity", 0f)
        sparksMaterial.setParameter("age", 99f)
        sparksMaterial.setParameter("opacity", 0f)
        smoke = context.renderable(burst(44, 0.0f, 1.0f).build(engine), smokeMaterial, Box(0f, 2f, -1f, 6f, 4f, 8f), layer = Layers.EFFECTS, priority = 1, culling = false)
        sparks = context.renderable(burst(36, -1.0f, 1.0f).build(engine), sparksMaterial, Box(0f, 2f, -1f, 6f, 4f, 8f), layer = Layers.EFFECTS, priority = 1, culling = false)

        LightManager.Builder(LightManager.Type.SPOT)
            .color(0.86f, 0.93f, 1f).intensity(4200f)
            .position(0f, 0.7f, -2f).direction(0f, -0.1f, -1f)
            .falloff(70f).spotLightCone(0.16f, 0.42f)
            .build(engine, headlight)
        // Soft key light that rides above the camera so the paint always reads.
        LightManager.Builder(LightManager.Type.SPOT)
            .color(1f, 0.9f, 0.78f).intensity(1500f)
            .position(0f, 5f, 5.6f).direction(0f, -0.62f, -0.78f)
            .falloff(13f).spotLightCone(0.2f, 0.44f)
            .build(engine, keyLight)
        LightManager.Builder(LightManager.Type.POINT)
            .color(0.35f, 0.55f, 1f).intensity(0f)
            .position(0f, 0.5f, 3f).falloff(9f)
            .build(engine, nitroLight)
        context.scene.addEntities(intArrayOf(headlight, keyLight, nitroLight))
    }

    fun update(car: PlayerVehicle, rig: CarRig, time: Float, mode: TimeMode, crashed: Boolean) {
        // Nitro flames scale with the smoothed boost value.
        val power = car.boost * (1f + sin(time * 40f) * 0.06f)
        flameMaterial.setParameter("power", power)
        flameMaterial.setParameter("time", time)
        for (i in flames.indices) {
            if (car.boost > 0.02f) {
                // Model space faces +Z, the chassis frame faces -Z.
                val n = nozzles[i]
                context.place(flames[i], pose.set(rig.chassis).translate(-n[0], n[1], -n[2]))
            } else {
                context.hide(flames[i])
            }
        }

        // Brake flares: the two glow sprites sit where the tail lamps are.
        flareMaterial.setParameter("opacity", 0.07f + car.brake * 0.55f)
        flareMaterial.setParameter("size", 0.34f + car.brake * 0.22f)
        for (i in flares.indices) {
            val side = if (i == 0) -0.72f else 0.72f
            context.place(flares[i], pose.set(rig.chassis).translate(side, 0.78f, 2.1f))
        }

        if (mode == TimeMode.DAY) beamMaterial.setParameter("color", 0.028f, 0.032f, 0.036f)
        else beamMaterial.setParameter("color", 0.09f, 0.105f, 0.12f)
        context.place(beam, rig.chassis)
        sprayMaterial.setParameter("time", time)
        sprayMaterial.setParameter("speed", car.speed)
        sprayMaterial.setParameter("strength", ((car.speed - 8f) / 34f).coerceIn(0f, 1f) * 0.62f)
        context.place(spray, rig.ground)
        context.place(shadow, pose.set(rig.ground).translate(0f, 0.012f, 0f).scale(1.28f, 1f, 2.75f))

        // Crash smoke and sparks play out from the moment of impact.
        val age = if (crashed) car.crashTime else 99f
        smokeMaterial.setParameter("age", age)
        smokeMaterial.setParameter("opacity", if (crashed) 0.62f else 0f)
        smokeMaterial.setParameter("origin", car.x, 0.75f, -1.2f)
        sparksMaterial.setParameter("age", age)
        sparksMaterial.setParameter("opacity", if (crashed) 1f else 0f)
        sparksMaterial.setParameter("origin", car.x, 0.9f, -1.4f)

        val lights = context.engine.lightManager
        val turn = sin(car.yaw)
        lights.getInstance(headlight).let {
            lights.setPosition(it, car.x + turn * 2f, 0.75f, -2.1f)
            lights.setDirection(it, turn, -0.09f - car.pitch, -cos(car.yaw))
        }
        lights.setPosition(lights.getInstance(keyLight), car.x, 5f, 5.6f)
        lights.getInstance(nitroLight).let {
            lights.setPosition(it, car.x, 0.6f, 3.1f)
            lights.setIntensity(it, car.boost * (170f + sin(time * 60f) * 35f))
        }
    }

    private fun sprayMesh(): MeshBuilder {
        val random = Random(77)
        val m = MeshBuilder()
        repeat(96) { i ->
            val x = random.nextFloat()
            val y = random.nextFloat()
            val z = random.nextFloat()
            val phase = random.nextFloat()
            val side = if (i % 2 == 0) -1f else 1f
            val base = m.vertices
            for (c in 0 until 4) {
                val u = if (c == 1 || c == 2) 1f else 0f
                val v = if (c >= 2) 1f else 0f
                m.vertex(x, y, z, 0f, 0f, 1f, 1f, 0f, 0f, u, v, side, phase)
            }
            m.triangle(base, base + 1, base + 2)
            m.triangle(base, base + 2, base + 3)
        }
        return m
    }

    /** [count] sprites, each a quad with its own random seed stored in the position. */
    private fun burst(count: Int, uMin: Float, uMax: Float): MeshBuilder {
        val random = Random(9001 + count)
        val m = MeshBuilder()
        val corners = floatArrayOf(uMin, 0f, uMax, 0f, uMax, 1f, uMin, 1f)
        repeat(count) {
            val x = random.nextFloat()
            val y = random.nextFloat()
            val z = random.nextFloat()
            val base = m.vertices
            for (c in 0 until 4) m.vertex(x, y, z, 0f, 0f, 1f, 1f, 0f, 0f, corners[c * 2], corners[c * 2 + 1])
            m.triangle(base, base + 1, base + 2)
            m.triangle(base, base + 2, base + 3)
        }
        return m
    }

    companion object {
        fun shadowQuad(): MeshBuilder = MeshBuilder().quad(
            floatArrayOf(-1f, 0f, 1f), floatArrayOf(1f, 0f, 1f), floatArrayOf(1f, 0f, -1f), floatArrayOf(-1f, 0f, -1f),
        )
    }
}
