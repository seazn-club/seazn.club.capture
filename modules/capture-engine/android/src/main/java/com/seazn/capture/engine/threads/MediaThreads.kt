package com.seazn.capture.engine.threads

import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.ThreadFactory
import java.util.concurrent.atomic.AtomicInteger

/**
 * Stall fix A (the on-air stall diagnosis §4 A): threads for the media path's own work, at a priority the system keeps
 * scheduling across a lock, a wake or a focus change. Each thread sets its Android priority on itself as its first act
 * ([setPriority]: `android.os.Process::setThreadPriority` in the glue, which acts on the calling thread), as StreamPack
 * 3.2.1's `ThreadUtils.newFixedThreadPool` does for its own video and audio threads. A refused priority still runs the
 * task: the media path never stops for it. Pure JVM, so the core's tests run it.
 */
object MediaThreads {
  /** A fixed pool of [threads], named [name] and a number, each at [priority] before its first task. */
  fun pool(
    threads: Int,
    name: String,
    priority: Int,
    setPriority: (Int) -> Unit,
    handler: Thread.UncaughtExceptionHandler? = null,
  ): ExecutorService = Executors.newFixedThreadPool(threads, factory(name, priority, setPriority, handler))

  fun factory(name: String, priority: Int, setPriority: (Int) -> Unit, handler: Thread.UncaughtExceptionHandler? = null): ThreadFactory {
    val count = AtomicInteger(0)
    return ThreadFactory { task ->
      Thread({ prioritised(priority, setPriority, task) }, name + count.getAndIncrement()).apply {
        if (handler != null) uncaughtExceptionHandler = handler
      }
    }
  }

  private fun prioritised(priority: Int, setPriority: (Int) -> Unit, task: Runnable) {
    try {
      setPriority(priority)
    } catch (_: Exception) {
      // Refused: the thread runs at the priority it has.
    }
    task.run()
  }
}
