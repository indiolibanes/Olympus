package org.rhea.workspace

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.view.Gravity
import android.view.View
import android.view.animation.LinearInterpolator
import android.widget.LinearLayout
import android.widget.TextView

internal enum class Link { UNSET, SIGNED_OUT, CHECKING, CONNECTED, OFFLINE, EXPIRED }

/** The home card that says, at a glance, whether this phone is connected to the workspace. */
internal class WorkspaceCard(
    private val context: Context,
    signIn: () -> Unit,
    configure: () -> Unit,
    connections: () -> Unit,
    retry: () -> Unit,
) {
    private val badge: TextView = context.alphaText("", 13, weight = true).apply {
        setPadding(context.alphaDp(12), context.alphaDp(4), context.alphaDp(12), context.alphaDp(4))
    }
    private val headline: TextView = context.alphaText("", 20, weight = true)
    private val detail: TextView = context.alphaText("", 14, AlphaPalette.muted)
    private val wire = LinkView(context)
    private var act: () -> Unit = signIn
    private val primary = context.alphaButton("", primary = true) { act() }
    private val manage = context.alphaButton("Conexões", action = connections)
    private val address = context.alphaButton("Alterar endereço", action = configure)
    private val actions = mapOf(Link.UNSET to configure, Link.SIGNED_OUT to signIn, Link.EXPIRED to signIn,
        Link.OFFLINE to retry)

    val view: LinearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(context.alphaDp(16), context.alphaDp(16), context.alphaDp(16), context.alphaDp(16))
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        addView(LinearLayout(context).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(context.alphaText("Workspace", 13, AlphaPalette.muted, weight = true),
                LinearLayout.LayoutParams(0, -2, 1f))
            addView(badge)
        })
        addView(wire, LinearLayout.LayoutParams(-1, context.alphaDp(64)).apply { topMargin = context.alphaDp(8) })
        alphaAdd(headline, 8)
        alphaAdd(detail, 2)
        alphaAdd(primary, 12)
        addView(LinearLayout(context).apply {
            addView(manage, LinearLayout.LayoutParams(0, -2, 1f).apply { marginEnd = context.alphaDp(8) })
            addView(address, LinearLayout.LayoutParams(0, -2, 1f))
        }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = context.alphaDp(8) })
    }

    fun show(link: Link, host: String?) {
        val colour = when (link) {
            Link.CONNECTED -> 0xFF5FD49A.toInt()
            Link.EXPIRED, Link.OFFLINE -> 0xFFFFD166.toInt()
            else -> AlphaPalette.muted
        }
        badge.text = when (link) {
            Link.CONNECTED -> "● Conectado"
            Link.CHECKING -> "○ Verificando"
            Link.EXPIRED -> "● Sessão expirada"
            Link.OFFLINE -> "● Sem resposta"
            else -> "○ Desconectado"
        }
        badge.setTextColor(colour)
        badge.background = context.alphaBackground(AlphaPalette.background, 20, colour)
        headline.text = when (link) {
            Link.UNSET -> "Aponte para a sua instalação"
            Link.SIGNED_OUT -> "Entre para usar os módulos online"
            Link.CHECKING -> "Conferindo a sessão…"
            Link.CONNECTED -> "Este aparelho está conectado"
            Link.OFFLINE -> "Não deu para confirmar agora"
            Link.EXPIRED -> "Entre novamente"
        }
        detail.text = when (link) {
            Link.UNSET -> "A biblioteca local funciona sem conta nenhuma."
            Link.SIGNED_OUT -> "$host\nA biblioteca local funciona sem conta."
            Link.OFFLINE -> "$host\nConfira a internet e tente de novo."
            else -> host.orEmpty()
        }
        actions[link]?.let { act = it }
        primary.text = when (link) {
            Link.UNSET -> "Configurar endereço"
            Link.OFFLINE -> "Verificar de novo"
            Link.EXPIRED -> "Entrar novamente"
            else -> "Entrar no workspace"
        }
        primary.visibility = if (link == Link.CONNECTED || link == Link.CHECKING) View.GONE else View.VISIBLE
        manage.visibility = if (link == Link.CONNECTED) View.VISIBLE else View.GONE
        address.visibility = if (link == Link.UNSET) View.GONE else View.VISIBLE
        view.background = context.alphaBackground(AlphaPalette.card, AlphaShape.SURFACE,
            if (link == Link.CONNECTED) colour else AlphaPalette.rule)
        wire.set(link)
    }

    /** The moment the sign-in comes back: the card swells and settles. */
    fun celebrate() {
        if (!ValueAnimator.areAnimatorsEnabled()) return
        view.scaleX = .9f
        view.scaleY = .9f
        view.animate().scaleX(1f).scaleY(1f).setDuration(520L)
            .setInterpolator(android.view.animation.OvershootInterpolator(2.2f)).start()
        wire.trace()
    }
}

