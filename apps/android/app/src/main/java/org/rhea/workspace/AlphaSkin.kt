package org.rhea.workspace

/** One palette per module, taken from the colours of its own logo. */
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
        0xCCB3213F.toInt(), 0x999C1A36.toInt()),
    DRIVE(0xFF0B1626.toInt(), 0xFF15294A.toInt(), 0xFF33589A.toInt(),
        0xFFF3F7FF.toInt(), 0xFFC3D4F0.toInt(), 0xFF8FB8FF.toInt(), 0xFF071B3D.toInt(),
        0xCC1F4C91.toInt(), 0x99163666.toInt()),
    ARCA(0xFF062527.toInt(), 0xFF0A3A3D.toInt(), 0xFF1F7A74.toInt(),
        0xFFEAFFFB.toInt(), 0xFFBCE6DF.toInt(), 0xFF5FD4C8.toInt(), 0xFF03201F.toInt(),
        0xCC0F5B5C.toInt(), 0x990A3A3D.toInt()),
    SCRINIUM(0xFF14110E.toInt(), 0xFF2A231B.toInt(), 0xFF6E5A35.toInt(),
        0xFFF6F0E2.toInt(), 0xFFD9CCB0.toInt(), 0xFFFF8A3D.toInt(), 0xFF2A1202.toInt(),
        0xCC3A2E1D.toInt(), 0x992A231B.toInt()),
    TELEGRAM(0xFF071E2C.toInt(), 0xFF0E3449.toInt(), 0xFF1F6C94.toInt(),
        0xFFF1FAFF.toInt(), 0xFFC2E1F2.toInt(), 0xFF6CC8F5.toInt(), 0xFF042436.toInt(),
        0xCC15567A.toInt(), 0x990E3449.toInt()),
    CLOUD(0xFF0A1B2A.toInt(), 0xFF112F44.toInt(), 0xFF2A7088.toInt(),
        0xFFF0FCFF.toInt(), 0xFFC0E3EC.toInt(), 0xFF7FE0EE.toInt(), 0xFF052830.toInt(),
        0xCC185066.toInt(), 0x99112F44.toInt()),
    FILES(0xFF1A130D.toInt(), 0xFF332518.toInt(), 0xFF7A5A3C.toInt(),
        0xFFFBF5EC.toInt(), 0xFFE2D0B8.toInt(), 0xFFE9B77A.toInt(), 0xFF2B1705.toInt(),
        0xCC4A3520.toInt(), 0x99332518.toInt()),
    PIXIV(0xFF071A2E.toInt(), 0xFF0C2C4D.toInt(), 0xFF1F6AA5.toInt(),
        0xFFF2F9FF.toInt(), 0xFFC3DEF5.toInt(), 0xFF5AB4FF.toInt(), 0xFF04223B.toInt(),
        0xCC0D5A94.toInt(), 0x990C2C4D.toInt());

    companion object {
        fun fromAccent(accent: Int): AlphaSkin = entries.firstOrNull { it.accent == accent } ?: RHEA
    }
}
