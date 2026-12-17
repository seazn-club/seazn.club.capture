package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.*
import java.net.URLEncoder
import java.time.Instant
import java.util.Base64
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.json.JSONObject

class BodiesTest {
  private val waiting = Shared.read("wire/waiting-vectors.json")
  private val sessions = Shared.read("wire/session-vectors.json")
  private val base = sessions.getJSONObject("base").toString()

  @Suppress("UNCHECKED_CAST") private fun JSONObject.plain(): Map<String, Any?> = JsonReader.parse(toString()) as Map<String, Any?>

  @Test
  fun `the waiting fields, every shared case`() {
    val cases = waiting.getJSONArray("cases")
    // The file's rows: 57, of which 3 are JS's alone (PV12: a truncated file cannot pass).
    assertEquals(57, cases.length())
    var read = 0
    var beats = 0
    var staged = 0
    var courted = 0
    var overlaid = 0
    for (i in 0 until cases.length()) {
      val case = cases.getJSONObject(i)
      if (case.optBoolean("jsOnly")) continue
      read += 1
      if (case.optBoolean("kotlinOnly")) beats += 1
      val why = case.getString("why")
      // A reader that throws on a row names the row (a cast that fails on a stage of the wrong shape would not).
      val got =
        try {
          Bodies.waiting(case.getJSONObject("fields").plain(), Environment.of(case.getString("env")))
        } catch (thrown: RuntimeException) {
          throw AssertionError("$why: the reader threw $thrown", thrown)
        }
      if (case.isNull("expected")) {
        assertNull(got, why)
        continue
      }
      val e = case.getJSONObject("expected")
      if (!e.isNull("stageLabel")) staged += 1
      if (!e.isNull("court")) courted += 1
      if (!case.isNull("overlay") && case.has("overlay")) overlaid += 1
      val expected =
        WaitingFields(
          e.getString("label"),
          e.getString("venueTimezone"),
          if (e.isNull("scheduledStart")) null else e.getLong("scheduledStart"),
          e.getBoolean("autoAllowed"),
          if (e.isNull("destinationName")) null else e.getString("destinationName"),
          e.getInt("pollSeconds"),
          if (e.isNull("stageLabel")) null else e.getString("stageLabel"),
          // The stage is only true of the match it was read with: that match's label.
          if (e.isNull("stageLabel")) null else e.getString("label"),
          courtName = if (e.isNull("court")) null else e.getString("court"),
          scoreOverlay = case.optJSONObject("overlay")?.let { ScoreOverlay(ScoreSource.of(it.getString("source"))!!, it.getString("url")) },
        )
      assertEquals(expected, got, why)
    }
    assertEquals(54, read)
    assertEquals(3, beats)
    // The rows that read an overlay: the sweep cannot pass by reading every overlay as none.
    assertEquals(3, overlaid)
    // The rows that show a round line: the sweep cannot pass by reading every stage as none.
    assertEquals(3, staged)
    // The rows that read a court: nor by reading every court as none. One carries a key the phone does not use.
    assertEquals(3, courted)
  }

  @Test
  fun `the web's court fixtures - a court is read, an empty name is unreadable, a key the phone does not use is ignored`() {
    fun fixture(name: String) = Bodies.code(200, Vendored.text("fixtures/capture-descriptor.v1/$name.json"), null, Environment.STAGING)
    assertEquals("Court 2", (fixture("valid-waiting-court") as CodeAnswer.Waiting).waiting.courtName)
    // Never no court: a fixture-style Stop on a court phone would unlink the court (court stream spec §3).
    assertEquals(CodeAnswer.Unreadable("waiting"), fixture("invalid-court-name-empty"))
    // The schema refuses the extra `id`; the reader ignores what it does not use (the QR's tampered.json, D-2).
    assertEquals("Court 2", (fixture("invalid-court-extra-key") as CodeAnswer.Waiting).waiting.courtName)
  }

  @Test
  fun `a refused court is named court, and a session shape carries the court too`() {
    val refused = answeredBeat(200, beat("waiting").dropLast(1) + ""","court":{"name":""}}""")
    assertEquals("court", refused.reply?.waitingUnreadable)
    assertNull(refused.reply?.waiting)
    val session = JSONObject(PairWire.SESSION).put("court", JSONObject().put("name", "Court 2")).toString()
    assertEquals("Court 2", (Bodies.code(200, session, null, Environment.STAGING) as CodeAnswer.Open).waiting?.courtName)
    // P1 review M3: a session shape whose court is malformed still opens, with no waiting fields to land, named court.
    val bad = JSONObject(PairWire.SESSION).put("court", JSONObject().put("name", "")).toString()
    val opened = assertIs<CodeAnswer.Open>(Bodies.code(200, bad, null, Environment.STAGING))
    assertNull(opened.waiting)
    assertEquals("court", opened.waitingUnreadable)
  }

  /** A beat of [state] with [next] spliced in as raw JSON, as the server would send it. */
  private fun withNext(next: String, state: String = "waiting"): HeartbeatResponse.Answered {
    val body = if (state == "waiting") beat(state) else beat(state, "sid" to SID)
    return answeredBeat(200, body.dropLast(1) + ""","next":$next}""")
  }

  @Test
  fun `a beat's next is read - its label and its start in epoch seconds, or none`() {
    val label = "Example Town v Sample CC"
    assertEquals(NextMatch(label, 1793534400L), withNext("""{"label":"$label","scheduledStart":1793534400}""").reply?.waiting?.next)
    assertEquals(NextMatch(label, null), withNext("""{"label":"$label","scheduledStart":null}""").reply?.waiting?.next)
    // On a live beat too, at the schema's lowest start: what comes after the match on air.
    assertEquals(NextMatch(label, 1L), withNext("""{"label":"$label","scheduledStart":1}""", state = "live").reply?.waiting?.next)
    // 200 characters outside the BMP: 400 UTF-16 units, read.
    val wide = "🏸".repeat(200)
    assertEquals(wide, withNext("""{"label":"$wide","scheduledStart":null}""").reply?.waiting?.next?.label)
    assertNull(answeredBeat(200, beat("waiting")).reply?.waiting?.next)
  }

  @Test
  fun `a beat's next is display only - any defect is no next, and the beat stays readable`() {
    val bad =
      listOf(
        "null",
        "5",
        """"Example Town v Sample CC"""",
        "[]",
        """{"label":"","scheduledStart":null}""",
        """{"label":"${"x".repeat(201)}","scheduledStart":null}""",
        """{"label":7,"scheduledStart":null}""",
        """{"scheduledStart":null}""",
        """{"label":"A v B"}""",
        """{"label":"A v B","scheduledStart":0}""",
        """{"label":"A v B","scheduledStart":1.5}""",
        """{"label":"A v B","scheduledStart":"1793534400"}""",
        """{"label":"A v B","scheduledStart":9007199254740992}""",
      )
    for (next in bad) {
      val reply = withNext(next).reply
      assertNull(reply?.waiting?.next, next)
      assertEquals("L", reply?.waiting?.label, next)
      assertNull(reply?.waitingUnreadable, next)
    }
    assertEquals(13, bad.size)
  }

  @Test
  fun `the web's next fixtures - read, a null next is none, a key the phone does not use is ignored`() {
    fun fixture(name: String) = assertIs<HeartbeatResponse.Answered>(Bodies.beat(200, Vendored.text("fixtures/capture-beat.v1/$name.json"), null, Environment.STAGING)).reply?.waiting
    assertEquals(NextMatch("Northside Hawks v Riverside Rovers", 1790863200L), fixture("answer-valid-waiting-next")?.next)
    assertEquals(NextMatch("Match 4", null), fixture("answer-valid-live-next-unscheduled")?.next)
    assertEquals(NextMatch("Match 4", null), fixture("answer-invalid-next-extra-key")?.next)
    val nulled = fixture("answer-invalid-null-next")
    assertNull(nulled?.next)
    assertEquals("Match 3", nulled?.label)
  }

  @Test
  fun `the same beat read twice reads the same next`() {
    val body = beat("waiting").dropLast(1) + ""","next":{"label":"A v B","scheduledStart":null}}"""
    assertEquals(Bodies.beat(200, body, null, Environment.STAGING), Bodies.beat(200, body, null, Environment.STAGING))
    assertEquals(NextMatch("A v B", null), answeredBeat(200, body).reply?.waiting?.next)
  }

  /** A waiting beat with [autoRefusal] spliced in as raw JSON, as the server would send it (E2, 2026-11-17). */
  private fun withAutoRefusal(autoRefusal: String): HeartbeatResponse.Answered =
    answeredBeat(200, beat("waiting").dropLast(1) + ""","autoRefusal":$autoRefusal}""")

  @Test
  fun `a court's autoRefusal is read - each of the seven words the contract names`() {
    // From capture-beat.v1's enum, written out by hand: never AutoRefusal.entries, which is what is judged.
    val words =
      mapOf(
        "no_destination" to AutoRefusal.NO_DESTINATION,
        "no_credit" to AutoRefusal.NO_CREDIT,
        "not_entitled" to AutoRefusal.NOT_ENTITLED,
        "destination_in_use" to AutoRefusal.DESTINATION_IN_USE,
        "unavailable" to AutoRefusal.UNAVAILABLE,
        "competition_frozen" to AutoRefusal.COMPETITION_FROZEN,
        // Court device check (2026-11-19, web #1265): the court's only match was stopped by hand, so nothing starts it by itself.
        "match_stopped" to AutoRefusal.MATCH_STOPPED,
      )
    for ((word, expected) in words) assertEquals(expected, withAutoRefusal("\"$word\"").reply?.waiting?.autoRefusal, word)
    assertEquals(7, words.size)
    // Absent: no refusal, as on every fixture code and once a start succeeds or is in flight.
    assertNull(answeredBeat(200, beat("waiting")).reply?.waiting?.autoRefusal)
    // The waiting fields' one reader serves the descriptor too.
    val fields = JSONObject(base).put("autoRefusal", "no_credit").plain()
    assertEquals(AutoRefusal.NO_CREDIT, Bodies.waiting(fields, Environment.STAGING)?.autoRefusal)
  }

  /** Every `autoRefusal` enum in [node], however deep: the beat's sits under `$defs.answer`, the descriptor's at its root. */
  private fun autoRefusalEnums(node: Any?): List<List<String>> =
    when (node) {
      is JSONObject ->
        node.keys().asSequence().toList().flatMap { key ->
          val child = node.get(key)
          val words = (child as? JSONObject)?.optJSONArray("enum")?.takeIf { key == "autoRefusal" }
          val here = if (words == null) emptyList() else listOf(List(words.length()) { words.getString(it) })
          here + autoRefusalEnums(child)
        }
      is org.json.JSONArray -> List(node.length()) { node.get(it) }.flatMap { autoRefusalEnums(it) }
      else -> emptyList()
    }

