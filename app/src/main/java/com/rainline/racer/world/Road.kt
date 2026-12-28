package com.rainline.racer.world

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** Visual road bends. Game rules stay in straight road coordinates; only drawing is shifted. */
object Road {
    private const val SECTION = 350.0
    var distance = 0.0

    /** Sideways shift at world z (negative is ahead). Zero at the car. */
    fun bend(z: Float): Float {
        val d = (-z).coerceIn(0f, 220f)
        val u = (distance % SECTION) / SECTION
        val ease = sin(PI * u).let { it * it }.toFloat()
        return when (((distance / SECTION).toInt()) % 4) {
            1 -> 0.0012f * ease * d * d
            2 -> -0.0012f * ease * d * d
            3 -> {
                val k = 2.0 * PI / 140.0
                val s = distance * k
                (3.0 * ease * (sin(s + d * k) - sin(s) - d * k * cos(s))).toFloat()
            }
            else -> 0f
        }
    }
}
