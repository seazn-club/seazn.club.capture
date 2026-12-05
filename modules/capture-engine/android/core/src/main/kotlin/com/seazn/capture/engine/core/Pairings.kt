package com.seazn.capture.engine.core

private fun line(kind: String, vararg fields: Pair<String, Any?>): Command = Command.Record(RecordEntry(kind, fields.toList()))

/** Pairing, the settings, readiness and the start gate (amendment, _The engine port_ and A11). */
internal object Pairings {
  fun pair(phase: Phase, input: Input.Pair, now: Now): Step {
    // The request is read only once the pair can act: one the machine ignores never runs (B7 E1).
    if (phase.holdsBroadcast || phase is Phase.Ended) return SessionMachine.ignored(phase, "pair")
    val name = input.request.name
    if ((phase is Phase.Pairing || phase is Phase.Paired) && phase.pairing?.name == name) return SessionMachine.ignored(phase, "pair")
    val problems = input.request.problems() + input.phone.problems()
    if (problems.isNotEmpty()) {
      val refused = line("pair-refused", "problems" to problems.joinToString("; "))
      val release = if (phase.holdsService) listOf(Command.Release) else emptyList()
      // The end writes `ended` as every end does (Batch 13, I1).
      val ended = SessionMachine.endedLine(phase, EndReason.FATAL_ERROR)
      return Step(phase.ended(EndReason.FATAL_ERROR, now), listOf(refused, ended, Command.End(EndReason.FATAL_ERROR)) + release)
    }
    // Leaving a pairing: Release only from Paired, where the Hold went; Pairing has not held the service yet.
    val left =
      when (phase) {
        is Phase.Paired -> listOf(Command.Release, line("unpaired", "reason" to "re-pair"))
        is Phase.Pairing -> listOf(line("unpaired", "reason" to "re-pair"))
        else -> emptyList()
      }
    val ids = phase.ids
    val stopped = input.stopped?.takeIf { it.isFor(name) && it.current(now.wallMs) }
    val pairing =
      PairingState(
        request = input.request,
        phone = input.phone,
        claim = input.request.claim,
        // The zone the scan's GET gave: the engine holds it from here (D4: a beat carries none). So is the court
        // (court stream §6.1): a cold-start re-pair is a court pairing before any GET.
        waiting =
          WaitingFields.UNKNOWN.copy(
            venueTimezone = input.request.venueTimezone,
            stageLabel = input.request.stageLabel,
            stageFor = input.request.stageMatch,
            courtName = input.request.court,
          ),
        automatic = input.request.automatic,
        language = input.request.language,
        tuning = Tuning(matchSound = input.request.matchSound, constantBitrate = input.request.constantBitrate),
        heartbeat = HeartbeatState(nextId = ids.beat),
        stopped = stopped,
        refused = setOfNotNull(stopped?.sid),
        starts = StartAsks(nextId = ids.start),
      )
    val asked = line("pair", "claim" to input.request.claim, "slot" to name.slot, "tokenTag" to name.tokenTag, "stopped" to (stopped != null))
    // Spec 2026-11-24-capture-tuning §3: the capture holds the pairing's choices before it opens for it.
    val tune = Command.Tune(pairing.tuning)
    return Step(Phase.Pairing(pairing, ids, phase.networkValidated, phase.micSilenced, phase.defaultNetwork), left + asked + tune + Command.AskPermissions)
  }

  fun permissions(phase: Phase, granted: Boolean, now: Now): Step {
    if (phase !is Phase.Pairing) return Step(phase, listOf(line("permissions-late", "granted" to granted)))
    if (!granted) {
      val idle = Phase.Idle(phase.ids, phase.networkValidated, phase.micSilenced, Unpaired(UnpairReason.PERMISSIONS, phase.pairing.name), phase.defaultNetwork)
      return Step(idle, listOf(line("unpaired", "reason" to UnpairReason.PERMISSIONS)))
    }
    val paired = Phase.Paired(phase.pairing.copy(heartbeat = phase.pairing.heartbeat.soon(now.monoMs)), phase.ids, phase.networkValidated, phase.micSilenced, phase.defaultNetwork)
    // The claim goes at once (A9): the first beat is due now.
    return Heartbeats.tick(Step(paired, listOf(Command.Hold, line("paired"))), now)
  }

