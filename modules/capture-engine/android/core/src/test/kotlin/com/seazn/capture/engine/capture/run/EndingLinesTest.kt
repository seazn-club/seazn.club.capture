package com.seazn.capture.engine.capture.run

import com.seazn.capture.engine.core.RecordEntry
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * N76 review N1: the mic's flush lines are written from inside StreamPack's stop, ours or its own. Within a stop of
 * ours they carry the sid that stop took as it began; after it, a stop StreamPack makes on its own (its endpoint closed)
 * names the broadcast held then, never the last Stop's.
 */
class EndingLinesTest {
  private val told = Told()
  private val lines = EndingLines(told.calls())
  private val gap = RecordEntry("audio-gap", listOf("count" to 1))

  @Test
  fun `within a stop the line is that stop's, though another broadcast arms during it`() =
    runTest {
      told.sid = "sid-a"
      val end = told.calls().endWriter()
      lines.within(end) {
        told.sid = "sid-b"
        lines.write(gap)
      }
      assertEquals(listOf<String?>("sid-a"), told.endSids)
    }

  @Test
  fun `StreamPack's own stop after ours names the broadcast held as it writes, not the last Stop's`() =
    runTest {
      told.sid = "sid-a"
      lines.within(told.calls().endWriter()) { lines.write(gap) }
      told.sid = "sid-b" // broadcast B goes live; its link drops and StreamPack stops on its own
      lines.write(gap)
      assertEquals(listOf<String?>("sid-a", "sid-b"), told.endSids)
    }

  @Test
  fun `a stop that throws leaves no writer behind`() =
    runTest {
      told.sid = "sid-a"
      runCatching { lines.within(told.calls().endWriter()) { error("the streamer's stop threw") } }
      told.sid = "sid-b"
      lines.write(gap)
      assertEquals(listOf<String?>("sid-b"), told.endSids)
    }

  @Test
  fun `before any stop and with no broadcast yet it is a plain line`() {
    lines.write(gap)
    assertEquals(listOf<String?>(null), told.endSids)
    assertEquals(listOf(gap), told.endLines)
  }
}
