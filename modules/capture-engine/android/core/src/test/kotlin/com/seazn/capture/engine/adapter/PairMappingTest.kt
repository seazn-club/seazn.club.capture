package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.Claim
import com.seazn.capture.engine.core.Configs
import com.seazn.capture.engine.core.Environment
import com.seazn.capture.engine.core.Input
import com.seazn.capture.engine.core.MachineRig
import com.seazn.capture.engine.core.Phase
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class PairMappingTest {
  /**
   * As Expo hands it over: every number a Double (expo-modules-core 57.0.20, `FrontendConverter.cpp`'s
   * `AnyFrontendConvert`). [PairWire]'s, shared with the `BridgeCore*Test` files: made up, the code and slot within
   * `capture-beat.v1`, the beat path D3's `/beats`, the token Configs' own, which no rule shapes yet.
   */
  private fun wire(): MutableMap<String, Any?> = PairWire.valid().toMutableMap()

  @Test
  fun `a whole pair maps to a request with no problems`() {
    val request = PairMapping.request(wire())
    assertEquals(emptyList<String>(), request.problems())
    assertEquals("fx42hmnp7k2q", request.code)
    assertEquals(1, request.slot)
    assertEquals(Configs.TOKEN, request.token)
    // Each URL from its own key: three of one host, so only the field says which went where.
    assertEquals("https://stg.seaznsports.com/api/v1/capture/codes/fx42hmnp7k2q", request.codeUrl)
    assertEquals("https://stg.seaznsports.com/api/v1/capture/codes/fx42hmnp7k2q/beats", request.heartbeatUrl)
    assertEquals("https://stg.seaznsports.com/api/v1/capture/codes/fx42hmnp7k2q/start", request.startUrl)
    assertEquals("fr", request.language, "(P3) the notification's language")
    assertEquals(false, request.automatic)
    assertEquals(Claim.NEW, request.claim, "the scan's own word, which no default gives")
    assertEquals(Environment.STAGING, request.environment)
  }

  @Test
  fun `the venue's zone rides the pair - absent, mistyped or outside 1 to 64 characters it is empty, and never refuses`() {
    assertEquals("Europe/London", PairMapping.request(wire().also { it["venueTimezone"] = "Europe/London" }).venueTimezone)
    assertEquals("Z".repeat(64), PairMapping.request(wire().also { it["venueTimezone"] = "Z".repeat(64) }).venueTimezone)
    assertEquals("", PairMapping.request(wire()).venueTimezone)
    for (bad in listOf(null, 7.0, "", "Z".repeat(65))) {
      val request = PairMapping.request(wire().also { it["venueTimezone"] = bad })
      assertEquals("", request.venueTimezone, "$bad")
      assertEquals(emptyList<String>(), request.problems(), "$bad")
    }
  }

  @Test
  fun `the scan's round line rides the pair only whole - a label of 1 to 40 characters with its match, and a lack of either seeds none and never refuses`() {
    fun staged(label: Any?, match: Any?) = PairMapping.request(wire().also { it["stageLabel"] = label; it["stageMatch"] = match })
    // Whole: both cross as sent, the label at its edges, counted in code points (39 and an emoji is 40 characters).
    val whole = listOf("QF", "x", "x".repeat(40), "x".repeat(39) + "🏏")
    for (label in whole) {
      val request = staged(label, "Example Town v Sample CC")
      assertEquals(label, request.stageLabel, label)
      assertEquals("Example Town v Sample CC", request.stageMatch, label)
    }
    assertEquals(4, whole.size)
    // The match is the label of the match the line was read with, so it has the label's own bound: 1 to 200 characters.
    for (match in listOf("A", "x".repeat(200), "x".repeat(199) + "🏏")) {
      val request = staged("QF", match)
      assertEquals("QF", request.stageLabel, match)
      assertEquals(match, request.stageMatch, match)
    }
    // Neither: a label out of bounds or mistyped with a good match, then a good label with a match that is none.
    val lacking =
      listOf(
        "" to "A v B",
        "x".repeat(41) to "A v B",
        "x".repeat(40) + "🏏" to "A v B",
        7.0 to "A v B",
        null to "A v B",
        "QF" to "",
        "QF" to 7.0,
        "QF" to null,
        null to null,
        // A match past the label's own 200 characters is no match, so the pair holds neither (code points: the emoji is one).
        "QF" to "x".repeat(201),
        "QF" to "x".repeat(200) + "🏏",
      )
    for ((label, match) in lacking) {
      val request = staged(label, match)
      assertNull(request.stageLabel, "$label / $match")
      assertNull(request.stageMatch, "$label / $match")
      assertEquals(emptyList<String>(), request.problems(), "$label / $match")
    }
    assertEquals(11, lacking.size)
    // A pair from a JS that sends neither key holds none.
    val bare = PairMapping.request(wire())
    assertNull(bare.stageLabel)
    assertNull(bare.stageMatch)
  }

  /**
   * Court stream (spec 2026-11-14 §6.1, Global Constraints): the court rides the pair as given. Absent or null is no
   * court; a name of 1 to 80 characters is the court; anything else refuses the pair by name, never no court, since a
   * fixture-style Stop on a court phone would unlink the court (spec §3).
   */
  @Test
  fun `the court rides the pair as given - absent or null is none, and a malformed one refuses the pair`() {
    fun courted(court: Any?) = PairMapping.request(wire().also { it["court"] = court })
    for (good in listOf("Court 2", "x", "x".repeat(80), "x".repeat(79) + "🏸")) {
      val request = courted(good)
      assertEquals(good, request.court, good)
      assertEquals(emptyList<String>(), request.problems(), good)
    }
    assertNull(courted(null).court)
    assertEquals(emptyList<String>(), courted(null).problems())
    assertNull(PairMapping.request(wire()).court, "a pair with no court key")
    val bad = listOf("" to "", "x".repeat(81) to "x".repeat(81), "x".repeat(80) + "🏸" to "x".repeat(80) + "🏸", 7.0 to "", true to "", mapOf("name" to "Court 2") to "")
    for ((sent, kept) in bad) {
      val request = courted(sent)
      // Kept as text, a non-string as "", so the problem is named and the record says why.
      assertEquals(kept, request.court, "$sent")
      assertEquals(listOf("court is not 1 to 80 characters"), request.problems(), "$sent")
    }
    assertEquals(6, bad.size)
  }

  @Test
  fun `a pair with a court seeds the first snapshot's court, before any GET, and a refused one pairs nothing`() {
    val rig = MachineRig(request = PairMapping.request(wire().also { it["court"] = "Court 2" }))
    rig.permissions = null
    rig.send(Input.Pair(rig.request, Configs.PHONE, stopped = null))
    assertIs<Phase.Pairing>(rig.phase)
    assertEquals("Court 2", rig.snapshot.pairing?.waiting?.courtName, "Pairing: no GET or beat has answered yet")
    // A fixture's code seeds none.
    val fixture = MachineRig(request = PairMapping.request(wire()))
    fixture.permissions = null
    fixture.send(Input.Pair(fixture.request, Configs.PHONE, stopped = null))
    assertNull(fixture.snapshot.pairing?.waiting?.courtName)
    // A malformed court is refused with the pair: no pairing to be a fixture's.
    val refused = MachineRig(request = PairMapping.request(wire().also { it["court"] = "" }))
    refused.permissions = null
    refused.send(Input.Pair(refused.request, Configs.PHONE, stopped = null))
    assertNull(refused.snapshot.pairing)
  }

  @Test
  fun `an empty pair is never thrown, it is refused by name`() {
    val problems = PairMapping.request(mapOf("kind" to "pair")).problems()
    for (named in listOf("code is blank", "token is blank", "slot is below 0", "codeUrl is not the code's URL on stg.seaznsports.com")) {
      assertTrue(named in problems, "missing '$named' in $problems")
    }
  }

  @Test
  fun `a mistyped pair is read as missing, never cast, so it is refused by name`() {
    val mistyped =
      mapOf(
        "kind" to "pair",
        "code" to 42.0,
        "slot" to "1",
        "token" to true,
        "codeUrl" to null,
        "heartbeatUrl" to listOf("https://stg.seaznsports.com/api/capture/codes/fx42hmnp7k2q/beat"),
        "startUrl" to mapOf("url" to "https://stg.seaznsports.com/api/capture/codes/fx42hmnp7k2q/start"),
        "language" to 3.0,
        "automatic" to "false",
        "claim" to 1.0,
        "environment" to true,
      )
    val request = PairMapping.request(mistyped)
    val problems = request.problems()
    val named =
      listOf(
        "code is blank",
        "token is blank",
        "slot is below 0",
        "codeUrl is not the code's URL on stg.seaznsports.com",
        "heartbeatUrl is not on stg.seaznsports.com",
        "startUrl is not on stg.seaznsports.com",
      )
    for (problem in named) assertTrue(problem in problems, "missing '$problem' in $problems")
    assertEquals("", request.language)
    assertEquals(true, request.automatic, "a string is no flag: the default, automatic on")
    assertEquals(Claim.RESUME, request.claim, "a number is no claim: the default, resume")
    assertEquals(Environment.STAGING, request.environment)
  }

  @Test
  fun `the capture choices ride the pair - absent or mistyped, match sound on and constant bitrate off`() {
    val chosen = PairMapping.request(wire().apply { put("matchSound", false); put("constantBitrate", true) })
    assertEquals(false, chosen.matchSound)
    assertEquals(true, chosen.constantBitrate)
    val bare = PairMapping.request(wire().apply { remove("matchSound"); remove("constantBitrate") })
    assertEquals(true, bare.matchSound)
    assertEquals(false, bare.constantBitrate)
    val mistyped = PairMapping.request(wire().apply { put("matchSound", "false"); put("constantBitrate", "true") })
    assertEquals(true, mistyped.matchSound, "a string is no flag")
    assertEquals(false, mistyped.constantBitrate, "a string is no flag")
    assertEquals(emptyList<String>(), chosen.problems(), "never a reason to refuse a pair")
  }

  @Test
  fun `absent settings take their defaults - automatic on, claim resume, staging`() {
    val bare = wire().apply { remove("automatic"); remove("claim"); remove("environment"); remove("language") }
    val request = PairMapping.request(bare)
    assertEquals(true, request.automatic)
    assertEquals(Claim.RESUME, request.claim, "ruling, review 11 I1: a lost claim word never takes the slot from a newer pairing")
    assertEquals(Environment.STAGING, request.environment)
    assertEquals("", request.language, "(P3) none: the phone's language, then English")
    assertEquals(Claim.RESUME, PairMapping.request(wire().apply { put("claim", "steal") }).claim)
    assertEquals(Claim.RESUME, PairMapping.request(wire().apply { put("claim", "NEW") }).claim, "the word is matched exactly")
    assertEquals(Claim.NEW, PairMapping.request(wire().apply { put("claim", "new") }).claim, "a scan's own word still claims new")
    assertEquals(Environment.STAGING, PairMapping.request(wire().apply { put("environment", "prod") }).environment)
  }

  @Test
  fun `a fractional or out-of-range number is no number`() {
    assertTrue("slot is below 0" in PairMapping.request(wire().apply { put("slot", 1.5) }).problems())
    assertEquals(null, WireValues.int(3.0e10))
    assertEquals(null, WireValues.int(Double.NaN))
    assertEquals(7, WireValues.int(7.0))
  }

  @Test
  fun `a number is one only at Int's edges and inside them, whatever its boxed type`() {
    // Int.MAX_VALUE is 2^31 - 1 = 2147483647 and Int.MIN_VALUE is -2^31 = -2147483648.
    assertEquals(Int.MAX_VALUE, WireValues.int(2_147_483_647.0))
    assertEquals(null, WireValues.int(2_147_483_648.0))
    assertEquals(Int.MIN_VALUE, WireValues.int(-2_147_483_648.0))
    assertEquals(null, WireValues.int(-2_147_483_649.0))
    assertEquals(null, WireValues.int(Double.POSITIVE_INFINITY))
    assertEquals(null, WireValues.int(Double.NEGATIVE_INFINITY))
    assertEquals(null, WireValues.int(-0.5))
    assertEquals(0, WireValues.int(-0.0), "JS's -0 is a whole number")
    assertEquals(7, WireValues.int(7))
    assertEquals(7, WireValues.int(7L))
    assertEquals(null, WireValues.int(2_147_483_648L))
    assertEquals(null, WireValues.int(-2_147_483_649L))
    assertEquals(null, WireValues.int("7"))
    assertEquals(null, WireValues.int(null))
  }

  @Test
  fun `text and flag read only their own type`() {
    assertEquals("nl", WireValues.text("nl"))
    assertEquals("", WireValues.text(null))
    assertEquals("", WireValues.text(1.0))
    assertEquals(true, WireValues.flag(true))
    assertEquals(false, WireValues.flag(false))
    assertEquals(null, WireValues.flag("true"))
    assertEquals(null, WireValues.flag(1.0))
    assertEquals(null, WireValues.flag(null))
  }

  @Test
  fun `a production code on a staging build is refused, by host`() {
    val prod = wire().apply { put("heartbeatUrl", "https://seaznsports.com/api/capture/codes/fx42hmnp7k2q/beat") }
    assertTrue("heartbeatUrl is not on stg.seaznsports.com" in PairMapping.request(prod).problems())
  }

  @Test
  fun `a production pair on production hosts maps to production, with no problems`() {
    val prod =
      wire().apply {
        put("environment", "production")
        put("codeUrl", "https://seaznsports.com/api/v1/capture/codes/fx42hmnp7k2q")
        put("heartbeatUrl", "https://seaznsports.com/api/capture/codes/fx42hmnp7k2q/beat")
        put("startUrl", "https://seaznsports.com/api/capture/codes/fx42hmnp7k2q/start")
      }
    val request = PairMapping.request(prod)
    assertEquals(Environment.PRODUCTION, request.environment)
    assertEquals(emptyList<String>(), request.problems())
  }

  @Test
  fun `the same wire maps twice to the same request, and is left as it was`() {
    val sent = wire()
    val before = sent.toMap()
    val first = PairMapping.request(sent)
    val second = PairMapping.request(sent)
    assertEquals(first.name, second.name)
    assertEquals(first.problems(), second.problems())
    assertEquals(first.toString(), second.toString())
    assertEquals(before, sent)
  }

  @Test
  fun `the mapped request never prints its token`() {
    assertTrue(Configs.TOKEN !in PairMapping.request(wire()).toString())
  }
}
