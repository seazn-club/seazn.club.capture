package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.Command
import com.seazn.capture.engine.core.Configs
import com.seazn.capture.engine.core.Engine
import com.seazn.capture.engine.core.Input
import com.seazn.capture.engine.core.OverlayPolicy
import com.seazn.capture.engine.core.PageSignal
import com.seazn.capture.engine.core.ProofPolicy
import java.util.Base64
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import org.json.JSONObject

/**
 * Sponsor airtime (spec §6.4, §8, §9): the session captures one proof per sponsor card and uploads it, through the real
 * engine, mapping, policy, queue and bodies. [RecordingPlatform.scoreLayer] plays the score-layer reader: it answers a
 * picture, no picture, or nothing at all, or waits for the test to answer ([FakeScoreLayer.Mode.HELD]). The page's card
 * words come back by [BridgeCore.overlaySignal], as the host's main thread sends them.
 */
class BridgeCoreProofTest : BridgeCoreTestKit() {
  // A made-up page address on the staging Seazn host, and made-up moment ids in the title contract's alphabet.
  private val page = "https://stg.seaznsports.com/overlay/fixtures/f1?host=phone&k=ovl-made-up-1"
  private val moment = "moment:made-up-1"
  private val moment2 = "moment:made-up-2"
  private val proofUrl = "${PairWire.ORIGIN}/sponsor-proofs"
  private val reader = platform.scoreLayer

  /** The server: a phone-drawn page on the waiting fields and the descriptor; a proof is stored, unless [proofAnswer] says. */
  private var proofAnswer: () -> HttpOutcome = { HttpOutcome.Answered(201, """{"result":"stored"}""") }

  private fun serve(source: String = "phone") {
    platform.answer = { request ->
      val live = core.current()["broadcast"] != null
      when {
        request.url == proofUrl -> proofAnswer()
        request.url.endsWith("/beats") && live -> HttpOutcome.Answered(200, PairWire.beat("live", PairWire.SID, overlayUrl = page, source = source))
        request.url.endsWith("/beats") -> HttpOutcome.Answered(200, PairWire.beat(overlayUrl = page, source = source))
        request.url.startsWith("${PairWire.ORIGIN}?") -> HttpOutcome.Answered(200, PairWire.session(page, source))
        else -> PairWire.answer(request)
      }
    }
  }

  /** Paired, live on a phone-drawn page that said ready. */
  private fun onAir() {
    serve()
    core.start()
    core.report(Input.Network(true))
    ready()
    pair()
    scheduler.advanceBy(Engine.TICK_MS)
    core.send(mapOf("kind" to "start"))
    scheduler.advanceBy(1_500)
    assertEquals("publishing", state())
    signal(PageSignal.Ready)
  }

  private fun signal(signal: PageSignal, epoch: Long = served()) {
    core.overlaySignal(epoch, signal)
    scheduler.advanceBy(0)
  }

  private fun served() = platform.orders.filterIsInstance<PageOrder.Load>().lastOrNull()?.epoch ?: 0L

  /** A card on air for [ms], then off, and a tick for the queue. */
  private fun card(id: String = moment, ms: Long = 8_000) {
    signal(PageSignal.CardOn(id))
    scheduler.advanceBy(ms)
    signal(PageSignal.CardOff(id))
    scheduler.advanceBy(Engine.TICK_MS)
  }

  private fun posts() = platform.http.filter { it.url == proofUrl }

  private fun bodies() = posts().map { JSONObject(it.body!!) }

  private fun results() = lines().filter { it.getString("kind") == "sponsor-proof" }.map { it.getString("result") }

  private fun answerOwed(index: Int, outcome: HttpOutcome) {
    val (_, answer) = platform.owed.filter { it.first.url == proofUrl }[index]
    answer(outcome)
    scheduler.advanceBy(0)
  }

  private val stored = HttpOutcome.Answered(201, """{"result":"stored"}""")

  /** A stream code's stop ends the pairing (it unpairs, ruling 5); the reset returns to Idle, where the next code pairs. */
  private fun stopToIdle() {
    core.send(mapOf("kind" to "stop"))
    scheduler.advanceBy(0)
    assertEquals("ended", state())
    core.send(mapOf("kind" to "reset"))
    scheduler.advanceBy(0)
    assertEquals("idle", state())
  }

