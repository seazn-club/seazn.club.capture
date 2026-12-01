package com.seazn.capture.engine.core

/**
 * The score page's one channel to the app, its `document.title`: the vendored contract `capture-overlay-title.v1`
 * (sponsor airtime spec §6.3, §7.3), held word for word by `TitleContractTest`. Stage A's four health words,
 * `seazn-overlay:ready`, `alive:<n>`, `stale` and `fresh`, and the two card words, `card-on:<momentId>` and
 * `card-off:<momentId>`. Anything else, a title past [MAX_LENGTH] included, is no signal (null). Pure.
 *
 * The parser assumes no order among the words (the contract states none it can rely on): each title is read alone.
 */
object TitleSignal {
  /** The contract's cap, every branch's `maxLength`: a longer title is the page's own, never a signal. */
  const val MAX_LENGTH = 128

  /** The contract's `$defs.momentId`: a card word's id, read whole and never looked inside. */
  val MOMENT_ID = Regex("[A-Za-z0-9:._-]{1,80}")

  /** `alive:`'s count: any run of digits with no leading zero, whatever its length. Its value is never read. */
  private val COUNT = Regex("[1-9][0-9]*")

  private const val PREFIX = "seazn-overlay:"

  /** The words that are the whole title after the prefix. */
  private val BARE: Map<String, PageSignal> = mapOf("ready" to PageSignal.Ready, "stale" to PageSignal.Stale, "fresh" to PageSignal.Fresh)

  /** The words followed by `:` and a value, each with its value's reader. */
  private val TAGGED: Map<String, (String) -> PageSignal?> =
    mapOf(
      "alive" to { count -> PageSignal.Alive.takeIf { COUNT.matches(count) } },
      "card-on" to { id -> if (MOMENT_ID.matches(id)) PageSignal.CardOn(id) else null },
      "card-off" to { id -> if (MOMENT_ID.matches(id)) PageSignal.CardOff(id) else null },
    )

  /** The parser's vocabulary, by construction the words it reads: the contract's branch titles, exactly. */
  val WORDS: Set<String> = BARE.keys + TAGGED.keys

  fun parse(title: String?): PageSignal? {
    if (title == null || title.length > MAX_LENGTH || !title.startsWith(PREFIX)) return null
    val word = title.substring(PREFIX.length)
    BARE[word]?.let { return it }
    val colon = word.indexOf(':')
    if (colon < 0) return null
    return TAGGED[word.substring(0, colon)]?.invoke(word.substring(colon + 1))
  }
}
