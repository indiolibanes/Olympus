package org.rhea.workspace

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.pow

class AlphaSkinTest {
    @Test fun resolvesModuleAccentsWithoutFallingBackToGreen() {
        assertEquals(AlphaSkin.IRIS, AlphaSkin.fromAccent(0xFFD4B5FF.toInt()))
        assertEquals(AlphaSkin.MEGA, AlphaSkin.fromAccent(0xFFFFB4C4.toInt()))
        assertEquals(AlphaSkin.RHEA, AlphaSkin.fromAccent(0xFF9EECAE.toInt()))
        assertEquals(AlphaSkin.RHEA, AlphaSkin.fromAccent(0))
        assertTrue(AlphaSkin.IRIS.background != AlphaSkin.RHEA.background)
        assertTrue(AlphaSkin.MEGA.background != AlphaSkin.RHEA.background)
    }

    @Test fun moduleTextAndControlsHaveReadableContrast() {
        for (skin in AlphaSkin.entries) {
            assertTrue(contrast(skin.text, skin.card) >= 4.5)
            assertTrue(contrast(skin.muted, skin.card) >= 4.5)
            assertTrue(contrast(skin.onAccent, skin.accent) >= 4.5)
            assertTrue(contrast(skin.accent, skin.card) >= 4.5)
        }
    }

    private fun luminance(rgb: Int): Double {
        fun linear(shift: Int): Double {
            val srgb = ((rgb ushr shift) and 0xff) / 255.0
            return if (srgb <= .04045) srgb / 12.92 else ((srgb + .055) / 1.055).pow(2.4)
        }
        return .2126 * linear(16) + .7152 * linear(8) + .0722 * linear(0)
    }

    private fun contrast(a: Int, b: Int): Double {
        val x = luminance(a)
        val y = luminance(b)
        return (maxOf(x, y) + .05) / (minOf(x, y) + .05)
    }
}
