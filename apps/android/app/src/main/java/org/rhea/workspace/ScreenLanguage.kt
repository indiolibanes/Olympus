package org.rhea.workspace

import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.Window
import android.view.inspector.WindowInspector
import android.widget.EditText
import android.widget.TextView
import android.widget.Toast
import java.util.WeakHashMap

/**
 * A double tap on any empty part of a screen switches between Portuguese and English, as on the site.
 * The screen is translated in place, so nothing typed, loaded or unlocked is lost.
 */
class OlympusApp : Application(), Application.ActivityLifecycleCallbacks {
    private var started = 0
    private var leftAt = 0L
    internal val onScreen get() = started > 0
    internal fun idleMillis() = if (leftAt == 0L) Long.MAX_VALUE else SystemClock.elapsedRealtime() - leftAt

    override fun onCreate() {
        super.onCreate()
        registerActivityLifecycleCallbacks(this)
        AutoUpdate.schedule(this)
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = ScreenLanguage.watch(activity)

    override fun onActivityStarted(activity: Activity) {
        started++
    }
    override fun onActivityResumed(activity: Activity) {}
    override fun onActivityPaused(activity: Activity) {}
    override fun onActivityStopped(activity: Activity) {
        if (--started > 0) return
        started = 0
        leftAt = SystemClock.elapsedRealtime()
        AutoUpdate.afterLeaving(this)
    }
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
    override fun onActivityDestroyed(activity: Activity) {}
}

internal object ScreenLanguage {
    private class Shown(val portuguese: CharSequence, val english: String)

    private var translator: Translator? = null
    private val texts = WeakHashMap<TextView, Shown>()
    private val hints = WeakHashMap<TextView, Shown>()
    private val descriptions = WeakHashMap<View, Shown>()
    private val watched = WeakHashMap<View, Boolean>()
    private var english: Boolean? = null

    private fun preferences(context: Context) = context.getSharedPreferences("language", Context.MODE_PRIVATE)
    private fun isEnglish(context: Context) =
        english ?: preferences(context).getBoolean("english", false).also { english = it }

    private fun translator(context: Context) = translator
        ?: context.applicationContext.assets.open("en.tsv").bufferedReader().useLines(Translator::parse)
            .also { translator = it }

    fun watch(activity: Activity) {
        val window = activity.window
        val original = window.callback ?: return
        val detector = GestureDetector(activity, object : GestureDetector.SimpleOnGestureListener() {
            override fun onDoubleTap(event: MotionEvent): Boolean {
                if (!interactive(window.decorView, event.rawX.toInt(), event.rawY.toInt())) toggle(activity)
                return true
            }
        })
        window.callback = object : Window.Callback by original {
            override fun dispatchTouchEvent(event: MotionEvent): Boolean {
                detector.onTouchEvent(event)
                return original.dispatchTouchEvent(event)
            }

            // A dialog takes the focus and lives in its own window.
            override fun onWindowFocusChanged(hasFocus: Boolean) {
                original.onWindowFocusChanged(hasFocus)
                if (!hasFocus) window.decorView.postDelayed({ dialogs() }, 60)
            }
        }
        window.decorView.post { keep(window.decorView) }
    }

    private fun dialogs() {
        if (Build.VERSION.SDK_INT >= 29) WindowInspector.getGlobalWindowViews().forEach(::keep)
    }

    /** Keeps one window translated as its text changes. */
    private fun keep(root: View) {
        render(root)
        if (watched.put(root, true) != null) return
        root.viewTreeObserver.addOnPreDrawListener(ViewTreeObserver.OnPreDrawListener {
            if (isEnglish(root.context)) render(root)
            true
        })
    }

    private fun toggle(activity: Activity) {
        val next = !isEnglish(activity)
        english = next
        preferences(activity).edit().putBoolean("english", next).apply()
        render(activity.window.decorView)
        dialogs()
        Toast.makeText(activity, if (next) "English" else "Português", Toast.LENGTH_SHORT).show()
    }

    /** True when the point is on something that already reacts to taps. */
    private fun interactive(view: View, x: Int, y: Int): Boolean {
        if (view.visibility != View.VISIBLE) return false
        val origin = IntArray(2)
        view.getLocationOnScreen(origin)
        if (x < origin[0] || y < origin[1] || x >= origin[0] + view.width || y >= origin[1] + view.height) return false
        if (view is EditText || view.isClickable || view.isLongClickable) return true
        return view is ViewGroup && (0 until view.childCount).any { interactive(view.getChildAt(it), x, y) }
    }

    private fun render(view: View) {
        val toEnglish = isEnglish(view.context)
        swap(descriptions, view, view.contentDescription, toEnglish) { view.contentDescription = it }
        if (view is TextView) {
            // What a person typed is theirs; only the placeholder is translated.
            if (view is EditText) swap(hints, view, view.hint, toEnglish) { view.hint = it }
            else swap(texts, view, view.text, toEnglish) { view.text = it }
        }
        if (view is ViewGroup) for (index in 0 until view.childCount) render(view.getChildAt(index))
    }

    private fun <V : View> swap(shown: WeakHashMap<V, Shown>, view: V, current: CharSequence?, toEnglish: Boolean,
        show: (CharSequence) -> Unit) {
        if (current.isNullOrEmpty()) return
        val before = shown[view]
        if (before != null && before.english == current.toString()) {
            if (!toEnglish) {
                shown.remove(view)
                show(before.portuguese)
            }
        } else if (toEnglish) {
            val translated = translator(view.context).translate(current.toString())
            if (translated != current.toString()) {
                shown[view] = Shown(current, translated)
                show(translated)
            }
        }
    }
}
