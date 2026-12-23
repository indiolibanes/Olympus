// Reference implementation of docs/design/motion.md for the View screens. Copy next to AlphaViews.kt.
// Needs OlympusTokens.kt from docs/design/dist/android/java.
package org.rhea.workspace

import android.animation.AnimatorListenerAdapter
import android.animation.Animator
import android.animation.ObjectAnimator
import android.animation.StateListAnimator
import android.animation.ValueAnimator
import android.view.View
import android.view.ViewGroup
import android.view.animation.PathInterpolator
import android.widget.ProgressBar

internal object OlympusEasing {
    val enter = PathInterpolator(0f, 0f, .4f, 1f)
    val exit = PathInterpolator(.4f, 0f, 1f, 1f)
    val move = PathInterpolator(.45f, 0f, .4f, 1f)
}

private fun View.risePx(): Float = OlympusDistance.RISE * resources.displayMetrics.density

/** Entrance of a screen or block. The content is readable from the first frame. */
internal fun View.olympusEnter(delayMs: Long = 0L) {
    animate().cancel()
    if (!ValueAnimator.areAnimatorsEnabled()) {
        alpha = 1f
        translationY = 0f
        return
    }
    alpha = .84f
    translationY = risePx()
    animate().alpha(1f).translationY(0f)
        .setStartDelay(delayMs)
        .setDuration(OlympusDuration.STANDARD)
        .setInterpolator(OlympusEasing.enter)
        .start()
}

/** New list results. Only the first rows are staggered; the rest arrive with the last step. */
internal fun ViewGroup.olympusEnterChildren() {
    for (index in 0 until childCount) {
        val step = index.coerceAtMost(OlympusDistance.STAGGER_MAX - 1)
        getChildAt(index).olympusEnter(step * OlympusDistance.STAGGER_MS)
    }
}

/** Removal of a block, then GONE. */
internal fun View.olympusExit() {
    animate().cancel()
    if (visibility != View.VISIBLE || !ValueAnimator.areAnimatorsEnabled()) {
        visibility = View.GONE
        return
    }
    animate().alpha(0f)
        .setStartDelay(0L)
        .setDuration(OlympusDuration.EXIT)
        .setInterpolator(OlympusEasing.exit)
        .setListener(object : AnimatorListenerAdapter() {
            override fun onAnimationEnd(animation: Animator) {
                // A cancelled exit leaves the view visible for the animation that replaced it.
                if (alpha == 0f) visibility = View.GONE
                alpha = 1f
                animate().setListener(null)
            }
        })
        .start()
}

/** Press feedback that accompanies the ripple on buttons and tiles. */
internal fun View.olympusPressable() {
    fun scale(to: Float) = ObjectAnimator.ofPropertyValuesHolder(
        this,
        android.animation.PropertyValuesHolder.ofFloat(View.SCALE_X, to),
        android.animation.PropertyValuesHolder.ofFloat(View.SCALE_Y, to),
    ).apply {
        duration = OlympusDuration.PRESS
        interpolator = OlympusEasing.move
    }
    stateListAnimator = StateListAnimator().apply {
        addState(intArrayOf(android.R.attr.state_pressed), scale(OlympusDistance.PRESS_SCALE))
        addState(intArrayOf(), scale(1f))
    }
}

/** Determinate progress on a 0..1000 bar. */
internal fun ProgressBar.olympusProgress(done: Long, total: Long) {
    isIndeterminate = total <= 0
    if (total > 0) {
        setProgress((1000L * done.coerceIn(0, total) / total).toInt(), ValueAnimator.areAnimatorsEnabled())
    }
}
