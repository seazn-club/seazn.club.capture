package com.seazn.capture.engine.core

import java.security.MessageDigest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * Sponsor airtime spec §6.3, §7.3: the score page's title channel is one web-owned contract,
 * `contracts/capture-overlay-title.v1.json`, and [TitleSignal] reads exactly it. Every expectation here is read from the
 * vendored file (its branches' `title`, `pattern`, `maxLength` and `examples`, its `$defs.momentId`, its fixtures), never
 * from [TitleSignal] (AGENTS §10). The words' signals are the spec's (§6.3): the four health words and the two card words.
 */
class TitleContractTest {
  private val file = "capture-overlay-title.v1.json"
  private val contract = JSONObject(Vendored.text(file))
  private val branches = contract.getJSONArray("anyOf").objects()
  private val prefix = "seazn-overlay:"

  /** The spec's signal for each word; a card word's id is what follows `<word>:`. */
  private fun expected(word: String, title: String): PageSignal =
    when (word) {
      "ready" -> PageSignal.Ready
      "alive" -> PageSignal.Alive
      "stale" -> PageSignal.Stale
      "fresh" -> PageSignal.Fresh
      "card-on" -> PageSignal.CardOn(title.removePrefix("$prefix$word:"))
      "card-off" -> PageSignal.CardOff(title.removePrefix("$prefix$word:"))
      else -> throw AssertionError("the contract names a word the spec does not: $word")
    }

  @Test
  fun `every word in the contract parses to its signal`() {
    assertEquals(6, branches.size, "the file's branches")
    var examples = 0
    for (branch in branches) {
      val word = branch.getString("title")
      val pattern = Regex(branch.getString("pattern"))
      for (title in branch.getJSONArray("examples").strings()) {
        assertTrue(pattern.matches(title), "$word: the file's own example matches its pattern: $title")
        assertEquals(expected(word, title), TitleSignal.parse(title), title)
        examples += 1
      }
    }
    assertEquals(9, examples, "the file's examples")
  }

  @Test
  fun `every title fixture parses as the contract says`() {
    val names = Vendored.files(FIXTURES)
    val valid = names.filter { it.startsWith("valid-") }
    val invalid = names.filter { it.startsWith("invalid-") }
    assertEquals(10, valid.size, "valid title fixtures")
    assertEquals(11, invalid.size, "invalid title fixtures")
    for (name in valid) {
      val title = fixture(name)
      val branch = branches.single { Regex(it.getString("pattern")).matches(title) && title.length <= it.getInt("maxLength") }
      assertEquals(expected(branch.getString("title"), title), TitleSignal.parse(title), name)
    }
    for (name in invalid) assertNull(TitleSignal.parse(fixture(name)), name)
    // Named by the plan: a count past any Int and one at the cap are alive, whatever their length; 0 is none.
    assertEquals(PageSignal.Alive, TitleSignal.parse(fixture("valid-alive-large.json")))
    assertEquals(128, fixture("valid-alive-at-cap.json").length)
    assertEquals(PageSignal.Alive, TitleSignal.parse(fixture("valid-alive-at-cap.json")))
    assertNull(TitleSignal.parse(fixture("invalid-alive-zero.json")))
  }

  @Test
  fun `TitleSignal knows no word the contract lacks`() {
    assertEquals(branches.map { it.getString("title") }.toSet(), TitleSignal.WORDS)
  }

  @Test
  fun `MAX_LENGTH equals the contract's cap`() {
    val caps = branches.map { it.getInt("maxLength") }.toSet()
    assertEquals(1, caps.size, "one cap for every branch: $caps")
    val cap = caps.single()
    assertEquals(cap, TitleSignal.MAX_LENGTH)
    val alive = "${prefix}alive:"
    val atCap = alive + "9".repeat(cap - alive.length)
    assertEquals(PageSignal.Alive, TitleSignal.parse(atCap))
    assertNull(TitleSignal.parse(atCap + "9"), "one past the cap is no signal")
  }

  @Test
  fun `the moment id rule equals the contract's`() {
    val rule = contract.getJSONObject("\$defs").getJSONObject("momentId").getString("pattern")
    assertEquals(rule, "^${TitleSignal.MOMENT_ID.pattern}$")
    val theirs = Regex(rule)
    val ids = Vendored.files(FIXTURES).filter { it.startsWith("momentid-") }
    assertEquals(7, ids.size, "moment id fixtures")
    val cases =
      ids.map { fixture(it) to it.startsWith("momentid-valid-") } +
        listOf(
          "9".repeat(80) to true,
          "9".repeat(81) to false,
          "" to false,
          "a b" to false,
          "a/b" to false,
          "é" to false,
          "CARD-ON:x" to true,
        )
    for ((id, valid) in cases) {
      assertEquals(valid, theirs.matches(id), "the contract's rule on '$id'")
      assertEquals(valid, TitleSignal.MOMENT_ID.matches(id), "MOMENT_ID on '$id'")
      val on = TitleSignal.parse("${prefix}card-on:$id")
      if (valid) assertEquals(PageSignal.CardOn(id), on, id) else assertNull(on, id)
    }
  }

  @Test
  fun `drift - the title contract is the reviewed one`() {
    // Set when TitleSignal was last reviewed against the file: a re-vendor that moves the channel fails here until both
    // are reviewed together.
    val sha = MessageDigest.getInstance("SHA-256").digest(Vendored.bytes(file)).joinToString("") { "%02x".format(it) }
    assertEquals(REVIEWED_SHA256, sha)
  }

  private fun fixture(name: String): String = assertNotNull(JSONTokener(Vendored.text("$FIXTURES/$name")).nextValue() as? String, name)

  private fun JSONArray.objects(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }

  private fun JSONArray.strings(): List<String> = (0 until length()).map { getString(it) }

  private companion object {
    const val FIXTURES = "fixtures/capture-overlay-title.v1"
    const val REVIEWED_SHA256 = "1a6ba07c6a7ad9ad26a6d8013cf2d2634114892675cbf0091ad7473d58725982"
  }
}
