package com.seazn.capture.engine.core

/**
 * The sponsor proof route's answer (capture-sponsor-proof.v1, spec §7.2), as `Bodies.sponsorProof` reads it: what the
 * upload does with one proof. Done ([Stored], [Resent]), dropped for good ([Refused]) or tried again ([Retry]). It
 * carries no proof and no body, so nothing here can print an image or the tok.
 */
sealed interface ProofAnswer {
  /** 201 `{"result":"stored"}`: this proof was stored. */
  data object Stored : ProofAnswer

  /** 200 `{"result":"resent"}`: a proof for this (sid, momentId) was already stored and stands. Done all the same. */
  data object Resent : ProofAnswer

  /** Every 4xx but 429, whatever its word, or none: final, the proof is dropped and never retried. */
  data class Refused(val status: Int) : ProofAnswer

  /**
   * Worth another try: a 429 (with its `Retry-After` in whole seconds, when it sent one), a 5xx, a 2xx that is not this
   * route's answer (a captive portal's page, another `result`), any other status, or no answer at all ([status] null).
   * [retryAfterS] is a 429's alone; every other retry waits the backoff.
   */
  data class Retry(val status: Int?, val retryAfterS: Int?) : ProofAnswer
}
