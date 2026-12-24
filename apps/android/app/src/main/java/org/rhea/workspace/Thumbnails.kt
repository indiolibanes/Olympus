package org.rhea.workspace

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import android.widget.ImageView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext

/** Small in-memory thumbnail cache. At most four images are fetched at a time. */
internal object Thumbnails {
    private val cache = object : LruCache<String, Bitmap>(24 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap) = value.allocationByteCount
    }
    private val slots = Semaphore(4)

    /** Fills [target] once [fetch] returns; a failed thumbnail keeps the placeholder. */
    fun load(scope: CoroutineScope, target: ImageView, key: String, side: Int, fetch: suspend () -> ByteArray): Job? {
        target.tag = key
        cache[key]?.let {
            show(target, it)
            return null
        }
        return scope.launch {
            try {
                val bitmap = slots.withPermit {
                    val bytes = fetch()
                    withContext(Dispatchers.Default) { decode(bytes, side) }
                } ?: return@launch
                cache.put(key, bitmap)
                if (target.tag == key) {
                    show(target, bitmap)
                    target.alpha = 0f
                    target.animate().alpha(1f).setDuration(220L).start()
                }
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                // The type placeholder stays in place.
            }
        }
    }

    private fun show(target: ImageView, bitmap: Bitmap) {
        target.scaleType = ImageView.ScaleType.CENTER_CROP
        target.setPadding(0, 0, 0, 0)
        target.setImageBitmap(bitmap)
    }

    fun decode(bytes: ByteArray, side: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (minOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= side.coerceAtLeast(1)) sample *= 2
        // Very long images are still bounded as a whole.
        while (bounds.outWidth.toLong() * bounds.outHeight / (sample.toLong() * sample) > 4_000_000) sample *= 2
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
    }
}
