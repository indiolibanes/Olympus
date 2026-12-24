package org.rhea.workspace

import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Test

class BrandDrawableTest {
    private val pathData = Regex("android:pathData=\"([^\"]*)\"")
    private val arc = Regex("[Aa]([^A-Za-z]*)")
    private val number = Regex("[+-]?(?:\\d*\\.\\d+|\\d+\\.?)")

    // Android reads "00" as one number, so an arc whose two flags are packed together is drawn wrong or not at all.
    @Test fun arcFlagsAreSeparatedInEveryDrawable() {
        File("src/main/res/drawable").listFiles()!!.filter { it.extension == "xml" }.forEach { file ->
            pathData.findAll(file.readText()).flatMap { arc.findAll(it.groupValues[1]) }.forEach { segment ->
                val values = number.findAll(segment.groupValues[1]).map { it.value }.toList()
                assertTrue("${file.name}: ${segment.value}", values.size % 7 == 0 &&
                    values.chunked(7).all { it[3] in listOf("0", "1") && it[4] in listOf("0", "1") })
            }
        }
    }
}
