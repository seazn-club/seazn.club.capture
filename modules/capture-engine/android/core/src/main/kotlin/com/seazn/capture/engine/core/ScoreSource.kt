package com.seazn.capture.engine.core

/**
 * Who draws the score into the video: the server's `scoreSource` (capture-descriptor.v1 and capture-beat.v1, Stage A).
 * `phone` means the phone hosts the web score page and draws it into its own output; `server` means the compositor
 * does and the phone draws nothing. The core holds the server's word as read; any other word is no source.
 */
enum class ScoreSource(override val wire: String) : Wire {
  SERVER("server"),
  PHONE("phone");

  companion object {
    /** The server's word; null for any other, an absent or null one included. */
    fun of(wire: String?): ScoreSource? = entries.firstOrNull { it.wire == wire }
  }
}

/**
 * A score page the server named: who draws it ([source]) and the page's [url]. Present only when the answer carried both
 * fields; whether the URL may be loaded is the overlay policy's to judge, so an empty or foreign URL is still read.
 * The URL is a credential from Stage A on: [toString] never prints it, so it cannot reach a log, an error or a record
 * through string interpolation.
 */
data class ScoreOverlay(val source: ScoreSource, val url: String) {
  override fun toString(): String = "ScoreOverlay(source=$source, url=***)"
}