  @Test
  fun `the seven autoRefusal words are the vendored beat's and descriptor's enum, no more and no fewer`() {
    // Fix round 1, M3: a re-vendor that adds a word fails here, not silently as no refusal on the strip (match_stopped did, web #1265).
    for (file in listOf("capture-beat.v1.json", "capture-descriptor.v1.json")) {
      val enums = autoRefusalEnums(JSONObject(Vendored.text(file)))
      assertEquals(1, enums.size, file)
      assertEquals(7, enums.single().size, file)
      assertEquals(enums.single().sorted(), AutoRefusal.entries.map { it.wire }.sorted(), file)
      for (word in enums.single()) assertEquals(word, AutoRefusal.of(word)?.wire, "$file: $word")
    }
  }

  @Test
  fun `an autoRefusal is display only - an unknown word, a null or a non-string is no refusal, and the beat stays readable`() {
    // The contract: "The phone reads an unknown word as no refusal." The phone's own Refusal words are not its words.
    val bad = listOf("\"nope\"", "null", "5", "true", "{}", "[]", "\"\"", "\"NO_CREDIT\"", "\"no-credit\"", "\"start-failed\"", "\"unknown\"", "\"no_match\"")
    for (word in bad) {
      val reply = withAutoRefusal(word).reply
      assertNull(reply?.waiting?.autoRefusal, word)
      assertEquals("L", reply?.waiting?.label, word)
      assertNull(reply?.waitingUnreadable, word)
    }
    assertEquals(12, bad.size)
  }

  @Test
  fun `the web's autoRefusal fixtures - each word read, an unknown or null word is no refusal and the answer stands`() {
    fun beatFixture(name: String) =
      assertIs<HeartbeatResponse.Answered>(Bodies.beat(200, Vendored.text("fixtures/capture-beat.v1/$name.json"), null, Environment.STAGING)).reply?.waiting
    fun codeFixture(name: String) =
      assertIs<CodeAnswer.Waiting>(Bodies.code(200, Vendored.text("fixtures/capture-descriptor.v1/$name.json"), null, Environment.STAGING)).waiting
    assertEquals(AutoRefusal.DESTINATION_IN_USE, beatFixture("answer-valid-waiting-autoRefusal")?.autoRefusal)
    assertEquals(AutoRefusal.COMPETITION_FROZEN, codeFixture("valid-waiting-autoRefusal").autoRefusal)
    for (name in listOf("answer-invalid-waiting-autoRefusal-unknown", "answer-invalid-null-waiting-autoRefusal")) {
      val read = beatFixture(name)
      assertNull(read?.autoRefusal, name)
      assertEquals("Match 3", read?.label, name)
    }
    for (name in listOf("invalid-waiting-autoRefusal-unknown", "invalid-null-waiting-autoRefusal")) {
      val read = codeFixture(name)
      assertNull(read.autoRefusal, name)
      assertEquals("Northside Hawks v Riverside Rovers", read.label, name)
    }
  }

  @Test
  fun `the waiting fields' lower edges are read - a scheduled start of 1 and a poll of 5`() {
    val fields = JSONObject(base).put("scheduledStart", 1).put("pollSeconds", 5).plain()
    val read = Bodies.waiting(fields, Environment.STAGING)
    assertEquals(1L, read?.scheduledStartEpochS)
    assertEquals(5, read?.pollSeconds)
    // Past the schema's 2^53 - 1: a whole number, and still out of bounds.
    assertNull(Bodies.waiting(JSONObject(base).put("scheduledStart", 9_007_199_254_740_992L).plain(), Environment.STAGING))
  }

  @Test
  fun `a descriptor's stage replaces the held one and a beat keeps it only while the match label is unchanged`() {
    val held = WaitingFields("Example Town v Sample CC", "Europe/London", null, true, null, 10, "Open · QF", "Example Town v Sample CC")
    // A beat's answer carries no stage (capture-beat.v1): the same match keeps its round line.
    val sameMatch = WaitingFields("Example Town v Sample CC", "", null, true, null, 10)
    assertEquals("Open · QF", sameMatch.overBeat(held).stageLabel)
    // The stable code was re-pointed at the next match: the old round line is a wrong fact, so none.
    val nextMatch = WaitingFields("Sample CC v Other CC", "", null, true, null, 10)
    assertNull(nextMatch.overBeat(held).stageLabel)
    assertNull(nextMatch.overBeat(held).stageFor)
    // Nothing held, nothing carried: a held match with no round line is no line, whatever match it names.
    assertNull(sameMatch.overBeat(held.copy(stageLabel = null)).stageFor)
    // A beat carries a held line to a second beat for the same match, and not past the first that moved it.
    assertEquals("Open · QF", sameMatch.overBeat(sameMatch.overBeat(held)).stageLabel)
    assertNull(sameMatch.overBeat(nextMatch.overBeat(held)).stageLabel)
    // A descriptor is fresh: what it says replaces what is held, and silence is no stage.
    val fresh = WaitingFields("Sample CC v Other CC", "Europe/London", null, true, null, 10, "Open · SF", "Sample CC v Other CC")
    assertEquals("Open · SF", fresh.over(held).stageLabel)
    val silent = WaitingFields("Sample CC v Other CC", "Europe/London", null, true, null, 10)
    assertNull(silent.over(held).stageLabel)
  }

  /** A waiting descriptor with [stage] spliced in, as the server would send it. */
  private fun withStage(stage: String): String =
    """{"state":"waiting","code":"fx42hmnp7k2q","label":"A v B","autoAllowed":true,"pollSeconds":10,"venueTimezone":"Europe/London","stage":$stage}"""

  @Test
  fun `a stage is read tolerantly and never makes the waiting fields unreadable`() {
    val good = """{"code":"QF","role":{"kind":"quarter_final"},"label":"Open · QF"}"""
    val read = Bodies.code(200, withStage(good), null, Environment.STAGING) as CodeAnswer.Waiting
    assertEquals("Open · QF", read.waiting.stageLabel)
    assertEquals("A v B", read.waiting.stageFor)
    val bad =
      listOf(
        "null",
        "\"QF\"",
        "[]",
        """{"role":{"kind":"quarter_final"},"label":7}""",
        """{"role":{"kind":"quarter_final"},"label":""}""",
        // R-F20: the contract says consumers show nothing for a kind they do not know, or for no role.
        """{"code":"X1","role":{"kind":"a_future_kind"},"label":"Open · X1"}""",
        """{"code":"QF","label":"Open · QF"}""",
        """{"code":"QF","role":{"kind":7},"label":"Open · QF"}""",
      )
    for (stage in bad) {
      val answer = Bodies.code(200, withStage(stage), null, Environment.STAGING)
      // Still a waiting answer with its label: the stage alone was dropped.
      val waiting = (answer as CodeAnswer.Waiting).waiting
      assertNull(waiting.stageLabel, stage)
      assertEquals("A v B", waiting.label, stage)
    }
    assertEquals(8, bad.size)
  }

  @Test
  fun `the open session shape carries the stage too`() {
    val body = JSONObject(PairWire.SESSION).put("stage", JSONObject("""{"code":"QF","role":{"kind":"quarter_final"},"label":"Open · QF"}""")).toString()
    val open = Bodies.code(200, body, null, Environment.STAGING) as CodeAnswer.Open
    assertEquals("Open · QF", open.waiting?.stageLabel)
  }

  @Test
  fun `the role kinds are the shared file's fifteen, and each shows its label (R-F20)`() {
    val array = Shared.read("wire/stage-kinds.json").getJSONArray("kinds")
    val file = (0 until array.length()).map(array::getString)
    assertEquals(15, file.size)
    assertEquals(file.toSet(), Bodies.STAGE_KINDS)
    var shown = 0
    for (kind in file) {
      val answer = Bodies.code(200, withStage("""{"code":"X","role":{"kind":"$kind"},"label":"L1"}"""), null, Environment.STAGING)
      assertEquals("L1", (answer as CodeAnswer.Waiting).waiting.stageLabel, kind)
      shown += 1
    }
    assertEquals(15, shown)
  }

  @Test
  fun `the session shape, every shared case`() {
    val cases = sessions.getJSONArray("cases")
    // The file's rows (PV12).
    assertEquals(48, cases.length())
    val seen = mutableMapOf<String, Int>()
    for (i in 0 until cases.length()) {
      val case = cases.getJSONObject(i)
      val e = case.getJSONObject("expected")
      val why = case.getString("why")
      val env = Environment.of(case.optString("env", sessions.getString("env")))
      val answer = Bodies.code(200, body(case), null, env)
      seen.merge(e.getString("answer"), 1, Int::plus)
      // The whole expected object against the answer read the same way: no key unchecked, none extra.
      assertEquals(e.toMap(), decisive(answer), why)
    }
    assertEquals(mapOf("open" to 11, "unreadable" to 22, "not-current" to 1, "foreign-ingest" to 10, "over" to 3, "waiting" to 1), seen)
  }

  @Test
  fun `the session shape's bounds, edge for edge`() {
    fun srt(url: String) = JSONObject(base).also { it.getJSONObject("cred").getJSONObject("srt").put("url", url) }.toString()
    // The ingest-host rule reads the scheme and host in either case; the shape is srt://host:port and nothing after.
    val host = Configs.INGEST_HOST
    for (url in listOf("SRT://${host.uppercase()}:778", "srt://$host:1", "srt://$host:65535")) {
      assertIs<CodeAnswer.Open>(Bodies.code(200, srt(url), null, Environment.STAGING), url)
    }
    for (url in listOf("srt://$host:65536", "srt://$host:778#x", "srt://$host:778?latency=2000")) {
      assertEquals(CodeAnswer.Unreadable("cred.srt"), Bodies.code(200, srt(url), null, Environment.STAGING), url)
    }
    // A host the host rule cannot read at all is refused there first, as any foreign host is.
    for (url in listOf("srt://$host:778 ", "srt://$host:")) {
      assertEquals(CodeAnswer.ForeignIngest(SID), Bodies.code(200, srt(url), null, Environment.STAGING), url)
    }
    // The upper and lower edges the schema allows are read.
    val edges = JSONObject(base).put("holdWindowSeconds", JSONObject().put("srt", 999).put("rtmps", 1)).put("maxDurationMinutes", 1)
    edges.getJSONObject("cred").getJSONObject("srt").put("latencyMs", 1)
    val open = assertIs<CodeAnswer.Open>(Bodies.code(200, edges.toString(), null, Environment.STAGING))
    assertEquals(mapOf(Transport.SRT to 999, Transport.RTMPS to 1), open.descriptor.holdWindowSeconds)
    assertEquals(1, open.descriptor.maxDurationMinutes)
    assertEquals(1, (open.descriptor.primary as SrtTarget).latencyMs)
    // The broadcast's label is shown, never acted on: outside 1 to 200 characters it is "", and the broadcast still opens.
    for (label in listOf("", "L".repeat(201))) {
      assertEquals("", assertIs<CodeAnswer.Open>(Bodies.code(200, JSONObject(base).put("label", label).toString(), null, Environment.STAGING)).descriptor.label)
    }
    assertEquals("🏏".repeat(200), assertIs<CodeAnswer.Open>(Bodies.code(200, JSONObject(base).put("label", "🏏".repeat(200)).toString(), null, Environment.STAGING)).descriptor.label)
  }

