package com.rainline.racer.world

import com.google.android.filament.Engine
import com.rainline.racer.engine.GpuMesh
import com.rainline.racer.engine.MeshBuilder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Builds the 3D urban street-tree skeletons, layered 3D leaf-sprig canopies, and 3D articulated
 * walking pedestrians (with coats, backpacks, and rain umbrellas).
 */
object StreetMeshes {

    private fun norm(x: Float, y: Float, z: Float): FloatArray {
        val l = 1f / sqrt(x * x + y * y + z * z).coerceAtLeast(1e-5f)
        return floatArrayOf(x * l, y * l, z * l)
    }

    private fun cross(a: FloatArray, b: FloatArray) = floatArrayOf(
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )

    /** Tapered 3D cylindrical segment from `a` (radius `ra`) to `b` (radius `rb`) with outward normals. */
    private fun branchSegment(
        m: MeshBuilder,
        a: FloatArray,
        b: FloatArray,
        ra: Float,
        rb: Float,
        segments: Int,
        v0: Float,
        v1: Float,
        extraY: Float = 0f,
    ) {
        val dx = b[0] - a[0]
        val dy = b[1] - a[1]
        val dz = b[2] - a[2]
        val len = sqrt(dx * dx + dy * dy + dz * dz).coerceAtLeast(1e-4f)
        val axis = floatArrayOf(dx / len, dy / len, dz / len)
        val ref = if (abs(axis[1]) < 0.9f) floatArrayOf(0f, 1f, 0f) else floatArrayOf(1f, 0f, 0f)
        val uCross = cross(ref, axis)
        val uAxis = norm(uCross[0], uCross[1], uCross[2])
        val vAxis = cross(axis, uAxis)
        val slope = (ra - rb) / len

        val base = m.vertices
        val ends = arrayOf(Triple(a, ra, v0), Triple(b, rb, v1))
        for ((c, r, vv) in ends) {
            for (s in 0..segments) {
                val th = s.toFloat() / segments * 2f * PI.toFloat()
                val ct = cos(th)
                val st = sin(th)
                val rx = uAxis[0] * ct + vAxis[0] * st
                val ry = uAxis[1] * ct + vAxis[1] * st
                val rz = uAxis[2] * ct + vAxis[2] * st
                val tx = -uAxis[0] * st + vAxis[0] * ct
                val ty = -uAxis[1] * st + vAxis[1] * ct
                val tz = -uAxis[2] * st + vAxis[2] * ct
                m.vertex(
                    c[0] + rx * r, c[1] + ry * r, c[2] + rz * r,
                    rx + axis[0] * slope, ry + axis[1] * slope, rz + axis[2] * slope,
                    tx, ty, tz,
                    (s.toFloat() / segments) * 2f, vv,
                    0f, extraY,
                )
            }
        }
        val w = segments + 1
        for (s in 0 until segments) {
            val i0 = base + s
            m.triangle(i0, i0 + 1, i0 + w)
            m.triangle(i0 + 1, i0 + w + 1, i0 + w)
        }
    }

