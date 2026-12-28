package com.rainline.racer.engine

import com.rainline.racer.vehicle.PlayerVehicle
import com.rainline.racer.vehicle.approach
import com.rainline.racer.world.Phase
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.sin

/** One frame of camera state in world space (the car sits at z = 0 and drives towards -z). */
class CameraShot {
    var eyeX = 0.0
    var eyeY = 3.4
    var eyeZ = 8.2
    var targetX = 0.0
    var targetY = 0.9
    var targetZ = -12.0
    var upX = 0.0
    var upY = 1.0
    var fov = 62.0

    companion object {
        const val NEAR = 0.1
        const val FAR = 900.0
    }
}

/**
 * Camera for three views: chase, far and hood. All of them sit well back and aim further down the
 * road than a bumper cam, so the car stays small in frame and the traffic ahead is readable early.
 * The lens widens with speed and nitro, which adds rumble when camera shake is on. While the menu is
 * open the camera sweeps slowly around the car.
 */
class ChaseCamera {
    val shot = CameraShot()

    var view = CameraView.CHASE
    var shakeEnabled = true

    private var menuBlend = 1f
    private var sweep = 0.43f
    private var shake = 0f
    private var followX = -1.75f
    private var fov = 62f
    private var time = 0f

    fun jolt() {
        shake = 1f
    }

    fun update(car: PlayerVehicle, phase: Phase, dt: Float) {
        time += dt
        menuBlend += ((if (phase == Phase.MENU) 1f else 0f) - menuBlend) * approach(3.2f, dt)
        // Swings from side to side behind the car, so the city ahead is always the backdrop.
        sweep = (sweep + dt * 0.17f) % (2f * PI.toFloat())
        shake *= exp(-dt * 4.5f)
        followX += (car.x * 0.86f - followX) * approach(7f, dt)

        val fast = min(1.1f, car.speed / 61f)
        val far = view == CameraView.FAR
        val hood = view == CameraView.HOOD
        val baseFov = if (far) 56f else if (hood) 66f else 61f
        val wide = baseFov + fast * 7f + car.boost * 12f - car.brake * 2f
        fov += (wide - fov) * approach(5f, dt)

        // Shake: the crash jolt always plays; speed and nitro rumble can be switched off.
        val amp = shake * 0.24f + if (shakeEnabled) car.boost * 0.05f * (0.4f + fast) + fast * 0.006f else 0f
        val jx = (sin(time * 71f) + sin(time * 113f + 2f) * 0.5f) * amp
        val jy = (sin(time * 83f + 1f) + sin(time * 127f) * 0.5f) * amp

        val k = menuBlend * menuBlend * (3f - 2f * menuBlend)
        fun mix(chase: Float, menu: Float) = (chase + (menu - chase) * k).toDouble()
        val orbit = sin(sweep) * 0.95f
        val menuX = car.x + sin(orbit) * 6.4f
        val menuY = 1.75f + sin(sweep * 2f) * 0.3f
        val menuZ = cos(orbit) * 6.4f

        if (hood) {
            shot.eyeX = mix(car.x + car.yaw * 0.3f + jx * 0.35f, menuX)
            shot.eyeY = mix(1.12f - car.pitch * 0.8f + jy * 0.35f, menuY)
            shot.eyeZ = mix(-1.05f, menuZ)
            shot.targetX = mix(car.x + car.lateral * 0.12f + car.yaw * 6f + jx * 0.5f, car.x)
            shot.targetY = mix(0.98f - car.pitch * 3f, 0.15f)
            shot.targetZ = mix(-16f, 0f)
            shot.upX = mix(car.roll * 0.6f, 0f)
        } else {
            val back = (if (far) 11.4f else 8.3f) + car.boost * 0.9f
            shot.eyeX = mix(followX + jx, menuX)
            shot.eyeY = mix(if (far) 4.8f + jy else 3.5f + jy, menuY)
            shot.eyeZ = mix(back, menuZ)
            shot.targetX = mix(followX + car.lateral * 0.05f + jx * 0.5f, car.x)
            shot.targetY = mix(if (far) 0.8f else 0.95f, 0.15f)
            shot.targetZ = mix(if (far) -17f else -12.5f, 0f)
            shot.upX = mix(car.roll * 0.35f, 0f)
        }
        shot.fov = mix(fov, 58f)
    }
}