  /**
   * Home's Forget and the court's Leave (⋯). P3 review m4: the operator's own start in flight is guarded as Forget's
   * is (Batch 4 review M1): a start the server accepts after an unpair is a broadcast with no phone, so the unpair is
   * ignored and recorded, and JS reads `held` once the start arms, or gives up and keeps the code. A start pending a
   * beat (N48) is guarded the same way: with no answer, the server may already have started it.
   */
  fun unpair(phase: Phase): Step =
    when {
      phase is Phase.Paired && phase.pairing.starts.awaited -> SessionMachine.ignored(phase, "unpair")
      phase is Phase.Paired -> Step(Phase.Idle(phase.ids, phase.networkValidated, phase.micSilenced, defaultNetwork = phase.defaultNetwork), listOf(Command.Release, line("unpaired", "reason" to "operator")))
      phase is Phase.Pairing -> Step(Phase.Idle(phase.ids, phase.networkValidated, phase.micSilenced, defaultNetwork = phase.defaultNetwork), listOf(line("unpaired", "reason" to "operator")))
      else -> SessionMachine.ignored(phase, "unpair")
    }

  /**
   * R6, R7 of the D3 findings design: the notification's Forget, with no confirmation. Only Paired (scanned,
   * waiting) holds the notification's action; any other phase ignores a late tap, recorded. It leaves as an unasked
   * unpair does, with its reason, so JS forgets the saved code from the snapshot, and the marker is written for a
   * process death before JS hears it.
   *
   * Batch 4 review M1, the controller's ruling (2026-10-12): the operator's own start in flight is not waiting either.
   * The shade and the screen can be touched at once, and a start the server accepts after an unpair is a broadcast
   * with no phone, so that tap is ignored too. `unpair` has the same guard (P3 review m4), and both hold while a start
   * with no answer is pending a beat (N48): the server may already have started it.
   *
   * O12 (owner, 2026-11-15) kept a court's notification free of the action, and Exit, which asks first, is the way off
   * a court from the screen. The owner's ruling of 2026-12-01 ("show leave in notification bar if court stream is
   * connected but not live") puts Leave on a court's notification while it waits, and it supersedes O12 for the
   * notification only: a court pairing in Paired with no start awaited leaves as a stream code's Forget does, with
   * the reason `forgotten` (JS forgets the saved court code from it, and Home shows no panel, as for any Forget) and
   * the marker. A tap ignored on a court (a start in flight or awaited) still names the court in its line.
   */
  fun forget(phase: Phase): Step {
    val paired = phase as? Phase.Paired
    if (paired == null || paired.pairing.starts.awaited) {
      // The court is named first (P2 review m1): a court tap while a start is in flight is still a court tap.
      if (paired != null && paired.pairing.isCourt) return Step(phase, listOf(line("intent-ignored", "intent" to "forget", "phase" to phase.name, "court" to true)))
      return SessionMachine.ignored(phase, "forget")
    }
    val pairing = paired.pairing
    val idle = Phase.Idle(paired.ids, paired.networkValidated, paired.micSilenced, Unpaired(UnpairReason.FORGOTTEN, pairing.name), paired.defaultNetwork)
    // The one definition, as every unpair line reads it; never true here, as Paired holds no broadcast.
    val wasLive = "wasLive" to (paired.firstLiveEpochMs != null)
    val commands = listOf(Command.Release, Command.WriteForgotten(pairing.name), line("unpaired", "reason" to UnpairReason.FORGOTTEN, wasLive))
    return Step(idle, commands, leftLog = pairing.beatLog)
  }

  /** The engine leaves the pairing without the operator asking: the code is forgotten by JS (A9, the 401 rule). */
  fun unpaired(phase: Phase, reason: UnpairReason, now: Now): Step {
    val pairing = phase.pairing ?: return Step(phase)
    val commands = mutableListOf<Command>()
    if (phase is Phase.Connecting || phase is Phase.OnAir) commands += Command.StopBroadcast
    commands += Command.Release
    if (reason == UnpairReason.CODE_ENDED && pairing.stopped != null) commands += Command.DeleteStopped(pairing.name.code, pairing.name.slot)
    commands += line("unpaired", "reason" to reason, "wasLive" to (phase.firstLiveEpochMs != null))
    // Plan D §3.4: Idle holds no pairing, so the log goes out with the step, the answer that unpaired the phone in it.
    return Step(Phase.Idle(phase.ids, phase.networkValidated, phase.micSilenced, Unpaired(reason, pairing.name), phase.defaultNetwork), commands, leftLog = pairing.beatLog)
  }

  fun automatic(phase: Phase, on: Boolean): Step {
    val pairing = phase.pairing?.takeIf { phase !is Phase.Ended } ?: return SessionMachine.ignored(phase, "set-automatic")
    return Step(phase.withPairing(pairing.copy(automatic = on)), listOf(line("automatic", "on" to on)))
  }

  /**
   * Spec 2026-11-24-capture-tuning §2: match sound changes in any paired phase, on air included (owner, 2026-11-24),
   * and the capture applies it to the held microphone at once. The same choice again is nothing.
   */
  fun matchSound(phase: Phase, on: Boolean): Step {
    val pairing = phase.pairing?.takeIf { phase !is Phase.Ended } ?: return SessionMachine.ignored(phase, "set-match-sound")
    if (pairing.tuning.matchSound == on) return Step(phase)
    return tuned(phase, pairing, pairing.tuning.copy(matchSound = on), line("match-sound", "on" to on))
  }