    /** 3D tree trunk, forking boughs, and granite sidewalk tree-pit curb. */
    fun treeTrunk(engine: Engine): GpuMesh {
        val m = MeshBuilder()
        val hw = 0.68f
        val ch = 0.065f
        m.quad(
            floatArrayOf(-hw, ch, hw), floatArrayOf(hw, ch, hw), floatArrayOf(hw, ch, -hw), floatArrayOf(-hw, ch, -hw),
            floatArrayOf(0f, 0f, 1f, 0f, 1f, 1f, 0f, 1f), extraY = 1f,
        )
        val sideUv = floatArrayOf(0f, 0f, 1f, 0f, 0.95f, 0.15f, 0.05f, 0.15f)
        m.quad(floatArrayOf(-hw, 0f, hw), floatArrayOf(hw, 0f, hw), floatArrayOf(hw, ch, hw), floatArrayOf(-hw, ch, hw), sideUv, extraY = 1f)
        m.quad(floatArrayOf(hw, 0f, -hw), floatArrayOf(-hw, 0f, -hw), floatArrayOf(-hw, ch, -hw), floatArrayOf(hw, ch, -hw), sideUv, extraY = 1f)
        m.quad(floatArrayOf(hw, 0f, hw), floatArrayOf(hw, 0f, -hw), floatArrayOf(hw, ch, -hw), floatArrayOf(hw, ch, hw), sideUv, extraY = 1f)
        m.quad(floatArrayOf(-hw, 0f, -hw), floatArrayOf(-hw, 0f, hw), floatArrayOf(-hw, ch, hw), floatArrayOf(-hw, ch, -hw), sideUv, extraY = 1f)

        // Seamless single-loft organic trunk from root flare to main fork.
        loftBody(
            m,
            arrayOf(
                Ring(0.0f, 0.0f, 0.0f, 0.24f, 0.23f, 0.0f, 0f),
                Ring(0.02f, 0.45f, -0.01f, 0.172f, 0.168f, 0.8f, 0f),
                Ring(-0.015f, 1.35f, 0.015f, 0.146f, 0.144f, 1.6f, 0f),
                Ring(0.01f, 2.28f, -0.01f, 0.126f, 0.124f, 2.4f, 0f),
                Ring(0.01f, 2.34f, -0.01f, 0.02f, 0.02f, 2.5f, 0f),
            ),
            10,
        )

        class Bough(val p0: FloatArray, val p1: FloatArray, val p2: FloatArray, val r0: Float, val r1: Float, val r2: Float)
        val boughs = arrayOf(
            Bough(floatArrayOf(0.01f, 2.08f, -0.01f), floatArrayOf(0.72f, 3.22f, 0.28f), floatArrayOf(1.26f, 4.12f, 0.48f), 0.090f, 0.048f, 0.018f),
            Bough(floatArrayOf(0.01f, 2.13f, -0.01f), floatArrayOf(-0.68f, 3.30f, 0.40f), floatArrayOf(-1.18f, 4.22f, 0.64f), 0.086f, 0.046f, 0.018f),
            Bough(floatArrayOf(0.01f, 2.06f, -0.01f), floatArrayOf(-0.62f, 3.16f, -0.54f), floatArrayOf(-1.08f, 4.06f, -0.90f), 0.085f, 0.045f, 0.018f),
            Bough(floatArrayOf(0.01f, 2.14f, -0.01f), floatArrayOf(0.60f, 3.28f, -0.52f), floatArrayOf(1.06f, 4.18f, -0.86f), 0.085f, 0.045f, 0.018f),
            Bough(floatArrayOf(0.01f, 2.18f, -0.01f), floatArrayOf(0.10f, 3.42f, 0.72f), floatArrayOf(0.18f, 4.38f, 1.15f), 0.082f, 0.042f, 0.016f),
            Bough(floatArrayOf(0.01f, 2.20f, -0.01f), floatArrayOf(-0.04f, 3.60f, -0.08f), floatArrayOf(0.04f, 4.88f, 0.03f), 0.094f, 0.052f, 0.018f),
        )
        for (b in boughs) {
            branchSegment(m, b.p0, b.p1, b.r0, b.r1, 7, 2.4f, 3.4f)
            val d = norm(b.p2[0] - b.p1[0], b.p2[1] - b.p1[1], b.p2[2] - b.p1[2])
            val overlap = floatArrayOf(b.p1[0] - d[0] * 0.05f, b.p1[1] - d[1] * 0.05f, b.p1[2] - d[2] * 0.05f)
            branchSegment(m, overlap, b.p2, b.r1 * 0.96f, b.r2, 6, 3.4f, 4.3f)
        }
        return m.build(engine)
    }

