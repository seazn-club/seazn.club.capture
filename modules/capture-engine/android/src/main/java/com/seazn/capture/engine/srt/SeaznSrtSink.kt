/*
 * Copyright (C) 2024 Thibault B.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * Adapted for Seazn Capture from StreamPack 3.2.0's SrtSink, with 3.2.1's non-blocking send (see NOTICE.md
 * beside this file).
 */
package com.seazn.capture.engine.srt

import com.seazn.capture.engine.adapter.AttemptSignals
import com.seazn.capture.engine.adapter.SrtOpt
import com.seazn.capture.engine.adapter.SrtPlan
import com.seazn.capture.engine.core.Input
import com.seazn.capture.engine.core.LinkCounters
import com.seazn.capture.engine.core.RecordEntry
import com.seazn.capture.engine.net.HostLookup
import com.seazn.capture.engine.srt.connect.MediaTally
import com.seazn.capture.engine.srt.connect.SrtBind
import com.seazn.capture.engine.srt.connect.SrtConnection
import com.seazn.capture.engine.srt.connect.SrtDrain
import com.seazn.capture.engine.srt.connect.SrtSocketPort
import com.seazn.capture.engine.srt.connect.SrtStartGate
import com.seazn.capture.engine.srt.connect.TsPadTally
import com.seazn.capture.engine.srt.connect.TsPcrRewriter
import io.github.thibaultbee.srtdroid.core.enums.Boundary
import io.github.thibaultbee.srtdroid.core.enums.SockOpt
import io.github.thibaultbee.srtdroid.core.enums.Transtype
import io.github.thibaultbee.srtdroid.core.models.MsgCtrl
import io.github.thibaultbee.srtdroid.core.models.SrtSocket
import io.github.thibaultbee.srtdroid.ktx.CoroutineSrtSocket
import io.github.thibaultbee.streampack.core.configuration.mediadescriptor.MediaDescriptor
import io.github.thibaultbee.streampack.core.elements.endpoints.ClosedException
import io.github.thibaultbee.streampack.core.elements.endpoints.MediaSinkType
import io.github.thibaultbee.streampack.core.elements.endpoints.composites.data.Packet
import io.github.thibaultbee.streampack.core.elements.endpoints.composites.data.SrtPacket
import io.github.thibaultbee.streampack.core.elements.endpoints.composites.sinks.AbstractSink
import io.github.thibaultbee.streampack.core.elements.endpoints.composites.sinks.SinkConfiguration
import io.github.thibaultbee.streampack.core.logger.Logger
import android.os.SystemClock
import java.net.InetSocketAddress
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Our SRT sink (CD14). StreamPack's SrtSink sets MAXBW 0 and INPUTBW in bits, where libsrt reads
 * bytes (F-P5-11). This one sets every option from [SrtPlan] (`SrtOptions.plan`), resolves the host
 * first on its IO dispatcher (F-P5-1), takes its secrets as socket options and never in a URL, and
 * reports one drop per attempt from the socket's completion (R3), through [SrtConnection], which core's
 * tests run (C6 I-2). It sends with srtdroid's non-blocking `trySend`, as StreamPack 3.2.1's SrtSink does
 * (StreamPack#302): a full send buffer drops the packet, counted and recorded, and never stalls the
 * encoder. It logs nothing: a failure leaves as an [Input] through [AttemptSignals], whose `toString`
 * masks the platform's text (m7), and the record masks the secrets in it (CD6). N49: before its connect, the socket is
 * bound to the network its attempt was asked on ([SrtBind], through the JNI shim [SrtNetworkBinder]), best effort.
 * N63: each packet the start gate admits has its PCR set to its frame's DTS (PTS) less 700 ms ([TsPcrRewriter]), in
 * place, before libsrt reads it: StreamPack 3.2.1 stamps the PCR with the uptime at mux, behind which the PTS trails.
 * N65: every packet the muxer hands it is counted before the gate ([MediaTally]), so the regulator reads the encoder's
 * own output beside libsrt's egress, which carries retransmits and stalls when the link backs up.
 */
class SeaznSrtSink(
  private val dispatcher: CoroutineDispatcher,
  signals: AttemptSignals,
  report: (Input) -> Unit,
  line: (RecordEntry) -> Unit,
) : AbstractSink() {
  override val supportedSinkTypes: List<MediaSinkType> = listOf(MediaSinkType.SRT)

  private val connection = SrtConnection(signals, report, line, SystemClock::elapsedRealtime)
  private val lookup = HostLookup()
  private val binding = SrtBind(SrtNetworkBinder, line)
  private val startGate = SrtStartGate(line, SystemClock::elapsedRealtime)
  private val padTally = TsPadTally(line, SystemClock::elapsedRealtime) // N57: one ts-pad line per connection
  private val pcr = TsPcrRewriter(line) // N63: each PCR its frame's DTS less 700 ms; one ts-pcr line per connection
  private val media = MediaTally() // N65: the muxer's bytes per connection, before the gate and SRT
  override val isOpenFlow = connection.isOpen
  private val drain = SrtDrain(SystemClock::elapsedRealtime) { ms -> delay(ms) } // N75
  private val drains = CoroutineScope(dispatcher + SupervisorJob())

  @Volatile private var drainNext = false

  /** N76: the drain's line, about the broadcast whose Stop asked for it (`CoreCalls.endWriter`, its sid taken then). */
  @Volatile private var drainLine: (RecordEntry) -> Unit = {}

  @Volatile private var socket: CoroutineSrtSocket? = null

  @Volatile private var pending: Next? = null

  @Volatile private var attemptId: Int? = null

  /**
   * Set by the streamer adapter before `startStream`; the descriptor it passes carries host and port only. [network] is
   * the handle of the network the attempt was asked on (`Command.Connect.network`, N49), null when none was known.
   */
  fun next(plan: SrtPlan, attemptId: Int, network: Long?) {
    pending = Next(plan, attemptId, network)
  }

  /** INPUTBW and MAXBW come from the plan, never from the encoder's bitrate (F-P5-11). */
  override fun configure(config: SinkConfiguration) = Unit

  override suspend fun openImpl(mediaDescriptor: MediaDescriptor) =
    withContext(dispatcher) {
      val (plan, id, network) = pending ?: throw IllegalStateException("no SRT plan for this connect")
      val address = lookup.resolve(plan.host) // F-P5-1: UnknownHostException → UNRESOLVED; inside the start's bound (C6 I-1)
      val target = InetSocketAddress(address, plan.port)
      // N49: bound after every option (libsrt applies the UDP ones as it takes the socket at bind), before the connect; a
      // failed acquire closes that socket and connects a fresh one, unbound.
      val opened = binding.open(id, network, target, { fresh(plan) }, ::socketId) { it.close() }
      connection.connect(Port(opened), id, target) {
        opened.setSockFlag(SockOpt.MAXBW, plan.maxBwBytesPerSecond) // F-P5-11: after connect, in bytes per second
        startGate.connected() // N55: before the socket is held, so no write meets the old connection's gate
        padTally.connected()
        pcr.connected()
        media.connected()
        socket = opened
        attemptId = id
      }
    }

  override suspend fun startStream() {
    val held = socket ?: throw ClosedException("SRT socket not open")
    if (!held.isConnected) throw ClosedException("SRT socket not connected") // 1.10.1: isConnected: Boolean
  }

  override suspend fun write(packet: Packet): Int {
    connection.ended?.let { throw ClosedException(it) }
    val held = socket ?: throw ClosedException("SRT socket not open")
    media.wrote(packet.buffer.remaining()) // N65: the encoder's output, whatever the gate and the link do with it
    // N55: dropped until the connection's first keyframe, never by capture time (StreamPack's `connectionTime > packet.ts`)
    if (!startGate.admits(packet.buffer)) return -1 // counted, and said when the gate opens (review I2)
    pcr.rewrite(packet.buffer) // N63: in place, so libsrt reads the new PCR; the buffer never moves
    return try {
      connection.send { held.trySend(packet.buffer, msgCtrl(packet)) } // 1.10.1: trySend(ByteBuffer, MsgCtrl): Int, no suspend
    } catch (failure: Exception) {
      throw ClosedException(failure) // as 3.2.1's SrtSink: the socket is over
    }
  }

  override suspend fun stopStream() = Unit

  override suspend fun close() {
    startGate.closed()
    padTally.closed()
    pcr.closed()
    val held = socket
    val draining = connection.release(drainNext, held != null) { held?.close() }
    val said = drainLine
    drainNext = false
    socket = null
    attemptId = null
    if (draining) drains.launch { drainThenClose(checkNotNull(held), said) }
  }

  /**
   * N75: whether the next close is a broadcast's Stop or End, whose socket is drained before it closes ([SrtDrain]).
   * N76: [endLine] says its outcome, as a line about that broadcast.
   */
  fun drainNextClose(on: Boolean, endLine: (RecordEntry) -> Unit = {}) {
    drainLine = endLine
    drainNext = on
  }

  /** N75: off the caller, on the sink's own IO threads. N76: its outcome is one `srt-drain` line, whatever it was. */
  private suspend fun drainThenClose(held: CoroutineSrtSocket, endLine: (RecordEntry) -> Unit) {
    val outcome = drain.drain { held.bistats(clear = false, instantaneous = true).byteSndBuf.toLong().takeIf { it >= 0 } }
    try {
      held.close()
    } catch (e: Exception) {
      Logger.w(TAG, "A drained socket's close failed: ${e.javaClass.simpleName}")
    }
    endLine(outcome.entry())
  }

  /** N57: [PaddedTsEndpoint][com.seazn.capture.engine.endpoints.PaddedTsEndpoint] padded a frame of this connection. */
  fun padded(video: Boolean, added: Int) = padTally.padded(video, added)

  fun setMaxBw(forAttempt: Int, bytesPerSecond: Long) {
    if (attemptId == forAttempt) socket?.setSockFlag(SockOpt.MAXBW, bytesPerSecond)
  }

  /** One reading for the Link poller (CD12): a quick JNI call, allowed on the scheduler thread. */
  fun counters(forAttempt: Int): LinkCounters? {
    if (attemptId != forAttempt) return null
    val stats = socket?.bistats(clear = false, instantaneous = true) ?: return null // 1.10.1: bistats(Boolean, Boolean): Stats
    // 1.10.1 Stats: byteSentTotal and pktSentTotal Long; pktRetransTotal, pktSndDropTotal, pktSndLossTotal, msSndBuf, byteSndBuf Int; msRTT, mbpsBandwidth Double (N4).
    return LinkCounters(
      stats.byteSentTotal,
      stats.pktSentTotal,
      stats.pktRetransTotal.toLong(),
      stats.pktSndDropTotal.toLong() + connection.sendDropped, // C7u: libsrt's too-late drops, and our full-buffer ones
      stats.pktSndLossTotal.toLong(),
      stats.msRTT.toInt(),
      stats.msSndBuf.takeIf { it >= 0 },
      (stats.mbpsBandwidth * 1_000_000).toLong(),
      stats.byteSndBuf.takeIf { it >= 0 }, // N62: the send buffer's bytes, for the srt-stats line
      mediaBytes = media.bytes,
    )
  }

  /** A new socket with every option of [plan] set: the one an attempt connects, or its unbound replacement (N49). */
  private fun fresh(plan: SrtPlan): CoroutineSrtSocket {
    val opened = CoroutineSrtSocket(dispatcher) // 1.10.1: CoroutineSrtSocket(CoroutineDispatcher), which sets SNDSYN false
    opened.setSockFlag(SockOpt.PAYLOADSIZE, PAYLOAD_SIZE)
    for ((option, value) in plan.before) opened.setSockFlag(sockOpt(option), flagValue(option, value)) // 1.10.1: setSockFlag(SockOpt, Any)
    return opened
  }

  private data class Next(val plan: SrtPlan, val attemptId: Int, val network: Long?)

  /**
   * N49: libsrt's SRTSOCKET for [opened]. srtdroid 1.10.1 has no getter (javap): CoroutineSrtSocket keeps its SrtSocket
   * in the private `socket` (kept by consumer-rules.pro), which keeps the id in the private `srtsocket` (kept by srtdroid's own rules). A throw
   * here is [SrtBind]'s `unavailable`, never the connect's.
   */
  private fun socketId(opened: CoroutineSrtSocket): Int {
    val inner = CoroutineSrtSocket::class.java.getDeclaredField("socket").apply { isAccessible = true }.get(opened)
    return SrtSocket::class.java.getDeclaredField("srtsocket").apply { isAccessible = true }.getInt(inner)
  }

  /** srtdroid has no `TRANSTYPE_LIVE` (javap, 1.9.5, 1.10.0 and 1.10.1): it is `TRANSTYPE` set to `Transtype.LIVE`. */
  private fun sockOpt(option: SrtOpt): SockOpt = if (option == SrtOpt.TRANSTYPE_LIVE) SockOpt.TRANSTYPE else SockOpt.valueOf(option.name)

  private fun flagValue(option: SrtOpt, value: Any): Any = if (option == SrtOpt.TRANSTYPE_LIVE) Transtype.LIVE else value

  /**
   * StreamPack's SrtSink.buildMsgCtrl, less its source time (N55): libsrt stamps each packet as it is sent. With the
   * capture time, a 1–2 s hold on the phone (a lock, a wake, a focus change) spent the 2 s TSBPD budget before the
   * packet left, so it reached Cloudflare at or past its play time with nothing left to retransmit.
   */
  private fun msgCtrl(packet: Packet): MsgCtrl {
    val boundary =
      (packet as? SrtPacket)?.let {
        when {
          it.isFirstPacketFrame && it.isLastPacketFrame -> Boundary.SOLO
          it.isFirstPacketFrame -> Boundary.FIRST
          it.isLastPacketFrame -> Boundary.LAST
          else -> Boundary.SUBSEQUENT
        }
      }
    return if (boundary == null) MsgCtrl() else MsgCtrl(boundary = boundary)
  }

  /** srtdroid 1.10.1's socket, as the connection's port. */
  private class Port(private val socket: CoroutineSrtSocket) : SrtSocketPort {
    override suspend fun connect(address: InetSocketAddress) = socket.connect(address) // 1.10.1: suspend connect(InetSocketAddress)

    override fun onEnd(handler: (Throwable?) -> Unit) {
      socket.socketContext.invokeOnCompletion(handler) // 1.10.1: socketContext: CompletableJob; close() completes it synchronously
    }

    override fun close() = socket.close() // 1.10.1: close()
  }

  companion object {
    private const val TAG = "SeaznSrtSink"
    private const val PAYLOAD_SIZE = 1316
  }
}