  /**
   * Spec §2, AGENTS §6: constant bitrate would change the encoder under a broadcast, so it is ignored while one is held,
   * from Arming on; Settings says "After the broadcast". The same choice again is nothing.
   */
  fun constantBitrate(phase: Phase, on: Boolean): Step {
    val pairing = phase.pairing?.takeIf { phase !is Phase.Ended && !phase.holdsBroadcast } ?: return SessionMachine.ignored(phase, "set-constant-bitrate")
    if (pairing.tuning.constantBitrate == on) return Step(phase)
    return tuned(phase, pairing, pairing.tuning.copy(constantBitrate = on), line("constant-bitrate", "on" to on))
  }

  private fun tuned(phase: Phase, pairing: PairingState, tuning: Tuning, said: Command): Step =
    Step(phase.withPairing(pairing.copy(tuning = tuning)), listOf(said, Command.Tune(tuning)))

  fun language(phase: Phase, language: String): Step {
    val pairing = phase.pairing?.takeIf { phase !is Phase.Ended } ?: return SessionMachine.ignored(phase, "set-language")
    return Step(phase.withPairing(pairing.copy(language = language)))
  }

  /** A fact, not an intent: kept in any paired phase, dropped otherwise (the bridge replays it at pair). */
  fun readiness(phase: Phase, readiness: Readiness): Step {
    val pairing = phase.pairing?.takeIf { phase !is Phase.Ended } ?: return Step(phase)
    return Step(phase.withPairing(pairing.copy(readiness = readiness)))
  }

  /**
   * A11: Armed connects on its own once native judges the phone ready, held or remote, one gate. The
   * side held becomes the broadcast's encoded rotation, read once, here. Run after every input.
   */
  fun gate(step: Step, now: Now): Step {
    val armed = step.phase as? Phase.Armed ?: return step
    val session = armed.session
    if (session.pairing.readiness.notReady(session.camera, session.networkValidated) != null) return step
    val side = session.pairing.readiness.side
    val connected = Transports.connect(session.copy(side = side), session.fallback.current, outage = null, now = now)
    return connected.copy(commands = step.commands + Command.Orient(side) + line("ready", "side" to side) + connected.commands)
  }
}

/** Arming: the code fetched for one broadcast's credentials (A5, _Who reads what_). */
internal object Starts {
  /**
   * Arming for [sid]: the line the operator saw is cleared, and the code is fetched at once. On a court pairing the round
   * line goes too (court stream spec 2026-11-14 §6.5): each sid is another match, and the beat that named it can still
   * carry the last match's label, so the held stage would be the old match's. The new sid's descriptor says its own.
   */
  fun arm(phase: Phase, pairing: PairingState, sid: String, cause: Cause, now: Now): Step {
    val ids = phase.ids
    val waiting = if (pairing.isCourt) pairing.waiting.copy(stageLabel = null, stageFor = null) else pairing.waiting
    // I1: whatever arms the broadcast retires the hold's POST start, so its answer, arriving after, is late. A start
    // pending a beat (N48) is confirmed here: whatever arms the broadcast ends it, and so it ends a drain retry's wait.
    val cleared = pairing.copy(waiting = waiting, refusal = null, startFailed = null, lastEnd = null, starts = pairing.starts.copy(inFlightId = null, pending = false, retryAtMs = null))
    val (asks, id) = DescriptorAsks(nextId = ids.descriptor).asked(now.monoMs)
    val arming = Phase.Arming(cleared, sid, cause, ids, phase.networkValidated, phase.micSilenced, asks, defaultNetwork = phase.defaultNetwork)
    return Step(arming, listOf(line("broadcast-start", "sid" to sid, "cause" to cause), fetchCode(pairing, id)))
  }

  /** An open session shape for the sid in hand: the broadcast's plan, then Armed. */
  fun opened(arming: Phase.Arming, answer: CodeAnswer.Open): Step {
    // Final review I-2b: unreadable waiting fields keep the pairing's, and are said once a pairing; the broadcast opens.
    val unreadable = WaitingUnread.line(arming.pairing, answer.waitingUnreadable, "descriptor")
    val landed = answer.waiting?.let { arming.pairing.copy(waiting = it.over(arming.pairing.waiting)) } ?: arming.pairing
    val pairing = if (unreadable != null) landed.copy(waitingUnreadableSaid = true) else landed
    val descriptor = answer.descriptor
    val config = descriptor.config(arming.sid, pairing)
    val ids = arming.ids
    val session =
      Session(
        pairing = pairing,
        sid = arming.sid,
        cause = arming.cause,
        broadcast = descriptor,
        config = config,
        fallback = FallbackPolicy(config.primary.transport, config.fallback?.transport),
        regulation = BitrateRegulator.sessionStarted(),
        delivery = DeliveryWatch(config.playbackUrl, nextRequestId = ids.playlist),
        camera = pairing.camera,
        nextAttemptId = ids.attempt,
        descriptor = arming.asks,
        networkValidated = arming.networkValidated,
        defaultNetwork = arming.defaultNetwork,
        micSilenced = arming.micSilenced,
      )
    val armed = line("armed", "sid" to arming.sid, "transport" to config.primary.transport, "srtOffered" to descriptor.srtOffered, *config.playbackTag().toTypedArray())
    return Step(Phase.Armed(session), listOfNotNull(unreadable, armed))
  }