    /** Lush 3D multi-cluster deciduous tree canopy with twisted vertical & angled boughs. */
    fun treeCanopy(engine: Engine): GpuMesh {
        val m = MeshBuilder()
        val crownCentre = floatArrayOf(0f, 3.85f, 0f)
        val clusters = arrayOf(
            floatArrayOf(0.0f, 4.92f, 0.0f, 1.72f),
            floatArrayOf(0.0f, 3.85f, 0.0f, 1.85f),
            floatArrayOf(1.06f, 3.88f, 0.42f, 1.66f),
            floatArrayOf(-1.02f, 3.96f, 0.56f, 1.66f),
            floatArrayOf(-0.92f, 3.76f, -0.80f, 1.62f),
            floatArrayOf(0.90f, 3.86f, -0.76f, 1.62f),
            floatArrayOf(0.16f, 4.08f, 1.02f, 1.58f),
            floatArrayOf(-0.12f, 4.16f, -0.92f, 1.54f),
            floatArrayOf(0.35f, 3.15f, 0.25f, 1.48f),
        )

        clusters.forEachIndexed { ci, cl ->
            val cx = cl[0]
            val cy = cl[1]
            val cz = cl[2]
            val size = cl[3]
            for (c in 0 until 6) {
                val az = c * 2.39996f + ci * 1.13f
                val pitch = -0.28f + (c % 4) * 0.38f
                val dir = floatArrayOf(cos(az) * cos(pitch), sin(pitch), sin(az) * cos(pitch))
                val rRaw = cross(floatArrayOf(0f, 1f, 0f), dir)
                val baseRight = norm(rRaw[0], rRaw[1], rRaw[2])
                val uRaw = cross(dir, baseRight)
                val baseUp = norm(uRaw[0], uRaw[1], uRaw[2])
                val twist = (c * 1.02f + ci * 0.5f) % PI.toFloat()
                val ct = cos(twist)
                val st = sin(twist)
                val right = floatArrayOf(baseRight[0] * ct + baseUp[0] * st, baseRight[1] * ct + baseUp[1] * st, baseRight[2] * ct + baseUp[2] * st)
                val cardUp = floatArrayOf(-baseRight[0] * st + baseUp[0] * ct, -baseRight[1] * st + baseUp[1] * ct, -baseRight[2] * st + baseUp[2] * ct)

                val ids = Array(3) { IntArray(3) }
                for (iv in 0..2) {
                    val fv = iv / 2f
                    for (iu in 0..2) {
                        val fu = iu / 2f - 0.5f
                        val arch = sin(fv * PI.toFloat()) * 0.16f - fv * fv * 0.22f - fu * fu * 0.14f
                        val px = cx + dir[0] * (fv - 0.18f) * size + right[0] * fu * size * 0.94f + cardUp[0] * arch
                        val py = cy + dir[1] * (fv - 0.18f) * size + right[1] * fu * size * 0.94f + cardUp[1] * arch
                        val pz = cz + dir[2] * (fv - 0.18f) * size + right[2] * fu * size * 0.94f + cardUp[2] * arch
                        val outDir = norm(px - crownCentre[0], py - crownCentre[1], pz - crownCentre[2])
                        val nx = cardUp[0] * 0.28f + outDir[0] * 0.72f
                        val ny = cardUp[1] * 0.28f + outDir[1] * 0.72f
                        val nz = cardUp[2] * 0.28f + outDir[2] * 0.72f
                        val dx = px - crownCentre[0]
                        val dy = (py - crownCentre[1]) * 0.85f
                        val dz = pz - crownCentre[2]
                        val dist = sqrt(dx * dx + dy * dy + dz * dz)
                        val exposure = ((dist - 0.45f) / 1.85f).coerceIn(0.08f, 1f)
                        ids[iv][iu] = m.vertex(px, py, pz, nx, ny, nz, right[0], right[1], right[2], iu / 2f, 1f - iv / 2f, 0f, exposure)
                    }
                }
                for (iv in 0 until 2) {
                    for (iu in 0 until 2) {
                        val a = ids[iv][iu]
                        val b = ids[iv][iu + 1]
                        val d = ids[iv + 1][iu]
                        val e = ids[iv + 1][iu + 1]
                        m.triangle(a, b, e)
                        m.triangle(a, e, d)
                    }
                }
            }
        }
        return m.build(engine)
    }

