package org.rhea.workspace

import android.animation.ValueAnimator
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Canvas
import android.graphics.ImageDecoder
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.AnimatedImageDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.animation.LinearInterpolator
import android.view.animation.OvershootInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** The MEGA module is not ready: a cheerful notice with Sophia "writing the code" as the easter egg. */
class MegaSoonActivity : Activity() {
    private val lines = listOf("sophia@lab:~$ ./mega --build", "✓ cadeado desenhado", "✓ café reabastecido",
        "… ensinando as pastas a carregar", "✗ 1 bug fugiu para debaixo do caderno", "✓ bug capturado com carinho")
    private var next = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val skin = alphaSkin()
        val body = alphaRoot()
        alphaModuleHeader(body, BrandMark.MEGA, "MEGA", "Em breve")
        val panel = alphaPanel(20).apply { gravity = Gravity.CENTER_HORIZONTAL }
        body.alphaAdd(panel, 18)

        fun centered(view: TextView) = view.apply { gravity = Gravity.CENTER }
        panel.alphaAdd(centered(alphaText("● Em desenvolvimento", 14, skin.accent, weight = true)))
        panel.alphaAdd(centered(alphaTitle("O MEGA ainda está no forno").apply { setTextSize(26f) }), 8)
        panel.alphaAdd(centered(alphaText("Este módulo está indisponível por enquanto. " +
            "Ele chega assim que passar nos testes.", 15, skin.muted)), 8)

        val overlay = CodeRain(this)
        val log = centered(alphaText("Toque na Sophia para espiar o código.", 13).apply {
            typeface = Typeface.MONOSPACE
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        })
        val sophia = ImageView(this).apply {
            contentDescription = "Sophia escrevendo o código em um caderno. Toque para ver o registro."
            scaleType = ImageView.ScaleType.FIT_CENTER
            isFocusable = true
            setOnClickListener {
                log.text = lines[next++ % lines.size]
                overlay.cheer()
                animate().cancel()
                scaleX = .9f
                scaleY = .9f
                animate().scaleX(1f).scaleY(1f).setDuration(420L).setInterpolator(OvershootInterpolator(4f)).start()
            }
        }
        write(sophia)
        val stage = FrameLayout(this).apply {
            addView(sophia, FrameLayout.LayoutParams(alphaDp(250), alphaDp(272), Gravity.CENTER))
            addView(overlay, FrameLayout.LayoutParams(-1, -1))
        }
        panel.addView(stage, LinearLayout.LayoutParams(-1, alphaDp(320)).apply { topMargin = alphaDp(12) })
        panel.alphaAdd(log, 6)
        panel.addView(Oven(this).apply { importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO },
            LinearLayout.LayoutParams(-1, alphaDp(10)).apply { topMargin = alphaDp(14) })

        body.alphaAdd(alphaButton("Abrir o MEGA oficial ↗") {
            try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://mega.nz/")))
            } catch (_: android.content.ActivityNotFoundException) {
                Toast.makeText(this, "Nenhum navegador disponível.", Toast.LENGTH_SHORT).show()
            }
        }, 14)
    }

    /** The animation needs Android 9; older versions and reduced motion get the still drawing. */
    private fun write(target: ImageView) {
        if (Build.VERSION.SDK_INT >= 28 && ValueAnimator.areAnimatorsEnabled()) {
            val drawing = ImageDecoder.decodeDrawable(ImageDecoder.createSource(resources, R.raw.sophia_writing))
            target.setImageDrawable(drawing)
            (drawing as? AnimatedImageDrawable)?.apply { repeatCount = AnimatedImageDrawable.REPEAT_INFINITE }?.start()
        } else {
            target.setImageResource(R.drawable.sophia_still)
        }
    }
}