  /** The tick in Arming: fetch again once the asks' spacing and any Retry-After allow, unless a claim is awaited. */
  fun tick(arming: Phase.Arming, now: Now): Step {
    if (arming.notCurrent || now.monoMs < arming.notBeforeMs || !arming.asks.mayAsk(now.monoMs)) return Step(arming)
    val (asks, id) = arming.asks.asked(now.monoMs)
    return Step(arming.copy(asks = asks), listOf(fetchCode(arming.pairing, id)))
  }

  /** The code's answer at Arming: every row of the amendment's _Start failures_, and the over verdicts. */
  fun answered(arming: Phase.Arming, input: Input.CodeAnswered, now: Now): Step {
    val asks = arming.asks.answered(input.requestId) ?: return Step(arming)
    val answered = arming.copy(asks = asks, retrying = false)
    val sid = arming.sid
    return when (val answer = input.answer) {
      is CodeAnswer.Open ->
        if (answer.sid != sid) Verdicts.over(answered, LastEnd.STOPPED, now)
        else if (answer.descriptor.config(sid, arming.pairing).problems().isNotEmpty()) failed(answered, StartFailure.CONFIG, now)
        else opened(answered, answer)
      is CodeAnswer.Over -> if (answer.sid == sid) Verdicts.over(answered, LastEnd.of(answer.endReason), now) else Step(answered)
      is CodeAnswer.Waiting -> Verdicts.over(answered, LastEnd.STOPPED, now)
      is CodeAnswer.NotCurrent -> if (answer.sid != sid) Verdicts.over(answered, LastEnd.STOPPED, now) else notCurrent(answered, now)
      is CodeAnswer.ForeignIngest -> failed(answered, StartFailure.CRED_HOST, now, line("cred-host-refused", "sid" to sid))
      is CodeAnswer.Unreadable -> failed(answered, StartFailure.CONFIG, now, line("code-unreadable", "problem" to answer.problem))
      is CodeAnswer.Status ->
        when (answer.status) {
          401 -> Pairings.unpaired(answered, UnpairReason.CODE_ENDED, now)
          404 -> failed(answered, StartFailure.NOT_FOUND, now)
          410 -> Verdicts.over(answered, LastEnd.of(answer.endReason), now)
          429 -> Step(answered.copy(notBeforeMs = now.monoMs + BeatCadence.retryAfterMs(answer.retryAfterS ?: 0), retrying = true), listOf(line("code", "status" to 429)))
          else -> Step(answered.copy(retrying = true), listOf(line("code", "status" to answer.status)))
        }
      is CodeAnswer.Unreachable -> Step(answered.copy(retrying = true), listOf(line("code", "answer" to "unreachable", "message" to answer.message)))
    }
  }

  /**
   * A start that failed for S: back to Paired, S refused for this pairing, the line until the next start.
   *
   * Item 4 ruling (2026-10-05, server facts at stg da3297a33): the server only records a beat's `startFailed`, so S
   * stayed warming and every Go live was answered 409 already_live with it. S is now stopped as a never-live Stop
   * is (owner decision 1): its record written, and one beat at once carrying `startFailed` and `stopped: S`, with sid
   * and cause null (capture-beat.v1 allows it: `stopped` only while sid is null, `cause` null while sid is null). The
   * server ends S as operator_stopped (T23) and keeps the pairing. The record's own path delivers it: carried until a
   * 2xx deletes it, never twice. The store holds one record a pairing: one undelivered from before is replaced, and
   * the server, which answered S since, ended it.
   */
  fun failed(arming: Phase.Arming, failure: StartFailure, now: Now, vararg extra: Command): Step {
    val stopped = StoppedRecord.of(arming.pairing.name, arming.sid, now.wallMs, null)
    val pairing =
      arming.pairing.copy(
        refused = arming.pairing.refused + arming.sid,
        startFailed = failure,
        refusal = Refusal.START_FAILED,
        stopped = stopped,
        heartbeat = arming.pairing.heartbeat.copy(lastSentAtMonoMs = null),
      )
    val noted = line("start-failed", "sid" to arming.sid, "failure" to failure)
    val step = Step(Phase.Paired(pairing, arming.ids, arming.networkValidated, arming.micSilenced, arming.defaultNetwork), extra.toList() + noted + Command.WriteStopped(stopped))
    return Heartbeats.tick(step, now)
  }

