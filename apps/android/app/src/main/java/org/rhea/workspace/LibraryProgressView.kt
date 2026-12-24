package org.rhea.workspace

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.view.Gravity
import android.view.View
import android.view.animation.LinearInterpolator
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.sin

/** The library's progress card: the current step, how far it is, and a strip of little pictures. */
internal class LibraryProgress(context: Context) {
    private val title: TextView = context.alphaText("", 16, weight = true)
    private val percent: TextView = context.alphaText("", 22, context.alphaSkin().accent, weight = true)
    private val detail: TextView = context.alphaText("", 13, context.alphaSkin().muted).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val strip = FilmStripView(context)

    val view: LinearLayout = context.alphaPanel(14).apply {
        addView(LinearLayout(context).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(title, LinearLayout.LayoutParams(0, -2, 1f))
            addView(percent)
        })
        addView(strip, LinearLayout.LayoutParams(-1, context.alphaDp(44)).apply { topMargin = context.alphaDp(10) })
        alphaAdd(detail, 6)
    }

    /** [fraction] is null while the amount of work is unknown; [step] counts from 0 out of [steps]. */
    fun show(name: String, message: String, fraction: Float?, step: Int = 0, steps: Int = 0) {
        view.visibility = View.VISIBLE
        title.text = name
        percent.text = fraction?.let { "${(it * 100).toInt()}%" }.orEmpty()
        detail.text = message
        strip.set(fraction, step, steps)
    }

    fun hide() {
        view.visibility = View.GONE
        strip.set(0f, 0, 0)
    }
}

/**
 * Frames that fill from Pixiv blue to Iris violet, each a tiny picture. While the total is unknown,
 * a wave runs along them. Still when Android animators are disabled.
 */
internal class FilmStripView(context: Context) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val hill = Path()
    private val empty = context.alphaSkin().rule
    private var target: Float? = 0f
    private var shown = 0f
    private var step = 0
    private var steps = 0
    private var time = 0f
    private var cycle: ValueAnimator? = null

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    fun set(fraction: Float?, step: Int, steps: Int) {
        // A new step starts from its own beginning instead of sliding back.
        if (step != this.step || fraction == null) shown = 0f
        target = fraction?.coerceIn(0f, 1f)
        this.step = step
        this.steps = steps
        if (cycle == null) shown = target ?: 0f
        invalidate()
    }

    override fun onVisibilityAggregated(isVisible: Boolean) {
        super.onVisibilityAggregated(isVisible)
        if (isVisible && cycle == null && ValueAnimator.areAnimatorsEnabled()) {
            cycle = ValueAnimator.ofFloat(0f, 1f).apply {
                duration = 1600
                repeatCount = ValueAnimator.INFINITE
                interpolator = LinearInterpolator()
                addUpdateListener {
                    time = it.animatedValue as Float
                    shown += ((target ?: 0f) - shown) * .12f
                    invalidate()
                }
                start()
            }
        } else if (!isVisible) {
            cycle?.cancel()
            cycle = null
        }
    }

    override fun onDraw(canvas: Canvas) {
        val density = resources.displayMetrics.density
        val gap = 3 * density
        val count = max(8, (width / (20 * density)).toInt())
        val side = (width - gap * (count - 1)) / count
        val tall = 24 * density
        val top = 6 * density
        val reach = shown * count
        for (index in 0 until count) {
            val colour = blend(0xFF0096FA.toInt(), 0xFFB58CFF.toInt(), index / (count - 1f))
            val strength = when {
                target == null -> max(0f, 1f - abs(index - (time * (count + 6) - 3)) / 3f)
                else -> (reach - index).coerceIn(0f, 1f)
            }
            // The frame being filled hops.
            val hop = if (target != null && cycle != null && strength > 0f && strength < 1f)
                sin(time * PI.toFloat() * 2f) * 2 * density else 0f
            val left = index * (side + gap)
            val y = top - abs(hop)
            paint.color = blend(empty, colour, strength)
            paint.alpha = if (strength > 0f) 255 else 90
            canvas.drawRoundRect(left, y, left + side, y + tall, 3 * density, 3 * density, paint)
            paint.color = Color.WHITE
            paint.alpha = (60 + 160 * strength).toInt()
            hill.rewind()
            hill.moveTo(left + side * .12f, y + tall * .82f)
            hill.lineTo(left + side * .42f, y + tall * .46f)
            hill.lineTo(left + side * .60f, y + tall * .66f)
            hill.lineTo(left + side * .72f, y + tall * .56f)
            hill.lineTo(left + side * .90f, y + tall * .82f)
            hill.close()
            canvas.drawPath(hill, paint)
            canvas.drawCircle(left + side * .68f, y + tall * .26f, side * .10f, paint)
        }
        // One pip per step of the scan, the current one stretched.
        var x = 0f
        for (index in 0 until steps) {
            val wide = if (index == step) 18 * density else 6 * density
            paint.color = if (index <= step) 0xFF5AB4FF.toInt() else empty
            paint.alpha = 255
            canvas.drawRoundRect(x, height - 6 * density, x + wide, height.toFloat(), 3 * density, 3 * density, paint)
            x += wide + 5 * density
        }
    }

    private fun blend(from: Int, to: Int, amount: Float): Int {
        fun channel(shift: Int): Int {
            val a = from shr shift and 0xff
            val b = to shr shift and 0xff
            return (a + (b - a) * amount.coerceIn(0f, 1f)).toInt()
        }
        return Color.rgb(channel(16), channel(8), channel(0))
    }
}