/** A view that redraws on a loop while it is on screen, and holds still without animators. */
private abstract class Looping(context: Context, private val period: Long) : View(context) {
    protected var time = 0f
        private set
    private var loop: ValueAnimator? = null

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (!ValueAnimator.areAnimatorsEnabled()) return
        loop = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = period
            repeatCount = ValueAnimator.INFINITE
            interpolator = LinearInterpolator()
            addUpdateListener {
                time = it.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    override fun onDetachedFromWindow() {
        loop?.cancel()
        loop = null
        super.onDetachedFromWindow()
    }
}

/** Snippets drifting around Sophia, a soft halo, and confetti when she is tapped. */
private class CodeRain(context: Context) : Looping(context, 7200L) {
    private val tokens = listOf("await sophia.build()", "{ status: \"quase\" }", "git commit -m \"✨\"",
        "while (!pronto) café++", "await testes()", "// TODO: brilhar")
    private val colors = intArrayOf(0xFFFFD166.toInt(), 0xFF6AD6B4.toInt(), 0xFFFF6B81.toInt(), 0xFF8FA8FF.toInt())
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val box = RectF()
    private var burst = 1f
    private var party: ValueAnimator? = null

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    fun cheer() {
        if (!ValueAnimator.areAnimatorsEnabled()) return
        party?.cancel()
        party = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 900L
            addUpdateListener {
                burst = it.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    override fun onDetachedFromWindow() {
        party?.cancel()
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        val dp = resources.displayMetrics.density
        val cx = width / 2f
        val cy = height / 2f
        // The halo breathes behind the drawing; low alpha keeps her colors intact.
        val reach = 150f * dp * (1f + .06f * sin(time * 4 * PI.toFloat()))
        paint.shader = RadialGradient(cx, cy, reach, 0x40FFD166, 0x00FFD166, Shader.TileMode.CLAMP)
        canvas.drawCircle(cx, cy, reach, paint)
        paint.shader = null

        paint.typeface = Typeface.MONOSPACE
        paint.textSize = 11f * resources.displayMetrics.scaledDensity
        tokens.forEachIndexed { index, token ->
            val phase = (time - index / tokens.size.toFloat() + 1f) % 1f
            val shown = when {
                !ValueAnimator.areAnimatorsEnabled() -> if (index < 2) 1f else 0f
                phase < .12f -> phase / .12f
                phase < .42f -> 1f
                phase < .55f -> (.55f - phase) / .13f
                else -> 0f
            }
            if (shown <= 0f) return@forEachIndexed
            val wide = paint.measureText(token) + 16 * dp
            val left = if (index % 2 == 0) 2 * dp else width - wide - 2 * dp
            val top = height * (.02f + .17f * index) - 14 * dp * phase
            box.set(left, top, left + wide, top + 26 * dp)
            paint.color = 0xFF3A1220.toInt()
            paint.alpha = (230 * shown).toInt()
            canvas.drawRoundRect(box, 7 * dp, 7 * dp, paint)
            paint.color = colors[index % colors.size]
            paint.alpha = (255 * shown).toInt()
            canvas.drawText(token, left + 8 * dp, top + 17 * dp, paint)
        }

        if (burst < 1f) {
            for (piece in 0 until 22) {
                val angle = piece / 22f * 2 * PI.toFloat()
                val distance = burst * (110f + 45f * (piece % 3)) * dp
                val x = cx + cos(angle) * distance
                val y = cy + sin(angle) * distance + burst * burst * 60f * dp
                paint.color = colors[piece % colors.size]
                paint.alpha = (255 * (1f - burst)).toInt()
                canvas.drawRoundRect(x, y, x + 8 * dp, y + 8 * dp, 2 * dp, 2 * dp, paint)
            }
        }
    }
}

/** A progress bar that never finishes, on purpose. */
private class Oven(context: Context) : Looping(context, 2200L) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)

    override fun onDraw(canvas: Canvas) {
        val radius = height / 2f
        paint.shader = null
        paint.color = 0x33FFFFFF
        canvas.drawRoundRect(0f, 0f, width.toFloat(), height.toFloat(), radius, radius, paint)
        val length = width * .45f
        val start = if (ValueAnimator.areAnimatorsEnabled()) -length + (width + length) * time else 0f
        paint.color = 0xFFFFFFFF.toInt()
        paint.shader = LinearGradient(start, 0f, start + length, 0f,
            intArrayOf(0xFFD9272E.toInt(), 0xFFFFD166.toInt(), 0xFF6AD6B4.toInt()), null, Shader.TileMode.CLAMP)
        canvas.drawRoundRect(maxOf(0f, start), 0f, minOf(width.toFloat(), start + length), height.toFloat(),
            radius, radius, paint)
    }
}
