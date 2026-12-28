package com.rainline.racer

import com.rainline.racer.vehicle.Garage
import com.rainline.racer.vehicle.PlayerVehicle
import com.rainline.racer.world.DriverInput
import com.rainline.racer.world.GameWorld
import com.rainline.racer.world.Mission
import com.rainline.racer.world.Phase
import com.rainline.racer.world.VehicleType
import com.rainline.racer.world.WorldConfig
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.max

/** Rules added with the options pass: traffic variety, garage tuning and mission targets. */
class OptionsTest {
    private val dt = 1f / 60f

    /** Steers for the open lane of the nearest row ahead, the way a careful player would. */
    private fun drive(world: GameWorld, seconds: Int, onFrame: (GameWorld) -> Unit = {}) {
        val input = DriverInput()
        world.start()
        repeat(seconds * 60) { frame ->
            val next = world.traffic.vehicles
                .filter { it.active && it.distance > world.player.distance - 8 }
                .minByOrNull { it.distance }
            val lane = WorldConfig.LANES[next?.openLane ?: 1]
            input.steer = ((lane - world.player.x) * 0.8f).coerceIn(-1f, 1f)
            world.update(dt, input)
            onFrame(world)
            if (frame >= 0) assertEquals(Phase.RUNNING, world.phase)
        }
    }

    @Test
    fun `traffic shows saloons, taxis, vans, buses, trucks and rickshaws`() {
        val world = GameWorld(4)
        val seen = HashSet<VehicleType>()
        drive(world, 45) { w -> w.traffic.vehicles.forEach { if (it.active) seen += it.type } }
        assertEquals(VehicleType.entries.toSet(), seen)
    }

    @Test
    fun `a garage livery pulls harder and revs higher`() {
        val stock = PlayerVehicle().apply { reset() }
        val tuned = PlayerVehicle().apply {
            reset()
            val paint = Garage.paint(3)
            tune(paint.topSpeedKmh, paint.climb)
        }
        val input = DriverInput()
        repeat(60 * 25) {
            stock.drive(dt, input)
            tuned.drive(dt, input)
        }
        assertTrue("tuned ${tuned.kmh} vs stock ${stock.kmh}", tuned.kmh > stock.kmh + 0.5f)
        assertTrue(Garage.paint(3).topSpeedKmh > WorldConfig.TOP_SPEED_KMH)
        assertEquals(WorldConfig.TOP_SPEED_KMH, Garage.paint(0).topSpeedKmh, 0f)
        assertEquals(0, Garage.paint(0).price)
        assertTrue(Garage.PAINTS.zipWithNext().all { (a, b) -> a.price < b.price && a.topSpeedKmh < b.topSpeedKmh })
    }

    @Test
    fun `a clean run can reach every mission target`() {
        val world = GameWorld(9)
        var top = 0f
        drive(world, 240) { w -> top = max(top, w.player.kmh) }
        for (mission in Mission.entries) {
            val value = when (mission) {
                Mission.COINS -> world.coinCount
                Mission.SPEED -> top.toInt()
                Mission.DISTANCE -> world.player.distance.toInt()
            }
            assertTrue("${mission.title}: best run reached $value", value >= mission.target)
        }
        assertTrue(Mission.entries.all { it.reward > 0 })
    }
}