  /** G0-d: not the current phone yet. A `resume` claim at once, so it can never take the slot. */
  private fun notCurrent(arming: Phase.Arming, now: Now): Step {
    val pairing = arming.pairing.copy(claim = Claim.RESUME, heartbeat = arming.pairing.heartbeat.soon(now.monoMs))
    // At once, as the claim at a pairing goes: the beat is due now, so it goes in this step.
    return Heartbeats.tick(Step(arming.copy(pairing = pairing, notCurrent = true), listOf(line("not-current", "sid" to arming.sid))), now)
  }

  /** The claim was answered naming S: fetch the code again, spaced as the asks are. */
  fun claimed(arming: Phase.Arming, now: Now): Step {
    val cleared = arming.copy(notCurrent = false, notBeforeMs = 0)
    val (asks, id) = cleared.asks.asked(now.monoMs)
    return Step(cleared.copy(asks = asks), listOf(fetchCode(arming.pairing, id)))
  }

  /** The code's `GET` for [pairing], as ask [id] (G0-d): on arming, on the Arming tick, and on every reconnect. */
  fun fetchCode(pairing: PairingState, id: Int): Command.FetchCode =
    Command.FetchCode(id, pairing.request.codeUrl, pairing.token, pairing.phone.phoneId, pairing.name.slot, pairing.request.environment)
}

/** The answer table (amendment, _The answer table_), by phase, and the operator's start. */
internal object Verdicts {
  /** The server's word on a beat, after the pairing's own bookkeeping ([Heartbeats.answered]). */
  fun beat(phase: Phase, word: ServerWord, now: Now): Step {
    val pairing = phase.pairing ?: return Step(phase)
    if (word is ServerWord.Open && word.sid in pairing.refused) return Step(phase, listOf(line("open-ignored", "sid" to word.sid)))
    return when (phase) {
      is Phase.Paired -> paired(phase, pairing, word, now)
      is Phase.Arming, is Phase.Armed, is Phase.Connecting, is Phase.OnAir -> held(phase, pairing, word, now)
      else -> Step(phase)
    }
  }

  private fun paired(phase: Phase.Paired, pairing: PairingState, word: ServerWord, now: Now): Step =
    when (word) {
      is ServerWord.Open -> Starts.arm(phase, pairing, word.sid, word.cause ?: Cause.ORGANISER, now)
      ServerWord.Replaced -> Pairings.unpaired(phase, UnpairReason.REPLACED, now)
      ServerWord.Taken -> Pairings.unpaired(phase, UnpairReason.TAKEN, now)
      ServerWord.CodeEnded -> Pairings.unpaired(phase, UnpairReason.CODE_ENDED, now)
      ServerWord.AppOutdated -> Pairings.unpaired(phase, UnpairReason.APP_OUTDATED, now)
      ServerWord.CourtStreamed -> Pairings.unpaired(phase, UnpairReason.COURT_STREAMED, now)
      else -> Step(phase)
    }

  private fun held(phase: Phase, pairing: PairingState, word: ServerWord, now: Now): Step {
    val held = phase.heldSid!!
    return when {
      word == ServerWord.Replaced -> Pairings.unpaired(phase, UnpairReason.REPLACED, now)
      word == ServerWord.CodeEnded && phase is Phase.Arming -> Pairings.unpaired(phase, UnpairReason.CODE_ENDED, now)
      // A 426 answers a claim. From Armed on a broadcast is held, and a claim whose 2xx was lost still rides every beat
      // there (only a 2xx clears it, SessionMachine.answered): its 426 is counted, and the broadcast runs on.
      word == ServerWord.AppOutdated && phase is Phase.Arming -> Pairings.unpaired(phase, UnpairReason.APP_OUTDATED, now)
      // Likewise a 409 `court_streamed`: it answers a claim, so only Arming leaves on it.
      word == ServerWord.CourtStreamed && phase is Phase.Arming -> Pairings.unpaired(phase, UnpairReason.COURT_STREAMED, now)
      word == ServerWord.CodeEnded -> codeEndedPending(phase, pairing)
      word == ServerWord.NotFound && phase is Phase.Arming -> Starts.failed(phase, StartFailure.NOT_FOUND, now)
      word is ServerWord.Open && word.sid == held -> if (phase is Phase.Arming && phase.notCurrent) Starts.claimed(phase, now) else Step(phase)
      word is ServerWord.Open -> {
        val over = over(phase, LastEnd.STOPPED, now)
        val next = over.phase as? Phase.Paired ?: return over
        val armed = Starts.arm(next, next.pairing, word.sid, word.cause ?: Cause.ORGANISER, now)
        armed.copy(commands = over.commands + armed.commands)
      }
      word.ends(held) -> over(phase, LastEnd.of((word as? ServerWord.Over)?.endReason), now)
      else -> Step(phase)
    }
  }

