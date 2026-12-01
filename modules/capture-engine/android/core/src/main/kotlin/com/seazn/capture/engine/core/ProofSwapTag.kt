package com.seazn.capture.engine.core

/**
 * Sponsor airtime: which image is which capture's. The proof reader stamps each swap on its surface with a tag of its
 * own (`eglPresentationTimeANDROID`, which reaches the image's timestamp), counting up from 1 for the reader's life, so
 * a tag is never 0 or Android's auto timestamp (`Long.MIN_VALUE`). An image is answered only under the capture in
 * flight whose tag it carries; any other is closed unanswered, and that capture waits for its own image or times out.
 * Any doubt is no picture, never a wrong one.
 */
internal object ProofSwapTag {
  /** The tag of the swap after the one tagged [last] (0 before the first). */
  fun next(last: Long): Long = last + 1

  /** Whether an image stamped [imageTimestamp] is the swap of the capture in flight, tagged [pendingTag] (null: none). */
  fun isOwn(imageTimestamp: Long, pendingTag: Long?): Boolean = pendingTag != null && pendingTag >= 1 && imageTimestamp == pendingTag
}