    private class Ring(val x: Float, val y: Float, val z: Float, val rx: Float, val rz: Float, val zone: Float, val part: Float)

    private fun loftBody(m: MeshBuilder, rings: Array<Ring>, segments: Int) {
        val base = m.vertices
        rings.forEachIndexed { k, r ->
            val prev = rings[max(0, k - 1)]
            val next = rings[min(rings.size - 1, k + 1)]
            val dy = next.y - prev.y
            val dr = ((next.rx + next.rz) - (prev.rx + prev.rz)) * 0.5f
            val ny = -dr / max(abs(dy), 0.005f)

            for (s in 0..segments) {
                val th = s.toFloat() / segments * 2f * PI.toFloat()
                val st = sin(th)
                val ct = cos(th)
                val px = r.x + st * r.rx
                val pz = r.z + ct * r.rz
                val nx = st / max(r.rx, 0.002f)
                val nz = ct / max(r.rz, 0.002f)
                m.vertex(px, r.y, pz, nx, ny, nz, ct * r.rx, 0f, -st * r.rz, s.toFloat() / segments, r.zone, 0f, r.part)
            }
        }
        val w = segments + 1
        for (k in 0 until rings.size - 1) {
            for (s in 0 until segments) {
                val a = base + k * w + s
                m.triangle(a, a + 1, a + w)
                m.triangle(a + 1, a + w + 1, a + w)
            }
        }
    }

