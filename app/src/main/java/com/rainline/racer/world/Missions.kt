package com.rainline.racer.world

/**
 * Three simple missions, each judged on the best single run. Progress is measured as the best run
 * so far, capped at the target, and the reward goes into the wallet once.
 */
enum class Mission(val id: String, val title: String, val target: Int, val reward: Int) {
    COINS("coins", "Collect 25 coins in one run", 25, 300),
    SPEED("speed", "Reach 200 km/h", 200, 250),
    DISTANCE("distance", "Drive 3 km in one run", 3000, 450),
}
