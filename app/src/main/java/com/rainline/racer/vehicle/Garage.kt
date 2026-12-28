package com.rainline.racer.vehicle

/**
 * The garage: four liveries for the number 07 car, bought with coins collected on runs. The works
 * paints pull slightly harder and rev a little higher.
 */
object Garage {
    class Paint(
        val name: String,
        /** Linear RGB. */
        val rgb: FloatArray,
        val price: Int,
        val topSpeedKmh: Float,
        /** Acceleration multiplier. */
        val climb: Float,
    )

    val PAINTS: List<Paint> = listOf(
        Paint("Signal Yellow", floatArrayOf(1.0f, 0.5f, 0.012f), 0, 220f, 1.0f),
        Paint("Cobalt", floatArrayOf(0.02f, 0.42f, 0.95f), 800, 221f, 1.03f),
        Paint("Ember", floatArrayOf(0.85f, 0.05f, 0.03f), 1500, 222f, 1.05f),
        Paint("Pearl", floatArrayOf(0.78f, 0.8f, 0.78f), 2600, 224f, 1.07f),
    )

    fun paint(index: Int): Paint = PAINTS.getOrElse(index) { PAINTS[0] }
}