  @Test
  fun `an open answer carries the session shape's waiting fields too`() {
    val open = assertIs<CodeAnswer.Open>(Bodies.code(200, base, null, Environment.STAGING))
    assertEquals(WaitingFields("Example Town v Sample CC", "Europe/London", 1_790_003_600, true, "YouTube · Example Town CC", 10, scoreOverlay = ScoreOverlay(ScoreSource.PHONE, "https://stg.seaznsports.com/overlay/fixtures/f1")), open.waiting)
    assertEquals("warming", open.state)
    val d = open.descriptor
    assertEquals(mapOf(Transport.SRT to 183, Transport.RTMPS to 180), d.holdWindowSeconds)
    assertEquals(Configs.PLAYBACK_URL, d.playbackUrl)
    assertEquals(300, d.maxDurationMinutes)
    val srt = assertIs<SrtTarget>(d.primary)
    assertEquals(listOf(Configs.srt.url, Configs.STREAM_ID, Configs.PASSPHRASE, 2_000), listOf(srt.url, srt.streamId, srt.passphrase, srt.latencyMs))
    val rtmps = assertIs<RtmpsTarget>(d.fallback)
    assertEquals(listOf(Configs.rtmps.url, Configs.STREAM_KEY), listOf(rtmps.url, rtmps.streamKey))
    // One ingest host for both environments (owner ruling A, 2026-10-05): a production build opens it too.
    assertIs<CodeAnswer.Open>(Bodies.code(200, base, null, Environment.PRODUCTION))
  }

  private val overlayUrl = "https://stg.seaznsports.com/overlay/fixtures/f1?t=made-up-secret"

  private fun descriptor(source: Any?, url: Any?): CodeAnswer.Open {
    val body = JSONObject(base).apply { remove("scoreSource"); remove("overlayUrl") }
    if (source != null) body.put("scoreSource", source)
    if (url != null) body.put("overlayUrl", url)
    return assertIs<CodeAnswer.Open>(Bodies.code(200, body.toString(), null, Environment.STAGING))
  }

  @Test
  fun `descriptor with scoreSource phone and overlayUrl reads both`() {
    val open = descriptor("phone", overlayUrl)
    assertEquals(ScoreOverlay(ScoreSource.PHONE, overlayUrl), open.descriptor.scoreOverlay)
    assertEquals(ScoreOverlay(ScoreSource.PHONE, overlayUrl), open.waiting?.scoreOverlay, "the waiting fields carry it too")
    val config = open.descriptor.config(SID, assertIs<Phase.Paired>(MachineRig().paired().phase).pairing)
    assertEquals(ScoreOverlay(ScoreSource.PHONE, overlayUrl), config.scoreOverlay, "and so does the session config")
  }

  @Test
  fun `an open answer's descriptor and waiting overlay agree`() {
    // One body, two copies: the descriptor's is the broadcast's, the waiting fields' serves the waiting phase (Stage A).
    for ((source, url) in listOf<Pair<Any?, Any?>>("phone" to overlayUrl, "server" to overlayUrl, "camera" to overlayUrl, "phone" to null, null to overlayUrl, "phone" to "")) {
      val open = descriptor(source, url)
      assertEquals(open.descriptor.scoreOverlay, open.waiting?.scoreOverlay, "$source $url")
    }
  }

  @Test
  fun `descriptor with scoreSource server reads server`() {
    assertEquals(ScoreOverlay(ScoreSource.SERVER, overlayUrl), descriptor("server", overlayUrl).descriptor.scoreOverlay)
  }

  @Test
  fun `unknown scoreSource reads no overlay`() {
    for (word in listOf<Any>("camera", "", "PHONE", 7, false)) {
      val open = descriptor(word, overlayUrl)
      assertNull(open.descriptor.scoreOverlay, "$word")
      assertNull(open.waiting?.scoreOverlay, "$word: waiting")
    }
  }

  @Test
  fun `scoreSource without overlayUrl reads no overlay`() {
    assertNull(descriptor("phone", null).descriptor.scoreOverlay)
    assertNull(descriptor("phone", 42).descriptor.scoreOverlay, "a url that is no string")
    assertNull(descriptor("phone", JSONObject.NULL).descriptor.scoreOverlay, "a null url")
  }

  @Test
  fun `overlayUrl without scoreSource reads no overlay`() {
    val open = descriptor(null, overlayUrl)
    assertNull(open.descriptor.scoreOverlay)
    assertNull(open.waiting?.scoreOverlay)
    assertNull(descriptor(null, null).descriptor.scoreOverlay, "neither")
  }

  @Test
  fun `an empty overlayUrl is still read so the policy can refuse it`() {
    assertEquals(ScoreOverlay(ScoreSource.PHONE, ""), descriptor("phone", "").descriptor.scoreOverlay)
  }

  @Test
  fun `beat waiting fields carry the overlay`() {
    for (state in listOf("waiting", "go-live", "live", "over")) {
      val body = (if (state == "waiting") JSONObject(beat(state)) else JSONObject(beat(state, "sid" to SID)))
        .put("scoreSource", "phone")
        .put("overlayUrl", overlayUrl)
        .toString()
      val read = assertNotNull(answeredBeat(200, body).reply?.waiting, state)
      assertEquals(ScoreOverlay(ScoreSource.PHONE, overlayUrl), read.scoreOverlay, state)
    }
    val none = assertNotNull(answeredBeat(200, JSONObject(beat("waiting")).put("scoreSource", "camera").put("overlayUrl", overlayUrl).toString()).reply?.waiting)
    assertNull(none.scoreOverlay, "an unknown source on a beat")
    assertNull(answeredBeat(200, beat("waiting")).reply?.waiting?.scoreOverlay, "a null overlayUrl on a beat")
  }

  @Test
  fun `an overlay beat over a held one replaces it and silence clears it`() {
    val held = WaitingFields.UNKNOWN.copy(scoreOverlay = ScoreOverlay(ScoreSource.PHONE, overlayUrl))
    val next = ScoreOverlay(ScoreSource.PHONE, "$overlayUrl-2")
    assertEquals(next, WaitingFields.UNKNOWN.copy(scoreOverlay = next).overBeat(held).scoreOverlay)
    assertNull(WaitingFields.UNKNOWN.overBeat(held).scoreOverlay)
  }

  @Test
  fun `ScoreOverlay toString never contains the url`() {
    val overlay = ScoreOverlay(ScoreSource.PHONE, overlayUrl)
    assertEquals("ScoreOverlay(source=PHONE, url=***)", overlay.toString())
    assertFalse(overlay.toString().contains("made-up-secret"))
    // Reached through the structures that hold it, too.
    assertFalse(WaitingFields.UNKNOWN.copy(scoreOverlay = overlay).toString().contains("made-up-secret"), "WaitingFields")
    val config = descriptor("phone", overlayUrl).descriptor.config(SID, assertIs<Phase.Paired>(MachineRig().paired().phase).pairing)
    assertFalse(config.scoreOverlay.toString().contains("made-up-secret"), "SessionConfig's overlay")
  }

  @Test
  fun `non-2xx code answers keep their status, only a 429 its Retry-After, only a 410 its endReason`() {
    assertEquals(CodeAnswer.Status(401, null, null), Bodies.code(401, refusal("code_ended"), null, Environment.STAGING))
    assertEquals(CodeAnswer.Status(429, 30, null), Bodies.code(429, refusal("rate_limited"), 30, Environment.STAGING))
    assertEquals(CodeAnswer.Status(503, null, null), Bodies.code(503, refusal("unavailable"), 30, Environment.STAGING))
    assertEquals(CodeAnswer.Status(410, null, "stopped"), Bodies.code(410, gone410("stopped"), null, Environment.STAGING))
    assertEquals(CodeAnswer.Status(410, null, null), Bodies.code(410, gone410("lunch"), null, Environment.STAGING))
    // An endReason on any other status is not the server's word about a broadcast: none is read.
    assertEquals(CodeAnswer.Status(401, null, null), Bodies.code(401, """{"code":"code_ended","message":"m","endReason":"stopped"}""", null, Environment.STAGING))
    // Any 2xx is the body's: a 201 reads as a 200 does.
    assertEquals(decisive(Bodies.code(200, base, null, Environment.STAGING)), decisive(Bodies.code(201, base, null, Environment.STAGING)))
  }

  @Test
  fun `a 2xx that is not a JSON object is no answer - transient on the code, the beat and the start, never the server's word`() {
    // I1: a captive portal's page at the ground, or a body cut short. Transient: the code is fetched
    // again, the beat counted failed, the start the operator's to try again. Never a bad config.
    val pages = listOf(PORTAL, "", "[]", "\"warming\"", "42", "null", base.dropLast(1))
    assertEquals(7, pages.size)
    for (page in pages) {
      val code = Bodies.code(200, page, null, Environment.STAGING)
      assertEquals(CodeAnswer.Unreachable("not-json"), code, page)
      assertEquals(ServerWord.NoEvidence, ServerWord.ofCode(code, named = SID), page)
      val beat = Bodies.beat(200, page, null, Environment.STAGING)
      assertEquals(HeartbeatResponse.Failed("not-json"), beat, page)
      assertEquals(ServerWord.NoEvidence, ServerWord.ofBeat(beat, named = SID), page)
      assertEquals(StartAnswer.Failed("not-json"), Bodies.start(200, page), page)
    }
    // A JSON object is the server's, even one that breaks a rule: a bad code still refuses, a bare beat answer is heard.
    assertEquals(CodeAnswer.Unreadable("state"), Bodies.code(200, "{}", null, Environment.STAGING))
    assertEquals(HeartbeatResponse.Answered(200, NO_REPLY, null), Bodies.beat(200, "{}", null, Environment.STAGING))
    assertEquals(StartAnswer.Failed("200"), Bodies.start(200, "{}"))
  }

  @Test
  fun `I1 a captive portal's 200 to the claim beat keeps the claim and the stopped record`() {
    val record = StoppedRecord.of(Configs.pairRequest().name, OTHER, 1_790_000_000_000, null)
    val rig = MachineRig()
    rig.send(Input.Pair(Configs.pairRequest(), Configs.PHONE, record))
    rig.send(Input.Network(true))
    val claim = Configs.body(rig.sent<Command.PostHeartbeat>().single())
    assertEquals(listOf("new", OTHER), listOf(claim.getString("claim"), claim.getString("stopped")))
    rig.answerBeat(Bodies.beat(200, PORTAL, null, Environment.STAGING))
    val kept = assertIs<Phase.Paired>(rig.phase).pairing
    assertEquals(Claim.NEW, kept.claim)
    assertEquals(record, kept.stopped)
    assertTrue(rig.sent<Command.DeleteStopped>().isEmpty())
    assertEquals(HeartbeatResult.FAILED, kept.heartbeat.lastResult)
    // The next beat carries both again, and the server's own answer then clears the claim and delivers the record (A17).
    rig.answerBeat(Bodies.beat(200, beat("waiting"), null, Environment.STAGING))
    val again = Configs.body(rig.sent<Command.PostHeartbeat>()[1])
    assertEquals(listOf("new", OTHER), listOf(again.getString("claim"), again.getString("stopped")))
    val heard = assertIs<Phase.Paired>(rig.phase).pairing
    assertNull(heard.claim)
    assertNull(heard.stopped)
    assertEquals(listOf(Command.DeleteStopped("fx42hmnp7k2q", 1)), rig.sent<Command.DeleteStopped>())
  }