  @Test
  fun `a card on a phone broadcast posts one proof to the code's sponsor-proofs URL under the tok`() {
    onAir()
    card()
    val post = posts().single()
    assertEquals("POST", post.method)
    assertEquals(proofUrl, post.url)
    assertEquals("Bearer ${Configs.TOKEN}", post.headers.toMap()["Authorization"])
    scheduler.advanceBy(10_000)
    assertEquals(1, posts().size, "stored: never posted again")
    assertEquals(listOf("captured", "sent"), results())
  }

  @Test
  fun `the request body is the contract's and holds no tok`() {
    onAir()
    card(ms = 8_000)
    val post = posts().single()
    val body = JSONObject(post.body!!)
    assertEquals(setOf("sid", "momentId", "capturedAt", "inVideoAtCapture", "onAirMs", "inVideoMs", "image"), body.keySet())
    assertEquals(PairWire.SID, body.getString("sid"))
    assertEquals(moment, body.getString("momentId"))
    assertEquals(8_000, body.getLong("onAirMs"))
    assertTrue(body.getBoolean("inVideoAtCapture"))
    assertEquals(Base64.getEncoder().encodeToString(FakeScoreLayer.JPEG), body.getString("image"))
    assertFalse(Configs.TOKEN in post.body!!, "the tok rides the header alone")
  }

  @Test
  fun `in-video is the reader's total's growth over the card`() {
    onAir()
    reader.inVideoMs = 1_000
    signal(PageSignal.CardOn(moment))
    scheduler.advanceBy(8_000)
    reader.inVideoMs = 7_500
    signal(PageSignal.CardOff(moment))
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals(6_500, bodies().single().getLong("inVideoMs"))
  }

  @Test
  fun `a null picture still posts its times`() {
    onAir()
    reader.mode = FakeScoreLayer.Mode.NONE
    card(ms = 5_000)
    val body = bodies().single()
    assertTrue(body.isNull("image"))
    assertEquals(5_000, body.getLong("onAirMs"))
    assertEquals(listOf("no-picture", "sent"), results())
  }

  @Test
  fun `a reader that never answers posts with no image after 500 ms`() {
    onAir()
    reader.mode = FakeScoreLayer.Mode.HELD
    signal(PageSignal.CardOn(moment))
    assertEquals(1, reader.asked.size, "one capture asked for")
    scheduler.advanceBy(ProofPolicy.CAPTURE_WITHIN_MS - 1)
    assertEquals(emptyList(), results(), "not before 500 ms")
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals(listOf("no-picture"), results(), "the tick past 500 ms gives up: nothing but the tick moved it")
    scheduler.advanceBy(3_000)
    signal(PageSignal.CardOff(moment))
    scheduler.advanceBy(Engine.TICK_MS)
    assertTrue(bodies().single().isNull("image"))
    reader.answer(reader.asked.single())
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals(listOf("no-picture", "sent"), results(), "a late answer changes nothing")
  }

  @Test
  fun `two captures waiting - each answer goes to its own card`() {
    onAir()
    reader.mode = FakeScoreLayer.Mode.HELD
    signal(PageSignal.CardOn(moment))
    scheduler.advanceBy(200)
    signal(PageSignal.CardOn(moment2)) // closes the first card within 500 ms of its capture
    scheduler.advanceBy(100)
    val (first, second) = reader.asked
    assertTrue(second > first, "two tickets")
    reader.answer(second, picture = false) // the reader answers the second at once, no picture, while one is in flight
    reader.answer(first, picture = true)
    scheduler.advanceBy(2_000)
    signal(PageSignal.CardOff(moment2))
    scheduler.advanceBy(Engine.TICK_MS)
    scheduler.advanceBy(Engine.TICK_MS)
    val sent = bodies().associateBy { it.getString("momentId") }
    assertEquals(setOf(moment, moment2), sent.keys, "both posted, one at a time")
    assertEquals(Base64.getEncoder().encodeToString(FakeScoreLayer.JPEG), sent.getValue(moment).getString("image"))
    assertTrue(sent.getValue(moment2).isNull("image"))
    assertEquals(200, sent.getValue(moment).getLong("onAirMs"))
  }

