package org.rhea.workspace

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.BitmapFactory
import android.graphics.Camera
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.view.View
import android.view.animation.LinearInterpolator
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

internal enum class BrandMark { OLYMPUS, RHEA, IRIS, ARCA, SCRINIUM, DRIVE, MEGA, TELEGRAM, CLOUD, PIXIV, FILES, CATALOG }

/**
 * The module marks, drawn on a 100 × 100 canvas and animated on a shared 4.8 s cycle, like the
 * web SVGs. They stand still, showing the finished logo, when Android animators are disabled.
 */
internal class BrandMarkView(context: Context, private val mark: BrandMark) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val path = Path()
    private val box = RectF()
    private val camera = Camera()
    private val matrix3d = Matrix()
    private var cycle: ValueAnimator? = null
    private var time = 0f
    private var intro = 1f
    private var started = 0L

    private val drive = if (mark == BrandMark.DRIVE) context.getDrawable(R.drawable.brand_drive) else null
    private val mega = if (mark == BrandMark.MEGA) context.getDrawable(R.drawable.brand_mega) else null
    private val disc = if (mark == BrandMark.TELEGRAM) context.getDrawable(R.drawable.brand_telegram_disc) else null
    private val plane = if (mark == BrandMark.TELEGRAM) context.getDrawable(R.drawable.brand_telegram_plane) else null
    private val pixiv = if (mark == BrandMark.PIXIV) context.getDrawable(R.drawable.brand_pixiv) else null
    private val face = when (mark) {
        BrandMark.RHEA -> BitmapFactory.decodeResource(resources, R.drawable.rhea_original)
        BrandMark.OLYMPUS -> BitmapFactory.decodeResource(resources, R.drawable.olympus_original)
        else -> null
    }
    private val faceDim = if (mark == BrandMark.RHEA) BitmapFactory.decodeResource(resources, R.drawable.rhea_original_dim) else null

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (windowVisibility == VISIBLE) start()
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        if (visibility == VISIBLE && isAttachedToWindow) start() else stop()
    }

    override fun onDetachedFromWindow() {
        stop()
        super.onDetachedFromWindow()
    }

    private fun start() {
        if (cycle != null || !ValueAnimator.areAnimatorsEnabled()) return
        started = System.currentTimeMillis()
        intro = 0f
        cycle = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = CYCLE
            repeatCount = ValueAnimator.INFINITE
            interpolator = LinearInterpolator()
            addUpdateListener {
                time = it.animatedValue as Float
                intro = ((System.currentTimeMillis() - started) / INTRO).coerceIn(0f, 1f)
                invalidate()
            }
            start()
        }
    }

    private fun stop() {
        cycle?.cancel()
        cycle = null
        time = 0f
        intro = 1f
    }

    override fun onDraw(canvas: Canvas) {
        val side = minOf(width, height).toFloat()
        canvas.translate((width - side) / 2f, (height - side) / 2f)
        canvas.scale(side / 100f, side / 100f)
        paint.shader = null
        paint.alpha = 255
        paint.strokeCap = Paint.Cap.ROUND
        paint.strokeJoin = Paint.Join.ROUND
        when (mark) {
            BrandMark.OLYMPUS -> olympus(canvas)
            BrandMark.RHEA -> rhea(canvas)
            BrandMark.IRIS -> iris(canvas)
            BrandMark.ARCA -> arca(canvas)
            BrandMark.SCRINIUM -> scrinium(canvas)
            BrandMark.DRIVE -> drive(canvas)
            BrandMark.MEGA -> mega(canvas)
            BrandMark.TELEGRAM -> telegram(canvas)
            BrandMark.CLOUD -> cloud(canvas)
            BrandMark.PIXIV -> pixiv(canvas)
            BrandMark.FILES -> files(canvas)
            BrandMark.CATALOG -> catalog(canvas)
        }
    }

    /** Piecewise-linear keyframes with an eased hand-off, given as time/value pairs. */
    private fun key(vararg stops: Float): Float {
        if (time <= stops[0]) return stops[1]
        var index = 2
        while (index < stops.size) {
            if (time <= stops[index]) {
                val span = stops[index] - stops[index - 2]
                val t = if (span <= 0f) 1f else (time - stops[index - 2]) / span
                val eased = t * t * (3 - 2 * t)
                return stops[index - 1] + (stops[index + 1] - stops[index - 1]) * eased
            }
            index += 2
        }
        return stops.last()
    }

    private fun fill(color: Int) {
        paint.shader = null
        paint.style = Paint.Style.FILL
        paint.color = color
    }

    private fun stroke(color: Int, width: Float) {
        paint.shader = null
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = width
        paint.color = color
    }

    private fun alpha(value: Float) {
        paint.alpha = (value.coerceIn(0f, 1f) * 255).toInt()
    }

    private fun tile(canvas: Canvas, background: Int, ring: Int?) {
        fill(background)
        canvas.drawRoundRect(0f, 0f, 100f, 100f, 23f, 23f, paint)
        if (ring == null) return
        stroke(ring, 3f)
        box.set(6f, 6f, 94f, 94f)
        canvas.drawArc(box, -90f, 360f * intro, false, paint)
    }

    private fun glow(canvas: Canvas, x: Float, y: Float, radius: Float, color: Int, strength: Float) {
        if (strength <= 0f || radius <= 0f) return
        paint.style = Paint.Style.FILL
        paint.shader = RadialGradient(x, y, radius, color, color and 0x00FFFFFF, Shader.TileMode.CLAMP)
        alpha(strength)
        canvas.drawCircle(x, y, radius, paint)
        paint.shader = null
        paint.alpha = 255
    }

    private fun keyhole(canvas: Canvas, color: Int, y: Float, radius: Float, bottom: Float) {
        fill(color)
        canvas.drawCircle(50f, y, radius, paint)
        path.rewind()
        path.moveTo(50f - radius * .5f, y + radius * .5f)
        path.lineTo(50f + radius * .5f, y + radius * .5f)
        path.lineTo(50f + radius * .85f, bottom)
        path.lineTo(50f - radius * .85f, bottom)
        path.close()
        canvas.drawPath(path, paint)
    }

    private fun rhea(canvas: Canvas) {
        box.set(0f, 0f, 100f, 100f)
        faceDim?.let { canvas.drawBitmap(it, null, box, paint) }
        alpha(key(0f, 1f, .5f, 0f, 1f, 1f))
        face?.let { canvas.drawBitmap(it, null, box, paint) }
        paint.alpha = 255
        antenna(canvas, 11.3f, 16.3f, 21.3f)
        glow(canvas, 50f, 61f, 16f, 0xFFFFF3C4.toInt(), key(.45f, 0f, .60f, .55f, .80f, 0f))
        satellite(canvas, 52.3f, 32.3f, .18f, .72f)
    }

    /** The mountain of dots lights up from the left slope to the summit and down the other side. */
    private fun olympus(canvas: Canvas) {
        box.set(0f, 0f, 100f, 100f)
        face?.let { canvas.drawBitmap(it, null, box, paint) }
        antenna(canvas, 14.3f, 19.3f, 24f)
        if (cycle != null && time in .08f..0.62f) {
            val at = (time - .08f) / .54f * (RIDGE.size / 2 - 1)
            val index = at.toInt().coerceAtMost(RIDGE.size / 2 - 2)
            val step = at - index
            val x = RIDGE[index * 2] + (RIDGE[index * 2 + 2] - RIDGE[index * 2]) * step
            val y = RIDGE[index * 2 + 1] + (RIDGE[index * 2 + 3] - RIDGE[index * 2 + 1]) * step
            glow(canvas, x, y, 11f, 0xFFFFF6CF.toInt(), 1f)
        }
        glow(canvas, 50f, 38f, 20f, 0xFFFFE9A6.toInt(), key(.62f, 0f, .70f, .85f, .90f, 0f))
        satellite(canvas, 54.3f, 31.5f, .20f, .80f)
    }

    /** The three antenna dots pulse one after the other, from the ring outwards. */
    private fun antenna(canvas: Canvas, top: Float, middle: Float, bottom: Float) {
        if (cycle == null) return
        for ((index, y) in listOf(bottom, middle, top).withIndex()) {
            val phase = (time * 2f - index * .14f + 1f) % 1f
            glow(canvas, 50f, y, 6f, 0xFFFFEFB0.toInt(), if (phase < .5f) sin(phase * 2f * PI.toFloat()) else 0f)
        }
    }

    /** A point of light that goes once around the golden ring, starting at the antenna. */
    private fun satellite(canvas: Canvas, centre: Float, radius: Float, from: Float, to: Float) {
        if (cycle == null || time < from || time > to) return
        canvas.save()
        canvas.rotate(key(from, 0f, to, 360f), 50f, centre)
        glow(canvas, 50f, centre - radius, 9f, 0xFFFFD166.toInt(), 1f)
        fill(0xFFFFF6CF.toInt())
        canvas.drawCircle(50f, centre - radius, 2.6f, paint)
        canvas.restore()
    }

    private fun arca(canvas: Canvas) {
        tile(canvas, 0xFF0A3A3D.toInt(), 0xFF5FD4C8.toInt())
        val open = key(.08f, 0f, .18f, -11f, .40f, -11f, .47f, 1.5f, .52f, 0f)
        val light = key(.10f, 0f, .22f, 1f, .38f, 1f, .47f, 0f)
        glow(canvas, 50f, 42f, 27f, 0xFFFFE9A6.toInt(), light)
        for ((index, spark) in listOf(39f to 42f, 51f to 44f, 62f to 41f).withIndex()) {
            val phase = time - .14f - index * .03f
            if (phase in 0f..0.28f) {
                fill(0xFFFFD166.toInt())
                alpha(1f - phase / .28f)
                canvas.drawCircle(spark.first, spark.second + 8f - phase * 86f, 1.8f, paint)
            }
        }
        stroke(0xFFEAFFFB.toInt(), 4.4f)
        canvas.save()
        canvas.translate(0f, open)
        path.rewind()
        path.moveTo(23f, 46f)
        path.lineTo(23f, 41f)
        path.cubicTo(23f, 32.7f, 29.7f, 26f, 38f, 26f)
        path.lineTo(62f, 26f)
        path.cubicTo(70.3f, 26f, 77f, 32.7f, 77f, 41f)
        path.lineTo(77f, 46f)
        path.close()
        path.moveTo(34f, 27f); path.lineTo(34f, 44f)
        path.moveTo(66f, 27f); path.lineTo(66f, 44f)
        canvas.drawPath(path, paint)
        canvas.restore()
        path.rewind()
        path.moveTo(23f, 46f)
        path.lineTo(77f, 46f)
        path.lineTo(77f, 68f)
        path.cubicTo(77f, 70.8f, 74.8f, 73f, 72f, 73f)
        path.lineTo(28f, 73f)
        path.cubicTo(25.2f, 73f, 23f, 70.8f, 23f, 68f)
        path.close()
        path.moveTo(34f, 62f); path.lineTo(34f, 72f)
        path.moveTo(66f, 62f); path.lineTo(66f, 72f)
        canvas.drawPath(path, paint)
        glow(canvas, 50f, 58f, 17f, 0xFFFFE9A6.toInt(), key(.89f, 0f, .93f, 1f, 1f, 0f))
        keyhole(canvas, if (time in 0.12f..0.90f) 0xFF8D7A4A.toInt() else 0xFFFFD166.toInt(), 53f, 6f, 66f)
        orbit(canvas, 0xFFFFD166.toInt(), .50f, .82f, 6f, 46f)
    }

    /** A dot that circles the ring once and then drops into the keyhole. */
    private fun orbit(canvas: Canvas, color: Int, from: Float, to: Float, top: Float, drop: Float) {
        if (time < from - .02f || time > .94f) return
        canvas.save()
        canvas.rotate(key(from, 0f, to, 360f), 50f, 50f)
        fill(color)
        val fall = if (time > to) ((time - to) / (.92f - to)).coerceIn(0f, 1f) else 0f
        canvas.drawCircle(50f, top + drop * fall * fall, 3f, paint)
        canvas.restore()
    }

    private fun scrinium(canvas: Canvas) {
        tile(canvas, 0xFF14110E.toInt(), 0xFFB99A5B.toInt())
        canvas.save()
        canvas.translate(14f, 12f)
        canvas.scale(.72f, .72f)
        stroke(0xFFEFE6D2.toInt(), 6f)
        path.rewind()
        path.moveTo(18.99f, 30.42f)
        path.lineTo(18.99f, 82.64f)
        box.set(18.99f, 75.3f, 81.01f, 89.98f)
        path.arcTo(box, 180f, -180f)
        path.lineTo(81.01f, 30.42f)
        canvas.drawPath(path, paint)
        canvas.save()
        canvas.translate(0f, key(.10f, 0f, .24f, -14f, .42f, -14f, .52f, 0f))
        box.set(18.99f, 10.02f, 81.01f, 24.7f)
        canvas.drawOval(box, paint)
        path.rewind()
        path.moveTo(18.99f, 17.36f)
        path.lineTo(18.99f, 30.42f)
        box.set(18.99f, 23.08f, 81.01f, 37.76f)
        path.arcTo(box, 180f, -180f)
        path.lineTo(81.01f, 17.36f)
        canvas.drawPath(path, paint)
        canvas.restore()
        canvas.restore()
        glow(canvas, 50f, 49f, 24f, 0xFFFF8A3D.toInt(), key(.10f, .15f, .30f, .8f, .55f, .15f, .93f, 1f, 1f, .15f))
        keyhole(canvas, 0xFFFF8A3D.toInt(), 49f, 4.4f, 62f)
        orbit(canvas, 0xFFFF8A3D.toInt(), .52f, .80f, 6f, 38f)
    }

    private fun iris(canvas: Canvas) {
        canvas.scale(100f / 48f, 100f / 48f)
        fill(0xFF30204F.toInt())
        canvas.drawCircle(24f, 24f, 23f, paint)
        stroke(0xFFEAD7FF.toInt(), 1.6f)
        paint.shader = LinearGradient(7f, 5f, 43f, 45f,
            intArrayOf(0xFFEAD7FF.toInt(), 0xFFC4A2FF.toInt(), 0xFF8DEBFF.toInt()),
            floatArrayOf(0f, .51f, 1f), Shader.TileMode.CLAMP)
        box.set(3.1f, 3.1f, 44.9f, 44.9f)
        canvas.drawArc(box, -90f, 360f * intro, false, paint)
        val shut = key(.35f, 0f, .50f, -21f, .56f, -21f, .75f, 0f)
        val spin = key(.35f, 0f, .75f, 60f)
        val colors = intArrayOf(0xFFF4C6FF.toInt(), 0xFFD6B0FF.toInt(), 0xFFB4A4FF.toInt(),
            0xFF92B8FF.toInt(), 0xFF82DCFF.toInt(), 0xFF9AF0D8.toInt())
        canvas.save()
        canvas.rotate(spin, 24f, 24f)
        path.rewind()
        path.addCircle(24f, 24f, 19f, Path.Direction.CW)
        canvas.clipPath(path)
        val inner = 7.39f
        for (index in 0 until 6) {
            val pivot = 130.3f + 60f * index
            val pivotX = 24f + 19f * cos(pivot * PI.toFloat() / 180f)
            val pivotY = 24f + 19f * sin(pivot * PI.toFloat() / 180f)
            val start = (90f + 60f * index) * PI.toFloat() / 180f
            val previous = (30f + 60f * index) * PI.toFloat() / 180f
            box.set(5f, 5f, 43f, 43f)
            path.rewind()
            // The blade runs from the hexagon edge out to the rim and back along the previous one.
            path.moveTo(24f + inner * cos(start), 24f + inner * sin(start))
            path.lineTo(pivotX, pivotY)
            path.arcTo(box, pivot, 60f)
            path.lineTo(24f + inner * cos(previous + PI.toFloat() / 3f * 2f), 24f + inner * sin(previous + PI.toFloat() / 3f * 2f))
            path.close()
            canvas.save()
            val entering = ((intro * 1.6f) - index * .1f).coerceIn(0f, 1f)
            canvas.scale(entering, entering, 24f, 24f)
            canvas.rotate(shut, pivotX, pivotY)
            fill(colors[index])
            canvas.drawPath(path, paint)
            stroke(0xFF30204F.toInt(), 1.4f)
            canvas.drawPath(path, paint)
            canvas.restore()
        }
        canvas.restore()
        glow(canvas, 24f, 24f, 8f * key(.55f, .3f, .62f, 1.3f, .80f, 1.8f), 0xFFFFFFFF.toInt(),
            key(.55f, 0f, .62f, 1f, .80f, 0f))
        canvas.save()
        canvas.rotate(360f * time, 24f, 24f)
        fill(0xFFFFFFFF.toInt())
        alpha(if (cycle == null) 0f else 1f)
        canvas.drawCircle(24f, 3.1f, 1.5f, paint)
        canvas.restore()
    }

    private fun drive(canvas: Canvas) {
        tile(canvas, 0xFFF3F7FF.toInt(), null)
        val turn = key(.55f, 0f, .85f, 360f)
        canvas.save()
        camera.save()
        camera.rotateY(if (turn >= 360f) 0f else turn)
        camera.getMatrix(matrix3d)
        camera.restore()
        matrix3d.preTranslate(-50f, -50f)
        matrix3d.postTranslate(50f, 50f)
        canvas.concat(matrix3d)
        val size = 30f * (.6f + .4f * intro)
        drive?.setBounds((50 - size).toInt(), (50 - size).toInt(), (50 + size).toInt(), (50 + size).toInt())
        drive?.draw(canvas)
        canvas.restore()
    }

    private fun mega(canvas: Canvas) {
        tile(canvas, 0xFF4B1C2C.toInt(), null)
        val beat = key(.50f, 0f, .58f, 1f, .66f, 0f, .74f, .6f, .82f, 0f)
        stroke(0xFFFFB4C4.toInt(), 3f)
        alpha(beat)
        canvas.drawCircle(50f, 50f, 38f + beat * 6f, paint)
        val size = (33f + beat * 3f) * (.6f + .4f * intro)
        mega?.setBounds((50 - size).toInt(), (50 - size).toInt(), (50 + size).toInt(), (50 + size).toInt())
        mega?.draw(canvas)
    }

    private fun telegram(canvas: Canvas) {
        tile(canvas, 0xFF0E3449.toInt(), null)
        disc?.setBounds(12, 12, 88, 88)
        disc?.draw(canvas)
        canvas.save()
        path.rewind()
        path.addCircle(50f, 50f, 38f, Path.Direction.CW)
        canvas.clipPath(path)
        // The plane leaves up and to the right and comes back from the lower left.
        val away = time > .66f
        val distance = if (away) key(.66f, -70f, .90f, 0f) else key(.50f, 0f, .66f, 70f)
        canvas.translate(distance, -distance * .55f)
        plane?.setBounds(12, 12, 88, 88)
        plane?.draw(canvas)
        canvas.restore()
    }

    private fun cloud(canvas: Canvas) {
        tile(canvas, 0xFF112F44.toInt(), 0xFF7FE0EE.toInt())
        stroke(0xFFF0FCFF.toInt(), 4.6f)
        path.rewind()
        path.moveTo(34f, 66f)
        path.cubicTo(24f, 66f, 19f, 59f, 21f, 52f)
        path.cubicTo(23f, 46f, 28f, 44f, 33f, 45f)
        path.cubicTo(34f, 35f, 42f, 29f, 51f, 29f)
        path.cubicTo(60f, 29f, 66f, 35f, 68f, 43f)
        path.cubicTo(76f, 43f, 80f, 48f, 80f, 55f)
        path.cubicTo(80f, 61f, 75f, 66f, 68f, 66f)
        canvas.drawPath(path, paint)
        for (index in 0..1) {
            val phase = (time * 2f + index * .5f) % 1f
            stroke(0xFF7FE0EE.toInt(), 4.6f)
            alpha(if (cycle == null) (if (index == 0) 1f else 0f) else sin(phase * PI.toFloat()))
            val y = if (cycle == null) 56f else 72f - phase * 24f
            canvas.drawLine(50f, y, 50f, y + 13f, paint)
            canvas.drawLine(50f, y, 44f, y + 6f, paint)
            canvas.drawLine(50f, y, 56f, y + 6f, paint)
        }
    }

    /** The Pixiv glyph: it settles in, then a band of light crosses the tile like a turned page. */
    private fun pixiv(canvas: Canvas) {
        tile(canvas, 0xFF0096FA.toInt(), null)
        val pop = (.6f + .4f * intro) * key(.56f, 1f, .64f, 1.09f, .74f, 1f)
        canvas.save()
        canvas.scale(pop, pop, 50f, 50f)
        // The 24 × 24 glyph spans 6.35–18.4 by 5.45–20.5; centre it on the tile.
        pixiv?.setBounds(0, 0, 96, 96)
        canvas.translate(50f - 12.35f * 4f, 50f - 12.95f * 4f)
        pixiv?.draw(canvas)
        canvas.restore()
        if (cycle == null || time !in .10f..0.46f) return
        canvas.save()
        path.rewind()
        path.addRoundRect(0f, 0f, 100f, 100f, 23f, 23f, Path.Direction.CW)
        canvas.clipPath(path)
        canvas.rotate(20f, 50f, 50f)
        val x = -40f + (time - .10f) / .36f * 180f
        paint.style = Paint.Style.FILL
        paint.shader = LinearGradient(x - 16f, 0f, x + 16f, 0f,
            intArrayOf(0x00FFFFFF, 0x66FFFFFF, 0x00FFFFFF), null, Shader.TileMode.CLAMP)
        canvas.drawRect(x - 16f, -30f, x + 16f, 130f, paint)
        paint.shader = null
        canvas.restore()
    }

    private fun files(canvas: Canvas) {
        tile(canvas, 0xFF332518.toInt(), null)
        val spread = key(.20f, 0f, .40f, 1f, .70f, 1f, .90f, 0f)
        for (index in 2 downTo 0) {
            canvas.save()
            canvas.rotate((index - 1) * (5f + 7f * spread), 50f, 80f)
            fill(when (index) { 0 -> 0xFFFBF5EC.toInt(); 1 -> 0xFFE9B77A.toInt(); else -> 0xFF7A5A3C.toInt() })
            canvas.drawRoundRect(32f, 22f, 68f, 74f, 6f, 6f, paint)
            if (index == 0) {
                stroke(0xFF7A5A3C.toInt(), 3f)
                for (line in 0..3) canvas.drawLine(39f, 36f + line * 9f, if (line == 3) 52f else 61f, 36f + line * 9f, paint)
            }
            canvas.restore()
        }
    }

    private fun catalog(canvas: Canvas) {
        tile(canvas, 0xFF15294A.toInt(), null)
        val colors = intArrayOf(0xFF4285F4.toInt(), 0xFF34A853.toInt(), 0xFFFBBC04.toInt(), 0xFFEA4335.toInt())
        for (index in 0 until 4) {
            val left = if (index % 2 == 0) 21f else 53f
            val top = if (index < 2) 21f else 53f
            // The tiles light up one after another, like a catalogue being read.
            val at = .15f + index * .16f
            val grow = key(at, 0f, at + .08f, 4f, at + .18f, 0f)
            fill(colors[index])
            canvas.drawRoundRect(left - grow, top - grow, left + 26f + grow, top + 26f + grow, 7f, 7f, paint)
        }
    }

    private companion object {
        /** Summit line of the Olympus artwork, as x/y pairs on the 100 × 100 canvas. */
        val RIDGE = floatArrayOf(26f, 62.3f, 31f, 57.3f, 34.3f, 52.3f, 36.7f, 56.7f, 40.7f, 57.3f, 43.3f, 50f,
            46.7f, 44f, 50f, 37.7f, 52.7f, 43.7f, 56.7f, 49.3f, 60f, 53.3f, 63.3f, 50f, 68.3f, 56f, 74f, 62.3f)

        const val CYCLE = 4800L
        const val INTRO = 1100f
    }
}
