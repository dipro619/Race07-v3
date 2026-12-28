package com.rainline.racer.world

import com.google.android.filament.Box
import com.google.android.filament.MaterialInstance
import com.google.android.filament.gltfio.FilamentInstance
import com.rainline.racer.engine.Layers
import com.rainline.racer.engine.MeshBuilder
import com.rainline.racer.engine.SceneContext
import com.rainline.racer.engine.Transform
import com.rainline.racer.engine.readOrNull
import com.rainline.racer.vehicle.CarEffects
import com.rainline.racer.vehicle.GltfLibrary
import kotlin.math.PI

/**
 * Draws the traffic pool. traffic.glb is instanced once per pool slot and every slot holds all four
 * vehicle types; only the one in use is in the scene, so respawning never loads or allocates.
 */
class TrafficRenderer(private val context: SceneContext, gltf: GltfLibrary) {
    private class Slot(val root: Int, val nodes: IntArray, val paint: List<MaterialInstance>, val paintParameter: String) {
        var type: VehicleType? = null
        var colour = -1
    }

    private val pose = Transform()
    private val shadows: IntArray
    private val slots: List<Slot> = loadModels(gltf) ?: buildPlaceholders()

    init {
        val mesh = CarEffects.shadowQuad().build(context.engine)
        val material = context.instance("shadow").apply { setParameter("opacity", 0.82f) }
        shadows = IntArray(WorldConfig.TRAFFIC_POOL) {
            context.renderable(mesh, material, Box(0f, 0f, 0f, 1f, 0.1f, 1f), layer = Layers.EFFECTS, priority = 5)
        }
    }

    fun update(pool: TrafficPool, playerDistance: Double, visible: Boolean) {
        for (i in slots.indices) {
            val slot = slots[i]
            val vehicle = pool.vehicles[i]
            if (!vehicle.active || !visible) {
                context.hide(slot.root)
                context.hide(shadows[i])
                continue
            }
            dress(slot, vehicle)
            val z = (playerDistance - vehicle.distance).toFloat()
            pose.identity().translate(vehicle.x + Road.bend(z), 0f, z).rotateY(PI.toFloat() - vehicle.yaw)
            context.place(slot.root, pose)
            pose.translate(0f, 0.012f, 0f).scale(vehicle.type.halfWidth + 0.29f, 1f, vehicle.type.halfLength + 0.5f)
            context.place(shadows[i], pose)
        }
    }

    private fun dress(slot: Slot, vehicle: TrafficVehicle) {
        if (slot.type != vehicle.type) {
            slot.type = vehicle.type
            slot.nodes.forEachIndexed { k, node ->
                if (k == vehicle.type.ordinal) context.scene.addEntity(node) else context.scene.removeEntity(node)
            }
        }
        val colour = when (vehicle.type) {
            VehicleType.TAXI -> TAXI
            VehicleType.BUS -> BUS
            VehicleType.RICKSHAW -> RICKSHAW
            else -> vehicle.colour
        }
        if (slot.colour != colour) {
            slot.colour = colour
            val c = COLOURS[colour]
            for (m in slot.paint) {
                if (slot.paintParameter == "baseColorFactor") m.setParameter("baseColorFactor", c[0], c[1], c[2], 1f)
                else m.setParameter(slot.paintParameter, c[0], c[1], c[2])
            }
        }
    }

    private fun loadModels(gltf: GltfLibrary): List<Slot>? {
        val file = context.assets.readOrNull("models/traffic.glb") ?: return null
        val instances = arrayOfNulls<FilamentInstance>(WorldConfig.TRAFFIC_POOL)
        val asset = gltf.loader.createInstancedAsset(file, instances) ?: return null
        gltf.track(asset)
        gltf.resources.loadResources(asset)
        asset.releaseSourceData()
        return instances.filterNotNull().map { instance ->
            val byName = instance.entities.associateBy { asset.getName(it) }
            val nodes = VehicleType.entries.map { byName.getValue(it.node) }.toIntArray()
            val paintOnly = instance.materialInstances.filter { it.name == "TrafficPaint" }
                .ifEmpty { instance.materialInstances.toList() }
            Slot(instance.root, nodes, paintOnly, "baseColorFactor")
        }
    }

    /** Plain boxes, only used if traffic.glb is missing. */
    private fun buildPlaceholders(): List<Slot> {
        val engine = context.engine
        val meshes = VehicleType.entries.map { t ->
            val height = if (t.ordinal < 2) 1.3f else 2.6f
            MeshBuilder()
                .box(0f, height / 2f + 0.2f, 0f, t.halfWidth * 2f, height, t.halfLength * 2f)
                .build(engine)
        }
        return List(WorldConfig.TRAFFIC_POOL) {
            val paint = context.instance("solid").apply {
                setParameter("metallic", 0.2f)
                setParameter("roughness", 0.4f)
                setParameter("emissive", 0.02f, 0.02f, 0.02f)
                setParameter("baseColor", 0.5f, 0.5f, 0.5f)
            }
            val root = context.entity().also(engine.transformManager::create)
            val nodes = meshes.map { mesh ->
                context.renderable(mesh, paint, Box(0f, 1.5f, 0f, 1.3f, 1.6f, 4.7f), addToScene = false).also { context.parent(it, root) }
            }.toIntArray()
            Slot(root, nodes, listOf(paint), "baseColor")
        }
    }

    private companion object {
        /** Realistic metallic paints in linear RGB, plus fixed liveries for taxis, buses and rickshaws. */
        val COLOURS = arrayOf(
            floatArrayOf(0.74f, 0.76f, 0.78f), floatArrayOf(0.022f, 0.024f, 0.028f),
            floatArrayOf(0.44f, 0.022f, 0.020f), floatArrayOf(0.025f, 0.11f, 0.34f),
            floatArrayOf(0.42f, 0.44f, 0.47f), floatArrayOf(0.11f, 0.12f, 0.14f),
            floatArrayOf(0.02f, 0.16f, 0.11f), floatArrayOf(0.34f, 0.26f, 0.16f),
            floatArrayOf(0.92f, 0.50f, 0.015f), floatArrayOf(0.05f, 0.26f, 0.42f),
            floatArrayOf(0.02f, 0.34f, 0.09f),
        )
        const val TAXI = 8
        const val BUS = 9
        const val RICKSHAW = 10
    }
}
