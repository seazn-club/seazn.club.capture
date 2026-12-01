package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * Sponsor airtime (whole-branch review, fix wave item 1): the proof reader answers an image only under the capture whose
 * swap made it. Each swap is stamped with its own tag; an image stamped otherwise, or one with no capture in flight, is
 * closed unanswered, so one card's picture can never be posted as another card's.
 */
class ProofSwapTagTest {
  @Test
  fun `an image stamped with the capture in flight's tag is its picture`() {
    assertTrue(ProofSwapTag.isOwn(imageTimestamp = 2, pendingTag = 2))
  }

  @Test
  fun `an earlier capture's image is not the capture in flight's picture`() {
    // Capture 1's image runs late, after capture 2 claimed the slot and before capture 2's swap queued its own image.
    assertFalse(ProofSwapTag.isOwn(imageTimestamp = 1, pendingTag = 2))
  }

  @Test
  fun `an image with no capture in flight is nobody's picture`() {
    assertFalse(ProofSwapTag.isOwn(imageTimestamp = 1, pendingTag = null))
  }

  @Test
  fun `an image the tag never reached is nobody's picture`() {
    // Android stamps an untagged buffer with the monotonic clock in nanoseconds, never a small swap number.
    assertFalse(ProofSwapTag.isOwn(imageTimestamp = 86_400_000_000_000, pendingTag = 3))
  }

  @Test
  fun `a tag that is not a swap's, zero or below, matches nothing`() {
    assertFalse(ProofSwapTag.isOwn(imageTimestamp = 0, pendingTag = 0))
    assertFalse(ProofSwapTag.isOwn(imageTimestamp = Long.MIN_VALUE, pendingTag = Long.MIN_VALUE))
  }

  @Test
  fun `swap tags count up from 1`() {
    assertTrue(ProofSwapTag.next(0) == 1L)
    assertTrue(ProofSwapTag.next(1) == 2L)
  }
}