  @Test
  fun `a card word from a replaced page makes nothing`() {
    onAir()
    val first = served()
    signal(PageSignal.Failed)
    scheduler.advanceBy(OverlayPolicy.BACKOFF_MS.first())
    assertTrue(served() > first, "the page was loaded again")
    signal(PageSignal.CardOn(moment), epoch = first)
    assertEquals(emptyList(), reader.asked, "the replaced page's word is no card")
    signal(PageSignal.CardOn(moment)) // the page now asked for: a card
    assertEquals(1, reader.asked.size)
  }

  @Test
  fun `a server broadcast makes no proof`() {
    serve(source = "server")
    core.start()
    core.report(Input.Network(true))
    ready()
    pair()
    core.send(mapOf("kind" to "start"))
    scheduler.advanceBy(1_500)
    signal(PageSignal.Ready)
    card()
    assertEquals(emptyList(), reader.asked)
    assertEquals(emptyList(), posts())
  }

  @Test
  fun `a degraded broadcast holds the proof and the first clear publish sends it`() {
    onAir()
    signal(PageSignal.CardOn(moment))
    platform.throwOnConnect = IllegalStateException("no route")
    platform.dropCurrent()
    scheduler.advanceBy(0)
    assertTrue(state() != "publishing", "the drop holds the broadcast in trouble: ${state()}")
    scheduler.advanceBy(2_000)
    signal(PageSignal.CardOff(moment))
    repeat(4) { scheduler.advanceBy(Engine.TICK_MS) }
    assertEquals(emptyList(), posts(), "held while the broadcast is in trouble: ${state()}")
    platform.throwOnConnect = null
    var ticks = 0
    while (state() != "publishing") {
      scheduler.advanceBy(Engine.TICK_MS)
      ticks += 1
      assertTrue(ticks < 200, "never reconnected: ${state()}")
      if (state() != "publishing") assertEquals(emptyList(), posts(), "nothing posted before clear: ${state()}")
    }
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals(moment, bodies().single().getString("momentId"), "the first clear publish sends it")
  }

  /**
   * Court stream O5 (fix wave item 3): a court's Stop ends the match, not the pairing. A proof held while the broadcast
   * was in trouble is still the court's, and goes once the match is stopped and nothing is held: never dropped.
   */
  @Test
  fun `on a court code a proof held when the match is stopped is posted after it`() {
    serve()
    core.start()
    core.report(Input.Network(true))
    ready()
    pair(wire = PairWire.valid() + ("court" to "Court 2"))
    scheduler.advanceBy(Engine.TICK_MS)
    core.send(mapOf("kind" to "start"))
    scheduler.advanceBy(1_500)
    assertEquals("publishing", state())
    signal(PageSignal.Ready)
    signal(PageSignal.CardOn(moment))
    platform.throwOnConnect = IllegalStateException("no route")
    platform.dropCurrent()
    scheduler.advanceBy(0)
    assertTrue(state() != "publishing", "the drop holds the broadcast in trouble: ${state()}")
    scheduler.advanceBy(2_000)
    signal(PageSignal.CardOff(moment))
    repeat(4) { scheduler.advanceBy(Engine.TICK_MS) }
    assertEquals(emptyList(), posts(), "held while the broadcast is in trouble: ${state()}")
    core.send(mapOf("kind" to "stop"))
    scheduler.advanceBy(0)
    assertEquals("paired", state(), "a court's Stop ends the match, not the pairing")
    assertNotNull((core.current()["pairing"] as Map<*, *>)["court"], "still the court's pairing")
    repeat(4) { scheduler.advanceBy(Engine.TICK_MS) }
    assertEquals(moment, bodies().single().getString("momentId"), "the held proof goes after the match")
    assertTrue(lines().none { it.getString("kind") == "sponsor-proof" && it.optString("result") == "dropped" }, "${results()}")
  }