/** This phone on the left, Olympus on the right, and the line between them in its current state. */
private class LinkView(context: Context) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val dashes = context.resources.displayMetrics.density.let { DashPathEffect(floatArrayOf(6 * it, 7 * it), 0f) }
    private var link = Link.SIGNED_OUT
    private var time = 0f
    private var drawn = 1f
    private var cycle: ValueAnimator? = null

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    fun set(state: Link) {
        link = state
        invalidate()
    }

    fun trace() {
        drawn = 0f
    }

    override fun onVisibilityAggregated(isVisible: Boolean) {
        super.onVisibilityAggregated(isVisible)
        if (isVisible && cycle == null && ValueAnimator.areAnimatorsEnabled()) {
            cycle = ValueAnimator.ofFloat(0f, 1f).apply {
                duration = 2400
                repeatCount = ValueAnimator.INFINITE
                interpolator = LinearInterpolator()
                addUpdateListener {
                    time = it.animatedValue as Float
                    drawn = (drawn + .025f).coerceAtMost(1f)
                    invalidate()
                }
                start()
            }
        } else if (!isVisible) {
            cycle?.cancel()
            cycle = null
            drawn = 1f
        }
    }

    override fun onDraw(canvas: Canvas) {
        val density = resources.displayMetrics.density
        val middle = height / 2f
        val node = 26 * density
        val from = node * 2 + 6 * density
        val to = width - node * 2 - 6 * density
        val mint = 0xFF9EECAE.toInt()
        val on = link == Link.CONNECTED
        val warn = link == Link.EXPIRED || link == Link.OFFLINE

        paint.style = Paint.Style.STROKE
        paint.strokeCap = Paint.Cap.ROUND
        paint.strokeWidth = 3 * density
        paint.color = if (on) mint else if (warn) 0xFFFFD166.toInt() else AlphaPalette.rule
        paint.pathEffect = if (on) null else dashes
        canvas.drawLine(from, middle, from + (to - from) * (if (on) drawn else 1f), middle, paint)
        paint.pathEffect = null

        // The phone.
        paint.color = if (on) mint else AlphaPalette.muted
        val phone = node * .62f
        canvas.drawRoundRect(node - phone, middle - node * .95f, node + phone, middle + node * .95f,
            7 * density, 7 * density, paint)
        canvas.drawLine(node - 5 * density, middle + node * .68f, node + 5 * density, middle + node * .68f, paint)
        // Olympus: the golden ring and its mountain.
        val right = width - node
        paint.color = 0xFFC9A13E.toInt()
        canvas.drawCircle(right, middle, node - 2 * density, paint)
        paint.color = if (on) mint else AlphaPalette.muted
        val unit = node / 26f
        canvas.drawLines(floatArrayOf(right - 15 * unit, middle + 9 * unit, right - 3 * unit, middle - 9 * unit,
            right - 3 * unit, middle - 9 * unit, right + 5 * unit, middle + 2 * unit,
            right + 5 * unit, middle + 2 * unit, right + 9 * unit, middle - 3 * unit,
            right + 9 * unit, middle - 3 * unit, right + 15 * unit, middle + 9 * unit), paint)

        paint.style = Paint.Style.FILL
        if (cycle != null && (on && drawn >= 1f || link == Link.CHECKING)) {
            paint.color = if (on) 0xFFF5FBF4.toInt() else AlphaPalette.muted
            for (index in 0 until 3) {
                val phase = (time + index / 3f) % 1f
                val x = from + (to - from) * phase
                canvas.drawCircle(x, middle, 3.5f * density, paint)
                if (on) canvas.drawCircle(to - (to - from) * ((phase + .16f) % 1f), middle, 2 * density, paint)
            }
        }
        if (on && drawn >= 1f) {
            val centre = (from + to) / 2
            paint.color = mint
            canvas.drawCircle(centre, middle, 14 * density, paint)
            paint.style = Paint.Style.STROKE
            paint.color = 0xFF0B271A.toInt()
            canvas.drawLines(floatArrayOf(centre - 6 * density, middle, centre - 1.5f * density, middle + 4.5f * density,
                centre - 1.5f * density, middle + 4.5f * density, centre + 7 * density, middle - 4.5f * density), paint)
        }
    }
}