  /** A 401 while S is held from Armed on: S runs on, and the pairing ends with it (the 401 deferral). */
  private fun codeEndedPending(phase: Phase, pairing: PairingState): Step =
    Step(phase.withPairing(pairing.copy(codeEndedPending = true)), listOf(line("code-ended-pending")))

  /**
   * The held broadcast is over without the operator: back to Paired with [lastEnd], or, after a 401
   * heard while it was held, to Idle with code-ended (the 401 deferral). The pairing keeps the session's camera as
   * [CameraState.afterSession] reads it (N39): a switch or reopen still waiting for a frame is our camera.
   */
  fun over(phase: Phase, lastEnd: LastEnd, now: Now): Step {
    val pairing = phase.pairing ?: return Step(phase)
    if (pairing.codeEndedPending) return Pairings.unpaired(phase, UnpairReason.CODE_ENDED, now)
    val publishing = phase is Phase.Connecting || phase is Phase.OnAir
    val ended = line("broadcast-ended", "sid" to phase.heldSid, "lastEnd" to lastEnd, "wasLive" to (phase.firstLiveEpochMs != null))
    val camera = phase.camera?.afterSession ?: CameraState.OWN
    val paired = Phase.Paired(pairing.copy(lastEnd = lastEnd, camera = camera), phase.ids, phase.networkValidated, phase.micSilenced, phase.defaultNetwork)
    return Step(paired, listOfNotNull(if (publishing) Command.StopBroadcast else null, ended))
  }

  /** The code's answer: at Arming it decides the start; on a reconnect only the over verdicts act. */
  fun code(phase: Phase, input: Input.CodeAnswered, now: Now): Step {
    val held = phase.heldSid ?: return Step(phase)
    return if (phase is Phase.Arming) Starts.answered(phase, input, now) else reconnectAnswer(phase, held, input, now)
  }

  /**
   * A reconnect's fetch (plan B: on every reconnect): the over verdicts end S; a 401 is the 401 deferral,
   * as on a beat (either source's 401 is `CodeEnded`); anything else is recorded.
   */
  private fun reconnectAnswer(phase: Phase, held: String, input: Input.CodeAnswered, now: Now): Step {
    val session = phase.session ?: return Step(phase)
    val asks = session.descriptor.answered(input.requestId) ?: return Step(phase)
    val answered = phase.withSession(session.copy(descriptor = asks))
    val word = ServerWord.ofCode(input.answer, held)
    // One rule for the server's word: Over(S), NoBroadcast and another sid (with or without cred, M8) end S.
    if (word.ends(held)) return over(answered, LastEnd.of((word as? ServerWord.Over)?.endReason), now)
    if (word == ServerWord.CodeEnded) return codeEndedPending(answered, answered.pairing!!)
    // Plan B's descriptor line kept why the server could not be reached; so does this one (carry 12 masks it).
    val message = (input.answer as? CodeAnswer.Unreachable)?.message
    return Step(answered, listOf(line("code", "answer" to input.answer::class.simpleName, "message" to message)))
  }

  /** The operator's hold: `POST start` from Paired when ready (A11); one in flight, or pending a beat (N48), at a time. */
  fun postStart(phase: Phase, now: Now): Step {
    if (phase !is Phase.Paired) return SessionMachine.ignored(phase, "start")
    val pairing = phase.pairing
    val notReady = pairing.readiness.notReady(pairing.camera, phase.networkValidated)
    if (notReady != null || pairing.starts.awaited) return SessionMachine.ignored(phase, "start")
    val id = pairing.starts.nextId
    // A hold during a drain wait is honoured, but it spends the drain's one retry (review of d9d1e2d1, the controller's
    // ruling, 2026-11-25): a Draining answer to it is the start failure, so a drain earns at most one retry by itself.
    val duringDrain = pairing.starts.retryAtMs != null
    val asks = StartAsks(id + 1, id, askedAtMs = now.monoMs, retried = duringDrain)
    val asked = pairing.copy(starts = asks, refusal = null, startFailed = null, lastEnd = null)
    val post = Command.PostStart(id, pairing.request.startUrl, pairing.token, Beats.startBody(pairing.phone.phoneId))
    return Step(phase.withPairing(asked), listOf(post, line("start-asked")))
  }

