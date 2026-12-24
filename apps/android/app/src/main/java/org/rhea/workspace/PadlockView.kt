package org.rhea.workspace

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Camera
import android.graphics.Canvas
import android.graphics.Color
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
import kotlin.math.sin

/**
 * The Arca padlock. It has depth (stacked slices seen through a camera), sways while locked and
 * opens with the key turning and the shackle lifting and swinging aside.
 */
internal class PadlockView(context: Context) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val camera = Camera()
    private val matrix3d = Matrix()
    private val path = Path()
    private val box = RectF()
    private var idle: ValueAnimator? = null
    private var turning: ValueAnimator? = null
    private var sway = 0f

    /** 0 is locked, 1 is fully open. */
    private var progress = 0f

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    /** Plays the unlocking and then calls [done]. Without animations it opens at once. */
    fun open(done: () -> Unit) = animateTo(1f, OPEN, done)

    /** Plays the lock closing. */
    fun close(done: () -> Unit = {}) = animateTo(0f, CLOSE, done)

    fun showOpen() {
        turning?.cancel()
        progress = 1f
        invalidate()
    }

    private fun animateTo(target: Float, time: Long, done: () -> Unit) {
        turning?.cancel()
        if (!ValueAnimator.areAnimatorsEnabled() || !isAttachedToWindow) {
            progress = target
            invalidate()
            done()
            return
        }
        turning = ValueAnimator.ofFloat(progress, target).apply {
            duration = time
            interpolator = LinearInterpolator()
            addUpdateListener {
                progress = it.animatedValue as Float
                invalidate()
            }
            addListener(object : AnimatorListenerAdapter() {
                private var cancelled = false
                override fun onAnimationCancel(animation: Animator) { cancelled = true }
                override fun onAnimationEnd(animation: Animator) { if (!cancelled) done() }
            })
            start()
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (idle != null || !ValueAnimator.areAnimatorsEnabled()) return
        idle = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 5000
            repeatCount = ValueAnimator.INFINITE
            interpolator = LinearInterpolator()
            addUpdateListener {
                sway = sin((it.animatedValue as Float) * 2f * PI.toFloat()) * 28f
                invalidate()
            }
            start()
        }
    }

    override fun onDetachedFromWindow() {
        idle?.cancel()
        idle = null
        turning?.cancel()
        super.onDetachedFromWindow()
    }

    private fun ease(from: Float, to: Float): Float {
        val t = ((progress - from) / (to - from)).coerceIn(0f, 1f)
        return t * t * (3f - 2f * t)
    }

    override fun onDraw(canvas: Canvas) {
        val scale = minOf(width / 200f, height / 220f)
        canvas.translate((width - 200f * scale) / 2f, (height - 220f * scale) / 2f)
        canvas.scale(scale, scale)

        // Halo behind the lock, turning gold once it gives way.
        paint.style = Paint.Style.FILL
        val opened = ease(.6f, 1f)
        val halo = if (opened > .5f) Color.argb(120, 255, 209, 102) else Color.argb(90, 95, 212, 200)
        paint.shader = RadialGradient(100f, 130f, 104f, halo, halo and 0x00FFFFFF, Shader.TileMode.CLAMP)
        canvas.drawCircle(100f, 130f, 104f, paint)
        paint.shader = null

        // While opening, the lock turns to face the front.
        val angle = sway * (1f - ease(0f, .2f)) - 14f * ease(.65f, 1f)
        for (slice in SLICES downTo 0) {
            canvas.save()
            camera.save()
            camera.rotateY(angle)
            camera.translate(0f, 0f, (slice - SLICES / 2f) * 2.2f)
            camera.getMatrix(matrix3d)
            camera.restore()
            matrix3d.preTranslate(-100f, -130f)
            matrix3d.postTranslate(100f, 130f)
            canvas.concat(matrix3d)
            val front = slice == 0
            shackle(canvas, front, slice)
            lockBody(canvas, front)
            if (front) {
                keyhole(canvas)
                key(canvas)
            }
            canvas.restore()
        }
    }

    private fun shackle(canvas: Canvas, front: Boolean, slice: Int) {
        // Only the middle slices: the shackle is thinner than the body.
        if (slice !in 4..10 && !front) return
        val lift = -30f * ease(.48f, .72f)
        val swing = ease(.68f, 1f)
        canvas.save()
        canvas.translate(0f, lift)
        // It swings around its right leg; the horizontal squeeze reads as rotation in depth.
        canvas.scale(1f - 1.8f * swing, 1f, 134f, 100f)
        paint.style = Paint.Style.STROKE
        paint.strokeCap = Paint.Cap.ROUND
        paint.strokeWidth = 17f
        paint.color = if (front || slice == 4) 0xFF9FB6BB.toInt() else 0xFF61777C.toInt()
        path.rewind()
        path.moveTo(66f, 122f)
        path.lineTo(66f, 68f)
        box.set(66f, 34f, 134f, 102f)
        path.arcTo(box, 180f, 180f)
        path.lineTo(134f, 122f)
        canvas.drawPath(path, paint)
        if (front || slice == 4) {
            paint.strokeWidth = 4f
            paint.color = 0xFFE6F4F4.toInt()
            canvas.drawPath(path, paint)
        }
        canvas.restore()
    }

    private fun lockBody(canvas: Canvas, front: Boolean) {
        paint.style = Paint.Style.FILL
        box.set(42f, 100f, 158f, 196f)
        if (front) {
            paint.shader = LinearGradient(42f, 100f, 158f, 196f,
                intArrayOf(0xFF7FE6DA.toInt(), 0xFF1C9C93.toInt(), 0xFF0D6E6A.toInt()),
                floatArrayOf(0f, .55f, 1f), Shader.TileMode.CLAMP)
        } else paint.color = 0xFF0A5653.toInt()
        canvas.drawRoundRect(box, 22f, 22f, paint)
        paint.shader = null
        if (front) {
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = 2.5f
            paint.color = 0xFFA9F2EA.toInt()
            canvas.drawRoundRect(box, 22f, 22f, paint)
        }
    }

    private fun keyhole(canvas: Canvas) {
        paint.style = Paint.Style.FILL
        paint.color = 0xFF06292B.toInt()
        canvas.drawCircle(100f, 140f, 12f, paint)
        path.rewind()
        path.moveTo(94f, 146f)
        path.lineTo(106f, 146f)
        path.lineTo(110f, 172f)
        path.lineTo(90f, 172f)
        path.close()
        canvas.drawPath(path, paint)
    }

    private fun key(canvas: Canvas) {
        if (progress <= 0.001f || progress >= .995f) return
        val arrive = ease(0f, .28f)
        val turn = 90f * ease(.3f, .5f)
        canvas.save()
        canvas.translate((1f - arrive) * 70f, (1f - arrive) * 60f)
        canvas.rotate(-35f * (1f - arrive) + turn, 100f, 142f)
        canvas.scale(1.5f - .5f * arrive, 1.5f - .5f * arrive, 100f, 142f)
        paint.style = Paint.Style.STROKE
        paint.strokeCap = Paint.Cap.ROUND
        paint.strokeWidth = 7f
        paint.color = 0xFFFFD166.toInt()
        canvas.drawCircle(100f, 178f, 13f, paint)
        canvas.drawLine(100f, 142f, 100f, 165f, paint)
        canvas.drawLine(100f, 147f, 108f, 147f, paint)
        canvas.drawLine(100f, 155f, 106f, 155f, paint)
        canvas.restore()
    }

    private companion object {
        const val SLICES = 13
        const val OPEN = 1800L
        const val CLOSE = 750L
    }
}
