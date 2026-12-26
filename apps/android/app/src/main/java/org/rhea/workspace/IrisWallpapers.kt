package org.rhea.workspace

import java.text.Normalizer
import java.util.Locale

/** The rules of the web wallpaper page (rhea/iris/wallpapers.mjs), applied on the device. */
internal enum class WallDevice(val folder: String, val label: String) {
    PHONE("Celular", "de celular"), TABLET("Tablet", "de tablet");

    fun fits(width: Int, height: Int): Boolean = when (this) {
        PHONE -> height.toDouble() / width in 1.45..2.4 && width >= 900 && height >= 1600
        TABLET -> width.toDouble() / height in 1.25..1.9 && width >= 1800 && height >= 1100
    }
}

internal enum class WallRating(val label: String) {
    ADULT("+18 / restrita"), SENSITIVE("Sensível"), GENERAL("Livre (metadados)"), UNKNOWN("Sem classificação")
}

internal data class WallCharacter(val tag: String, val name: String, val favorite: Boolean, val total: Int)
internal data class WallPost(val rating: String, val tags: String, val general: String, val characters: String)
internal data class WallPixiv(val tags: List<String>, val rating: String)

/** [id] is a Drive file id or a phone document address. */
internal data class WallFile(val id: String, val name: String, val folder: String, val width: Int, val height: Int,
    val drive: Boolean, val version: String = "")

internal data class WallImage(val file: WallFile, val favorite: Boolean, val pixiv: String?, val rating: WallRating)

private val unwanted = setOf("comic", "4koma", "chibi", "monochrome", "greyscale", "sketch", "text_focus", "meme",
    "cosplay", "photo_(medium)", "ai-generated", "ai-assisted", "multiple_views", "reference_sheet")
private val suffix = Regex("(_\\([^)]*\\))+$")
private val adultTag = Regex("(?:r[-_ ]?18g?\\+?|nsfw)", RegexOption.IGNORE_CASE)
private val adultPath = Regex("(?:^|[^a-z0-9])(?:r[-_ ]?18g?\\+?|nsfw)(?:[^a-z0-9]|$)", RegexOption.IGNORE_CASE)
private val booruName = Regex("(?:^|[ _-])danbooru[ _-]([1-9][0-9]{0,11})(?=\\.[a-z0-9]+$)", RegexOption.IGNORE_CASE)
private val separators = Regex("[^\\p{L}\\p{N}]+")

private fun split(value: String) = value.split(Regex("\\s+")).filter(String::isNotEmpty)
private fun base(tag: String) = tag.replace(suffix, "")
private fun words(text: String) =
    " " + Normalizer.normalize(text, Normalizer.Form.NFKC).lowercase(Locale.ROOT).replace(separators, " ").trim() + " "

internal fun plainName(text: String) =
    Normalizer.normalize(text, Normalizer.Form.NFD).replace(Regex("\\p{M}"), "").lowercase(Locale.ROOT).trim()

internal fun characterName(tag: String) = base(tag).replace('_', ' ').split(' ')
    .joinToString(" ") { part -> part.replaceFirstChar { it.uppercase() } }

internal fun booruId(name: String): String? = booruName.find(name)?.groupValues?.get(1)

/** The one woman shown in a post, or null. */
internal fun soloCharacter(post: WallPost): String? {
    val general = split(post.general.ifEmpty { post.tags }).toSet()
    if ("solo" !in general || "1girl" !in general || split(post.tags).any { it in unwanted }) return null
    val names = split(post.characters).map(::base).distinct()
    val specific = names.filter { name -> names.none { it != name && it.endsWith("_$name") } }
    if (specific.size != 1) return null
    return split(post.characters).filter { base(it) == specific[0] }.minByOrNull { it.length }
}

internal fun wallRating(file: WallFile, post: WallPost?, pixiv: WallPixiv?): WallRating = when {
    adultPath.containsMatchIn(file.name) || adultPath.containsMatchIn(file.folder) ||
        pixiv?.tags?.any { adultTag.matches(it) } == true || post?.rating == "e" || post?.rating == "q" ||
        pixiv?.rating == "R18" || pixiv?.rating == "R18G" -> WallRating.ADULT
    post?.rating == "s" -> WallRating.SENSITIVE
    post?.rating == "g" || pixiv?.rating == "general" -> WallRating.GENERAL
    else -> WallRating.UNKNOWN
}