  /**
   * `POST start`'s answer. The one in flight decides in Paired. Any other is late: a broadcast armed
   * first and retired it (I1), so it never moves the engine and never shows a refusal; it is recorded.
   * One that reaches Idle, the pairing gone while it was in flight, is late too, and recorded, never dropped in silence
   * (Batch 4 review M1, the controller's ruling, 2026-10-12): a start the server accepted then has no phone.
   */
  fun started(phase: Phase, input: Input.StartAnswered, now: Now): Step {
    val pairing = phase.pairing ?: return Step(phase, listOf(line("start-answered", "answer" to input.answer::class.simpleName, "late" to true)))
    if (input.answer == StartAnswer.CodeEnded) return codeEnded(phase, input.requestId, now)
    // N48: a real answer after the bridge's backstop answered no-answer is late too, even one naming a sid while the
    // start is pending: the beats confirm a pending start (the owner's ruling), never a second answer to one request.
    if (pairing.starts.inFlightId != input.requestId) {
      return Step(phase, listOf(line("start-answered", "answer" to input.answer::class.simpleName, "late" to true)))
    }
    val answered = phase.withPairing(pairing.copy(starts = pairing.starts.copy(inFlightId = null)))
    // N47: a failure's detail is a plain word, a status or no-answer: and a class name, never a value (StartAnswer.Failed).
    val failure = (input.answer as? StartAnswer.Failed)?.let { listOf("error" to it.detail) }.orEmpty()
    val noted = line("start-answered", "answer" to input.answer::class.simpleName, *failure.toTypedArray())
    if (answered !is Phase.Paired) return Step(answered, listOf(noted))
    val p = answered.pairing
    val named = (input.answer as? StartAnswer.Started)?.sid ?: (input.answer as? StartAnswer.AlreadyLive)?.sid
    if (named != null && named in p.refused) return refusedSid(answered, input.answer, named, now)
    val step =
      when (val answer = input.answer) {
        is StartAnswer.Started -> Starts.arm(answered, p, answer.sid, Cause.OPERATOR, now)
        is StartAnswer.AlreadyLive -> Starts.arm(answered, p, answer.sid, Cause.startedBy(answer.startedBy), now)
        StartAnswer.Replaced -> Pairings.unpaired(answered, UnpairReason.REPLACED, now)
        is StartAnswer.Refused -> Step(answered.withPairing(p.copy(refusal = answer.refusal)), listOf(line("start-refused", "refusal" to answer.refusal, "message" to answer.message)))
        // N48: no answer is not a failure but pending, and the beats confirm it (unconfirmed): one at once, then at the
        // poll floor until it clears (BeatCadence.intervalMs). An answer that fails is one at once.
        is StartAnswer.Failed ->
          if (answer.noAnswer) {
            val pending = answered.withPairing(p.copy(starts = p.starts.copy(pending = true)))
            Heartbeats.atOnce(Step(pending, listOf(line("start-pending"))), now)
          } else Step(answered.withPairing(p.failedStart()))
        // Read before this `when`, whenever it lands (codeEnded).
        StartAnswer.CodeEnded -> Step(answered)
        is StartAnswer.Draining -> draining(answered, p, answer, now)
      }
    return step.copy(commands = listOf(noted) + step.commands)
  }

  /**
   * The owner's ruling (2026-11-25, "Retry once by itself"; spec 2026-11-25-start-drain-retry): the server's 503
   * `unavailable` while this phone's own session still ends. The first for a hold waits, saying so ([Refusal.DRAINING]),
   * and asks once more [StartAnswer.Draining.retryAfterS] and [StartAsks.RETRY_MARGIN_MS] later ([tick]). The hold is
   * free meanwhile, so a second hold is a fresh start that drops the wait, and Home's Forget or the notification's is
   * accepted. One on the retry is the start failure, as any failed answer is: never a loop.
   */
  private fun draining(answered: Phase.Paired, p: PairingState, answer: StartAnswer.Draining, now: Now): Step {
    if (p.starts.retried) return Step(answered.withPairing(p.failedStart()))
    val retryAt = now.monoMs + answer.retryAfterS * 1_000L + StartAsks.RETRY_MARGIN_MS
    val waiting = p.copy(starts = p.starts.copy(retryAtMs = retryAt), refusal = Refusal.DRAINING)
    return Step(answered.withPairing(waiting), listOf(line("start-draining", "retryAfterS" to answer.retryAfterS)))
  }

  /** The tick in Paired: the drain retry when one waits, otherwise a pending start's deadline. They never stand together. */
  fun tick(phase: Phase.Paired, now: Now): Step = if (phase.pairing.starts.retryAtMs != null) retry(phase, now) else unconfirmed(phase, now)