  @Test
  fun `I1 a captive portal's 200 to the code at Arming retries, and never refuses the broadcast`() {
    val rig = MachineRig()
    var portal = true
    rig.codes = { if (rig.phase is Phase.Arming) Bodies.code(200, if (portal) PORTAL else base, null, Environment.STAGING) else null }
    rig.paired()
    rig.answerBeat(Bodies.beat(200, beat("go-live", "sid" to SID, "startedBy" to "organiser"), null, Environment.STAGING))
    val arming = assertIs<Phase.Arming>(rig.phase)
    assertTrue(arming.retrying)
    assertTrue(SID !in arming.pairing.refused)
    assertNull(arming.pairing.startFailed)
    assertEquals("not-json", rig.records("code").single().field("message"))
    assertTrue(rig.records("start-failed").isEmpty())
    portal = false
    rig.advance(10_000)
    assertIs<Phase.Armed>(rig.phase)
  }

  @Test
  fun `the refusal statuses (D5, D7, D18), read through ServerWord - code, beat and start`() {
    // Status, the schema's refusal word, the code's verdict, the beat's verdict. 429 alone keeps Retry-After.
    val rows =
      listOf(
        listOf(401, "code_ended", ServerWord.CodeEnded, ServerWord.CodeEnded),
        listOf(404, "not_a_stream_code", ServerWord.NotFound, ServerWord.NotFound),
        listOf(422, "invalid", ServerWord.NoEvidence, ServerWord.NoEvidence),
        listOf(429, "rate_limited", ServerWord.NoEvidence, ServerWord.NoEvidence),
        listOf(503, "unavailable", ServerWord.NoEvidence, ServerWord.NoEvidence),
      )
    assertEquals(5, rows.size)
    for ((status, word, code, beatWord) in rows) {
      status as Int
      val body = refusal(word as String)
      val retry = if (status == 429) 12 else null
      val fetched = Bodies.code(status, body, 12, Environment.STAGING)
      assertEquals(CodeAnswer.Status(status, retry, null), fetched, word)
      assertEquals(code, ServerWord.ofCode(fetched, named = SID), word)
      val answered = Bodies.beat(status, body, 12, Environment.STAGING)
      assertEquals(HeartbeatResponse.Answered(status, NO_REPLY, retry), answered, word)
      assertEquals(beatWord, ServerWord.ofBeat(answered, named = SID), word)
      // POST start: a 401 ends the code, as a beat's does (amendment:41, D5); any other fails the
      // start, the operator's to try again; never a refusal line.
      val started = if (status == 401) StartAnswer.CodeEnded else StartAnswer.Failed("$status")
      assertEquals(started, Bodies.start(status, body), word)
      // X1: with no body, a 401 is not the server's code_ended, so it ends nothing.
      val bare = if (status == 401) StartAnswer.Failed("401-not-refusal") else StartAnswer.Failed("$status")
      assertEquals(bare, Bodies.start(status, ""), "$word, no body")
    }
    // A beat's 410 is never sent (ask 8) and is still read: Over for the sid the beat named.
    assertEquals(ServerWord.Over(SID, "stopped"), ServerWord.ofBeat(Bodies.beat(410, gone410("stopped"), null, Environment.STAGING), named = SID))
  }

  @Test
  fun `a beat's answer - its state, sid, startedBy, endReason and waiting fields`() {
    val goLive = Bodies.beat(200, beat("go-live", "sid" to SID, "startedBy" to "automatic"), null, Environment.STAGING)
    val reply = BeatReply("go-live", SID, "automatic", null, WaitingFields("L", "", null, true, null, 10))
    assertEquals(HeartbeatResponse.Answered(200, reply, null), goLive)
    val over = Bodies.beat(200, beat("over", "sid" to SID, "endReason" to "phone_lost"), null, Environment.STAGING)
    assertEquals(ServerWord.Over(SID, "phone_lost"), ServerWord.ofBeat(over, named = null))
    val taken = answeredBeat(200, """{"state":"taken"}""")
    assertEquals(BeatReply("taken", null, null, null, null), taken.reply)
    assertEquals(ServerWord.Taken, ServerWord.ofBeat(taken, named = null))
    // Any 2xx is the body's: a 204 reads as a 200 does.
    assertEquals(HeartbeatResponse.Answered(204, reply, null), Bodies.beat(204, beat("go-live", "sid" to SID, "startedBy" to "automatic"), null, Environment.STAGING))
  }

  @Test
  fun `a beat answer outside 2xx is an answer whatever its body, a 401 or 404 aside, and only a 429 keeps Retry-After`() {
    assertEquals(HeartbeatResponse.Answered(429, NO_REPLY, 12), Bodies.beat(429, "", 12, Environment.STAGING))
    assertEquals(HeartbeatResponse.Answered(503, NO_REPLY, null), Bodies.beat(503, PORTAL, 12, Environment.STAGING))
    assertEquals(HeartbeatResponse.Answered(401, NO_REPLY, null), Bodies.beat(401, refusal("code_ended"), 12, Environment.STAGING))
  }

  @Test
  fun `a court claim's 426 app_outdated (court device check, web 1265) is the server's refusal naming it, read through ServerWord`() {
    // The web's fixtures, answered with their statuses: the claim from a build below the court minimum, and the malformed code.
    val outdated = Bodies.beat(426, Vendored.text("fixtures/capture-beat.v1/refusal-valid-app_outdated.json"), 12, Environment.STAGING)
    assertEquals(HeartbeatResponse.Answered(426, NO_REPLY, null), outdated, "only a 429 keeps Retry-After")
    assertEquals(ServerWord.AppOutdated, ServerWord.ofBeat(outdated, named = null))
    // A stray sid (the web's invalid fixture) is never read: the word is what is read.
    val withSid = Bodies.beat(426, Vendored.text("fixtures/capture-beat.v1/refusal-invalid-app_outdated-sid.json"), null, Environment.STAGING)
    assertEquals(ServerWord.AppOutdated, ServerWord.ofBeat(withSid, named = SID))
    val malformed = Bodies.beat(404, Vendored.text("fixtures/capture-beat.v1/refusal-valid-not_a_stream_code.json"), null, Environment.STAGING)
    assertEquals(ServerWord.NotFound, ServerWord.ofBeat(malformed, named = null))
    // X1: a 426 ends the pairing, so only the server's refusal naming it says so. An edge's page, nothing, a cut body, no
    // code, a code that is no string, or another status's word is no answer, and ends nothing.
    val pages =
      listOf(PORTAL, "", refusal("app_outdated").dropLast(1), """{"message":"m"}""", """{"code":7,"message":"m"}""", refusal("code_ended"), refusal("not_a_stream_code"))
    for (page in pages) assertEquals(HeartbeatResponse.Failed("426-not-refusal"), Bodies.beat(426, page, null, Environment.STAGING), page)
    assertEquals(7, pages.size)
    // The word is a claim beat's only: the descriptor's GET never answers it, so its 426 is no evidence there, and a
    // start's is no refusal the phone has a line for.
    assertEquals(ServerWord.NoEvidence, ServerWord.ofCode(Bodies.code(426, refusal("app_outdated"), null, Environment.STAGING), named = SID))
    assertEquals(StartAnswer.Refused(Refusal.UNKNOWN, "m"), Bodies.start(426, refusal("app_outdated")))
  }

  @Test
  fun `a match's own code's 409 court_streamed (web f06a224b52) is the server's refusal naming it, read through ServerWord`() {
    val streamed = Bodies.beat(409, Vendored.text("fixtures/capture-beat.v1/refusal-valid-court_streamed.json"), 12, Environment.STAGING)
    assertEquals(HeartbeatResponse.Answered(409, NO_REPLY, null), streamed, "only a 429 keeps Retry-After")
    assertEquals(ServerWord.CourtStreamed, ServerWord.ofBeat(streamed, named = null))
    // A stray sid (the web's invalid fixture) is never read: the word is what is read.
    val withSid = Bodies.beat(409, Vendored.text("fixtures/capture-beat.v1/refusal-invalid-court_streamed-sid.json"), null, Environment.STAGING)
    assertEquals(ServerWord.CourtStreamed, ServerWord.ofBeat(withSid, named = SID))
    // X1: only the server's refusal naming the word says so; an edge's page, a cut body, no code or another word is no answer.
    val pages = listOf(PORTAL, "", refusal("court_streamed").dropLast(1), """{"message":"m"}""", """{"code":7,"message":"m"}""", refusal("app_outdated"), refusal("replaced"))
    for (page in pages) assertEquals(HeartbeatResponse.Failed("409-not-refusal"), Bodies.beat(409, page, null, Environment.STAGING), page)
    // A start's 409 words are its own: court_streamed there is no refusal the phone has a line for.
    assertEquals(StartAnswer.Refused(Refusal.UNKNOWN, "m"), Bodies.start(409, refusal("court_streamed")))
  }