internal fun identifyCharacter(file: WallFile, characters: List<WallCharacter>, post: WallPost?,
    pixiv: WallPixiv?): WallCharacter? {
    if (post != null) {
        val tag = soloCharacter(post) ?: return null
        return characters.firstOrNull { base(it.tag) == base(tag) || words(it.name) == words(characterName(tag)) }
    }
    val texts = (listOf(file.name, file.folder) + pixiv?.tags.orEmpty()).map(::words)
    val found = characters.filter { item -> texts.any { words(item.name) in it } }
    return found.filter { item -> found.none { it !== item && words(item.name) in words(it.name) } }.singleOrNull()
}

internal class WallCandidates(val groups: Map<WallDevice, Map<String, List<WallImage>>>, val unnamed: Int)

/** Per device and character, best first: the owner's favorites on Danbooru, then the largest. */
internal fun wallCandidates(files: List<WallFile>, characters: List<WallCharacter>, posts: Map<String, WallPost>,
    pixiv: Map<String, WallPixiv>, liked: Set<String>): WallCandidates {
    val groups = WallDevice.values().associateWith { linkedMapOf<String, MutableList<WallImage>>() }
    var unnamed = 0
    for (file in files) {
        val devices = WallDevice.values().filter { it.fits(file.width, file.height) }
        if (devices.isEmpty()) continue
        val post = booruId(file.name)
        val work = if (post == null) artworkId(file.name) else null
        val described = post?.let(posts::get)
        val metadata = work?.let(pixiv::get)
        val character = identifyCharacter(file, characters, described, metadata)
        if (character == null) { unnamed++; continue }
        val image = WallImage(file, post != null && post in liked, work, wallRating(file, described, metadata))
        for (device in devices) groups.getValue(device).getOrPut(character.name) { mutableListOf() }.add(image)
    }
    for (group in groups.values) for (list in group.values) {
        list.sortWith(compareByDescending<WallImage> { it.favorite }
            .thenByDescending { it.file.width.toLong() * it.file.height })
    }
    return WallCandidates(groups, unnamed)
}

/** Favorites first, then whoever has the most images. */
internal fun characterOrder(characters: List<WallCharacter>, found: WallCandidates): List<WallCharacter> {
    fun count(name: String) = WallDevice.values().sumOf { found.groups.getValue(it)[name]?.size ?: 0 }
    return characters.filter { count(it.name) > 0 }.sortedWith(compareByDescending<WallCharacter> { it.favorite }
        .thenByDescending { count(it.name) }.thenByDescending { it.total })
}

/** Names typed by the person, matched to the known characters; an unknown one is still looked for. */
internal fun wantedCharacters(typed: String, known: List<WallCharacter>): List<WallCharacter> {
    val named = typed.split(',').map(String::trim).filter(String::isNotEmpty)
    val list = if (named.isEmpty()) known else named.flatMap { name ->
        known.filter { plainName(name) in plainName(it.name) }.ifEmpty {
            listOf(WallCharacter(plainName(name).replace(Regex("\\s+"), "_"), name, false, 0))
        }
    }
    return list.distinctBy { it.name }
}

internal const val MAX_PER_DEVICE = 30

internal data class WallRequest(val work: String, val phone: Int, val tablet: Int)

private val works = listOf(Regex("wuthering|wuwa") to "wuthering_waves", Regex("genshin") to "genshin_impact",
    Regex("star\\s*rail|\\bhsr\\b") to "honkai:_star_rail", Regex("zenless|\\bzzz\\b") to "zenless_zone_zero",
    Regex("arknights") to "arknights", Regex("blue\\s*archive") to "blue_archive")
private val deviceWords = mapOf(WallDevice.PHONE to Regex("celular|telefone|smartphone|phone"),
    WallDevice.TABLET to Regex("tablet|ipad"))

/** Each device takes the last number written before its name. */
internal fun parseWallRequest(text: String): WallRequest {
    val plain = plainName(text)
    val counts = deviceWords.mapNotNull { (device, word) ->
        val at = word.find(plain)?.range?.first ?: return@mapNotNull null
        val before = Regex("[0-9]+").findAll(plain.substring(0, at)).lastOrNull()?.value
        val number = before?.toIntOrNull()?.coerceAtMost(MAX_PER_DEVICE)?.takeIf { it > 0 } ?: 15
        device to number
    }.toMap()
    return WallRequest(works.firstOrNull { it.first.containsMatchIn(plain) }?.second ?: "wuthering_waves",
        if (counts.isEmpty()) 15 else counts[WallDevice.PHONE] ?: 0,
        if (counts.isEmpty()) 15 else counts[WallDevice.TABLET] ?: 0)
}