    /** 3D articulated walking human with coat, hair, sneakers, backpack, and domed rain umbrella. */
    fun pedestrian(engine: Engine): GpuMesh {
        val m = MeshBuilder()

        // 0. Torso / Coat + Neck + 3D Head + Hair Cap
        loftBody(
            m,
            arrayOf(
                Ring(0f, 0.75f, 0.0f, 0.01f, 0.01f, 0.5f, 0.05f),
                Ring(0f, 0.76f, 0.0f, 0.172f, 0.118f, 0.5f, 0.05f),
                Ring(0f, 0.92f, 0.0f, 0.158f, 0.106f, 0.5f, 0.05f),
                Ring(0f, 1.10f, 0.005f, 0.154f, 0.104f, 0.5f, 0.05f),
                Ring(0f, 1.28f, 0.01f, 0.188f, 0.118f, 0.5f, 0.05f),
                Ring(0f, 1.41f, 0.0f, 0.212f, 0.106f, 0.5f, 0.05f),
                Ring(0f, 1.47f, 0.0f, 0.102f, 0.086f, 0.5f, 0.05f),
                Ring(0f, 1.48f, 0.005f, 0.054f, 0.056f, 0.1f, 0.05f),
                Ring(0f, 1.54f, 0.010f, 0.052f, 0.055f, 0.1f, 0.05f),
                Ring(0f, 1.58f, 0.016f, 0.082f, 0.096f, 0.1f, 0.05f),
                Ring(0f, 1.65f, 0.014f, 0.088f, 0.104f, 0.1f, 0.05f),
                Ring(0f, 1.72f, 0.008f, 0.072f, 0.086f, 0.1f, 0.05f),
                Ring(0f, 1.745f, 0.004f, 0.005f, 0.005f, 0.1f, 0.05f),
            ),
            10,
        )
        loftBody(
            m,
            arrayOf(
                Ring(0f, 1.57f, -0.022f, 0.076f, 0.082f, 0.3f, 0.05f),
                Ring(0f, 1.65f, -0.012f, 0.094f, 0.106f, 0.3f, 0.05f),
                Ring(0f, 1.725f, -0.004f, 0.082f, 0.096f, 0.3f, 0.05f),
                Ring(0f, 1.76f, -0.002f, 0.006f, 0.006f, 0.3f, 0.05f),
            ),
            10,
        )

        // 1 & 2. Left & Right Arms
        for ((side, partId) in arrayOf(-1f to 1f, 1f to 2f)) {
            val sx = side * 0.205f
            loftBody(
                m,
                arrayOf(
                    Ring(sx, 0.78f, 0.055f, 0.004f, 0.004f, 0.1f, partId + 0.92f),
                    Ring(sx, 0.80f, 0.055f, 0.032f, 0.038f, 0.1f, partId + 0.90f),
                    Ring(sx, 0.86f, 0.045f, 0.030f, 0.034f, 0.1f, partId + 0.82f),
                    Ring(sx, 0.87f, 0.042f, 0.045f, 0.046f, 0.5f, partId + 0.78f),
                    Ring(sx, 1.12f, 0.010f, 0.053f, 0.054f, 0.5f, partId + 0.45f),
                    Ring(sx, 1.38f, 0.0f, 0.064f, 0.064f, 0.5f, partId + 0.06f),
                    Ring(sx, 1.42f, 0.0f, 0.006f, 0.006f, 0.5f, partId + 0.02f),
                ),
                8,
            )
        }

        // 3 & 4. Left & Right Legs + Sneakers
        for ((side, partId) in arrayOf(-1f to 3f, 1f to 4f)) {
            val hx = side * 0.095f
            loftBody(
                m,
                arrayOf(
                    Ring(hx, 0.0f, 0.038f, 0.005f, 0.005f, 0.85f, partId + 0.94f),
                    Ring(hx, 0.008f, 0.038f, 0.052f, 0.118f, 0.85f, partId + 0.94f),
                    Ring(hx, 0.055f, 0.032f, 0.050f, 0.110f, 0.85f, partId + 0.91f),
                    Ring(hx, 0.092f, 0.006f, 0.045f, 0.055f, 0.85f, partId + 0.87f),
                    Ring(hx, 0.10f, 0.0f, 0.048f, 0.052f, 0.70f, partId + 0.85f),
                    Ring(hx, 0.47f, 0.008f, 0.060f, 0.064f, 0.70f, partId + 0.46f),
                    Ring(hx, 0.86f, 0.0f, 0.080f, 0.084f, 0.70f, partId + 0.04f),
                    Ring(hx, 0.89f, 0.0f, 0.008f, 0.008f, 0.70f, partId + 0.02f),
                ),
                8,
            )
        }

        // 5. Backpack
        loftBody(
            m,
            arrayOf(
                Ring(0f, 1.00f, -0.155f, 0.006f, 0.006f, 0.95f, 5.1f),
                Ring(0f, 1.02f, -0.155f, 0.132f, 0.066f, 0.95f, 5.1f),
                Ring(0f, 1.24f, -0.160f, 0.136f, 0.072f, 0.95f, 5.1f),
                Ring(0f, 1.36f, -0.145f, 0.108f, 0.054f, 0.95f, 5.1f),
                Ring(0f, 1.38f, -0.140f, 0.006f, 0.006f, 0.95f, 5.1f),
            ),
            8,
        )

        // 6. 3D Rain Umbrella + Shaft
        branchSegment(m, floatArrayOf(0.19f, 1.06f, 0.44f), floatArrayOf(0.04f, 1.98f, 0.06f), 0.010f, 0.008f, 5, 0.85f, 0.85f, 6.1f)
        loftBody(
            m,
            arrayOf(
                Ring(0.04f, 1.81f, 0.06f, 0.54f, 0.54f, 0.95f, 6.1f),
                Ring(0.04f, 1.82f, 0.06f, 0.55f, 0.55f, 0.95f, 6.1f),
                Ring(0.04f, 1.91f, 0.06f, 0.42f, 0.42f, 0.95f, 6.1f),
                Ring(0.04f, 1.98f, 0.06f, 0.18f, 0.18f, 0.95f, 6.1f),
                Ring(0.04f, 2.01f, 0.06f, 0.008f, 0.008f, 0.95f, 6.1f),
            ),
            10,
        )

        return m.build(engine)
    }
}