  /**
   * The drain retry falls due. A11 holds for it as for a hold: not ready then (the readiness or the network), it starts
   * nothing and is the start failure, "Couldn't start the stream — try again", with the chips saying what is missing; the
   * line it replaces promised a go-live that is no longer coming. Ready, it is the hold's `POST start` again, with a new
   * request id, and [StartAsks.retried] so it is the last.
   */
  private fun retry(phase: Phase.Paired, now: Now): Step {
    val pairing = phase.pairing
    val due = pairing.starts.retryAtMs ?: return Step(phase)
    if (now.monoMs < due) return Step(phase)
    val notReady = pairing.readiness.notReady(pairing.camera, phase.networkValidated)
    if (notReady != null) {
      val dropped = pairing.copy(starts = pairing.starts.copy(retryAtMs = null)).failedStart()
      return Step(phase.withPairing(dropped), listOf(line("start-retry", "notReady" to notReady)))
    }
    val id = pairing.starts.nextId
    val asked = pairing.copy(starts = StartAsks(id + 1, id, askedAtMs = now.monoMs, retried = true), refusal = null)
    val post = Command.PostStart(id, pairing.request.startUrl, pairing.token, Beats.startBody(pairing.phone.phoneId))
    return Step(phase.withPairing(asked), listOf(post, line("start-retry")))
  }

  /** A start that failed: "Couldn't start the stream — try again", and the beat's `startFailed`. */
  private fun PairingState.failedStart(): PairingState = copy(refusal = Refusal.START_FAILED, startFailed = StartFailure.START_ERROR)

  /**
   * The tick in Paired (N48; owner, 2026-11-23, "Pending until beat"): a start with no answer that no beat has armed
   * within [StartAsks.START_CONFIRM_MS] of `start-asked` is the start failure a failed answer is, said once. A beat that
   * arms ends the pending first ([Starts.arm]), and leaving the pairing drops it with the pairing.
   */
  fun unconfirmed(phase: Phase.Paired, now: Now): Step {
    val pairing = phase.pairing
    if (!pairing.starts.unconfirmed(now.monoMs)) return Step(phase)
    val failed = pairing.copy(starts = pairing.starts.copy(pending = false)).failedStart()
    return Step(phase.withPairing(failed), listOf(line("start-unconfirmed")))
  }

  /**
   * Re-review 3 I: a start answered with a sid this pairing refused (a Stop never live, its end not yet done on the
   * server: the stop beat raced, or is not yet delivered). It starts nothing, and since the hold's ask cleared the
   * last end, it says the start failed, the try-again line a 5xx gives, or the tap shows nothing. No retry of its own
   * (the amendment retries no start): the operator's next hold is the retry. The line says why, never the sid, and
   * no `startFailed` rides a beat: the server's start answered.
   *
   * N37, fix round 1: when the sid is the one A17's record still holds (a hold that ran out, or a Stop never live, not
   * yet heard), the server is reachable now and keeps it open only for want of that beat, so the stopped sid goes at
   * once ([Heartbeats.atOnce]) and the next hold finds it ended. A sid whose record is delivered keeps the cadence.
   */
  private fun refusedSid(answered: Phase.Paired, answer: StartAnswer, named: String, now: Now): Step {
    val step =
      Step(
        answered.withPairing(answered.pairing.copy(refusal = Refusal.START_FAILED)),
        listOf(line("start-answered", "answer" to answer::class.simpleName, "refusedSid" to true)),
      )
    return if (named == answered.pairing.stopped?.sid) Heartbeats.atOnce(step, now) else step
  }

  /**
   * A 401 to `POST start` is the code's end, not this start's (amendment:41, D5), so it holds whenever it
   * lands, late or not: read as a beat's 401 is. Paired or Arming, the code is forgotten, and
   * [Pairings.unpaired] deletes a held stopped record (A17). A broadcast held from Armed on runs on, and
   * the pairing ends with it (the 401 deferral, C0b). A late answer can land there holding no record:
   * only a Paired beat's go-live arms while a start is in flight, and that 2xx delivered it.
   */
  private fun codeEnded(phase: Phase, requestId: Int, now: Now): Step {
    val pairing = phase.beating ?: return Step(phase, listOf(line("start-answered", "answer" to "CodeEnded", "late" to true)))
    val late = pairing.starts.inFlightId != requestId
    val noted = if (late) line("start-answered", "answer" to "CodeEnded", "late" to true) else line("start-answered", "answer" to "CodeEnded")
    val answered = if (late) pairing else pairing.copy(starts = pairing.starts.copy(inFlightId = null))
    val decided = beat(phase.withPairing(answered), ServerWord.CodeEnded, now)
    return decided.copy(commands = listOf(noted) + decided.commands)
  }
}

/**
 * Final review I-2b: a 2xx answer, beat or session shape, owed the waiting fields and one could not be read
 * (`Bodies`), so the pairing kept its own: its label never came, and nothing said
 * why. One `waiting-unreadable` warn a pairing names the [source] and the field, never its value.
 */
internal object WaitingUnread {
  /** The line for [field] refused on [source]'s answer, or null when none was or [pairing] has had its line. */
  fun line(pairing: PairingState, field: String?, source: String): Command? {
    if (field == null || pairing.waitingUnreadableSaid) return null
    return Command.Record(RecordEntry("waiting-unreadable", listOf("source" to source, "field" to field), level = "warn"))
  }
}
