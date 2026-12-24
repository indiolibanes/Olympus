package org.rhea.workspace

import android.animation.ValueAnimator
import android.app.Activity
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.content.res.ColorStateList
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.view.animation.DecelerateInterpolator
import android.view.animation.OvershootInterpolator
import android.widget.EditText
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

internal object AlphaPalette {
    val background = Color.rgb(9, 28, 23)
    val card = Color.rgb(20, 51, 40)
    val rule = Color.rgb(62, 107, 84)
    val text = Color.rgb(245, 251, 244)
    val muted = Color.rgb(193, 220, 200)
    val mint = Color.rgb(158, 236, 174)
    val onMint = Color.rgb(11, 39, 26)
}

/** Corner radii shared by every alpha screen. */
internal object AlphaShape {
    const val SURFACE = 16
    const val CONTROL = 12
    const val TAG = 6
}

internal fun Context.alphaDp(value: Int): Int = (value * resources.displayMetrics.density + 0.5f).toInt()

internal fun Context.alphaBackground(color: Int, radius: Int, stroke: Int? = null) = GradientDrawable().apply {
    setColor(color)
    cornerRadius = alphaDp(radius).toFloat()
    if (stroke != null) setStroke(alphaDp(1), stroke)
}

internal fun Context.alphaRipple(
    color: Int,
    radius: Int,
    stroke: Int? = null,
    ripple: Int = Color.argb(44, 255, 255, 255),
) = RippleDrawable(ColorStateList.valueOf(ripple), alphaBackground(color, radius, stroke), null)

internal fun Context.alphaSkin(): AlphaSkin {
    val value = TypedValue()
    return if (theme.resolveAttribute(android.R.attr.colorAccent, value, true)) AlphaSkin.fromAccent(value.data)
        else AlphaSkin.RHEA
}

/** Translucent gradients sit on the module's own opaque backdrop, never RHEA green. */
internal fun Context.moduleSurface(skin: AlphaSkin, radius: Int = 0) = LayerDrawable(
    arrayOf<Drawable>(
        alphaBackground(skin.background, radius),
        GradientDrawable(GradientDrawable.Orientation.TL_BR,
            intArrayOf(skin.glow, skin.deepGlow, skin.card)).apply {
            cornerRadius = alphaDp(radius).toFloat()
            if (radius > 0) setStroke(alphaDp(1), skin.rule)
        },
    ),
)

internal fun Context.moduleRipple(skin: AlphaSkin) = RippleDrawable(
    ColorStateList.valueOf(Color.argb(55, 255, 255, 255)), moduleSurface(skin, AlphaShape.SURFACE), null,
)

/** The theme whose accent resolves back to this skin, so every screen keeps its own colours. */
internal val AlphaSkin.themeRes: Int
    get() = when (this) {
        AlphaSkin.RHEA -> R.style.RheaAlpha
        AlphaSkin.IRIS -> R.style.RheaAlphaIris
        AlphaSkin.MEGA -> R.style.RheaAlphaMega
        AlphaSkin.DRIVE -> R.style.RheaAlphaDrive
        AlphaSkin.ARCA -> R.style.RheaAlphaArca
        AlphaSkin.SCRINIUM -> R.style.RheaAlphaScrinium
        AlphaSkin.TELEGRAM -> R.style.RheaAlphaTelegram
        AlphaSkin.CLOUD -> R.style.RheaAlphaCloud
        AlphaSkin.FILES -> R.style.RheaAlphaFiles
        AlphaSkin.PIXIV -> R.style.RheaAlphaPixiv
    }

/** Fades a list of views in one after another, as if each window settled into place. */
internal fun alphaCascade(views: List<View>, step: Long = 40L) {
    views.forEachIndexed { index, view ->
        view.animate().cancel()
        if (!ValueAnimator.areAnimatorsEnabled()) {
            view.alpha = 1f
            view.translationY = 0f
            view.scaleX = 1f
            view.scaleY = 1f
            return@forEachIndexed
        }
        view.alpha = 0f
        view.translationY = view.context.alphaDp(22).toFloat()
        view.scaleX = .92f
        view.scaleY = .92f
        view.animate().alpha(1f).translationY(0f).scaleX(1f).scaleY(1f)
            .setStartDelay(minOf(index, 12) * step).setDuration(320L)
            .setInterpolator(OvershootInterpolator(.8f)).start()
    }
}

/** A restrained entrance animation, disabled when Android disables animators. */
internal fun View.alphaReveal() {
    animate().cancel()
    if (!ValueAnimator.areAnimatorsEnabled()) {
        alpha = 1f
        translationY = 0f
        return
    }
    alpha = .84f
    translationY = context.alphaDp(6).toFloat()
    animate().alpha(1f).translationY(0f).setDuration(185L)
        .setInterpolator(DecelerateInterpolator()).start()
}

internal fun Activity.alphaRoot(): LinearLayout {
    val skin = alphaSkin()
    window.setBackgroundDrawable(ColorDrawable(skin.background))
    val content = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(alphaDp(20), alphaDp(19), alphaDp(20), alphaDp(24))
    }
    val scroll = ScrollView(this).apply {
        // An id lets Android restore the scroll position after the screen is recreated.
        id = R.id.alpha_scroll
        isFillViewport = true
        if (skin == AlphaSkin.RHEA) setBackgroundColor(skin.background) else background = moduleSurface(skin)
        addView(content)
    }
    if (Build.VERSION.SDK_INT >= 30) {
        scroll.setOnApplyWindowInsetsListener { view, insets ->
            val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
    }
    setContentView(scroll)
    content.post { content.alphaReveal() }
    return content
}