  @Test
  fun `X1 a 401, a 404 or a 410 ends something only on the server's refusal - any other body is no answer`() {
    // Not the server's: an edge's page, nothing, a cut body, an object with no code or a code that is no
    // string, and a refusal naming another status's word.
    val pages = listOf(PORTAL, "", refusal("code_ended").dropLast(1), """{"message":"m"}""", """{"code":7,"message":"m"}""")
    assertEquals(5, pages.size)
    for ((status, other) in listOf(401 to "not_a_stream_code", 404 to "code_ended")) {
      for (page in pages + refusal(other)) {
        assertEquals(CodeAnswer.Unreachable("$status-not-refusal"), Bodies.code(status, page, null, Environment.STAGING), "$status $page")
        assertEquals(HeartbeatResponse.Failed("$status-not-refusal"), Bodies.beat(status, page, null, Environment.STAGING), "$status $page")
      }
    }
    for (page in pages + refusal("not_a_stream_code") + refusal("no_credit")) {
      assertEquals(StartAnswer.Failed("401-not-refusal"), Bodies.start(401, page), page)
    }
    // Fix round 2 (N1): a 410 ends a held broadcast, and delivers a stopped record, only as the server's
    // refusal. Neither route sends one (ask 8), so any word will do, but an endReason alone is not one.
    for (page in pages + """{"endReason":"stopped"}""") {
      assertEquals(CodeAnswer.Unreachable("410-not-refusal"), Bodies.code(410, page, null, Environment.STAGING), page)
      assertEquals(HeartbeatResponse.Failed("410-not-refusal"), Bodies.beat(410, page, null, Environment.STAGING), page)
    }
    assertEquals(HeartbeatResponse.Answered(410, BeatReply(null, null, null, "stopped", null), null), Bodies.beat(410, gone410("stopped"), null, Environment.STAGING))
    // The server's refusal acts, its message aside (the schema requires one; the word is what is read).
    assertEquals(CodeAnswer.Status(401, null, null), Bodies.code(401, """{"code":"code_ended"}""", null, Environment.STAGING))
    assertEquals(CodeAnswer.Status(404, null, null), Bodies.code(404, refusal("not_a_stream_code"), null, Environment.STAGING))
    assertEquals(HeartbeatResponse.Answered(401, NO_REPLY, null), Bodies.beat(401, """{"code":"code_ended"}""", null, Environment.STAGING))
    assertEquals(HeartbeatResponse.Answered(404, NO_REPLY, null), Bodies.beat(404, refusal("not_a_stream_code"), null, Environment.STAGING))
    assertEquals(StartAnswer.CodeEnded, Bodies.start(401, """{"code":"code_ended"}"""))
    // Court stream (§5.6, capture-start.v1): no_match is a court's start and scoring-link word. On the descriptor GET it is never the
    // code's end: a 409 is a status that is no evidence (Arming retries), and a 404 naming it is not the server's
    // not_a_stream_code, so no answer at all.
    val noMatch = """{"code":"no_match","message":"m"}"""
    assertEquals(CodeAnswer.Status(409, null, null), Bodies.code(409, noMatch, null, Environment.STAGING))
    assertEquals(ServerWord.NoEvidence, ServerWord.ofCode(Bodies.code(409, noMatch, null, Environment.STAGING), named = SID))
    assertEquals(CodeAnswer.Unreachable("404-not-refusal"), Bodies.code(404, noMatch, null, Environment.STAGING))
    // A start's 404 ends nothing (a start error), so it needs no refusal, and a 403 is unchanged.
    assertEquals(StartAnswer.Failed("404"), Bodies.start(404, PORTAL))
    assertEquals(CodeAnswer.Status(403, null, null), Bodies.code(403, PORTAL, null, Environment.STAGING))
    assertEquals(HeartbeatResponse.Answered(403, NO_REPLY, null), Bodies.beat(403, PORTAL, null, Environment.STAGING))
  }

  @Test
  fun `a sid outside the schema's uuid pattern is no sid - a beat's go-live is no evidence, a start failed`() {
    for (sid in listOf("sess_43", "", "3F9A2C7E-8B14-4D5E-A6F7-0C1D2E3F4A5B\n")) {
      val read = answeredBeat(200, beat("go-live", "sid" to sid, "startedBy" to "organiser"))
      assertNull(read.reply?.sid, sid)
      assertEquals(ServerWord.NoEvidence, ServerWord.ofBeat(read, named = null), sid)
      assertEquals(StartAnswer.Failed("200"), Bodies.start(200, """{"sid":${JSONObject.quote(sid)}}"""), sid)
      assertEquals(StartAnswer.Failed("409"), Bodies.start(409, """{"code":"already_live","message":"m","sid":${JSONObject.quote(sid)},"startedBy":"organiser"}"""), sid)
    }
    // A sid that is not a string at all.
    assertNull(answeredBeat(200, beat("live", "sid" to 42.0)).reply?.sid)
  }

  @Test
  fun `the uuid pattern is the schema's, edge for edge`() {
    val ok = listOf(SID, SID.uppercase(), "00000000-0000-0000-0000-000000000000", "ffffffff-ffff-ffff-ffff-ffffffffffff", "3f9a2c7e-8b14-8d5e-b6f7-0c1d2e3f4a5b")
    val refused =
      listOf(
        "3f9a2c7e-8b14-0d5e-a6f7-0c1d2e3f4a5b", // version 0
        "3f9a2c7e-8b14-9d5e-a6f7-0c1d2e3f4a5b", // version 9
        "3f9a2c7e-8b14-4d5e-c6f7-0c1d2e3f4a5b", // variant c
        "3f9a2c7e8b144d5ea6f70c1d2e3f4a5b", // no dashes
        "{3f9a2c7e-8b14-4d5e-a6f7-0c1d2e3f4a5b}",
        "urn:uuid:3f9a2c7e-8b14-4d5e-a6f7-0c1d2e3f4a5b", // ajv's uuid format allows it; the pattern does not
        "3f9a2c7e-8b14-4d5e-a6f7-0c1d2e3f4a5b\n",
        " 3f9a2c7e-8b14-4d5e-a6f7-0c1d2e3f4a5b",
        "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF", // the pattern's max is lowercase only
        "3f9a2c7e-8b14-4d5e-a6f7-0c1d2e3f4a5ｂ", // a fullwidth letter
      )
    assertEquals(5 + 10, ok.size + refused.size)
    for (sid in ok) assertEquals(sid, Bodies.start(200, """{"sid":${JSONObject.quote(sid)}}""").let { (it as? StartAnswer.Started)?.sid }, sid)
    for (sid in refused) assertEquals(StartAnswer.Failed("200"), Bodies.start(200, """{"sid":${JSONObject.quote(sid)}}"""), sid)
  }

  @Test
  fun `a stopped key in a beat's answer is never read as its sid - stopped belongs to the beat, and only a paired one`() {
    // The answer schema has no `stopped`; the beat's `stopped` rides only a beat with no sid (RR3,
    // Beats.kt, pinned by BeatsTest). An answer that carried one anyway is read by its sid alone.
    val both = answeredBeat(200, beat("over", "sid" to SID, "endReason" to "stopped", "stopped" to OTHER))
    assertEquals(SID, both.reply?.sid)
    assertEquals(ServerWord.Over(SID, "stopped"), ServerWord.ofBeat(both, named = SID))
    val stoppedOnly = answeredBeat(200, beat("over", "endReason" to "stopped", "stopped" to OTHER))
    assertNull(stoppedOnly.reply?.sid)
    assertEquals(ServerWord.NoEvidence, ServerWord.ofBeat(stoppedOnly, named = SID))
    // A 410 to a beat that held SID names SID, whatever its body says.
    val gone = Bodies.beat(410, """{"code":"gone","message":"m","sid":"$OTHER","stopped":"$OTHER","endReason":"stopped"}""", null, Environment.STAGING)
    assertEquals(ServerWord.Over(SID, "stopped"), ServerWord.ofBeat(gone, named = SID))
  }

  @Test
  fun `a beat's words are closed - an unknown state, startedBy or endReason is null`() {
    val odd = answeredBeat(200, beat("paused", "sid" to SID, "startedBy" to "robot", "endReason" to "lunch"))
    assertEquals(BeatReply(null, SID, null, null, WaitingFields("L", "", null, true, null, 10)), odd.reply)
    val known = answeredBeat(200, beat("over", "sid" to SID, "startedBy" to "operator", "endReason" to "no_inbound_timeout"))
    assertEquals(listOf("over", "operator", "no_inbound_timeout"), listOf(known.reply?.state, known.reply?.startedBy, known.reply?.endReason))
    // An over state's endReason on the code is closed the same way.
    val over = JSONObject(base).put("state", "completed").put("endReason", "lunch").also { it.remove("cred") }
    assertEquals(CodeAnswer.Over(SID, null), Bodies.code(200, over.toString(), null, Environment.STAGING))
  }

  @Test
  fun `the closed words are the schema's, every one read as itself`() {
    // capture-beat.v1 $defs.answer's states, startedBy, and the one endReason vocabulary (web 09e87aabd).
    val states = listOf("waiting", "go-live", "live", "over", "replaced", "taken")
    val startedBy = listOf("organiser", "automatic", "operator")
    val endReasons = listOf("stopped", "auto_stopped", "no_inbound_timeout", "target_rejected", "max_duration", "phone_lost", "failed")
    assertEquals(16, states.size + startedBy.size + endReasons.size)
    for (state in states) assertEquals(state, answeredBeat(200, beat(state)).reply?.state)
    for (who in startedBy) {
      assertEquals(who, answeredBeat(200, beat("go-live", "sid" to SID, "startedBy" to who)).reply?.startedBy)
      assertEquals(StartAnswer.AlreadyLive(SID, who), Bodies.start(409, """{"code":"already_live","message":"m","sid":"$SID","startedBy":"$who"}"""))
    }
    for (why in endReasons) {
      assertEquals(why, answeredBeat(200, beat("over", "sid" to SID, "endReason" to why)).reply?.endReason)
      assertEquals(CodeAnswer.Over(SID, why), Bodies.code(200, JSONObject(base).put("state", "ending").put("endReason", why).toString(), null, Environment.STAGING))
      assertEquals(CodeAnswer.Status(410, null, why), Bodies.code(410, gone410(why), null, Environment.STAGING))
    }
  }

  @Test
  fun `POST start's answers, each by status and code`() {
    assertEquals(StartAnswer.Started(SID), Bodies.start(200, """{"sid":"$SID"}"""))
    // Any 2xx is the body's: a 201 reads as a 200 does.
    assertEquals(StartAnswer.Started(SID), Bodies.start(201, """{"sid":"$SID"}"""))
    // 401 code_ended: the code is over (amendment:41, D5). Only the server's refusal naming it says so (X1).
    assertEquals(StartAnswer.CodeEnded, Bodies.start(401, refusal("code_ended")))
    assertEquals(StartAnswer.Failed("401-not-refusal"), Bodies.start(401, """{"code":"no_credit","message":"m"}"""))
    assertEquals(StartAnswer.AlreadyLive(OTHER, "organiser"), Bodies.start(409, """{"code":"already_live","message":"m","sid":"$OTHER","startedBy":"organiser"}"""))
    assertEquals(StartAnswer.AlreadyLive(OTHER, null), Bodies.start(409, """{"code":"already_live","message":"m","sid":"$OTHER","startedBy":"robot"}"""))
    assertEquals(StartAnswer.Replaced, Bodies.start(409, """{"code":"replaced","message":"m"}"""))
    assertEquals(StartAnswer.Refused(Refusal.NO_DESTINATION, "Pick a destination"), Bodies.start(409, """{"code":"no_destination","message":"Pick a destination"}"""))
    assertEquals(StartAnswer.Refused(Refusal.NO_CREDIT, "m"), Bodies.start(402, """{"code":"no_credit","message":"m"}"""))
    assertEquals(StartAnswer.Refused(Refusal.NOT_ENTITLED, "m"), Bodies.start(403, """{"code":"not_entitled","message":"m"}"""))
    // An unknown code: the generic refusal, "Can't go live — ask the organiser", its message for the record.
    assertEquals(StartAnswer.Refused(Refusal.UNKNOWN, "Club suspended"), Bodies.start(403, """{"code":"club_suspended","message":"Club suspended"}"""))
    assertEquals(StartAnswer.Refused(Refusal.UNKNOWN, "This match is already live."), Bodies.start(409, """{"code":"active_session","message":"This match is already live."}"""))
    assertEquals(StartAnswer.Refused(Refusal.UNKNOWN, null), Bodies.start(400, """{"code":"bad_request"}"""))
    // Court stream (capture-start.v1): a court with no streamed match in play answers start 409 no_match, its own refusal.
    assertEquals(StartAnswer.Refused(Refusal.NO_MATCH, "m"), Bodies.start(409, """{"code":"no_match","message":"m"}"""))
    // The line is the code's, never the status's: a known code reads the same under another 4xx.
    assertEquals(StartAnswer.Refused(Refusal.NO_CREDIT, "m"), Bodies.start(403, """{"code":"no_credit","message":"m"}"""))
    assertEquals(StartAnswer.Failed("404"), Bodies.start(404, ""))
    assertEquals(StartAnswer.Failed("200"), Bodies.start(200, "{}"))
    assertEquals(StartAnswer.Failed("500"), Bodies.start(500, """{"code":"no_credit","message":"m"}"""))
    // Web #1301: 503 unavailable with a Retry-After of 1 to 20 s is the phone's own session still ending; without one it fails.
    assertEquals(StartAnswer.Draining(5), Bodies.start(503, """{"code":"unavailable","message":"m"}""", 5))
    assertEquals(StartAnswer.Failed("503"), Bodies.start(503, """{"code":"unavailable","message":"m"}"""))
    // Outside 1 to 20 s, or a header no rule reads as seconds (an HTTP-date), is no wait the phone keeps.
    for (header in listOf("0", "21", "Wed, 21 Oct 2026 07:28:00 GMT")) {
      assertEquals(StartAnswer.Failed("503"), Bodies.start(503, """{"code":"unavailable","message":"m"}""", Bodies.retryAfter(header)), header)
    }
    assertEquals(StartAnswer.Failed("409"), Bodies.start(409, "<html>"))
    assertEquals(StartAnswer.Failed("409"), Bodies.start(409, """{"code":7,"message":"m"}"""))
    assertEquals(StartAnswer.Failed("302"), Bodies.start(302, """{"code":"no_credit","message":"m"}"""))
  }

