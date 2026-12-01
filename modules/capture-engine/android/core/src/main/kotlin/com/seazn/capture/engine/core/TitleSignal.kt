package com.seazn.capture.engine.core

/**
 * Stage A, Task 6: the score page's one channel to the app, its `document.title` (the plan's Global Constraints, the
 * health channel): `seazn-overlay:ready`, `seazn-overlay:alive:<n>` (n a count in digits), `seazn-overlay:stale` and
 * `seazn-overlay:fresh`, exactly. Anything else, a title past [MAX_LENGTH] included, is no signal (null). Pure.
 */
object TitleSignal {
  /** Longer than any word of the channel's: a long title is the page's own, never a signal. */
  const val MAX_LENGTH = 64

  private const val PREFIX = "seazn-overlay:"
  private const val ALIVE = "alive:"

  fun parse(title: String?): PageSignal? {
    if (title == null || title.length > MAX_LENGTH || !title.startsWith(PREFIX)) return null
    return when (val word = title.substring(PREFIX.length)) {
      "ready" -> PageSignal.Ready
      "stale" -> PageSignal.Stale
      "fresh" -> PageSignal.Fresh
      else -> alive(word)
    }
  }

  private fun alive(word: String): PageSignal? {
    if (!word.startsWith(ALIVE)) return null
    val count = word.substring(ALIVE.length)
    if (!count.all { it in '0'..'9' }) return null
    return count.toIntOrNull()?.let { PageSignal.Alive(it) }
  }
}