  @Test
  fun `an answer after unpair is dropped and writes no sent line`() {
    onAir()
    platform.unanswered = { it.url == proofUrl }
    card()
    assertEquals(1, posts().size)
    platform.unanswered = { it.url == proofUrl || it.url.endsWith("/beats") } // the final beat waits: no Release yet
    // On air, a stream code's unpair is its Stop (ruling 5): the pairing ends with the broadcast.
    core.send(mapOf("kind" to "stop"))
    scheduler.advanceBy(0)
    assertEquals("ended", state())
    assertFalse(Command.Release in platform.executed, "the Release waits for the final beat")
    assertTrue(lines().any { it.getString("kind") == "sponsor-proof" && it.optString("reason") == "unpaired" }, "dropped at the end, not the Release")
    answerOwed(0, stored)
    scheduler.advanceBy(Engine.TICK_MS)
    assertFalse("sent" in results(), "the old pairing's answer: ${results()}")
    assertTrue(lines().any { it.getString("kind") == "sponsor-proof" && it.optString("reason") == "unpaired" }, "dropped at the unpair")
  }

  @Test
  fun `a re-pair starts with an empty queue`() {
    onAir()
    proofAnswer = { HttpOutcome.Answered(503, "") } // the server is busy: the proof is held for its retry
    card()
    assertEquals(1, posts().size)
    // The organiser stops the broadcast: the phone is paired and waiting again, the proof still held for its retry.
    val served = platform.answer
    platform.answer = { request -> if (request.url.endsWith("/beats")) HttpOutcome.Answered(200, PairWire.beat("over", PairWire.SID, endReason = "stopped", overlayUrl = page, source = "phone")) else served(request) }
    var ticks = 0
    while (state() != "paired") {
      scheduler.advanceBy(Engine.TICK_MS)
      ticks += 1
      assertTrue(ticks < 100, "never back to paired: ${state()}")
    }
    // A new code is scanned while paired: the old pairing ends at its Release, and its proof with it.
    platform.answer = served
    proofAnswer = { stored }
    val before = posts().size
    pair(wire = PairWire.valid() + ("slot" to 2.0))
    assertTrue(lines().any { it.getString("kind") == "sponsor-proof" && it.optString("reason") == "unpaired" }, "dropped at the re-pair")
    scheduler.advanceBy(60_000)
    assertEquals(before, posts().size, "nothing of the old pairing is posted under the new one")
  }

  /** Ruling 2: an answer from an earlier pairing never reaches the current queue, a new proof in flight included. */
  @Test
  fun `an answer from an earlier pairing never settles the new pairing's proof in flight`() {
    onAir()
    platform.unanswered = { it.url == proofUrl }
    card(moment)
    stopToIdle()
    pair(wire = PairWire.valid() + ("slot" to 2.0)) // a stopped code's slot is done: the next pairing is another slot's
    ready() // a new pairing hears its own pose
    scheduler.advanceBy(Engine.TICK_MS)
    core.send(mapOf("kind" to "start"))
    scheduler.advanceBy(1_500)
    assertEquals("publishing", state())
    signal(PageSignal.Ready)
    card(moment2)
    assertEquals(listOf(moment, moment2), bodies().map { it.getString("momentId") })
    answerOwed(0, stored) // the first pairing's answer, late
    scheduler.advanceBy(Engine.TICK_MS)
    assertFalse("sent" in results(), "the old answer settles nothing: ${results()}")
    scheduler.advanceBy(Engine.TICK_MS * 4)
    assertEquals(2, posts().size, "the new proof is still in flight: no second post")
    answerOwed(1, stored)
    assertEquals(1, results().count { it == "sent" })
  }