  @Test
  fun `Retry-After is whole seconds or nothing`() {
    assertEquals(30, Bodies.retryAfter("30"))
    assertEquals(0, Bodies.retryAfter("0"))
    assertEquals(30, Bodies.retryAfter(" 30 "))
    assertNull(Bodies.retryAfter("Wed, 21 Oct 2026 07:28:00 GMT"))
    assertNull(Bodies.retryAfter("-1"))
    assertNull(Bodies.retryAfter("+30"))
    assertNull(Bodies.retryAfter("30.5"))
    assertNull(Bodies.retryAfter("99999999999"))
    assertNull(Bodies.retryAfter("３０")) // fullwidth digits: Kotlin's toIntOrNull reads them
    assertNull(Bodies.retryAfter(""))
    assertNull(Bodies.retryAfter(null))
  }

  @Test
  fun `scoreUpdates outside its closed set is null for that field alone, never the whole body`() {
    for (word in listOf("push", "Realtime", "")) {
      val open = assertIs<CodeAnswer.Open>(Bodies.code(200, JSONObject(base).put("scoreUpdates", word).toString(), null, Environment.STAGING), word)
      // No word at all, so no server text rides the descriptor; the snapshot crosses it as null.
      assertEquals("", open.descriptor.scoreUpdates, word)
      assertNull(ScoreUpdates.of(open.descriptor.scoreUpdates), word)
      assertEquals(SID, open.sid, word)
    }
    val absent = assertIs<CodeAnswer.Open>(Bodies.code(200, JSONObject(base).also { it.remove("scoreUpdates") }.toString(), null, Environment.STAGING))
    assertEquals("", absent.descriptor.scoreUpdates)
  }

  @Test
  fun `a cred sent as null reads as no cred - not the current phone`() {
    // The schema refuses an explicit null (it omits cred instead); the phone reads it as absent, a claim and a second fetch.
    assertEquals(CodeAnswer.NotCurrent(SID), Bodies.code(200, JSONObject(base).put("cred", JSONObject.NULL).toString(), null, Environment.STAGING))
  }

  @Test
  fun `a number that no whole Int or Long holds exactly is no whole number`() {
    val huge = JSONObject(base).put("maxDurationMinutes", 1e10).toString()
    assertEquals(CodeAnswer.Unreadable("maxDurationMinutes"), Bodies.code(200, huge, null, Environment.STAGING))
    val fields = JSONObject(base).put("scheduledStart", 1e300).plain()
    assertNull(Bodies.waiting(fields, Environment.STAGING))
    val far = JSONObject(base).put("scheduledStart", 9_007_199_254_740_991L).plain()
    assertEquals(9_007_199_254_740_991L, Bodies.waiting(far, Environment.STAGING)?.scheduledStartEpochS)
  }

  @Test
  fun `a second read is the first's, whatever came between - and an empty map reads as nothing`() {
    val first = Bodies.code(200, base, null, Environment.STAGING)
    assertEquals(CodeAnswer.Unreachable("not-json"), Bodies.code(200, base.dropLast(1), null, Environment.STAGING))
    assertEquals(StartAnswer.Failed("not-json"), Bodies.start(200, "{\"sid\":"))
    val second = Bodies.code(200, base, null, Environment.STAGING)
    assertEquals((first as CodeAnswer.Open).waiting, (second as CodeAnswer.Open).waiting)
    assertEquals(decisive(first), decisive(second))
    assertEquals(Bodies.beat(200, beat("live", "sid" to SID), null, Environment.STAGING), Bodies.beat(200, beat("live", "sid" to SID), null, Environment.STAGING))
    assertNull(Bodies.waiting(emptyMap(), Environment.STAGING))
  }

  @Test
  fun `a body cut short at any length is no answer, never a throw`() {
    // A dropped connection hands over a prefix. Every prefix but the whole is malformed JSON.
    for (end in 0 until base.length) {
      val cut = base.substring(0, end)
      assertEquals(CodeAnswer.Unreachable("not-json"), Bodies.code(200, cut, null, Environment.STAGING), "cut at $end")
      assertEquals(HeartbeatResponse.Failed("not-json"), Bodies.beat(200, cut, null, Environment.STAGING), "cut at $end")
      assertEquals(StartAnswer.Failed("not-json"), Bodies.start(200, cut), "cut at $end")
    }
  }

  @Test
  fun `no answer prints a secret`() {
    val cases = sessions.getJSONArray("cases")
    val answers = (0 until cases.length()).map { Bodies.code(200, body(cases.getJSONObject(it)), null, Environment.STAGING) } + Bodies.code(200, base, null, Environment.STAGING)
    // The session file's 48 rows and the base.
    assertEquals(49, answers.size)
    assertTrue(answers.any { it is CodeAnswer.Open }, "an open answer, whose descriptor holds every secret")
    for (answer in answers) for (secret in SECRETS + Configs.STREAM_ID) assertFalse(secret in answer.toString(), "$secret in $answer")
  }

  /**
   * Item 5 (owner ruling A, 2026-10-05): stg dropped its custom ingest host and prd never had one, so a cred on
   * live.cloudflare.com, both transports, arms through the real machine on either environment, where the device
   * logged cred-host-refused on every start. The retired custom hosts are refused the same way, the positive pair.
   */
  @Test
  fun `item 5 an srt and rtmps cred on Cloudflare's host arms through the machine on both environments, a custom host is refused`() {
    fun armed(env: Environment, srt: String, rtmps: String): MachineRig {
      val body = JSONObject(base)
      body.getJSONObject("cred").getJSONObject("srt").put("url", srt)
      body.getJSONObject("cred").getJSONObject("rtmps").put("url", rtmps)
      val rig = MachineRig()
      rig.codes = { if (rig.phase is Phase.Arming) Bodies.code(200, body.toString(), null, env) else null }
      rig.paired()
      rig.answerBeat(Bodies.beat(200, beat("go-live", "sid" to SID, "startedBy" to "organiser"), null, env))
      return rig
    }
    val retired = mapOf(Environment.STAGING to "live.stg.seaznsports.com", Environment.PRODUCTION to "live.seaznsports.com")
    var checked = 0
    for (env in Environment.entries) {
      val rig = armed(env, Configs.srt.url, Configs.rtmps.url)
      assertEquals(SID, rig.phase.heldSid, "$env: armed")
      assertTrue(rig.records("armed").isNotEmpty() && rig.records("cred-host-refused").isEmpty(), "$env: ${rig.sent<Command.Record>().map { it.entry.kind }}")
      val custom = retired.getValue(env)
      for ((srt, rtmps) in listOf("srt://$custom:778" to Configs.rtmps.url, Configs.srt.url to "rtmps://$custom:443/live/")) {
        val refused = armed(env, srt, rtmps)
        assertNull(refused.phase.heldSid, "$env $srt $rtmps")
        assertEquals(listOf(SID), refused.records("cred-host-refused").map { it.field("sid") }, "$env $srt $rtmps")
      }
      checked++
    }
    assertEquals(Environment.entries.size, checked)
  }

  @Test
  fun `no cred value reaches a record line or the snapshot - on air, on four refused starts, and when not current`() {
    val entries = mutableListOf<RecordEntry>()
    val wires = mutableListOf<String>()
    // On air on the parsed descriptor, a drop, then the operator's Stop.
    val live = MachineRig()
    live.codes = { if (live.phase is Phase.Arming) Bodies.code(200, base, null, Environment.STAGING) else null }
    live.paired()
    live.answerBeat(Bodies.beat(200, beat("go-live", "sid" to SID, "startedBy" to "organiser"), null, Environment.STAGING))
    wires += wire(live)
    live.ready()
    live.send(Input.Connected(live.attempt!!))
    live.advance(2_000)
    assertIs<SnapshotState.Publishing>(live.state)
    wires += wire(live)
    live.send(Input.Dropped(live.attempt!!, DropReason.ENDPOINT_CLOSED, null))
    live.advance(1_000)
    wires += wire(live)
    live.send(Input.Stop)
    wires += wire(live)
    entries += live.sent<Command.Record>().map { it.entry }
    // A refused start each: a foreign ingest host; an SRT block that holds a passphrase but no latency;
    // an SRT url that carries the passphrase in its query; a passphrase libsrt refuses (SessionConfig.problems).
    // And a session shape with no cred: not the current phone, a claim and a second fetch.
    val foreign = JSONObject(base).also { it.getJSONObject("cred").getJSONObject("srt").put("url", "srt://live.cloudflare.com.evil.example:778") }
    val unread = JSONObject(base).also { it.getJSONObject("cred").getJSONObject("srt").remove("latencyMs") }
    val query = JSONObject(base).also { it.getJSONObject("cred").getJSONObject("srt").put("url", "${Configs.srt.url}?passphrase=${Configs.PASSPHRASE}") }
    val short = JSONObject(base).also { it.getJSONObject("cred").getJSONObject("srt").put("passphrase", SHORT) }
    val notCurrent = JSONObject(base).also { it.remove("cred") }
    for (body in listOf(foreign, unread, query, short, notCurrent)) {
      val rig = MachineRig()
      rig.codes = { if (rig.phase is Phase.Arming) Bodies.code(200, body.toString(), null, Environment.STAGING) else null }
      rig.paired()
      rig.answerBeat(Bodies.beat(200, beat("go-live", "sid" to SID, "startedBy" to "organiser"), null, Environment.STAGING))
      wires += wire(rig)
      entries += rig.sent<Command.Record>().map { it.entry }
    }
    // Each path reached the line that would carry a leak.
    for (kind in listOf("armed", "cred-host-refused", "code-unreadable", "start-failed", "not-current")) assertTrue(entries.any { it.kind == kind }, kind)
    // Four refused starts, two of them unreadable; the fourth, the problems() path, has no line of its own.
    val counts = listOf("start-failed", "code-unreadable", "cred-host-refused", "not-current").map { kind -> entries.count { it.kind == kind } }
    assertEquals(listOf(4, 2, 1, 1), counts)
    assertTrue(wires.any { "\"broadcast\":{" in it }, "a snapshot that carried the broadcast")
    for (entry in entries) {
      for ((key, value) in entry.fields) {
        val text = value?.toString() ?: continue
        for (secret in SECRETS + SHORT) assertFalse(secret in text, "${entry.kind}.$key")
        assertFalse(Configs.STREAM_ID in text, "${entry.kind}.$key")
        assertFalse(".m3u8" in text, "${entry.kind}.$key")
      }
    }
    for (json in wires) {
      for (secret in SECRETS + SHORT) assertFalse(secret in json, json)
      assertFalse(Configs.STREAM_ID in json.replace(Configs.PLAYBACK_URL, ""), json)
    }
  }

