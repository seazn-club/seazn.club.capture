package com.seazn.capture.engine.core

import java.io.File

/** A file of the web's contracts, vendored under the repo's `contracts/` (plan D spec §3.1), by its path there. */
object Vendored {
  fun text(path: String): String = File(root(), path).readText(Charsets.UTF_8)

  /** The file's bytes as vendored, for a drift pin's sha256. */
  fun bytes(path: String): ByteArray = File(root(), path).readBytes()

  /** The names of the `.json` files in one vendored folder, sorted. */
  fun files(dir: String): List<String> = File(root(), dir).listFiles()!!.map { it.name }.filter { it.endsWith(".json") }.sorted()

  private fun root(): String = System.getProperty("capture.contracts") ?: error("capture.contracts is not set: run through Gradle")
}
