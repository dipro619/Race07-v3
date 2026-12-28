package com.rainline.racer.world

import com.google.android.filament.Box
import com.rainline.racer.engine.Layers
import com.rainline.racer.engine.MeshBuilder
import com.rainline.racer.engine.SceneContext
import com.rainline.racer.engine.Transform
import kotlin.math.sin

/**
 * Draws the coin pool: a thick gold disc with a raised rim and an additive halo, so coins read
 * against lit shop fronts and reflected light. All coins share one mesh and one material, which
 * Filament batches into a draw call.
 */
class CoinRenderer(private val context: SceneContext) {
    private val pose = Transform()
    private val coins: IntArray
    private val glows: IntArray

    init {
        // Disc with a raised rim, 8 cm thick so it never disappears when seen edge-on.
        val mesh = MeshBuilder().tube(
            floatArrayOf(
                0.02f, -0.04f, 0.36f, -0.04f, 0.40f, -0.07f, 0.50f, -0.07f, 0.53f, -0.04f,
                0.53f, 0.04f, 0.50f, 0.07f, 0.40f, 0.07f, 0.36f, 0.04f, 0.02f, 0.04f,
            ),
            28, MeshBuilder.Axis.Z,
        ).build(context.engine)
        val gold = context.instance("solid").apply {
            setParameter("baseColor", 1f, 0.62f, 0.16f)
            setParameter("metallic", 1f)
            setParameter("roughness", 0.24f)
            setParameter("emissive", 1.9f, 0.95f, 0.12f)
        }
        // Camera-facing halo, one per coin.
        val haloMesh = MeshBuilder().quad(
            floatArrayOf(-1f, -1f, 0f), floatArrayOf(1f, -1f, 0f), floatArrayOf(1f, 1f, 0f), floatArrayOf(-1f, 1f, 0f),
        ).build(context.engine)
        val halo = context.instance("glow").apply {
            setParameter("color", 1f, 0.56f, 0.15f)
            setParameter("size", 1.2f)
            setParameter("opacity", 0.42f)
        }
        coins = IntArray(WorldConfig.COIN_POOL) {
            context.renderable(mesh, gold, Box(0f, 0f, 0f, 0.62f, 0.62f, 0.62f)).also(context::hide)
        }
        glows = IntArray(WorldConfig.COIN_POOL) {
            context.renderable(haloMesh, halo, Box(0f, 0f, 0f, 2f, 2f, 0.2f), layer = Layers.EFFECTS, priority = 2, culling = false)
                .also(context::hide)
        }
    }

    fun update(pool: CoinPool, playerDistance: Double, time: Float) {
        for (i in coins.indices) {
            val coin = pool.coins[i]
            if (!coin.active) {
                context.hide(coins[i])
                context.hide(glows[i])
                continue
            }
            val z = (playerDistance - coin.distance).toFloat()
            val bob = 1f + sin(time * 3f + i) * 0.07f
            // Sways more than it spins: the coin shows its face most of the time, and its thick rim
            // and halo carry the rest.
            pose.identity()
                .translate(coin.x + Road.bend(z), bob, z)
                .rotateY(sin(time * 3.6f + i * 0.45f) * 1.05f)
                .rotateX(0.24f)
                .scale(1.15f, 1.15f, 1.6f)
            context.place(coins[i], pose)
            pose.identity().translate(coin.x + Road.bend(z), bob, z)
            context.place(glows[i], pose)
        }
    }
}