  /** An answer as the session vectors' `expected` names it. */
  private fun decisive(answer: CodeAnswer): Map<String, Any?> =
    when (answer) {
      is CodeAnswer.Open ->
        mapOf(
          "answer" to "open",
          "sid" to answer.sid,
          "primary" to answer.descriptor.primary.transport.wire,
          "fallback" to answer.descriptor.fallback?.transport?.wire,
          "srtOffered" to answer.descriptor.srtOffered,
          "scoreUpdates" to answer.descriptor.scoreUpdates,
          "scoreSource" to answer.descriptor.scoreOverlay?.source?.wire,
        )
      is CodeAnswer.Over -> mapOf("answer" to "over", "sid" to answer.sid, "endReason" to answer.endReason)
      is CodeAnswer.NotCurrent -> mapOf("answer" to "not-current", "sid" to answer.sid)
      is CodeAnswer.ForeignIngest -> mapOf("answer" to "foreign-ingest", "sid" to answer.sid)
      is CodeAnswer.Waiting -> mapOf("answer" to "waiting")
      is CodeAnswer.Unreadable -> mapOf("answer" to "unreadable", "problem" to answer.problem)
      is CodeAnswer.Unreachable -> mapOf("answer" to "unreachable", "message" to answer.message)
      is CodeAnswer.Status -> mapOf("answer" to "status", "status" to answer.status)
    }

  private fun body(case: JSONObject): String {
    val body = JSONObject(base)
    val override = case.getJSONObject("override")
    for (key in override.keySet()) body.put(key, override.get(key))
    val remove = case.optJSONArray("remove")
    if (remove != null) for (i in 0 until remove.length()) body.remove(remove.getString(i))
    return body.toString()
  }

  private fun MachineRig.answerBeat(answered: HeartbeatResponse) {
    repeat(240) { if (phase.beating?.heartbeat?.inFlightId == null) advance(500) }
    send(Input.HeartbeatAnswered(phase.beating!!.heartbeat.inFlightId!!, answered))
  }

  /** A beat's answer that [Bodies.beat] read as an answer (any status but a 2xx that is no JSON object). */
  /** Final review I-2b: staging's captured waiting beat ([StgBeat]). */
  private val stg = StgBeat.body

  private fun stgWith(field: String, value: Any?): String = StgBeat.with(field, value)

  @Test
  fun `I-2b staging's real waiting beat parses whole - its label, start in seconds, destination and poll`() {
    assertEquals(setOf("state", "label", "scheduledStart", "autoAllowed", "destinationName", "overlayUrl", "pollSeconds"), stg.keySet(), "the captured body's seven keys")
    val reply = assertNotNull(answeredBeat(200, stg.toString()).reply)
    assertEquals("waiting", reply.state)
    assertNull(reply.waitingUnreadable, "nothing unreadable")
    val read = assertNotNull(reply.waiting, "the real body parses")
    // Each expected value is the server's, read from the captured body; none is typed here.
    assertEquals(stg.getString("label"), read.label)
    assertEquals(stg.getLong("scheduledStart"), read.scheduledStartEpochS, "epoch seconds, as sent: the wire crosses seconds and JS multiplies by 1000")
    assertEquals(stg.getBoolean("autoAllowed"), read.autoAllowed)
    assertEquals(stg.getString("destinationName"), read.destinationName)
    assertEquals(stg.getInt("pollSeconds"), read.pollSeconds)
    assertEquals("", read.venueTimezone, "a beat carries no zone (D4): the engine keeps the one it holds")
    assertEquals(read, Bodies.waiting(stg.plain(), Environment.STAGING), "Bodies.waiting reads it alike")
  }

  /** I-2b: one waiting field the schema refuses, in a body otherwise staging's own: that field is named, never its value. */
  @Test
  fun `I-2b one unreadable waiting field leaves the fields unread and names that field`() {
    val bad: List<Pair<String, Any?>> =
      listOf(
        "label" to JSONObject(), "label" to "", "label" to "L".repeat(201),
        "autoAllowed" to "false", "autoAllowed" to null,
        "pollSeconds" to "10", "pollSeconds" to 4, "pollSeconds" to 301, "pollSeconds" to 10.5,
        "venueTimezone" to 7, "venueTimezone" to "",
        "scheduledStart" to "1790222700", "scheduledStart" to 0, "scheduledStart" to 1.5,
        "destinationName" to false, "destinationName" to "", "destinationName" to "D".repeat(81),
      )
    var checked = 0
    for ((field, value) in bad) {
      val reply = assertNotNull(answeredBeat(200, stgWith(field, value)).reply)
      assertNull(reply.waiting, "$field = $value")
      assertEquals(field, reply.waitingUnreadable, "$field = $value")
      checked += 1
    }
    for (field in listOf("label", "autoAllowed", "pollSeconds")) {
      val absent = JSONObject(stg.toString()).also { it.remove(field) }.toString()
      assertEquals(field, answeredBeat(200, absent).reply?.waitingUnreadable, "$field absent")
      checked += 1
    }
    assertEquals(bad.size + 3, checked, "the sweep's own count")
    assertEquals(6, bad.map { it.first }.toSet().size, "every waiting field")
    // An overlayUrl or scoreSource of any shape is no waiting field, so it never makes the fields unreadable (Stage A).
    for (value in listOf<Any?>(42, "https://evil.example/o", null)) {
      val read = assertNotNull(answeredBeat(200, stgWith("overlayUrl", value)).reply)
      assertEquals(null to stg.getString("label"), read.waitingUnreadable to read.waiting?.label, "$value")
    }
  }

  @Test
  fun `I-2b an answer the waiting fields are optional on names none when it sends none, and one it sends wrong`() {
    for (state in listOf("taken", "replaced")) {
      val bare = assertNotNull(answeredBeat(200, """{"state":"$state"}""").reply)
      assertNull(bare.waitingUnreadable, "$state with none")
      assertEquals(BeatReply(state, null, null, null, null), bare)
    }
    assertEquals("pollSeconds", answeredBeat(200, JSONObject(stgWith("pollSeconds", "10")).put("state", "taken").toString()).reply?.waitingUnreadable)
    // Where the contract requires them (waiting, go-live, live, over), none sent is the first required one missing.
    for (state in listOf("waiting", "go-live", "live", "over")) {
      assertEquals("label", answeredBeat(200, """{"state":"$state"}""").reply?.waitingUnreadable, state)
    }
    // A refusal's body is no waiting answer.
    assertNull(answeredBeat(401, refusal("code_ended")).reply?.waitingUnreadable)
    // Nor is any answer outside 2xx, a body shaped as the server's included: its fields never land (the machine's rule).
    var outside = 0
    for (status in listOf(301, 307, 410, 429, 503)) {
      val answered = Bodies.beat(status, """{"state":"over","sid":"$SID"}""", null, Environment.STAGING) as? HeartbeatResponse.Answered ?: continue
      assertNull(answered.reply?.waitingUnreadable, "$status")
      outside += 1
    }
    assertTrue(outside >= 3, "$outside answers outside 2xx checked")
  }

  @Test
  fun `I-2b a session shape's unreadable waiting field is named, and the broadcast still opens`() {
    val open = assertIs<CodeAnswer.Open>(Bodies.code(200, JSONObject(base).put("pollSeconds", "10").toString(), null, Environment.STAGING))
    assertNull(open.waiting)
    assertEquals("pollSeconds", open.waitingUnreadable)
    assertNull(assertIs<CodeAnswer.Open>(Bodies.code(200, base, null, Environment.STAGING)).waitingUnreadable, "the shared shape names none")
  }

  @Test
  fun `the scoring-link answers one reading, over the vector rows`() {
    val rows = Shared.read("wire/scoring-link-vectors.json").getJSONArray("cases")
    assertEquals(27, rows.length())
    var labelled = 0
    var checked = 0
    for (i in 0 until rows.length()) {
      val row = rows.getJSONObject(i)
      val body = if (row.has("rawBody")) row.getString("rawBody") else row.getJSONObject("body").toString()
      val retry = Bodies.retryAfter(row.optString("retryAfter").takeIf { it.isNotEmpty() })
      val answer = Bodies.scoringLink(row.getInt("status"), body, retry, Environment.of(row.getString("env")))
      assertEquals(row.getString("expected"), answer.word, row.getString("why"))
      if (row.has("retryAfterS")) {
        val refused = assertIs<ScoringLinkAnswer.Refused>(answer, row.getString("why"))
        assertEquals(row.optInt("retryAfterS").takeIf { !row.isNull("retryAfterS") }, refused.retryAfterS, row.getString("why"))
      }
      // An ok row hands the server's own url over untouched: the QR encodes what the server issued, not a rewrite of it.
      if (row.getString("expected") == "ok") {
        val link = assertIs<ScoringLinkAnswer.Link>(answer, row.getString("why"))
        assertEquals(row.getJSONObject("body").getString("url"), link.url, row.getString("why"))
        // Court stream §5.6: the match's label, 1–200 code points, or none; a bad one never refuses the link.
        val label = if (row.has("expectedLabel") && !row.isNull("expectedLabel")) row.getString("expectedLabel") else null
        assertEquals(label, link.label, row.getString("why"))
        if (label != null) labelled += 1
      }
      checked += 1
    }
    assertEquals(27, checked)
    assertEquals(2, labelled, "rows whose label is kept")
  }

