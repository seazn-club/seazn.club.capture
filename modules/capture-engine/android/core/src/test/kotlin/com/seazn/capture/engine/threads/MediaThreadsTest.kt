package com.seazn.capture.engine.threads

import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertSame
import kotlin.test.assertTrue

/**
 * Stall fix A (the on-air stall diagnosis §4 A): the SRT sink's and RTMP's threads run at Android's video priority, set
 * by each thread itself before its first task, as StreamPack 3.2.1's `ThreadUtils.newFixedThreadPool` sets its own.
 * Android's `Process.setThreadPriority` acts on the calling thread, so the setter must run on the pool's thread.
 */
class MediaThreadsTest {
  /** android.os.Process.THREAD_PRIORITY_VIDEO, written out: the glue passes the real constant. */
  private val video = -10

  private class Seen {
    val calls: MutableList<Pair<String, Int>> = Collections.synchronizedList(mutableListOf())
    val setter: (Int) -> Unit = { priority -> calls += Thread.currentThread().name to priority }
  }

  @Test
  fun `each thread sets its priority on itself before its task runs`() {
    val seen = Seen()
    val pool = MediaThreads.pool(2, "srt-io-", video, seen.setter)
    val ran = Collections.synchronizedList(mutableListOf<Pair<String, Int>>())
    val done = CountDownLatch(1)
    pool.execute {
      ran += Thread.currentThread().name to seen.calls.size
      done.countDown()
    }
    assertTrue(done.await(5, TimeUnit.SECONDS))
    pool.shutdown()
    val (thread, callsBefore) = ran.single()
    assertEquals(listOf(thread to video), seen.calls.toList(), "set once, with the priority asked for, on the task's own thread")
    assertEquals(1, callsBefore, "set before the task")
  }

  @Test
  fun `a second task on the same thread does not set it again, and threads are named in order`() {
    val seen = Seen()
    val pool = MediaThreads.pool(1, "srt-io-", video, seen.setter)
    val done = CountDownLatch(2)
    repeat(2) { pool.execute { done.countDown() } }
    assertTrue(done.await(5, TimeUnit.SECONDS))
    pool.shutdown()
    assertEquals(listOf("srt-io-0" to video), seen.calls.toList())
  }

  @Test
  fun `a refused priority still runs the task - the media path never stops for it`() {
    val pool = MediaThreads.pool(1, "rtmp-io-", video, { throw SecurityException("refused") })
    val done = CountDownLatch(1)
    pool.execute { done.countDown() }
    assertTrue(done.await(5, TimeUnit.SECONDS), "the task ran")
    pool.shutdown()
  }

  @Test
  fun `the handler given is each thread's, as RTMP's TLS guard needs`() {
    val handler = Thread.UncaughtExceptionHandler { _, _ -> }
    val thread = MediaThreads.factory("rtmp-io-", video, {}, handler).newThread {}
    assertSame(handler, thread.uncaughtExceptionHandler)
    assertEquals("rtmp-io-0", thread.name)
  }
}
