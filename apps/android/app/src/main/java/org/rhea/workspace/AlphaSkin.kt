package org.rhea.workspace

/** Native palettes mirror the web navigation's violet and red identities. */
internal enum class AlphaSkin(
    val background: Int, val card: Int, val rule: Int, val text: Int, val muted: Int,
    val accent: Int, val onAccent: Int, val glow: Int, val deepGlow: Int,
) {
    RHEA(0xFF091C17.toInt(), 0xFF143328.toInt(), 0xFF3E6B54.toInt(),
        0xFFF5FBF4.toInt(), 0xFFC1DCC8.toInt(), 0xFF9EECAE.toInt(), 0xFF0B271A.toInt(),
        0xFF143328.toInt(), 0xFF091C17.toInt()),
    IRIS(0xFF1B102D.toInt(), 0xFF35224F.toInt(), 0xFF8062AC.toInt(),
        0xFFFBF5FF.toInt(), 0xFFE2D2F4.toInt(), 0xFFD4B5FF.toInt(), 0xFF281441.toInt(),
        0xCC64449A.toInt(), 0x99512F80.toInt()),
    MEGA(0xFF280D17.toInt(), 0xFF4B1C2C.toInt(), 0xFF9C4A61.toInt(),
        0xFFFFF4F6.toInt(), 0xFFF4CDD6.toInt(), 0xFFFFB4C4.toInt(), 0xFF471020.toInt(),
        0xCCB3213F.toInt(), 0x999C1A36.toInt());

    companion object {
        fun fromAccent(accent: Int): AlphaSkin = entries.firstOrNull { it.accent == accent } ?: RHEA
    }
}
