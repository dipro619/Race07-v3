package com.rainline.racer.engine

/** Camera framings. All three sit back and aim well down the road, so the car stays small. */
enum class CameraView(val label: String) {
    CHASE("Chase"),
    FAR("Far"),
    HOOD("Hood"),
}

/** How the player steers. Brake and nitro pedals are always on screen. */
enum class ControlMode(val label: String) {
    TOUCH("Screen"),
    BUTTONS("Buttons"),
    TILT("Tilt"),
}

/** Weather and light. One scene is graded three ways. */
enum class TimeMode(val label: String) {
    NIGHT("Night"),
    DAY("Day"),
    FOG("Fog"),
}