  @Test
  fun `sponsor proof answers read as the vectors say`() {
    val rows = Shared.read("wire/sponsor-proof-vectors.json").getJSONArray("answers")
    assertEquals(15, rows.length())
    for (i in 0 until rows.length()) {
      val row = rows.getJSONObject(i)
      val why = row.getString("why")
      val body = if (row.has("rawBody")) row.getString("rawBody") else row.getJSONObject("body").toString()
      val retry = Bodies.retryAfter(row.optString("retryAfter").takeIf { it.isNotEmpty() })
      assertEquals(row.getString("expected"), proofKind(Bodies.sponsorProof(row.getInt("status"), body, retry)), why)
    }
  }

  @Test
  fun `a 2xx that is no JSON object is a retry, never stored`() {
    for (body in listOf(PORTAL, "", "[]", "\"stored\"", """{"result":"stor""")) {
      for (status in listOf(200, 201)) {
        assertEquals(ProofAnswer.Retry(status, null), Bodies.sponsorProof(status, body, null), "$status $body")
      }
    }
    // The bare shape on the other status is not this route's answer either: 201 is stored, 200 is resent.
    assertEquals(ProofAnswer.Retry(200, null), Bodies.sponsorProof(200, """{"result":"stored"}""", null))
    assertEquals(ProofAnswer.Retry(201, null), Bodies.sponsorProof(201, """{"result":"resent"}""", null))
    assertEquals(ProofAnswer.Retry(204, null), Bodies.sponsorProof(204, "", null))
  }

  @Test
  fun `429 carries its Retry-After`() {
    assertEquals(ProofAnswer.Retry(429, 30), Bodies.sponsorProof(429, refusal("rate_limited"), 30))
    // A proxy's 429 with no word is still the rate's, and no header is no wait of its own.
    assertEquals(ProofAnswer.Retry(429, null), Bodies.sponsorProof(429, PORTAL, null))
    // Only a 429 waits a Retry-After: a 503's goes to the backoff alone.
    assertEquals(ProofAnswer.Retry(503, null), Bodies.sponsorProof(503, refusal("unavailable"), 30))
  }

  @Test
  fun `401 is refused with its status`() {
    assertEquals(ProofAnswer.Refused(401), Bodies.sponsorProof(401, refusal("code_ended"), null))
    // A word the phone does not know, or no word, is read by its status alone (the contract's rule).
    assertEquals(ProofAnswer.Refused(401), Bodies.sponsorProof(401, PORTAL, null))
    assertEquals(ProofAnswer.Refused(418), Bodies.sponsorProof(418, refusal("teapot"), 5))
  }

  @Test
  fun `no answer is a retry with no status`() {
    assertEquals(ProofAnswer.Retry(null, null), HttpAnswers.sponsorProof(HttpOutcome.Failed("SocketTimeoutException")))
    assertEquals(ProofAnswer.Stored, HttpAnswers.sponsorProof(HttpOutcome.Answered(201, """{"result":"stored"}""")))
    assertEquals(ProofAnswer.Retry(429, 7), HttpAnswers.sponsorProof(HttpOutcome.Answered(429, refusal("rate_limited"), " 7 ")))
    // A 3xx is no answer of this route (the client follows none), so it is retried, never dropped.
    assertEquals(ProofAnswer.Retry(302, null), Bodies.sponsorProof(302, "", null))
  }

  @Test
  fun `every word in the contract's statuses maps - 429 Retry, other 4xx Refused, 5xx Retry`() {
    val defs = JSONObject(Vendored.text("capture-sponsor-proof.v1.json")).getJSONObject("\$defs")
    val statuses = defs.getJSONObject("statuses").getJSONObject("properties")
    assertEquals(11, statuses.length())
    val retryable = defs.getJSONObject("retryable").getJSONArray("prefixItems").let { a -> (0 until a.length()).map { a.getJSONObject(it).getString("const") } }
    assertEquals(listOf("rate_limited", "unavailable"), retryable)
    for (word in statuses.keys()) {
      val status = statuses.getJSONObject(word).getInt("const")
      val got = Bodies.sponsorProof(status, refusal(word), null)
      when {
        status == 429 -> assertIs<ProofAnswer.Retry>(got, word)
        status in 400..499 -> assertEquals(ProofAnswer.Refused(status), got, word)
        status in 500..599 -> assertIs<ProofAnswer.Retry>(got, word)
        else -> throw AssertionError("$word: $status is no refusal status")
      }
      assertEquals(word in retryable, got is ProofAnswer.Retry, word)
    }
  }

  private fun proofKind(answer: ProofAnswer): String =
    when (answer) {
      ProofAnswer.Stored -> "stored"
      ProofAnswer.Resent -> "resent"
      is ProofAnswer.Refused -> "refused"
      is ProofAnswer.Retry -> "retry"
    }

  // Task 4: the proof's body, built as the contract's request vectors hold it.

  @Test
  fun `sponsor proof body is each request vector the contract accepts`() {
    val rows = Shared.read("wire/sponsor-proof-vectors.json").getJSONArray("requests")
    var built = 0
    for (i in 0 until rows.length()) {
      val row = rows.getJSONObject(i)
      if (!row.optBoolean("contractValid", true)) continue
      val body = row.getJSONObject("body")
      val image =
        if (body.isNull("image")) null
        else ScoreLayerPicture.ofScoreLayer(Base64.getDecoder().decode(body.getString("image")), 16, 9) ?: error("${row.getString("why")}: no picture")
      val proof =
        SponsorProof(
          sid = body.getString("sid"),
          momentId = body.getString("momentId"),
          capturedAtEpochMs = Instant.parse(body.getString("capturedAt")).toEpochMilli(),
          inVideoAtCapture = body.getBoolean("inVideoAtCapture"),
          onAirMs = body.getLong("onAirMs"),
          inVideoMs = body.getLong("inVideoMs"),
          image = image,
        )
      val written = JSONObject(Bodies.sponsorProofBody(proof))
      assertTrue(written.similar(body), "${row.getString("why")}: $written")
      assertEquals(body.keySet(), written.keySet(), "the contract's keys exactly")
      built += 1
    }
    assertEquals(3, built, "the full proof, the null image and the server's own refusal")
  }

  @Test
  fun `a null image writes null`() {
    val written = Bodies.sponsorProofBody(PROOF.copy(image = null))
    assertTrue(""""image":null""" in written, written)
    assertTrue(JSONObject(written).isNull("image"))
  }

  @Test
  fun `a 40 KiB image encodes with no line break`() {
    val bytes = ByteArray(40 * 1_024) { (it * 31).toByte() }.also { it[0] = 0xFF.toByte(); it[1] = 0xD8.toByte() }
    val written = Bodies.sponsorProofBody(PROOF.copy(image = ScoreLayerPicture.ofScoreLayer(bytes, 320, 180)))
    assertFalse('\n' in written || '\r' in written, "no line break anywhere")
    val image = JSONObject(written).getString("image")
    assertTrue(Regex("[A-Za-z0-9+/]+={0,2}").matches(image), "standard base64, padded")
    assertTrue(bytes.contentEquals(Base64.getDecoder().decode(image)))
  }

  @Test
  fun `the body never holds the tok`() {
    val tok = "tok-9c4e2a7f1b"
    val body = Bodies.sponsorProofBody(PROOF)
    val request = HttpRequests.sponsorProof("https://stg.seaznsports.com/api/v1/capture/codes/c-1/sponsor-proofs", tok, body)
    assertFalse(tok in body)
    assertEquals("POST", request.method)
    assertEquals(body, request.body)
    assertEquals(listOf("Authorization" to "Bearer $tok"), request.headers.filter { tok in it.second }, "the bearer header alone")
    assertEquals(HttpRequests.scoringLink(request.url, tok, body), request, "posted as scoringLink is")
    assertFalse(tok in request.toString())
  }

  @Test
  fun `capturedAt is UTC with milliseconds`() {
    val written = JSONObject(Bodies.sponsorProofBody(PROOF.copy(capturedAtEpochMs = Instant.parse("2026-11-30T18:00:05.007Z").toEpochMilli())))
    assertEquals("2026-11-30T18:00:05.007Z", written.getString("capturedAt"))
    val whole = JSONObject(Bodies.sponsorProofBody(PROOF.copy(capturedAtEpochMs = Instant.parse("2026-11-30T18:00:05Z").toEpochMilli())))
    assertEquals("2026-11-30T18:00:05.000Z", whole.getString("capturedAt"))
  }

  private fun answeredBeat(status: Int, body: String): HeartbeatResponse.Answered = assertIs<HeartbeatResponse.Answered>(Bodies.beat(status, body, null, Environment.STAGING))

  private fun wire(rig: MachineRig): String = WireJson.encode(SnapshotWire.of(rig.snapshot, PlatformFacts(), RecordCounters(0, 0)))

  private companion object {
    const val SID = "3f9a2c7e-8b14-4d5e-a6f7-0c1d2e3f4a5b"
    const val OTHER = "7e2f9c1d-5b3a-4d4e-8f60-1b2c3d4e5f60"
    val NO_REPLY = BeatReply(null, null, null, null, null)

    /** A made-up proof with no picture: the sid and the moment are the vectors' kind of value, never a real one. */
    val PROOF = SponsorProof("5f2c8a1e-3b4d-4e6f-8a9b-0c1d2e3f4a5b", "43:sponsor.over_end", 1_796_000_000_000L, true, 8_000, 7_400, null)

    /** A captive portal's sign-in page, answered 200 to any request (I1). */
    const val PORTAL = "<!doctype html><html><body><form action=\"/login\">Sign in to Ground Wi-Fi</form></body></html>"

    /** A made-up passphrase of 9 characters: Bodies reads it, and SessionConfig.problems refuses it (libsrt wants 10 to 79). */
    const val SHORT = "pw-3e7a91"

    /** The passphrase and the key, their URL-encoded forms, and the full ingest URLs that carry them. */
    val SECRETS =
      listOf(
        Configs.PASSPHRASE,
        URLEncoder.encode(Configs.PASSPHRASE, "UTF-8"),
        Configs.STREAM_KEY,
        Configs.rtmps.url + Configs.STREAM_KEY,
        "${Configs.srt.url}?streamid=${Configs.STREAM_ID}",
      )

    /** A beat's 200, shaped as capture-beat.v1's answer: [fields] and the common fields. */
    fun beat(state: String, vararg fields: Pair<String, Any?>): String =
      WireJson.encode(
        linkedMapOf<String, Any?>("state" to state) +
          fields +
          linkedMapOf("label" to "L", "scheduledStart" to null, "autoAllowed" to true, "destinationName" to null, "overlayUrl" to null, "pollSeconds" to 10.0)
      )

    /** A refusal body, as `$defs.refusal` shapes it. */
    fun refusal(code: String): String = """{"code":"$code","message":"m"}"""

    /** A 410 shaped as the server's refusal, with an [endReason]. Neither route sends one (ask 8); the word is made up. */
    fun gone410(endReason: String): String = """{"code":"gone","message":"m","endReason":"$endReason"}"""
  }
}