  /** Ruling 1: a ticket is never asked for twice in the process, across a pairing's end and a rebuilt core. */
  @Test
  fun `tickets are never reused, across a re-pair and a rebuilt core`() {
    onAir()
    reader.mode = FakeScoreLayer.Mode.HELD
    card(moment)
    stopToIdle()
    pair(wire = PairWire.valid() + ("slot" to 2.0))
    ready()
    scheduler.advanceBy(Engine.TICK_MS)
    core.send(mapOf("kind" to "start"))
    scheduler.advanceBy(1_500)
    assertEquals("publishing", state())
    signal(PageSignal.Ready)
    card(moment2)
    val other = RecordingPlatform()
    val rebuilt = build(other)
    other.scoreLayer.mode = FakeScoreLayer.Mode.HELD
    platform.answer.let { answer -> other.answer = answer }
    rebuilt.start()
    rebuilt.report(Input.Network(true))
    pair(rebuilt, PairWire.valid() + ("slot" to 3.0))
    ready(rebuilt)
    scheduler.advanceBy(Engine.TICK_MS)
    rebuilt.send(mapOf("kind" to "start"))
    scheduler.advanceBy(1_500)
    assertEquals("publishing", state(rebuilt))
    rebuilt.overlaySignal(other.orders.filterIsInstance<PageOrder.Load>().last().epoch, PageSignal.Ready)
    rebuilt.overlaySignal(other.orders.filterIsInstance<PageOrder.Load>().last().epoch, PageSignal.CardOn(moment))
    scheduler.advanceBy(0)
    val all = reader.asked + other.scoreLayer.asked
    assertEquals(3, all.size)
    assertEquals(all.sorted(), all, "each ticket past every one before it, in the order asked: $all")
    assertEquals(all.size, all.toSet().size, "every ticket once: $all")
  }

  @Test
  fun `the snapshot has no proof field`() {
    onAir()
    card()
    assertTrue(platform.snapshots.isNotEmpty())
    for (snapshot in platform.snapshots + core.current()) {
      val keys = keysOf(snapshot)
      for (word in listOf("proof", "sponsor", "moment")) assertTrue(keys.none { word in it.lowercase() }, "$word in ${keys.filter { word in it.lowercase() }}")
    }
  }

  private fun keysOf(value: Any?): List<String> =
    when (value) {
      is Map<*, *> -> value.flatMap { (key, inner) -> listOf(key.toString()) + keysOf(inner) }
      is List<*> -> value.flatMap(::keysOf)
      else -> emptyList()
    }

  @Test
  fun `no record line holds the tok, the URL, the moment id or the image bytes`() {
    onAir()
    card(moment)
    reader.mode = FakeScoreLayer.Mode.NONE
    card(moment2)
    proofAnswer = { HttpOutcome.Answered(422, """{"error":"invalid"}""") }
    card(moment)
    scheduler.advanceBy(Engine.TICK_MS * 4)
    assertTrue("refused" in results() && "sent" in results(), "the run wrote proof lines: ${results()}")
    val image = Base64.getEncoder().encodeToString(FakeScoreLayer.JPEG)
    for (line in platform.lines) {
      for (secret in listOf(Configs.TOKEN, proofUrl, "sponsor-proofs", moment, moment2, image)) {
        assertFalse(secret in line, "a record line holds a proof's secret: $line")
      }
    }
    // The sid is the broadcast's, on its own lines; a proof's line names none.
    for (line in lines().filter { it.getString("kind") == "sponsor-proof" }) {
      assertEquals(setOf("at", "kind", "result"), line.keySet() - setOf("status", "reason", "ms", "level"), "$line")
    }
  }

  @Test
  fun `nothing of a proof is written to the private store`() {
    onAir()
    platform.unanswered = { it.url == proofUrl }
    card()
    assertEquals(1, posts().size)
    // The check reads what the pairing really wrote: an empty store would pass it with nothing checked.
    assertTrue(store.files.isNotEmpty(), "the pairing wrote nothing to the private store: nothing was checked")
    val image = Base64.getEncoder().encodeToString(FakeScoreLayer.JPEG)
    for ((name, text) in store.files) {
      for (word in listOf(moment, image, "sponsor", "proof")) {
        assertFalse(word in name || word in text, "$name holds $word")
      }
    }
  }

  @Test
  fun `a throw inside the driver writes a line and the pairing stays`() {
    onAir()
    reader.throwOnRead = IllegalStateException("made-up reader failure")
    signal(PageSignal.CardOn(moment))
    scheduler.advanceBy(Engine.TICK_MS)
    val errors = lines().filter { it.getString("kind") == "engine-error" }.map { it.getString("message") }
    assertTrue(errors.any { it.startsWith("proof ") && "IllegalStateException" in it }, "$errors")
    assertTrue(errors.none { "made-up reader failure" in it }, "the class name alone")
    assertEquals("publishing", state())
    assertNotNull(core.current()["pairing"])
  }
}