internal fun Context.alphaText(value: String, size: Int, color: Int = alphaSkin().text, weight: Boolean = false) =
    TextView(this).apply {
        text = value
        setTextSize(TypedValue.COMPLEX_UNIT_SP, size.toFloat())
        setTextColor(color)
        typeface = resources.getFont(if (weight) R.font.atkinson_bold else R.font.atkinson_regular)
    }

internal fun Context.alphaTitle(value: String): TextView = alphaText(value, 36).apply {
    typeface = resources.getFont(R.font.source_serif_display)
    letterSpacing = -0.025f
    alphaHeading()
}

internal fun LinearLayout.alphaAdd(view: View, top: Int = 0, width: Int = -1) {
    addView(view, LinearLayout.LayoutParams(width, -2).apply { topMargin = context.alphaDp(top) })
}

internal fun Context.alphaButton(value: String, primary: Boolean = false, action: () -> Unit): TextView {
    val skin = alphaSkin()
    return alphaText(value, 15, if (primary) skin.onAccent else skin.accent, weight = true).apply {
        gravity = Gravity.CENTER
        minimumHeight = alphaDp(48)
        setPadding(alphaDp(16), alphaDp(10), alphaDp(16), alphaDp(10))
        // A dark ripple stays visible against a bright primary accent.
        background = if (primary) alphaRipple(skin.accent, AlphaShape.CONTROL, ripple = Color.argb(44, 0, 0, 0))
            else alphaRipple(skin.card, AlphaShape.CONTROL, skin.rule)
        isFocusable = true
        setOnClickListener { action() }
        accessibilityDelegate = alphaButtonAccessibility
    }
}

internal fun Activity.alphaBack(body: LinearLayout, action: () -> Unit = { finish() }) {
    val back = alphaButton("‹ Voltar", action = action).apply { contentDescription = "Voltar" }
    body.alphaAdd(back, width = -2)
}

internal fun View.alphaEnabled(enabled: Boolean) {
    isEnabled = enabled
    alpha = if (enabled) 1f else .5f
}

internal val alphaButtonAccessibility = object : View.AccessibilityDelegate() {
    override fun onInitializeAccessibilityNodeInfo(host: View, info: android.view.accessibility.AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(host, info)
        info.className = "android.widget.Button"
    }
}

internal fun View.alphaHeading() {
    if (Build.VERSION.SDK_INT >= 28) isAccessibilityHeading = true
}

/** Back button, animated module mark and title, shared by every module screen. */
internal fun Activity.alphaModuleHeader(body: LinearLayout, mark: BrandMark, title: String, subtitle: String = "") {
    alphaBack(body)
    val header = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
    }
    header.addView(BrandMarkView(this, mark), LinearLayout.LayoutParams(alphaDp(56), alphaDp(56)).apply {
        marginEnd = alphaDp(14)
    })
    header.addView(LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        addView(alphaTitle(title).apply { setTextSize(30f) })
        if (subtitle.isNotEmpty()) addView(alphaText(subtitle, 13, alphaSkin().muted))
    }, LinearLayout.LayoutParams(0, -2, 1f))
    body.alphaAdd(header, 14)
}

/** A compact pill used for locations, filters and tabs. */
internal fun Context.alphaChip(label: String, selected: Boolean, action: () -> Unit): TextView {
    val skin = alphaSkin()
    return alphaText(label, 14, if (selected) skin.onAccent else skin.text, weight = true).apply {
        gravity = Gravity.CENTER
        minimumHeight = alphaDp(40)
        setPadding(alphaDp(14), alphaDp(6), alphaDp(14), alphaDp(6))
        background = if (selected) alphaRipple(skin.accent, 20, ripple = Color.argb(44, 0, 0, 0))
            else alphaRipple(skin.card, 20, skin.rule)
        isSelected = selected
        isFocusable = true
        setOnClickListener { action() }
        accessibilityDelegate = alphaButtonAccessibility
    }
}

/** A horizontally scrolling row of chips. */
internal fun Context.alphaChips(chips: List<View>): HorizontalScrollView {
    val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
    chips.forEachIndexed { index, chip ->
        row.addView(chip, LinearLayout.LayoutParams(-2, -2).apply { if (index > 0) marginStart = alphaDp(8) })
    }
    return HorizontalScrollView(this).apply {
        isHorizontalScrollBarEnabled = false
        addView(row)
    }
}

/** A surface panel grouping related content. */
internal fun Context.alphaPanel(padding: Int = 14): LinearLayout {
    val skin = alphaSkin()
    return LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = alphaBackground(skin.card, AlphaShape.SURFACE, skin.rule)
        setPadding(alphaDp(padding), alphaDp(padding), alphaDp(padding), alphaDp(padding))
    }
}

internal fun Context.alphaField(hintText: String): EditText {
    val skin = alphaSkin()
    return EditText(this).apply {
        hint = hintText
        isSingleLine = true
        setTextColor(skin.text)
        setHintTextColor(skin.muted)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
        background = alphaBackground(skin.card, AlphaShape.CONTROL, skin.rule)
        minimumHeight = alphaDp(48)
        setPadding(alphaDp(14), alphaDp(10), alphaDp(14), alphaDp(10))
    }
}
