package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.Shared
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

/**
 * The rules the endpoint and streamer glue would otherwise hold, read from the glue's own source: the
 * calls this programme has paid to learn are wrong. The glue module (`modules/capture-engine/android`)
 * arrived in Task 33 (batch C6), which made these rules live.
 */
class GlueRulesTest {
  private val src = File(System.getProperty("capture.glue") ?: error("capture.glue is not set: run through Gradle"))
  private val root = File(src, "main/java")

  /** The glue's main Kotlin files. A folder that holds no Kotlin, or none at all, is a wrong path, and fails. */
  private fun sources(): List<File> =
    root.walkTopDown().filter { it.extension == "kt" }.toList().also { assertTrue(it.isNotEmpty(), "no Kotlin under ${root.path}") }

  /** The rules below are honest only while this path is the glue module's own `src`. */
  @Test
  fun `the rules read the glue module's src, beside this core build`() {
    assertEquals("src", src.name, src.path)
    assertTrue(File(src.parentFile, "core/settings.gradle.kts").isFile, "${src.path} is not beside the core build")
  }

  @Test
  fun `F-P5-6 no glue code calls setTargetRotation`() {
    for (file in sources()) assertFalse("setTargetRotation(" in file.readText(), file.path)
  }

  @Test
  fun `CD30 StreamPack's logger is replaced before any streamer exists`() {
    val assigned = sources().filter { "Logger.logger = VendorLogger" in it.readText() }
    assertEquals(listOf("EngineHost.kt"), assigned.map { it.name }, "one assignment, in EngineHost's first use")
  }

  /** C6 m-4: komuxer's logger, RTMPS's, is replaced beside StreamPack's, before the first streamer, in the same build. */
  @Test
  fun `C6 m-4 komuxer's logger is replaced beside StreamPack's`() {
    val assigned = sources().filter { "KomuxerLogger.logger = KomuxerVendorLogger" in it.readText() }
    assertEquals(listOf("EngineHost.kt"), assigned.map { it.name }, "one assignment, in EngineHost")
    val host = assigned.single().readText()
    val build = host.substring(host.indexOf("private fun build("))
    assertTrue(build.indexOf("KomuxerLogger.logger = KomuxerVendorLogger") in 0 until build.indexOf("StreamerAdapter("), "set before the first streamer is built")
  }

  @Test
  fun `Review Focus 1 nothing in the glue blocks the scheduler thread`() {
    for (file in sources()) {
      val text = file.readText()
      assertFalse("runBlocking" in text, "${file.path}: runBlocking")
      if (!file.path.endsWith("net/HostLookup.kt")) assertFalse("InetAddress" in text, "${file.path}: a DNS lookup outside HostLookup's bounded IO lookup")
    }
    // The positive pair: the one lookup is where the rule says, so the exemption is not a stale path.
    assertTrue(sources().any { it.path.endsWith("net/HostLookup.kt") && "InetAddress" in it.readText() }, "HostLookup holds the glue's lookup")
  }

  /** N78, N79: a link is taken off an activity Android brought back, before React Native or expo-linking reads it. */
  @Test
  fun `N79 a brought back activity's spent link is dropped at pre-create, from saved state or Recents`() {
    val file = sources().single { it.name == "SpentLinkPackage.kt" }
    val text = file.readText()
    // Expo's autolinking takes a file named *Package.kt that imports this interface, and nothing else registers it.
    assertTrue("import expo.modules.core.interfaces.Package\n" in text, "autolinking finds it")
    assertTrue("registerActivityLifecycleCallbacks(SpentLinks)" in text, "registered with the application")
    val rule = text.substringAfter("override fun onActivityPreCreated(").substringBefore("override fun ")
    assertTrue("if (savedInstanceState != null || fromRecents) intent.data = null" in rule, "both ways back")
    assertTrue("Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY" in rule, "Recents is Android's own mark")
  }

  @Test
  fun `the glue never attaches StreamPack's lifecycle observer, logs to the console, or names a service`() {
    for (file in sources()) {
      val text = file.readText()
      for (banned in listOf("StreamerLifeCycleObserver", "android.util.Log", "println(", "streampack.services")) assertFalse(banned in text, "${file.path}: $banned")
    }
  }

  /**
   * StreamPack's own display readers (javap, 3.2.0 and 3.2.1): `ContextExtensionsKt.getDisplayRotation`, which Kotlin
   * reads as `context.displayRotation`, is `ContextCompat.getDisplayOrDefault(context).getRotation()`; its
   * rotation providers follow the display or the sensor, moving the encode mid-broadcast (F-P5-6).
   */
  private val displayReaders =
    listOf(
      "defaultDisplay",
      "display.rotation",
      "display?.rotation",
      "getRotation()",
      "displayRotation",
      "DisplayRotation",
      "getDisplayOrDefault",
      "RotationProvider",
    )

  /**
   * Every StreamPack 3.2.0 and 3.2.1 streamer factory and constructor (`cameraSingleStreamer`, `SingleStreamer`,
   * the video-only, media-projection and dual ones, the `Impl`s) and `StreamerPipeline.createEncodingOutput`
   * default `defaultRotation` to `getDisplayRotation(context)` (javap of each `$default`). A call that
   * leaves it out encodes from the display.
   */
  private val streamerCall = Regex("""\b(?:\w*(?:Single|Dual)Streamer(?:Impl)?|createEncodingOutput)\(""")

  /** The call's argument text, from its `(` at [open] to the matching `)`; the rest of the file if unbalanced. */
  private fun arguments(text: String, open: Int): String {
    var depth = 0
    for (i in open until text.length) {
      when (text[i]) {
        '(' -> depth++
        ')' -> if (--depth == 0) return text.substring(open, i + 1)
      }
    }
    return text.substring(open)
  }

  /** The top-level items of [args], `arguments`' parenthesised text: split at commas outside any bracket or lambda. */
  private fun topLevel(args: String): List<String> {
    val inner = args.removePrefix("(").removeSuffix(")").replace(Regex("""/\*.*?\*/""", RegexOption.DOT_MATCHES_ALL), "")
    val items = mutableListOf<String>()
    var depth = 0
    var from = 0
    for ((i, c) in inner.withIndex()) {
      when (c) {
        '(', '{', '<', '[' -> depth++
        ')', '}', ']' -> depth--
        '>' -> if (i > 0 && inner[i - 1] != '-') depth--
        ',' -> if (depth == 0) items += inner.substring(from, i).also { from = i + 1 }
      }
    }
    items += inner.substring(from)
    return items.map { it.trim() }.filter { it.isNotEmpty() }
  }

  /**
   * Final review round 2, minor 3, kept under spec §4 (owner, 2026-10-06): the silence window that was the core's one
   * readiness timing parameter is gone, so BridgeCore declares none, and the glue has none to pass. The timing
   * parameters are read from BridgeCore's constructor (every one whose name ends `Ms`), never listed here. A
   * companion constant such as `NO_AUDIO_MS` is not a parameter, and the glue cannot pass it.
   */
  @Test
  fun `D2 BridgeCore declares no readiness timing parameter`() {
    val core = File(src.parentFile, "core/src/main/kotlin/com/seazn/capture/engine/adapter/BridgeCore.kt").readText()
    val declared = core.indexOf("class BridgeCore(").also { assertTrue(it >= 0, "BridgeCore's constructor") }
    val params = topLevel(arguments(core, core.indexOf('(', declared))).map { Regex("""^(?:(?:private|internal)\s+)?(?:va[lr]\s+)?(\w+)\s*:""").find(it)!!.groupValues[1] }
    val timing = params.filter { it.endsWith("Ms") }
    assertTrue("clock" in params && "newId" in params, "the constructor parsed: $params")
    assertEquals(emptyList(), timing, "a new timing parameter re-opens final r2: the glue must never pass it")
  }

  /**
   * Pre-flight F5: under spec §4 any finite level is a buffer, so the release's closing report must carry none, or
   * sound reads ready after the capture is gone. The tick hands over PeakMeter's take as it is (F4).
   */
  @Test
  fun `F5 the glue's release reports no audio buffer, and its tick hands over the meter's take`() {
    val glue = sources().single { it.name == "StreamerAdapter.kt" }.readText()
    val at = glue.indexOf("private suspend fun releaseStreamer(end: (RecordEntry) -> Unit)").also { assertTrue(it >= 0, "release()") }
    val release = glue.substring(at, glue.indexOf("\n    }\n", at))
    assertTrue("calls.readiness(false, null)" in release, "release() reports no buffer: $release")
    assertFalse(Regex("""calls\.readiness\([^)]*\b0\.0\b""").containsMatchIn(glue), "no literal level reaches the core as a buffer")
    assertTrue("ready.take())" in glue.substring(glue.indexOf("private suspend fun reportReadiness()")), "the tick passes the take")
  }

  /**
   * Review I-1, spec §4 ("a call means not ready"): MicWatch reads the session of the recording that records. Before
   * air that is the meter's own AudioRecord, StreamPack's records only on air, and every connect stops the meter
   * first, so `MicSilenceWatch.ours` picks the meter's while it records (MicSilenceWatchTest drives the handover).
   * N8's check stays StreamPack's: it asks whether the reflection works.
   */
  @Test
  fun `I-1 MicWatch reads the meter's session before air and StreamPack's after the connect stops the meter`() {
    val adapter = glue("StreamerAdapter.kt")
    assertTrue("fun audioSessionId(): Int? = MicSilenceWatch.ours(sound.sessionId(), ::streamerSession)" in adapter, "the meter's session first")
    assertTrue(
      "private fun streamerSession(): Int? = (current.value?.audioInput?.sourceFlow?.value as? ClockedMicSource)?.sessionId" in adapter,
      "N66: our own source's, typed, never by reflection",
    )
    assertTrue(Regex("""^\{\s+sound\.stop\(\)\n""").containsMatchIn(body(adapter, "override fun beforeConnect(")), "the connect stops the meter first")
    assertTrue("sound.start()" in body(adapter, "override suspend fun afterBroadcast()"), "G-2: a new meter after the broadcast")
    assertTrue("override fun micSessionKnown(): Boolean = streamerSession() != null" in adapter, "N8 asks after StreamPack's")
    val meter = glue("SoundMeter.kt")
    assertTrue("fun sessionId(): Int? = session" in meter, "the meter hands over its session")
    val start = body(meter, "fun start()")
    assertTrue(Regex("""session = it\.audioSessionId [^\n]*\n\s+it\.startRecording\(\)""").containsMatchIn(start), "set before it records, so the callback for this start finds it")
    assertTrue(Regex("""catch \(e: Exception\) \{[^\n]*\n\s+session = null\n""").containsMatchIn(start), "cleared when the start fails")
    assertTrue(Regex("""record = null\s+session = null\n""").containsMatchIn(body(meter, "fun stop()")), "cleared before the release")
    assertTrue("MicWatch(app, capture::audioSessionId, MicSilenceWatch(), report, toCore)" in glue("EngineHost.kt"), "MicWatch reads it")
  }

  @Test
  fun `A11 the encode's rotation never reads the display, StreamPack's default included`() {
    val problems = mutableListOf<String>()
    for (file in sources()) {
      val text = file.readText()
      for (banned in displayReaders) if (banned in text) problems += "${file.name}: $banned"
      for (call in streamerCall.findAll(text)) {
        val args = arguments(text, call.range.last)
        if (!Regex("""\bdefaultRotation\s*=""").containsMatchIn(args)) problems += "${file.name}: ${call.value} with no defaultRotation ="
      }
    }
    assertEquals(emptyList(), problems)
  }

  /** The glue file named [name], read whole: exactly one, or the rule below reads the wrong path. */
  private fun glue(name: String): String = sources().filter { it.name == name }.also { assertEquals(1, it.size, name) }.single().readText()

  @Test
  fun `the scoring link is the module's second answering call, an AsyncFunction on the Promise (R-F3), and no event carries it`() {
    val module = glue("CaptureEngineModule.kt")
    val pattern = Regex("""AsyncFunction\("scoringLink"\)\s*\{\s*promise: Promise ->\s*core\.scoringLink \{ answer -> promise\.resolve\(answer\) \}\s*\}""")
    assertEquals(1, pattern.findAll(module).count(), "one AsyncFunction, resolved with the core's answer, point to point")
    assertEquals(1, Regex("""AsyncFunction\("takePhoto"\)""").findAll(module).count(), "PR B's call is still the other one")
    assertEquals(3, Regex("""\bAsyncFunction\(""").findAll(module).count(), "three calls answer, no more (AGENTS §2, N53)")
    assertTrue(Regex("""Events\("onSnapshot", "onRecord", "onAck"\)""").containsMatchIn(module), "the three events, and the scoring link is none of them")
    assertFalse("onScoringLink" in module, "no event")
    assertFalse(Regex("""fun scoringLink""").containsMatchIn(glue("AndroidPlatform.kt")), "the platform does not carry the answer")
  }

  @Test
  fun `the record read is the module's third answering call, on the record file and never the core (N53)`() {
    val module = glue("CaptureEngineModule.kt")
    val pattern = Regex("""AsyncFunction\("readRecord"\)\s*\{\s*promise: Promise ->\s*EngineHost\.recordFile\(app\(\)\)\.read \{ (\w+) -> promise\.resolve\(\1\) \}\s*\}""")
    assertEquals(1, pattern.findAll(module).count(), "one AsyncFunction, resolved with the file's text, point to point")
    assertFalse("onRecordFile" in module, "no event carries it")
    val host = glue("EngineHost.kt")
    assertEquals(1, Regex("""RecordFile\(File\(app\.filesDir, "record"\)\)""").findAll(host).count(), "one record file, the one the platform writes")
    assertTrue(Regex("""AndroidPlatform\(capture, http, record,""").containsMatchIn(host), "the platform writes the file the module reads")
  }

  /** EngineHost's `build`, from its signature to the next function's. */
  private fun hostBuild(): String {
    val host = glue("EngineHost.kt")
    val start = host.indexOf("private fun build(")
    assertTrue(start >= 0, "EngineHost has no build")
    return host.substring(start, host.indexOf("\n  private fun ", start + 1).takeIf { it > start } ?: host.length)
  }

  /** C6 carry (Task 37): the build encodes the side held, the pose watch's, never a constant side (EngineHost's placeholder). */
  @Test
  fun `C6 the capture's side is the pose watch's, never a constant`() {
    val build = hostBuild()
    val calls = Regex("""\bStreamerAdapter\(""").findAll(build).toList()
    assertEquals(1, calls.size, "one capture built")
    val args = arguments(build, calls.single().range.last)
    assertTrue(args.trimEnd().endsWith("pose::side, cameraLosses, busyOpens, overlay, vendor::flush)"), "the side supplier is the pose watch's: $args")
    for (side in listOf("Side.LEFT", "Side.RIGHT")) assertFalse(side in glue("EngineHost.kt"), "EngineHost names $side")
  }

  /**
   * Device session 4, F-S4-1: StreamPack's camera-loss lines reach the capture's watch, through the one flow the
   * build makes: StreamPack's logger is the build's `VendorLines`, which tells the flow each loss, and the capture
   * is given that flow and hands it to the run; a start's failure is read by the core's `CameraFailures`. N45: its busy
   * errors reach the run the same way, through a flow of their own. The run's side is the CaptureRun*Test files'; this is the
   * wiring no JVM test reaches.
   */
  @Test
  fun `F-S4-1 StreamPack's camera-loss lines reach the capture's watch, and a start's failure is the core's reading`() {
    val build = hostBuild()
    assertTrue(Regex("""val cameraLosses = MutableSharedFlow<String>\(""").containsMatchIn(build), "the build makes the flow")
    assertTrue(Regex("""val busyOpens = MutableSharedFlow<String>\(""").containsMatchIn(build), "N45: and the busy opens' flow")
    assertTrue("val vendor = VendorLines({ id -> cameraLosses.tryEmit(id) }, { id -> busyOpens.tryEmit(id) })" in build, "each loss, and each busy open, is told to its own")
    assertTrue("Logger.logger = VendorLogger(vendor)" in build, "StreamPack's logger is that VendorLines")
    val capture = Regex("""\bStreamerAdapter\(""").findAll(build).single()
    assertTrue(arguments(build, capture.range.last).trimEnd().endsWith(", cameraLosses, busyOpens, overlay, vendor::flush)"), "the capture is given both, and the pairing's page (Stage A, Task 6)")
    val adapter = glue("StreamerAdapter.kt")
    assertTrue("private val losses: Flow<String>," in adapter, "the adapter takes it")
    assertTrue("override fun cameraLosses(): Flow<String> = losses" in adapter, "and hands it to the run")
    assertTrue("private val busies: Flow<String>," in adapter, "N45: the adapter takes the busy opens")
    assertTrue("override fun busyOpens(): Flow<String> = busies" in adapter, "and hands them to the run")
    assertTrue("override fun cameraFailed(failure: Throwable): String? = cameraId?.takeIf { CameraFailures.camera(failure) }" in adapter, "the core's reading")
  }

  /**
   * Re-review 4 cap (controller ruling 2026-10-05): the app's return to the foreground re-arms the capture's camera
   * rebuilds. No native foreground watcher existed: Expo's module lifecycle is the one, and the host hands it to
   * the capture it holds, building nothing for it. The CaptureRun*Test files drive the run's side.
   */
  @Test
  fun `re-review 4 the app's return to the foreground reaches the capture's run, building nothing`() {
    assertTrue(Regex("""OnActivityEntersForeground \{\s*EngineHost\.foreground\(\)""").containsMatchIn(glue("CaptureEngineModule.kt")), "the module hears it")
    val host = glue("EngineHost.kt")
    assertTrue(Regex("""fun foreground\(\) \{\s*parts\?\.capture\?\.foreground\(\)\s*\}""").containsMatchIn(host), "the host passes it on, to a capture already built")
    assertTrue(Regex("""\n  fun foreground\(\)\n""").containsMatchIn(glue("Capture.kt")), "the capture takes it")
    assertTrue("override fun foreground() = run.foreground()" in glue("StreamerAdapter.kt"), "and hands it to the run")
  }

  /**
   * Re-review 3 m1: VendorLines reads StreamPack's camera-loss lines by their text, which StreamPack can reword in
   * any release, and its test retypes them. So the regexes name the StreamPack they were read from, beside them,
   * and that is the one build.gradle pins strictly: a bump that does not re-read `CameraUtils.openCamera` and move
   * the pin reds here.
   */
  @Test
  fun `re-review 3 m1 the camera-loss regexes name the StreamPack they read, and it is the one build_gradle pins`() {
    val gradle = File(src.parentFile, "build.gradle").readText()
    val pinned = Regex("""streampack[^\n]*strictly '([^']+)'""").findAll(gradle).map { it.groupValues[1] }.toList()
    assertEquals(1, pinned.size, "one strict StreamPack pin: $pinned")
    val companion = glue("VendorLines.kt").substringAfter("private companion object {")
    val read = Regex("""const val STREAMPACK = "([^"]+)"""").findAll(companion).map { it.groupValues[1] }.toList()
    assertEquals(pinned, read, "VendorLines.STREAMPACK, beside the regexes, is build.gradle's StreamPack")
    for (regex in listOf("val DISCONNECTED = Regex(", "val IN_ERROR = Regex(")) assertTrue(regex in companion, "beside $regex")
  }

  /**
   * C6 carry (Task 37): CameraWatch feeds the capture's own CameraAvailability, so a busy camera waits, and
   * it starts inside the first build, after `core.start()` and before the build returns: no capture opens
   * before it, as the capture opens only on the engine's word. One instance, or the watch's word is inert.
   */
  @Test
  fun `C6 CameraWatch feeds the capture's own CameraAvailability, started inside the first build`() {
    val build = hostBuild()
    assertEquals(1, Regex("""\bCameraAvailability\(\)""").findAll(glue("EngineHost.kt")).count(), "one CameraAvailability in EngineHost")
    assertTrue(Regex("""val cameras = CameraAvailability\(\)""").containsMatchIn(build), "the build makes it")
    val capture = arguments(build, Regex("""\bStreamerAdapter\(""").find(build)!!.range.last)
    assertTrue(Regex("""\bcameras\b""").containsMatchIn(capture), "the capture reads it: $capture")
    val started = build.indexOf("startWatchers(app, cameras,")
    assertTrue(started > build.indexOf("core.start()") && started < build.indexOf("return Parts("), "the watchers start after core.start() and before the build returns")
    val watchers = glue("EngineHost.kt").substringAfter("private fun startWatchers(")
    assertTrue("CameraWatch(app, cameras, report, toCore, capture::cameraMayBeFree).start()" in watchers, "CameraWatch is fed the same instance and started")
  }

  /**
   * Review C7 fix rounds 2 and 3: `EngineHost.line` drops lines until the build returns, and every watcher the
   * build starts can write before then (the device sampler samples at once; a callback can answer at its
   * registration). One `toCore`, made once in the build, is the line of each. The watchers are read from the
   * code, not listed here: each class in `watch/` that takes a line, and each thing `startWatchers` starts.
   * A fifth watcher is held to the rule with no edit here.
   */
  @Test
  fun `every watcher the build starts writes its lines to the core, through one toCore`() {
    val host = glue("EngineHost.kt")
    val build = hostBuild()
    val starts = body(host, "private fun startWatchers(")
    val made = Regex("""val toCore: \(RecordEntry\) -> Unit = \{ core\.log\(it\.level, it\.kind, it\.fields\.toMap\(\)\) \}""").findAll(host).toList()
    assertEquals(1, made.size, "one toCore in EngineHost, the core's own log")
    assertTrue(build.indexOf(made.single().value) >= 0, "made in the build")
    assertTrue("startWatchers(app, cameras, capture, device, report, toCore)" in build, "and handed to startWatchers")
    // What each started watcher is made with: `Ctor(args).start()` in startWatchers, or `name.start()` for a `val name = Ctor(args)` of the build.
    val started = mutableMapOf<String, String>()
    for (call in Regex("""(?m)^\s*(?:([A-Z]\w*)\(|([a-z]\w*)\.start\(\))""").findAll(starts)) {
      val (ctor, name) = call.destructured
      if (ctor.isNotEmpty()) {
        val args = arguments(starts, call.range.last)
        assertTrue(starts.startsWith(".start()", starts.indexOf(args, call.range.first) + args.length), "$ctor is started")
        started[ctor] = args
      } else {
        val decl = Regex("""val $name = ([A-Z]\w*)\(""").find(build) ?: error("startWatchers starts $name, which the build does not make")
        started[decl.groupValues[1]] = arguments(build, decl.range.last)
      }
    }
    val watchDir = File(root, "com/seazn/capture/engine/watch")
    val takers = watchDir.listFiles()!!.filter { it.extension == "kt" && "line: (RecordEntry) -> Unit" in it.readText() }.map { it.nameWithoutExtension }
    // PoseWatch registers at Hold, after the build has returned (I-4), so its `::line` writes; it starts nowhere in the build.
    val afterBuild = setOf("PoseWatch")
    assertFalse(Regex("""\bpose\.start\(\)""").containsMatchIn(build + starts), "PoseWatch starts in the build")
    val inBuild = (takers - afterBuild).associateWith { name -> Regex("""\b$name\(""").find(host)?.let { arguments(host, it.range.last) } ?: error("$name is never made") } + started
    for ((name, args) in inBuild) {
      assertTrue(Regex("""\btoCore\b""").containsMatchIn(args), "$name writes to the core: $args")
      assertFalse("::line" in args, "$name never writes through EngineHost.line: $args")
    }
    assertEquals(setOf("CameraWatch", "MicWatch", "NetworkWatch", "TransitionWatch", "DeviceSampler"), inBuild.keys, "the watchers checked (${inBuild.size})")
  }

  /**
   * Review C7 I-4 (CD9): registering and unregistering the accelerometer are binder calls, so `start` and `stop`
   * (called on the scheduler thread, from Hold and Release) post them to the pose thread, in order. A throw there
   * would end the process, so each posted step is guarded, a `watch-failed` line.
   */
  @Test
  fun `I-4 the pose watch registers and unregisters on its own thread, guarded`() {
    val pose = glue("PoseWatch.kt")
    assertTrue(Regex("""private val handler = Handler\(thread\.looper\)""").containsMatchIn(pose), "the pose thread's handler")
    assertTrue(Regex("""fun start\(\) \{\s+held = Side\.LEFT[^\n]*\s+handler\.post \{ guarded\("pose-start"\) \{ register\(\) \} \}\s+\}""").containsMatchIn(pose), "start resets the side (M-10), then posts: ${body(pose, "fun start()")}")
    assertTrue(Regex("""fun stop\(\) \{\s+handler\.post \{ guarded\("pose-stop"\) \{ unregister\(\) \} \}\s+\}""").containsMatchIn(pose), "stop posts: ${body(pose, "fun stop()")}")
    assertEquals(1, Regex("""\bregisterListener\(""").findAll(pose).count(), "one register")
    assertTrue(Regex("""\bregisterListener\(""").containsMatchIn(body(pose, "private fun register()")), "inside the posted step")
    assertTrue("registerListener(this, sensor, SensorManager.SENSOR_DELAY_UI, handler)" in pose, "its callbacks on the same thread")
    assertEquals(1, Regex("""\bunregisterListener\(""").findAll(pose).count(), "one unregister")
    assertTrue("unregisterListener(" in body(pose, "private fun unregister()"), "inside the posted step")
    for (step in listOf("register", "unregister")) assertEquals(1, Regex("""\b$step\(\)""").findAll(pose).count() - 1, "$step is called from its post alone")
    val guarded = body(pose, "private fun guarded(")
    assertTrue(Regex("""catch \(e: Exception\) \{\s+line\(RecordEntry\("watch-failed", listOf\("action" to action, "error" to e\.javaClass\.simpleName\)\)\)""").containsMatchIn(guarded), "a watch-failed line: $guarded")
  }

  /**
   * Review C7 M-1: the keeper's release guards each step alone, so a stop that throws still releases the wake lock
   * and deletes the marker (a marker left behind reads as a lost session at the next launch).
   */
  @Test
  fun `M-1 the keeper's release guards each step alone`() {
    val keeper = glue("PairingKeeper.kt")
    assertTrue(Regex("""fun release\(\) \{\s+survivesBackground = false\s+main\.post \{ finish\(\) \}\s+\}""").containsMatchIn(keeper), "no guard around the whole release")
    val finish = body(keeper, "private fun finish()")
    assertEquals(listOf("stop-service", "wake-lock", "marker"), Regex("""recordOnly\("([\w-]+)"\)""").findAll(finish).map { it.groupValues[1] }.toList(), finish)
    assertTrue(Regex("""recordOnly\("wake-lock"\) \{\s+if \(wakeLock\.isHeld\) \{\s+wakeLock\.release\(\)""").containsMatchIn(finish), "the wake lock's own guard")
    assertTrue("""recordOnly("marker") { marker.delete() }""" in finish, "the marker's own guard")
  }

  /**
   * Review C7 M-8 and M-9: a throw on a watcher's callback thread, or from the previous run's exit read inside
   * the engine's build, would end the process or leave the build half done. Each costs a `watch-failed` line.
   */
  @Test
  fun `M-8 M-9 the network and pose callbacks and the exit read are guarded`() {
    val network = glue("NetworkWatch.kt")
    // N49: each callback feeds the core's rule (DefaultNetwork), the validated network's handle with it, and keeps none of its own.
    val capabilities = """override fun onCapabilitiesChanged\(network: Network, caps: NetworkCapabilities\) = guarded \{ changed\(current\.capabilities\(""" +
      """network\.networkHandle, caps\.hasCapability\(NetworkCapabilities\.NET_CAPABILITY_VALIDATED\)\)\) \}"""
    assertTrue(Regex(capabilities).containsMatchIn(network), "onCapabilitiesChanged")
    assertTrue(Regex("""override fun onLost\(network: Network\) = guarded \{ changed\(current\.lost\(\)\) \}""").containsMatchIn(network), "onLost")
    assertTrue(Regex("""private fun changed\(heard: DefaultNetwork\.Heard\) \{\s+current = heard\.next\s+heard\.inputs\.forEach\(report\)\s+\}""").containsMatchIn(network), "every input heard is reported, in order")
    assertTrue(Regex("""catch \(e: Exception\) \{\s+line\(RecordEntry\("watch-failed", listOf\("action" to "network", "error" to e\.javaClass\.simpleName\)\)\)""").containsMatchIn(body(network, "private fun guarded(")), "network's line")
    // Fix round 2: the network watch starts inside the build, where EngineHost.line drops every line, and its
    // first callback can come before the build returns; its lines go to the running core directly.
    val host = glue("EngineHost.kt")
    assertFalse(Regex("""\bNetworkWatch\([^)]*::line""").containsMatchIn(host), "never through EngineHost.line")
    assertTrue(Regex("""\bNetworkWatch\(app, report, toCore\)""").containsMatchIn(body(host, "private fun startWatchers(")), "the network watch writes to the core")
    val toCore = Regex("""val toCore: \(RecordEntry\) -> Unit = \{ core\.log\(it\.level, it\.kind, it\.fields\.toMap\(\)\) \}""").find(hostBuild())
    assertTrue(toCore != null, "toCore is the core's own log, made in the build")
    assertTrue(Regex("""startWatchers\(app, cameras, capture, device, report, toCore\)""").containsMatchIn(hostBuild()), "and handed to the watchers")
    val n10 = glue("CaptureForegroundService.kt")
    assertTrue("N10: proved by AOSP 14 source; device-unproved on 15/16" in n10, "the N10 comment says what is proved")
    assertFalse("is unproved" in n10, "and no longer that it is unproved")
    val pose = glue("PoseWatch.kt")
    assertTrue(Regex("""override fun onSensorChanged\(event: SensorEvent\) = guarded\("pose"\) \{ sensed\(event\) \}""").containsMatchIn(pose), "onSensorChanged")
    val build = hostBuild()
    val read = Regex("""try \{\s+ExitReader\.previousLoss\(app\)\?\.let \{ core\.log\("warn", it\.kind, it\.fields\.toMap\(\)\) \}\s+\} catch \(e: Exception\) \{\s+core\.log\("warn", "watch-failed", mapOf\("action" to "exit-read", "error" to e\.javaClass\.simpleName\)\)\s+\}""")
    assertEquals(1, read.findAll(build).count(), "the exit read, guarded: $build")
    assertEquals(1, Regex("""ExitReader\.previousLoss\(""").findAll(build).count(), "one exit read")
  }

  /** PV40: the pose tracker is replaced by `start` on the scheduler thread and read on the sensor thread. */
  @Test
  fun `PV40 the pose watch's tracker, swapped on one thread and read on another, is volatile`() {
    assertTrue(Regex("""@Volatile\s+private var tracker\b""").containsMatchIn(glue("PoseWatch.kt")), "PoseWatch.tracker is not @Volatile")
  }

  /**
   * C0b and C4a (Task 38): the service, the wake lock and the marker go at `Release` alone, an unpair,
   * Ended, or A8's final beat answered; the tick runs until then. One release in the glue, in that branch,
   * and one `stopService`, the keeper's; the service stops itself only when it is not held (review C7 I-3).
   */
  @Test
  fun `C0b the keeper releases at Release alone, and nothing else stops the service`() {
    val all = sources().joinToString("\n") { it.readText() }
    assertEquals(1, Regex("""\bkeeper\.release\(\)""").findAll(all).count(), "one keeper release in the glue")
    assertTrue(Regex("""Command\.Release -> \{\s*try \{\s*keeper\.release\(\)""").containsMatchIn(glue("AndroidPlatform.kt")), "the release is the Release branch's")
    assertEquals(1, Regex("""\bstopService\(""").findAll(all).count(), "one stopService in the glue")
    assertTrue("stopService(" in glue("PairingKeeper.kt"), "the keeper's")
    val service = glue("CaptureForegroundService.kt")
    assertEquals(1, Regex("""\bstopSelf\(""").findAll(service).count(), "one stopSelf")
    assertTrue(Regex("""if \(!held\) stopSelf\(\)""").containsMatchIn(service), "stopSelf only when the service is not held")
  }

  /**
   * Review C7 I-3: a service started with `startForegroundService` and stopped before it calls `startForeground`
   * crashes the app (AOSP 14 `ActiveServices`: "did not then call startForeground"). So the service calls it first,
   * whatever failed before, with a plain notification when the pairing's cannot be built; the keeper stops only
   * a service that went foreground; and one a Release came before stops itself, once foreground.
   */
  @Test
  fun `I-3 the service goes foreground before anything stops it, and the keeper stops only a foreground one`() {
    val service = glue("CaptureForegroundService.kt")
    val start = body(service, "override fun onStartCommand(")
    val foreground = start.indexOf("ServiceCompat.startForeground(this, CaptureNotification.ID, keeper.notification(), TYPES)")
    assertTrue(foreground >= 0, "the pairing's notification, or its plain fallback: $start")
    assertTrue(Regex("""TYPES\)\s+keeper\.foregrounded\(\)\s+\} catch \(e: RuntimeException\) \{[^\n]*\s+keeper\.fgsRefused\(e\)\s+false\s+\}""").containsMatchIn(start), "held once foreground and still wanted: $start")
    assertTrue(start.indexOf("stopSelf(") > foreground, "nothing stops the service before startForeground")
    val keeper = glue("PairingKeeper.kt")
    val notification = Regex("""fun notification\(\): Notification =\s+try \{\s+notes\.current\(\)\s+\} catch \(e: Exception\) \{\s+line\([^\n]*"notification"[^\n]*\s+recordOnly\("channel"\) \{ notes\.channel\(\) \}[^\n]*\s+notes\.plain\(\)\s+\}""")
    assertEquals(1, notification.findAll(keeper).count(), "a notification the start can always take, its failure recorded")
    assertTrue(Regex("""fun foregrounded\(\): Boolean \{\s+foreground = survivesBackground\s+return foreground""").containsMatchIn(keeper), "foreground while the pairing holds it")
    assertTrue(Regex("""fun fgsRefused\(e: Throwable\) \{\s+survivesBackground = false\s+foreground = false""").containsMatchIn(keeper), "a refused start is not foreground")
    val finish = body(keeper, "private fun finish()")
    assertTrue(Regex("""recordOnly\("stop-service"\) \{\s+if \(foreground\) \{\s+context\.stopService\([^\n]*\)\s+foreground = false""").containsMatchIn(finish), "only a foreground service is stopped: $finish")
  }

  /**
   * R6, R7 of the D3 findings design: the notification's Forget is the core's to judge. The receiver hands the tap to
   * the core and does nothing else: the release, the service and the marker follow from the machine's commands, as
   * every unpair's do (C0b above: one release, in the platform's Release branch).
   */
  @Test
  fun `R6 the Forget receiver only forwards to the core - no release, no stopService, no store of its own`() {
    val text = glue("ForgetReceiver.kt")
    assertTrue(text.contains("EngineHost.core(context).forget()"))
    for (banned in listOf("release(", "stopService", "stopSelf", "PrivateStore", "write(")) assertFalse(text.contains(banned), banned)
  }

  /** R6: the receiver is declared in the module's own manifest, and no other app can send it a Forget. */
  @Test
  fun `R6 the Forget receiver is declared, not exported`() {
    val manifest = File(src, "main/AndroidManifest.xml").readText()
    val receiver = Regex("""<receiver\s+android:name="com\.seazn\.capture\.engine\.ForgetReceiver"\s+android:exported="false"\s*/>""")
    assertEquals(1, receiver.findAll(manifest).count(), manifest)
  }

  /**
   * R6: the action is on the notification only while the pairing waits, as `NotificationText.actionKey` decides from
   * the kind last shown and, since O12 (owner, 2026-11-15), whether that pairing is a court's (Leave then, owner 2026-12-01), read from the same
   * snapshot wire by `NotificationText.court` on every update; it is an explicit, immutable broadcast to the receiver.
   */
  @Test
  fun `R6 the notification carries its action only behind actionKey, as an explicit immutable broadcast`() {
    val keeper = glue("PairingKeeper.kt")
    val current = body(keeper, "fun current(): Notification")
    assertEquals(1, Regex("""val actionKey = NotificationText\.actionKey\(shownKind as\? String, court = shownCourt\)""").findAll(current).count(), current)
    val gate = assertNotNull(Regex("""if \(actionKey != null\) \{""").find(current), current)
    val update = body(keeper, "fun update(wire: Map<String, Any?>)")
    assertEquals(1, Regex("""val court = NotificationText\.court\(wire\)""").findAll(update).count(), update)
    assertEquals(1, Regex("""shownCourt = court\b""").findAll(update).count(), update)
    assertTrue(Regex("""if \(kind == shownKind && court == shownCourt && """).containsMatchIn(update), "a court change posts at once: $update")
    assertTrue("builder.addAction(" in body(current.substring(gate.range.first), "if ("), "the action is inside the gate: $current")
    assertEquals(1, Regex("""\.addAction\(""").findAll(glue("PairingKeeper.kt")).count(), "one action")
    assertTrue(Regex("""Intent\(context, ForgetReceiver::class\.java\)\.setAction\(ForgetReceiver\.ACTION\)""").containsMatchIn(current), current)
    assertTrue(Regex("""PendingIntent\.getBroadcast\([^\n]*PendingIntent\.FLAG_IMMUTABLE""").containsMatchIn(current), current)
  }

  /**
   * R5 of the D3 findings design (owner, 2026-10-11): the battery row reads the app's battery mode, at once, through
   * `PowerState`, from both of Android's readings and core's `PowerMode` rule (M5 of the Batch 5 review); the module
   * declares the call once. Nothing asks for the exemption: no glue file, the module's manifest or the app's config
   * names the request permission or its dialog's action. The operator chooses Unrestricted from App info.
   */
  @Test
  fun `R5 the bridge reads the battery state through PowerState, and nothing asks for the exemption`() {
    val module = glue("CaptureEngineModule.kt")
    assertEquals(1, Regex("""Function\("powerMode"\) \{ PowerState\.mode\(app\(\)\) \}""").findAll(module).count(), module)
    val state = glue("PowerState.kt")
    for (read in listOf("PowerMode.of(", "isIgnoringBatteryOptimizations(context.packageName)", ".isBackgroundRestricted")) {
      assertTrue(read in state, read)
    }
    val app = File(src.parentFile.parentFile.parentFile.parentFile, "app.json")
    assertTrue(app.isFile && "blockedPermissions" in app.readText(), "the app's own config: ${app.path}")
    val texts = sources().map { it.name to it.readText() } + ("AndroidManifest.xml" to File(src, "main/AndroidManifest.xml").readText()) + ("app.json" to app.readText())
    assertTrue(texts.size > 3)
    for ((name, text) in texts) assertFalse("IGNORE_BATTERY_OPTIMIZATIONS" in text, name)
  }

  /** N27: every pairing's Hold records which battery mode it runs in, once the keeper holds; the host reads it from PowerState. */
  @Test
  fun `N27 the Hold records the battery mode the pairing runs in`() {
    val hold = body(glue("AndroidPlatform.kt"), "Command.Hold -> {")
    val held = hold.indexOf("keeper.hold()")
    val line = hold.indexOf("""EngineHost.line(RecordEntry("power", listOf("mode" to power())))""")
    assertTrue(held >= 0 && line > held, hold)
    assertEquals(1, Regex("""\bpower\(\)""").findAll(glue("AndroidPlatform.kt")).count(), "read once, at the Hold")
    assertTrue(Regex("""AndroidPlatform\([^\n]*power = \{ PowerState\.mode\(app\) \}""").containsMatchIn(glue("EngineHost.kt")), "the host passes PowerState's read")
  }

  /**
   * Batch 4 review M2: a refused foreground service leaves no notification behind, so no dead Forget stays on the
   * shade. The paired snapshot's post is queued before the Hold's start can be refused: `notify` checks again on the
   * main looper, and the refusal cancels whatever was posted before it.
   */
  @Test
  fun `M2 a refused foreground service leaves no notification, and so no dead Forget`() {
    val keeper = glue("PairingKeeper.kt")
    assertEquals(1, Regex("""fun notify\(wire: Map<String, Any\?>\) = recordOnly\("notify"\) \{ if \(survivesBackground\) notes\.update\(wire\) \}""").findAll(keeper).count(), "notify checks on main")
    assertTrue(Regex("""recordOnly\("cancel"\) \{ notes\.cancel\(\) \}""").containsMatchIn(body(keeper, "fun fgsRefused(e: Throwable)")), "the refusal cancels")
    assertTrue(Regex("""fun cancel\(\) = NotificationManagerCompat\.from\(context\)\.cancel\(ID\)""").containsMatchIn(keeper), "the notification's own id")
  }

  /** Batch 4 review M7: a delete the file system did not do is a refused delete, for BridgeCore's `store-failed` line. */
  @Test
  fun `M7 the store's delete throws when the file is still there`() {
    val delete = body(glue("AndroidStore.kt"), "override fun delete(name: String)")
    assertTrue(Regex("""val file = File\(dir, name\)\s+if \(!file\.delete\(\) && file\.exists\(\)\) throw IOException\("delete failed: \${'$'}name"\)""").containsMatchIn(delete), delete)
  }

  /**
   * CD21 (Task 38): Expo 57.0.20 answers DENIED for every permission when the current activity is not a
   * `PermissionAwareActivity` (`PermissionsService.delegateRequestToActivity`), a refusal no operator
   * saw. That reads as UNAVAILABLE, before Expo is asked.
   */
  @Test
  fun `CD21 a permission request with no activity to ask from is unavailable, never a refusal`() {
    val text = glue("Permissions.kt")
    val guard = Regex("""if \(!permissionAware\(context\.currentActivity\)\) return onResult\(Grant\.UNAVAILABLE\)""").find(text)
    assertTrue(guard != null, "the activity check answers UNAVAILABLE")
    assertTrue(guard!!.range.first < text.indexOf("askForPermissions("), "the check comes before the ask")
    assertTrue("import com.facebook.react.modules.core.PermissionAwareActivity\n" in text, "Expo's own test: React's PermissionAwareActivity")
    assertTrue(Regex("""private fun permissionAware\(activity: Activity\?\): Boolean = activity is PermissionAwareActivity\n""").containsMatchIn(text), "review C7 M-5: by type, never by name")
    assertFalse("Class.forName" in text, "no lookup by name")
    val gradle = File(src.parentFile, "build.gradle").readText()
    assertEquals(listOf("implementation 'com.facebook.react:react-android'"), Regex("""\S+ ['"]com\.facebook\.react:react-android[^'"]*['"]""").findAll(gradle).map { it.value }.toList(), "react-android, unversioned, as every Expo module here has it")
  }

  /**
   * Final review M6, superseded by N66: the microphone is our own source ([ClockedMicSource]), whose session id is a
   * typed read, so nothing reads StreamPack's private `audioRecord` by name any more, and its keep rule went with the
   * reflection. The module still hands one rule file to the app (`consumerProguardFiles`).
   */
  @Test
  fun `M6 N66 no glue reads StreamPack's recording by name, and no rule keeps it`() {
    assertTrue(sources().none { it.name == "AudioSessionIds.kt" }, "the reflection is gone")
    for (file in sources()) assertFalse("\"audioRecord\"" in file.readText(), "${file.name} reads a field by the name audioRecord")
    val gradle = File(src.parentFile, "build.gradle").readText()
    val named = Regex("""consumerProguardFiles\s+'([^']+)'""").findAll(gradle).map { it.groupValues[1] }.toList()
    assertEquals(listOf("consumer-rules.pro"), named, "the module hands one rule file to the app")
    assertFalse("AudioRecordSource" in File(src.parentFile, named.single()).readText(), "no rule keeps StreamPack's recording")
  }

  /**
   * R8 (owner, 2026-11-24): the release build minifies. Two core readers decide behaviour by a class's or a stack
   * frame's package: CameraFailures (StreamPack's camera source, a camera failure rebuilds the camera) and
   * TlsCloserGuard (Ktor's network, F-P5-12: unswallowed, Android kills the process). Each prefix they read is kept
   * from renaming and inlining (`-keep,allowshrinking ... { *; }`), and the record's class names stay legible.
   */
  @Test
  fun `R8 every package read by name decides nothing differently in a release that minifies`() {
    val core = File(src.parentFile, "core/src/main/kotlin/com/seazn/capture/engine/adapter")
    fun prefix(file: String, name: String): String =
      Regex("""private const val $name = "([\w.]+)\."""").find(File(core, file).readText())?.groupValues?.get(1) ?: error("no $name in $file")
    val read = listOf(prefix("CameraFailures.kt", "SOURCE"), prefix("TlsCloserGuard.kt", "KTOR_NETWORK"))
    assertEquals(listOf("io.github.thibaultbee.streampack.core.elements.sources.video.camera", "io.ktor.network"), read)
    val rules = File(src.parentFile, "consumer-rules.pro").readText()
    for (pkg in read) {
      val rule = Regex("""-keep,allowshrinking class ${Regex.escape(pkg)}\.\*\* \{ \*; \}""")
      assertTrue(rule.containsMatchIn(rules), "$pkg kept from renaming and inlining")
    }
    assertTrue("-keepnames class * extends java.lang.Throwable" in rules, "the record's `error` and `rootError` name the class")
    assertTrue("-keepattributes InnerClasses,EnclosingMethod" in rules, "a nested class keeps its simple name")
    // `capture-start-failed {site}` (F-S7-1): the first frame outside the runtimes, as `Type.method`. The runtimes' own
    // prefixes are skipped by name, so Kotlin's must stay `kotlin.`; the frames it lands on keep their class and member names.
    val runtime = Regex("""private val RUNTIME = listOf\(([^)]*)\)""").find(glue("CaptureRun.kt"))?.groupValues?.get(1) ?: error("no RUNTIME")
    val prefixes = Regex(""""([\w.]+)\."""").findAll(runtime).map { it.groupValues[1] }.toList()
    assertEquals(listOf("java", "javax", "jdk", "sun", "kotlin"), prefixes, "platform prefixes R8 never renames, and Kotlin's")
    val named = listOf("kotlin", "kotlinx.coroutines", "io.github.thibaultbee.srtdroid", "io.github.thibaultbee.streampack", "com.seazn.capture.engine")
    for (pkg in named) assertTrue("-keepnames class $pkg.** { *; }" in rules, "$pkg keeps its class and member names for `site`")
  }

  /**
   * Expo 58 (AGP 9.2.1, 2026-11-24): R8's strict keep rules dropped the no-arg constructor a member-less `-keep`
   * used to keep. Ktor finds its HTTP engine by ServiceLoader, which builds the container with that constructor, so
   * the rule names it explicitly, whatever the app's `android.r8.strictFullModeForKeepRules` says.
   */
  @Test
  fun `R8 Ktor's engine container keeps the constructor ServiceLoader calls`() {
    val rules = File(src.parentFile, "consumer-rules.pro").readText()
    assertTrue("-keep class io.ktor.client.engine.** implements io.ktor.client.HttpClientEngineContainer { <init>(); }" in rules)
  }

  /**
   * CD16 and N1 (Task 38): the notification follows the snapshot only while the service is held, so an
   * idle phone posts nothing; its work on the main looper costs a line when it fails, never the process.
   */
  @Test
  fun `CD16 the notification is posted only while held, and its main-looper work never throws`() {
    assertTrue(Regex("""if \(keeper\.survivesBackground\) main\.post \{ keeper\.notify\(wire\) \}""").containsMatchIn(glue("AndroidPlatform.kt")), "AndroidPlatform.snapshot")
    assertEquals(1, Regex("""\.notify\(wire\)""").findAll(glue("AndroidPlatform.kt")).count(), "one notify, the guarded one")
    assertTrue(Regex("""fun notify\(wire: Map<String, Any\?>\) = recordOnly\("notify"\)""").containsMatchIn(glue("PairingKeeper.kt")), "PairingKeeper.notify goes through recordOnly")
  }

  /** T18 m2: the composed line runs to about 60 characters (fr), past one collapsed row; the expanded notification shows it whole. */
  @Test
  fun `T18 m2 the notification's text is its big text too`() {
    assertTrue(".setStyle(NotificationCompat.BigTextStyle().bigText(text))" in glue("PairingKeeper.kt"))
  }

  /** The body of the function whose declaration starts with [signature] in [text], braces included. */
  private fun body(text: String, signature: String): String {
    val start = text.indexOf(signature)
    assertTrue(start >= 0, "no $signature")
    val open = text.indexOf('{', start)
    var depth = 0
    for (i in open until text.length) {
      when (text[i]) {
        '{' -> depth++
        '}' -> if (--depth == 0) return text.substring(open, i + 1)
      }
    }
    return text.substring(open)
  }

  /**
   * Task 39 (I5, CD37) and review C7 I-1: the module registers the preview, or JS's `requireNativeView` finds no
   * view and the viewfinder report is inert. The viewfinder is shown while the view is attached to a window that
   * is visible: Android keeps a view attached when the activity stops (lock, Background) and only its window
   * turns invisible, which is how StreamPack 3.2.1's own PreviewView reads it (javap: `onWindowVisibilityChanged`
   * stops its preview on anything but VISIBLE). Each hook's direction, the one report, and the streamer follow
   * are pinned; nothing here may crash the app, so the report is guarded and the follow's scope has its handler.
   */
  @Test
  fun `I5 I-1 the preview reports the viewfinder from attach, visibility and detach, and follows the streamer`() {
    assertEquals(1, Regex("""\bView\(CapturePreviewView::class\)""").findAll(glue("CaptureEngineModule.kt")).count(), "the module's default view")
    val view = glue("CapturePreviewView.kt")
    val reports = Regex("""viewfinder\(""").findAll(view).toList()
    assertEquals(1, reports.size, "one report, which reads the view's state")
    val report = body(view, "private fun report(")
    assertTrue(Regex("""guarded\(action\) \{ EngineHost\.core\(context\)\.viewfinder\(attached && visibility == VISIBLE\) \}""").containsMatchIn(report), "the report: $report")
    val attach = body(view, "override fun onAttachedToWindow()")
    assertTrue(Regex("""attached = true\s+report\("attach"\)""").containsMatchIn(attach), "attach marks attached, then reports: $attach")
    assertTrue(Regex("""EngineHost\.capture\(context\)\.streamer\.collect \{ streamer ->""").containsMatchIn(attach), "the follow starts on attach")
    assertTrue("preview.setVideoSourceProvider(sixteenNine.of(streamer))" in attach, "the follow binds each streamer, seen through the 16:9 rule (N30), a null one unbinding")
    assertEquals(1, uses(code(view), "setVideoSourceProvider"), "bound at one site")
    val perEmission = Regex("""streamer\.collect \{ streamer ->\s+try \{\s+preview\.setVideoSourceProvider\(sixteenNine\.of\(streamer\)\)\s+\} catch \(e: CancellationException\) \{\s+throw e\s+\} catch \(e: Exception\) \{\s+failed\("follow", e\)""")
    assertTrue(perEmission.containsMatchIn(attach), "review C7 M-7: one streamer's failed bind is a line, and the follow carries on: $attach")
    val visibility = body(view, "override fun onWindowVisibilityChanged(visibility: Int)")
    assertTrue(Regex("""super\.onWindowVisibilityChanged\(visibility\)\s+report\("visibility", visibility\)""").containsMatchIn(visibility), "visibility reports its own value: $visibility")
    val detach = body(view, "override fun onDetachedFromWindow()")
    assertTrue(Regex("""attached = false\s+report\("detach"\)""").containsMatchIn(detach), "detach clears attached, then reports: $detach")
    assertTrue("following?.cancel()" in detach, "the follow stops on detach")
    assertTrue("private var attached = false" in view, "not attached until attach")
    assertEquals(2, Regex("""(?<!var )\battached = (true|false)""").findAll(view).count(), "attached is set by attach and detach only")
    assertTrue(Regex("""CoroutineScope\(SupervisorJob\(\) \+ Dispatchers\.Main \+ failed\)""").containsMatchIn(view), "the follow's scope has its handler")
  }

  /** A glue file's code: its comment lines and the tails of its line comments gone, so a pin reads what runs. */
  private fun code(text: String): String =
    text.lines().filterNot { it.trim().startsWith("*") || it.trim().startsWith("/*") }.joinToString("\n") { it.substringBefore("//") }

  /** How many times [word] stands in [code] as a whole identifier. */
  private fun uses(code: String, word: String): Int = Regex("""\b$word\b""").findAll(code).count()

  /**
   * The 16:9 camera box shows exactly what viewers get (AGENTS §6). StreamPack 3.2.1's PreviewView does not apply the
   * encode's config to the preview: it asks the camera source for the output size whose AREA is nearest its own
   * view's (javap: `PreviewView.getPreviewSize` -> `CameraSource.getPreviewSize` -> `CameraSizes.getPreviewOutputSize`
   * -> `SizeExtensionsKt.closestTo`, a minimum of |w x h - view w x h|, any shape), and the maintainer says the same in
   * StreamPack#288 ("The video configuration of 1280x720 does not apply to the preview"). Laid out at the box's size,
   * the owner's 2412 x 1080 phone showed content of about 2.24:1 in the 16:9 box (measured); that the camera size
   * picked was 20:9, and that the encode's size now gets the 1280 x 720 stream, are INFERRED from the rule until
   * `dumpsys media.camera` and the `preview-size` record line confirm them. So the view is laid out at the encode's
   * own size (one constant, [Encode], which the encoder reads too) and [PreviewFit] scales it into the box. Each
   * hand-off is pinned: the layout, the box's size reaching the placement, the placement reaching the view, and the
   * encoder reading the same size; and each property the view is set by is written at ONE site (a second write, later
   * or elsewhere, would undo the first and leave its pin green, as `attached` is counted in the test above).
   */
  @Test
  fun `the preview is laid out at the encode's size and scaled into the box, and the encoder reads the same size`() {
    val raw = glue("CapturePreviewView.kt")
    val view = code(raw)
    // Where a line sits is part of the pin: one moved into a function nothing calls is still ONE site, and does nothing.
    val built = body(view, "init {")
    assertEquals(1, Regex("""addView\(preview, LayoutParams\(Encode\.WIDTH, Encode\.HEIGHT\)\)""").findAll(view).count(), "the preview is laid out at the encode's size")
    assertEquals(1, Regex("""addView\(preview, LayoutParams\(Encode\.WIDTH, Encode\.HEIGHT\)\)""").findAll(built).count(), "and that is in init, which runs: $built")
    assertFalse("MATCH_PARENT" in view, "and never at the box's")
    assertEquals(1, uses(view, "addView"), "one child")
    assertEquals(1, uses(view, "LayoutParams"), "laid out once")
    // FIT stays: a box that is not quite 16:9 leaves bars and crops nothing. FILL would crop it.
    assertEquals(1, Regex("""scaleMode = PreviewView\.ScaleMode\.FIT\b""").findAll(view).count(), "FIT")
    assertEquals(1, uses(view, "scaleMode"), "one scale mode, set once")
    assertEquals(0, uses(view, "FILL"), "never FILL")
    // One write site per property the view is set by, so a second write cannot undo the first behind a green pin.
    for (property in listOf("scaleX", "scaleY", "translationX", "translationY", "pivotX", "pivotY", "layoutDirection")) assertEquals(1, uses(view, property), "$property is written at one site")
    // Spec 2026-11-25-zoom-and-metering: a tap's `e.x` and `e.y` read a MotionEvent, and move no view.
    val unread = view.replace(Regex("""\be\.[xy]\b"""), "")
    for (property in listOf("rotation", "rotationX", "rotationY", "translationZ", "alpha", "x", "y", "setScaleX", "setScaleY", "setTranslationX", "setTranslationY", "animate", "setPivotX", "setPivotY", "setLayoutDirection"))
      assertEquals(0, uses(unread, property), "$property: nothing else moves the view")
    assertEquals(1, uses(view, "left"), "`at.left`, once")
    assertEquals(1, uses(view, "top"), "`at.top`, once")
    assertTrue(Regex("""preview\.pivotX = 0f\s+preview\.pivotY = 0f""").containsMatchIn(built), "scaled about its corner, which the placement's left and top assume, set in init: $built")
    assertTrue(Regex("""layoutDirection = LAYOUT_DIRECTION_LTR""").containsMatchIn(built), "laid out from the left in any locale, which the placement's left assumes, set in init: $built")
    val sized = body(view, "override fun onSizeChanged(")
    assertTrue(Regex("""super\.onSizeChanged\(w, h, oldw, oldh\)\s+place\(w, h\)""").containsMatchIn(sized), "the box's size reaches the placement: $sized")
    assertEquals(1, Regex("""(?<!fun )(?<!\.)\bplace\(""").findAll(view).count(), "place is called from onSizeChanged and nowhere else")
    val place = body(view, "private fun place(")
    assertTrue(Regex("""PreviewFit\.place\(boxWidth, boxHeight\)""").containsMatchIn(place), "the placement is PreviewFit's: $place")
    for (line in listOf("preview.scaleX = at.scale", "preview.scaleY = at.scale", "preview.translationX = at.left", "preview.translationY = at.top")) assertTrue(line in place, "$line: $place")
    val adapter = code(glue("StreamerAdapter.kt"))
    assertEquals(1, Regex("""resolution = Size\(Encode\.WIDTH, Encode\.HEIGHT\),""").findAll(adapter).count(), "the encoder reads the same size")
    // The slate is the picture on air while the camera is someone else's: the encode's frame, so the encode's size.
    val slate = code(glue("SlateSource.kt"))
    assertEquals(1, Regex("""Bitmap\.createBitmap\(Encode\.WIDTH, Encode\.HEIGHT, """).findAll(slate).count(), "the slate is the encode's size")
    assertTrue("val left = (Encode.WIDTH - GLYPH) / 2" in slate && "val top = (Encode.HEIGHT - GLYPH) / 2" in slate, "and its glyph is centred in it: $slate")
    for ((name, text) in listOf("CapturePreviewView.kt" to view, "StreamerAdapter.kt" to adapter, "SlateSource.kt" to slate))
      assertFalse(Regex("""\b(1280|720|520|760|480)\b""").containsMatchIn(text), "$name: the encode's size is spelled once, in Encode")
  }

  /**
   * The workaround reads StreamPack 3.2.1's PreviewView by javap (an area rule no release promises), so it names the
   * StreamPack it was read from beside the rule, and that is the one build.gradle pins strictly: a bump that does not
   * re-read `CameraSizes.getPreviewOutputSize` and move the pin reds here (as VendorLines.STREAMPACK does for its regexes).
   */
  @Test
  fun `the preview workaround names the StreamPack it read, and it is the one build_gradle pins`() {
    val gradle = File(src.parentFile, "build.gradle").readText()
    val pinned = Regex("""streampack[^\n]*strictly '([^']+)'""").findAll(gradle).map { it.groupValues[1] }.toList()
    assertEquals(1, pinned.size, "one strict StreamPack pin: $pinned")
    val read = Regex("""const val STREAMPACK = "([^"]+)"""").findAll(glue("PreviewFit.kt")).map { it.groupValues[1] }.toList()
    assertEquals(pinned, read, "PreviewFit.STREAMPACK is build.gradle's StreamPack")
    assertEquals(pinned, listOf(com.seazn.capture.engine.preview.PreviewFit.STREAMPACK), "and it is the constant the glue compiles")
  }

  /**
   * Preview-fill review I-1: the phone's own word on the preview. StreamPack's logger is replaced, so which camera size
   * its PreviewView takes is never seen; the `preview-size` line says what its rule would pick for a view of the encode's
   * size, from the sizes the camera lists for a SurfaceHolder (the class PreviewView asks for). Written when StreamPack
   * reports a camera source open, each time the camera differs from the last one reported, before the open is told on; a failure is one `capture-call-failed`
   * line (`quietly`) and never stops the open being told. Evidence only: nothing acts on it.
   */
  @Test
  fun `I-1 the glue records the sizes the camera lists and the pick of StreamPack's rule, on each camera change, before the open is told`() {
    val adapter = code(glue("StreamerAdapter.kt"))
    val opens = body(adapter, "override fun cameraOpens()")
    assertTrue(Regex("""\.collect \{\s+reportPreviewSizes\(camera\.cameraId\)\s+emit\(camera\.cameraId\)\s+\}""").containsMatchIn(opens), "reported, then told on: $opens")
    assertEquals(2, uses(adapter, "reportPreviewSizes"), "one call site, and the declaration")
    val report = body(adapter, "private suspend fun reportPreviewSizes(")
    assertTrue(Regex("""if \(id == sizedCamera\) return\s+sizedCamera = id""").containsMatchIn(report), "each camera change, not each open: $report")
    assertTrue(Regex("""quietly\("preview-size"\) \{""").containsMatchIn(report), "a failure is a line, never a throw: $report")
    val derived =
      Regex(
        """val map = context\.cameraManager\.getCameraCharacteristics\(id\)\.get\(CameraCharacteristics\.SCALER_STREAM_CONFIGURATION_MAP\)\s+""" +
          """val sizes = map\?\.getOutputSizes\(SurfaceHolder::class\.java\)\.orEmpty\(\)\.map \{ it\.width to it\.height \}\s+""" +
          """calls\.line\(PreviewSizes\.entry\(PreviewSizes\.report\(sizes, wired = true\)\)\)""",
      )
    assertTrue(derived.containsMatchIn(report), "the camera's own characteristics, the sizes StreamPack's PreviewView asks for (a SurfaceHolder's), whole and as (width, height), and the rule's report is the line, wired: the preview sees the 16:9 rule (N30): $report")
    assertTrue(Regex("""sizedCamera = null""").containsMatchIn(body(adapter, "private suspend fun releaseStreamer(end: (RecordEntry) -> Unit)")), "a new capture reports again")
    assertEquals(2, Regex("""\bsizedCamera = """).findAll(adapter).count(), "set by the report and the release only")
  }

  /**
   * N30 (D3 findings design §4; spike notes `docs/specs/2026-10-12-s1-a1-preview-spike.md`): StreamPack 3.2.1's
   * PreviewView sizes its viewfinder from the camera source's `getPreviewSize`, an area-only pick. The view is bound to
   * a provider that shows it the camera through `SixteenNineCamera`, whose one replaced member answers through the pure
   * seam `PreviewSizes.answer` (SixteenNinePreviewTest); every other member is the real source's, by delegation, and the
   * streamer's own input is never wrapped or set, so the encode is untouched (P2). The glue compiles only in the
   * Android build, so its shape is pinned here; the size it gives is the device's to show (Batch 9).
   */
  @Test
  fun `N30 the preview sees the camera through the 16 by 9 rule, and nothing else changes`() {
    val glue = code(glue("SixteenNinePreview.kt"))
    val camera = body(glue, "class SixteenNineCamera(")
    assertTrue(Regex("""class SixteenNineCamera\(\s*private val real: ICameraSource,\s*private val sizes: ListedSizes,\s*private val viewfinder: \(\) -> ViewfinderOutput\?,\s*private val held: \(\) -> Boolean,\s*private val current: \(\) -> Boolean,?\s*\) : ICameraSource by real \{""").containsMatchIn(glue), "the real camera, by delegation")
    assertTrue(Regex("""@OptIn\(InternalStreamPackApi::class\)[^\n]*\n\s*class SixteenNineCamera\(""").containsMatchIn(glue), "3.2.1 marks ICameraSource opt-in to implement (spike §3)")
    // Task 5b: the size, and the preview's five calls, which route the view's surface through our processor.
    assertEquals(6, uses(camera, "override"), "the size and the preview's calls replaced, nothing else: $camera")
    for (call in listOf("setPreview(surface: Surface)", "startPreview(surface: Surface)", "startPreview()", "stopPreview()", "resetPreview()")) {
      assertTrue("override suspend fun $call" in camera, "Task 5b: $call goes through ViewfinderSurfaces: $camera")
    }
    // Fix round 1, ruling 2: the processor is asked only when it routes the viewfinder; else the camera's own preview.
    assertTrue("val input = out?.takeIf(::routes)?.let { routed(it) }" in camera, "routed only when the processor says so: $camera")
    assertTrue(Regex("""if \(out == null \|\| input == null\) \{\s+direct\(out, surface\)\s+return""").containsMatchIn(camera), "otherwise the view's own surface, as before Stage A: $camera")
    // Task 7, carry 7: the camera writes the view's surface only once the processor let it go, by the tested rule.
    val direct = body(camera, "private suspend fun direct(")
    assertTrue(Regex("""val letGo = shift\(out, surfaces\.reset\(\)\)""").containsMatchIn(direct), "the hide first, and its answer kept: $direct")
    assertTrue("ViewfinderRestart.afterHide(letGo, routedInput = fallback != null) == PreviewPath.ROUTED" in direct, "the tested rule decides: $direct")
    assertTrue(direct.indexOf("afterHide") < direct.indexOf("real.setPreview(surface)"), "decided before the camera is given the view's surface: $direct")
    assertTrue("letGo = withContext(Dispatchers.IO) { out.hideViewfinder(held) }" in body(camera, "private suspend fun shift("), "the hide's own answer")
    // Task 7, carry 5: the route moved, so the preview is set again in the tested order, one caller at a time.
    val reroute = body(camera, "suspend fun reroute(onAir: () -> Boolean)")
    assertTrue("ViewfinderRestart.steps(given = surface != null, started = started, routed = routedNow, routes = routes, onAir = air)" in reroute, "the tested steps: $reroute")
    assertTrue("val air = onAir()" in reroute, "on air read once, when the reroute runs: $reroute")
    assertEquals(6, Regex("""turn\.withLock \{""").findAll(camera).count(), "the five preview calls and the reroute, each whole: $camera")
    val factory = code(glue("OverlayProcessorFactory.kt"))
    // Task 7, fix round 1: the route is the session's (core VIEWFINDER_ROUTED since the RootEncoder copy), never the targets.
    assertTrue("fun routesViewfinder(): Boolean = routed()" in factory, "the session's route, read at each set: $factory")
    assertFalse("drawsOn" in factory, "never keyed on the targets, which move at every ready, stale and failure: $factory")
    assertTrue(Regex("""override fun <T> getPreviewSize\(targetSize: Size, targetClass: Class<T>\): Size \{""").containsMatchIn(camera), "the preview's size: $camera")
    assertTrue(Regex("""PreviewSizes\.answer\(sizes\(real\.cameraId, targetClass\)\) \{ real\.getPreviewSize\(targetSize, targetClass\)""").containsMatchIn(camera), "answered by the tested seam, StreamPack's own answer the fallback: $camera")
    val provider = body(glue, "class SixteenNineProvider(")
    assertTrue(Regex("""class SixteenNineProvider\(private val real: IWithVideoSource, scope: CoroutineScope, private val sizes: ListedSizes, private val held: \(\) -> Boolean\) : IWithVideoSource by real \{""").containsMatchIn(glue), "the streamer, by delegation")
    assertTrue(Regex("""object : IVideoInput by real\.videoInput \{\s+override val sourceFlow""").containsMatchIn(provider), "only the source flow is replaced: $provider")
    assertEquals(2, uses(provider, "override"), "videoInput and its sourceFlow, nothing else: $provider")
    assertTrue("SharingStarted.WhileSubscribed()" in provider, "the mirror runs only while the PreviewView collects it: $provider")
    // Fix round 1 (review I1, M1): the identity rules are the tested seams OneFor and ScopedOneFor (OneForTest).
    assertTrue(Regex("""private val cameras = OneFor<ICameraSource, SixteenNineCamera>\(\{ camera -> SixteenNineCamera\(camera, sizes, ::viewfinder, held\) \{ real\.videoInput\.sourceFlow\.value == camera \} \}\) \{\}""").containsMatchIn(provider), "one decorator per real camera, so an unchanged camera reads as unchanged, told whether it is the streamer's camera now: $provider")
    assertTrue(Regex("""private fun viewfinder\(\): ViewfinderOutput\? = real\.videoInput\.processor as\? ViewfinderOutput""").containsMatchIn(provider), "Task 5b: the streamer's own processor, read at each call: $provider")
    assertTrue(Regex("""if \(source is ICameraSource\) cameras\.of\(source\) else source""").containsMatchIn(provider), "every camera through the cache, anything else as it is: $provider")
    assertEquals(1, Regex("""\.stateIn\(""").findAll(glue).count(), "one mirror, on the scope the binding gives the provider")
    val binding = body(glue, "class SixteenNineBinding(")
    assertTrue(Regex("""private val providers = ScopedOneFor<IWithVideoSource, SixteenNineProvider>\(scope\) \{ streamer, own -> SixteenNineProvider\(streamer, own, sizes, held\) \}""").containsMatchIn(binding), "one provider per streamer, each mirror in a scope of its own, cancelled when the streamer is replaced or unbound: $binding")
    assertTrue(Regex("""fun of\(streamer: IWithVideoSource\?\): SixteenNineProvider\? = providers\.of\(streamer\)""").containsMatchIn(binding), "null unbinds through the seam: $binding")
    assertFalse("===" in glue, "no hand-rolled identity cache beside the seams")
    for (call in listOf("setSource(", "setVideoSource(", "startStream(", "configure(")) assertFalse(call in glue, "the glue never calls $call: the encode is the streamer's own")
    assertTrue(Regex("""private val sixteenNine = SixteenNineBinding\(scope, ::onAir\) \{ id, kind -> listed\(id, kind\) \}""").containsMatchIn(code(glue("CapturePreviewView.kt"))), "one binding, over the view's scope, reading on air as the reroute does")
    val listed =
      Regex(
        """private fun listed\(cameraId: String, kind: Class<\*>\): List<Pair<Int, Int>> =\s+try \{\s+listedSizes\(context, cameraId, kind\)\s+""" +
          """\} catch \(e: Exception\) \{\s+if \(sizesFailed != cameraId\) \{\s+sizesFailed = cameraId\s+failed\("sizes", e\)\s+\}\s+emptyList\(\)\s+\}""",
      )
    val view = code(glue("CapturePreviewView.kt"))
    assertEquals(1, listed.findAll(view).count(), "a failed read is one line per camera (review M2), and StreamPack's own pick stands")
    assertTrue(Regex("""@Volatile private var sizesFailed: String\? = null""").containsMatchIn(view), "read on PreviewView's thread, which need not be main")
    assertEquals(1, Regex("""\bsizesFailed = """).findAll(view).count(), "set by the failure only")
    val adapter = code(glue("StreamerAdapter.kt"))
    assertEquals(1, Regex("""\bwired = true\b""").findAll(adapter).count(), "the record says the rule is wired")
    assertEquals(0, Regex("""\bwired = false\b""").findAll(adapter).count(), "and nowhere says it is not")
  }

  /**
   * Review C7 I-2 and M-4: StreamPack opens the camera lazily, at the first preview or the start, so the glue calls
   * no camera held; the run does, once StreamPack reports the source open (the CaptureRun*Test files).
   * Every camera source the glue sets is announced first (`cameras.opening`), so its own open is ours; the open
   * signal is the source's previewing or streaming flow (3.2.1, javap); the readiness reads the open's outcome;
   * and the preview's open failure, which 3.2.1's PreviewView hands its listener, reaches the capture.
   */
  /** Spec 2026-11-24-capture-tuning §3: the glue's half of the operator's capture choices and the antibanding. */
  @Test
  fun `capture tuning - a microphone with no effects of StreamPack's, CBR only where the encoder lists it, AUTO antibanding`() {
    val adapter = glue("StreamerAdapter.kt")
    assertTrue("audioSourceFactory = ClockedMicSource.Factory(calls.line, ending::write)" in adapter, "N66: our own microphone source")
    assertEquals(0, uses(adapter, "MicrophoneSourceFactory"), "never StreamPack's, whose stamps are the newest frame's")
    val mic = code(glue("ClockedMicSource.kt"))
    assertTrue(".setAudioSource(MediaRecorder.AudioSource.CAMCORDER)" in mic, "CAMCORDER, as StreamPack's was asked for")
    for (effect in listOf("AudioEffect", "AcousticEchoCanceler", "NoiseSuppressor", "AutomaticGainControl", "addEffect")) {
      assertFalse(effect in mic, "no effects on the recording ($effect): match sound is the ground's sound, speech is ours")
    }
    assertTrue("getTimestamp(timestamp, AudioTimestamp.TIMEBASE_MONOTONIC)" in mic, "the monotonic clock, video's")
    assertTrue("MicReading(Recording(held), plan, clock, queue, epoch)" in mic, "every real read goes through AudioClock (MicReading, core-tested: N71)")
    assertTrue("val mode = BitrateMode.of(constant, if (constant) EncoderModes.cbrSupported(this) else null)" in adapter, "CBR only where listed")
    assertTrue("EncoderKeys.video(mode).forEach { (key, value) -> setInteger(key, value) }" in adapter, "the keys follow the mode")
    assertFalse("EncoderKeys.VIDEO.forEach" in adapter, "never the fixed keys alone")
    assertTrue("speechEffects.release()" in adapter.substringAfter("private suspend fun releaseStreamer(end: (RecordEntry) -> Unit)").substringBefore("override fun beforeConnect"), "the release drops our effects")
    assertTrue("heldCamera(cameraId)?.let { Antibands.set(it) }" in adapter, "only the source held now, of that id")
    val modes = glue("EncoderModes.kt")
    assertTrue("isBitrateModeSupported(EncoderCapabilities.BITRATE_MODE_CBR)" in modes)
    assertTrue("list.findEncoderForFormat(asPicked)" in modes, "the encoder StreamPack's own lookup would pick")
    assertTrue("setInteger(MediaFormat.KEY_COLOR_FORMAT, CodecCapabilities.COLOR_FormatSurface)" in modes, "with the surface format it adds")
    assertTrue("private val speechEffects = SpeechEffects.create()" in adapter, "the effects are SpeechSet's rule")
    val bands = glue("Antibands.kt")
    assertTrue("withTimeoutOrNull(RESULT_MS) { settings.applyRepeatingSessionSync() }" in bands, "bounded: a stalled session never holds the queue")
    assertTrue("if (!Antibanding.autoListed(available)) return Antibanding.UNAVAILABLE" in bands, "nothing set on a camera without AUTO")
  }

  /**
   * Spec 2026-11-25-zoom-and-metering: the preview reads the pinch and the tap itself and hands each to the capture as an
   * intent; StreamPack 3.2.1's own handlers never run (javap: its pinch sets the zoom of whatever source it holds, its
   * tap runs `FocusMetering.tapToFocus`, which turns focus to AUTO, a lock, and neither asks whether the camera is open).
   * The adapter sets a ratio or a region only on the held source of that id while StreamPack reports it open, and the
   * metering never touches the focus mode, so continuous focus stays.
   */
  @Test
  fun `zoom and metering - the preview's own gestures reach the capture, StreamPack's never run, and only an open camera is set`() {
    val view = glue("CapturePreviewView.kt")
    assertTrue("enableZoomOnPinch = false" in code(view), "StreamPack's pinch stays off")
    assertTrue("enableTapToFocus = false" in code(view), "StreamPack's tap stays off")
    assertEquals(1, Regex("""setOnTouchListener \{ _, event -> gestured\(event\) \}""").findAll(view).count(), "every touch on the picture is ours")
    val gestured = body(view, "private fun gestured(")
    assertTrue(Regex("""pinch\.onTouchEvent\(event\)\s+taps\.onTouchEvent\(event\)""").containsMatchIn(gestured), "both detectors see each event: $gestured")
    assertTrue(gestured.trimEnd().removeSuffix("}").trimEnd().endsWith("return true"), "consumed, so StreamPack's onTouchEvent never runs: $gestured")
    assertTrue("touched(CameraTouch.Pinch(detector.scaleFactor))" in body(view, "override fun onScale("), "the pinch's scale")
    assertTrue("touched(CameraTouch.PinchEnd)" in body(view, "override fun onScaleEnd("), "the gesture's end, which writes the on-air zoom line")
    val scroll = body(view, "override fun onScroll(")
    assertTrue("if (multi || pinch.isInProgress) return true" in scroll, "a pinch's focal move is no pan: $scroll")
    assertTrue("touched(CameraTouch.Drag(-distanceX / preview.width, -distanceY / preview.height))" in scroll, "the finger's move as a share of the picture")
    val pans = glue("Pans.kt")
    assertTrue("settings.set(CaptureRequest.SCALER_CROP_REGION, crop)" in pans && "settings.applyRepeatingSession()" in pans, "the crop goes in the repeating request, no restart")
    assertTrue("settings.set(CaptureRequest.CONTROL_ZOOM_RATIO, frame.ratio)" in pans, "the ratio is the frame's, 1.0")
    assertTrue("SCALER_AVAILABLE_MAX_DIGITAL_ZOOM" in pans, "the zoom range is the digital zoom's")
    // Quick scale (double-tap-and-drag) is on by default: it would zoom with one finger, and its double tap reset metering.
    assertTrue(Regex("""\)\.apply \{ isQuickScaleEnabled = false \}""").containsMatchIn(view), "one finger never zooms")
    assertTrue("Metering.point(e.x / preview.width, e.y / preview.height)?.let { touched(CameraTouch.Tap(it)) }" in body(view, "override fun onSingleTapConfirmed("), "a tap's place on the picture, never a double tap's first")
    assertTrue("touched(CameraTouch.Reset)" in body(view, "override fun onDoubleTap("), "a double tap resets")
    assertTrue(Regex("""private fun touched\(touch: CameraTouch\) = guarded\("touch"\) \{ EngineHost\.capture\(context\)\.touch\(touch\) \}""").containsMatchIn(view), "guarded: nothing here may crash the app (I5)")
    val adapter = glue("StreamerAdapter.kt")
    assertTrue("override fun touch(touch: CameraTouch) = run.touch(touch)" in adapter, "to the run's queue")
    assertTrue("broadcastHeld = { core().broadcastHeld() }" in glue("EngineHost.kt"), "the zoom's lock reads the machine's own word, wired")
    val open = adapter.substringAfter("private fun openCamera(cameraId: String)").take(200)
    assertTrue("heldCamera(cameraId)?.takeIf { it.isPreviewingFlow.value || (it as? IVideoSourceInternal)?.isStreamingFlow?.value == true }" in open, "held, of that id, and open now: $open")
    for (part in listOf("override fun zoomRange(cameraId: String)", "override suspend fun pan(cameraId: String, ratio: Float, centre: PanCentre, frameDegrees: Int)", "override suspend fun meter(cameraId: String, point: MeterPoint?, frameDegrees: Int, ratio: Float, centre: PanCentre)")) {
      assertTrue(Regex("""=\s*openCamera\(cameraId\)|val camera = openCamera\(cameraId\) \?: return false""").containsMatchIn(adapter.substring(adapter.indexOf(part)).take(300)), "$part reads the open camera first")
    }
    assertFalse("setZoomRatio" in code(adapter), "option A: no zoom ratio is ever asked of the camera, zoom is a crop")
    for (file in sources()) {
      val text = code(file.readText())
      for (call in listOf("tapToFocus", "onTap(", "onPinch(", "CONTROL_AF_MODE", "setAutoMode(", "CONTROL_AF_TRIGGER")) assertFalse(call in text, "${file.name}: $call")
    }
    val meters = glue("Meters.kt")
    assertTrue("settings.set(CaptureRequest.CONTROL_AF_REGIONS, arrayOf(rectangle(focus)))" in meters, "focus where tapped")
    assertTrue("settings.set(CaptureRequest.CONTROL_AE_REGIONS, arrayOf(rectangle(exposure)))" in meters, "exposure where tapped")
    assertTrue("settings.applyRepeatingSession()" in meters, "StreamPack's set only sets the key: the request is applied")
  }

  @Test
  fun `I-2 M-4 the glue holds no camera before StreamPack opens it, announces each camera source, and reads its open`() {
    val adapter = glue("StreamerAdapter.kt")
    assertEquals(listOf("cameras.held(null)"), Regex("""cameras\.held\([^)]*\)""").findAll(adapter).map { it.value }.toList(), "only the release sets what is held")
    assertFalse("sessionStarted" in adapter, "the run starts the camera's session, at the build")
    assertEquals(1, Regex("""return Built\.Ready\(id\b""").findAll(adapter).count(), "the build names the camera it asked for")
    val sources = Regex("""setVideoSource\(CameraSourceFactory\((\w+)\)\)""").findAll(adapter).toList()
    assertEquals(3, sources.size, "the switch, the reopen and the slate's end")
    for (source in sources) {
      val before = adapter.substring(0, source.range.first)
      val announced = Regex("""cameras\.opening\((\w+)\)""").findAll(before).lastOrNull()
      assertEquals(source.groupValues[1], announced?.groupValues?.get(1), "announced before it is set: ${source.value}")
      assertFalse("setVideoSource(" in before.substring(announced!!.range.last), "nothing set between: ${source.value}")
    }
    assertTrue("(camera as? IVideoSourceInternal)?.isStreamingFlow" in adapter, "the start's open is an open too")
    assertTrue("combine(camera.isPreviewingFlow, streaming) { previewing, streams -> previewing || streams }" in adapter, "previewing or streaming")
    // F-S4-1: each time it turns open, so a camera lost on air reads ready again once StreamPack's start reopens it.
    // Preview-fill I-1: its preview-size line is written first, on each camera change (pinned by its own rule below).
    val eachOpen = Regex("""previewing \|\| streams \}\s+\.distinctUntilChanged\(\)\s+\.filter \{ it \}\s+\.collect \{\s+reportPreviewSizes\(camera\.cameraId\)\s+emit\(camera\.cameraId\)\s+\}""")
    assertTrue(eachOpen.containsMatchIn(adapter), "the source's id, each time it turns open")
    assertTrue("cameras.ready(held.videoInput.sourceFlow.value is ICameraSource)" in adapter, "the readiness reads the open's outcome")
    assertTrue("cameras.openFailed(camera.cameraId, busy(failure))?.let(calls.report)" in adapter, "a failed open is heard, a busy one told")
    val view = glue("CapturePreviewView.kt")
    val failed = Regex("""override fun onPreviewFailed\(t: Throwable\) \{\s+failed\("open", t\)\s+guarded\("open"\) \{ EngineHost\.capture\(context\)\.previewFailed\(t\) \}""")
    assertEquals(1, failed.findAll(view).count(), "the preview's open failure is recorded and reaches the capture, guarded")
  }

  /**
   * N45: the slate goes on air with silent audio and comes down with the mic back (decision 7). On air the reopen
   * swaps our camera back in before the machine takes the slate down (CaptureRun: `ReopenCamera`, then
   * `Slate(false)` once the reopen is answered), so the slate's end finds a camera source already: nothing returns
   * between the source check and the mic, or it stayed silent for the rest of the broadcast. Review M2: the mic comes
   * back after the swap to our camera, never over the slate; it goes silent before the slate goes up.
   */
  @Test
  fun `N45 the slate's end gives the mic back after our camera is the source, even when the reopen already swapped it in`() {
    val slate = body(glue("StreamerAdapter.kt"), "override suspend fun slate(on: Boolean)")
    val mute = slate.indexOf("if (on) held.audioInput.isMuted = true")
    val check = slate.indexOf("val onSlate = held.videoInput.sourceFlow.value !is ICameraSource")
    val swap = slate.indexOf("held.setVideoSource(CameraSourceFactory(it))")
    val unmute = slate.indexOf("if (!on) held.audioInput.isMuted = false")
    assertTrue(mute in 0 until check, "silent before the slate goes up: $slate")
    assertTrue(check in 0 until swap && swap < unmute, "the mic back after the swap to our camera: $slate")
    assertFalse(Regex("""\breturn\b""").containsMatchIn(code(slate.substring(check, unmute))), "nothing returns before the mic: $slate")
    assertEquals(2, Regex("""\bisMuted\b""").findAll(glue("StreamerAdapter.kt")).count(), "only the slate sets it")
  }

  /**
   * N45 I1 (fix round 1): a take is probed while the slate is up, with Camera2's own open of our camera, never beside
   * a camera source of StreamPack's; the probe answers once the device is closed, closes every device it gets, and is
   * bounded. CameraWatch tells the probe at once on a camera's available and on Camera2's change of access
   * priorities, each guarded, so a throw is recorded, never fatal on the main looper.
   */
  @Test
  fun `N45 I1 the take's probe opens our camera with Camera2 beside no source of ours, bounded, and CameraWatch nudges it`() {
    val adapter = glue("StreamerAdapter.kt")
    assertTrue("private val probe = CameraProbe(context.cameraManager, context.mainExecutor)" in adapter, "one probe")
    val parts = body(adapter, "override suspend fun probeCamera(): Probe?")
    val guard = parts.indexOf("if (held.videoInput.sourceFlow.value is ICameraSource) return null")
    assertTrue(guard in 0 until parts.indexOf("return probe.open(id)"), "never beside StreamPack's camera source: $parts")
    assertTrue("fun cameraMayBeFree() = run.mayBeFree()" in adapter, "the watch's word reaches the run")

    val probe = glue("CameraProbe.kt")
    val answer = probe.indexOf("withTimeoutOrNull(Probe.BOUND_MS) { closed.await() }?.let { return it }")
    val settle = probe.indexOf("withTimeoutOrNull(Probe.SETTLE_MS) { closed.await() }")
    val timeout = probe.indexOf("return Probe.Refused(\"timeout\")")
    assertTrue(answer in 0 until settle && settle < timeout, "bounded, and a timed-out open's close awaited, bounded, before the queue moves on (R1-M2)")
    for (callback in listOf("onOpened(device: CameraDevice)", "onDisconnected(device: CameraDevice)", "onError(device: CameraDevice, error: Int)")) {
      assertTrue("device.close()" in body(probe, "override fun $callback"), "$callback closes the device")
    }
    assertTrue("override fun onClosed(device: CameraDevice) {" in probe && "closed.complete(" in body(probe, "override fun onClosed(device: CameraDevice)"), "answered once closed")
    assertTrue(Regex("""catch \(e: CameraAccessException\) \{\s+return Probe\.refusedOnAccess\(e\.reason\)""").containsMatchIn(probe), "a refused open is an answer")

    val watch = glue("CameraWatch.kt")
    assertTrue(Regex("""override fun onCameraAvailable\(cameraId: String\) \{\s+guarded \{ rule\.available\(cameraId, SystemClock\.elapsedRealtime\(\)\) \}\s+guarded \{ nudged\(\) \}""").containsMatchIn(watch), "an available nudges, guarded")
    assertTrue("override fun onCameraAccessPrioritiesChanged() = guarded { nudged() }" in watch, "Camera2's priorities nudge, guarded")
  }

  /**
   * Device fix round, item (c): StreamPack 3.2.1's `VideoInput.setSource` skips a camera source of the same id
   * (`CameraSourceFactory.isSourceEquals`, javap), so the reopen's swap opens a camera only from the slate. Over a
   * camera source it answers false before announcing or setting anything, never a silent true; with nothing on air
   * the run builds the camera afresh instead (the CaptureRun*Test files).
   */
  @Test
  fun `(c) the reopen's swap opens only from the slate, and answers false over a camera source`() {
    val reopen = body(glue("StreamerAdapter.kt"), "override suspend fun reopenCamera()")
    val refusal = Regex("""if \(held\.videoInput\.sourceFlow\.value is ICameraSource\) return false""").find(reopen)
    assertNotNull(refusal, "a camera source held is no swap: $reopen")
    val announced = reopen.indexOf("cameras.opening(id)")
    val set = reopen.indexOf("held.setVideoSource(CameraSourceFactory(id))")
    assertTrue(refusal.range.last < reopen.indexOf("cameras.selfChange(") && refusal.range.last < announced && announced < set, "refused before anything is announced or set: $reopen")
  }

  /**
   * Session 7, F-S7-1: every SRT start failed `IndexOutOfBoundsException: Index 0 out of bounds for length 0`.
   * StreamPack 3.2.1's `TsMuxer.addStreams(configs)` is `addStreams(services[0], configs)` (javap), and only
   * StreamPack's own factories add a service: `SrtEndpointFactory` at creation, `DynamicEndpoint` at open from the
   * descriptor's `TSServiceInfo`. Ours built a bare `TsMuxer()`, so the descriptor's `serviceInfo` was read by
   * nothing. Reproduced and cleared on the JVM against 3.2.1's bytecode (task-C7-report.md). The muxer holds the
   * service from its creation; `CompositeEndpoint` never releases it (only its streams, at a stop), so every attempt
   * finds it. The descriptor names the same service.
   */
  @Test
  fun `F-S7-1 the SRT endpoint's TS muxer holds the service before any stream is added`() {
    val factory = glue("CaptureEndpointFactory.kt")
    assertTrue("private val service: TSServiceInfo," in factory, "the factory is given the service")
    assertEquals(listOf("CompositeEndpoint(TsMuxer().apply { addService(service) }, sink)"), Regex("""CompositeEndpoint\([^\n]*""").findAll(factory).map { it.value }.toList())
    val adapter = glue("StreamerAdapter.kt")
    assertTrue("CaptureEndpointFactory(tally, sink, RtmpDispatcher.create(), clock, SERVICE, encoder)" in adapter, "the adapter's one service")
    assertEquals(listOf("serviceInfo = SERVICE"), Regex("""serviceInfo = \w+""").findAll(adapter).map { it.value }.toList(), "the descriptor names the same")
  }

  /**
   * Session 7, item 2: the Link poller asked the SRT sink alone, so RTMPS had no reading and every beat's
   * `bitrateKbps` was null. An RTMPS attempt is begun at its start and ended at a stop, a release or an SRT start
   * ([RtmpsLink], whose gating core's tests run), and read from the RTMP endpoint the factory built last.
   */
  @Test
  fun `item 2 the link is read on RTMPS too, from the RTMP endpoint, for the RTMPS attempt only`() {
    val adapter = glue("StreamerAdapter.kt")
    assertTrue("override fun link(attemptId: Int) = sink.counters(attemptId) ?: rtmps.counters(attemptId, endpoints::rtmpMetrics)" in adapter, "both transports")
    val start = body(adapter, "override suspend fun start(connect: Command.Connect)")
    val srt = start.indexOf("is SrtTarget ->")
    val rtmp = start.indexOf("is RtmpsTarget ->")
    assertTrue(srt in 0 until rtmp, start)
    assertTrue(start.indexOf("rtmps.end()") in srt until rtmp, "an SRT start ends any RTMPS reading: $start")
    val begun = start.indexOf("rtmps.begin(connect.attemptId)")
    assertTrue(begun > rtmp && begun < start.indexOf("held.startStream(target.url"), "begun before the RTMPS start: $start")
    for (signature in listOf("private suspend fun stopStreamer(drain: Boolean, end: (RecordEntry) -> Unit)", "private suspend fun releaseStreamer(end: (RecordEntry) -> Unit)")) {
      assertTrue("rtmps.end()" in body(adapter, signature), "$signature ends it")
    }
    val factory = glue("CaptureEndpointFactory.kt")
    assertTrue("rtmp = rtmpEndpoint as? RtmpEndpoint" in factory, "the factory keeps the RTMP endpoint it built")
    assertTrue("RtmpsMetrics(it.bytesWritten, it.packetsWritten, it.packetsWriteDropped, it.packetsWriteLost)" in factory, "its counters, field for field")
  }

  /**
   * C7u, StreamPack#302: our SRT sink sends as StreamPack 3.2.1's SrtSink does, with srtdroid's
   * non-blocking `trySend` through [com.seazn.capture.engine.srt.connect.SrtConnection.send], whose rules
   * core's tests run; a blocking `send` would stall the encoder again under backpressure. Its drops reach
   * the link's sender drops, and its lines the record, from the adapter's own `calls.line`.
   */
  @Test
  fun `302 the SRT sink sends with trySend through the connection, never the blocking send, and its drops are wired`() {
    val sink = glue("SeaznSrtSink.kt")
    assertEquals(1, Regex("""connection\.send \{ held\.trySend\(packet\.buffer, msgCtrl\(packet\)\) \}""").findAll(sink).count(), "one send, through the connection")
    assertEquals(1, Regex("""\.trySend\(""").findAll(sink).count(), "no other trySend call")
    assertEquals(emptyList(), Regex("""\.send\(""").findAll(sink).map { it.value }.toList(), "srtdroid's suspend send blocks the encoder (#302)")
    assertTrue("stats.pktSndDropTotal.toLong() + connection.sendDropped" in sink, "the full-buffer drops reach the link's sender drops")
    assertTrue("SrtConnection(signals, report, line, SystemClock::elapsedRealtime)" in sink, "the connection's lines and monotonic clock")
    assertTrue("connection.release(drainNext, held != null) { held?.close() }" in sink, "the sink's close is marked, so a send failing on it is no cut")
    assertTrue(
      "signals, calls.report, calls.line)" in glue("StreamerAdapter.kt").substringAfter("SeaznSrtSink("),
      "the adapter hands the sink the record's line",
    )
  }

  /**
   * Stall fix B (N55): the sink lets libsrt stamp each packet as it sends it, never with the capture time, so a phone-side
   * hold does not spend the 2 s TSBPD budget before the packet leaves. A connection starts at its first keyframe through
   * [com.seazn.capture.engine.srt.connect.SrtStartGate], whose rule core's tests run (`SrtStartGateTest`); this pins its
   * wiring: reset on every connect before the socket is held, asked on every write, and StreamPack's capture-clock drop gone.
   */
  @Test
  fun `N55 the SRT sink never sends a capture time and starts each connection at a keyframe`() {
    val sink = code(glue("SeaznSrtSink.kt"))
    assertEquals(0, uses(sink, "srcTime"), "libsrt stamps at send")
    assertEquals(0, uses(sink, "connectionTime"), "no capture-clock drop")
    assertTrue("private val startGate = SrtStartGate(line, SystemClock::elapsedRealtime)" in sink, "one gate per sink, with the record's line")
    val held = body(sink, "override suspend fun openImpl(")
    val reset = held.indexOf("startGate.connected()")
    assertTrue(reset in 0 until held.indexOf("socket = opened"), "reset before the socket is held, so no write sees the old gate: $held")
    val write = body(sink, "override suspend fun write(packet: Packet)")
    val gate = write.indexOf("if (!startGate.admits(packet.buffer)) return -1")
    assertEquals(0, uses(write, "isFirstPacketFrame"), "review C1: 3.2.1 sets it for one-TS-packet frames only")
    assertTrue("startGate.closed()" in body(sink, "override suspend fun close()"), "a connection that never opened says so at the close")
    assertTrue(gate in 0 until write.indexOf("connection.send"), "asked before the send: $write")
  }

  /**
   * Stall fix D: each video frame's capture→endpoint lag goes to [PipelineLag], whose rule core's tests run
   * (`PipelineLagTest`), and its answer is the `pipeline-lag` line; a new attempt starts its seconds afresh.
   */
  @Test
  fun `stall fix D the capture clock writes each second's lag over 500 ms, and forgets it at a new attempt`() {
    val clock = code(glue("CaptureClockLine.kt"))
    assertTrue("private val lag = PipelineLag()" in clock)
    val frame = body(clock, "fun videoFrame(ptsUs: Long)")
    val said = frame.indexOf("lag.frame(wallNowMs - epochMs, wallNowMs)?.let(::lagged)")
    assertTrue(said in 0 until frame.indexOf("if (!firstPending) return"), "every frame, not only an attempt's first: $frame")
    assertTrue("lag.newAttempt()" in body(clock, "fun newAttempt()"))
  }

  /**
   * N62: the `srt-stats` window's rule and line are core's (`SrtStatsLineTest`); this pins its two inputs from the glue.
   * Each `pipeline-lag` line is reported as [com.seazn.capture.engine.core.Input.PipelineLagged], after the line, with the
   * adapter's own report; and the SRT reading carries libsrt's send-buffer bytes, a negative reading as none.
   */
  @Test
  fun `N62 a pipeline-lag line opens the srt-stats window, and the SRT reading carries the send buffer's bytes`() {
    val clock = code(glue("CaptureClockLine.kt"))
    val lagged = body(clock, "private fun lagged(entry: RecordEntry)")
    val written = lagged.indexOf("line(entry)")
    assertTrue(written >= 0 && written < lagged.indexOf("report(Input.PipelineLagged)"), "the line, then the core's word: $lagged")
    assertTrue("private val clock = CaptureClockLine(calls.line, calls.report)" in code(glue("StreamerAdapter.kt")), "the adapter's report")
    val counters = body(code(glue("SeaznSrtSink.kt")), "fun counters(forAttempt: Int): LinkCounters?")
    assertTrue("stats.byteSndBuf.takeIf { it >= 0 }," in counters, "libsrt's byteSndBuf, never a negative reading: $counters")
  }

  /**
   * N57: the pad's rule is core's ([TsPad], `TsPadTest`) and its count is [com.seazn.capture.engine.srt.connect.TsPadTally]'s
   * (`TsPadTallyTest`); this pins the seam. The SRT path, and only it, is wrapped: TsMuxer and our sink inside, the
   * router and the counting outside. A small AVC frame is padded by the key flag's rule and a small AAC one by the fill
   * rule; anything else, or nothing to pad, goes on as it came. A padded frame goes on as StreamPack's own copy, the
   * added bytes are read before the encoder's frame is closed, and that frame is closed once, in a `finally`, by this
   * endpoint alone. The sink counts each connection from its connect, after the gate's, and says it at its close.
   */
  @Test
  fun `N57 the SRT path pads a frame that fits one TS packet, closes the encoder's frame once, and counts per connection`() {
    val factory = code(glue("CaptureEndpointFactory.kt"))
    assertTrue("val srt = PaddedTsEndpoint(muxed, sink::padded)" in factory, factory)
    assertTrue("val muxed = CompositeEndpoint(TsMuxer().apply { addService(service) }, sink)" in factory, "the TS path inside")
    assertTrue("CountingEndpoint(RoutingEndpoint(srt, rtmpEndpoint), tally, clock, encoder, keyFrameWritten)" in factory, "RTMPS outside it")
    val write = body(code(glue("PaddedTsEndpoint.kt")), "override suspend fun write(frame: Frame, streamPid: Int)")
    assertTrue("== MediaFormat.MIMETYPE_VIDEO_AVC" in write && "== MediaFormat.MIMETYPE_AUDIO_AAC" in write, write)
    assertTrue("if (video) TsPad.h264(frame.rawBuffer, frame.isKeyFrame) else if (audio) TsPad.aac(frame.rawBuffer) else null" in write, write)
    assertTrue("?: return inner.write(frame, streamPid)" in write, "unpadded frames go on as they came")
    val added = write.indexOf("val added = bigger.remaining() - frame.rawBuffer.remaining()")
    val tried = write.indexOf("inner.write(frame.copy(rawBuffer = bigger), streamPid)")
    val closed = write.indexOf("} finally {\n      frame.close()\n    }")
    val said = write.indexOf("padded(video, added)")
    assertTrue(added in 0 until tried && tried < closed && closed < said, "read, write the copy, close in finally, then count: $write")
    assertEquals(1, Regex("""\.close\(\)""").findAll(write).count(), "the encoder's frame, once")
    val sink = code(glue("SeaznSrtSink.kt"))
    val open = body(sink, "override suspend fun openImpl(")
    val gate = open.indexOf("startGate.connected()")
    assertTrue(gate >= 0 && gate < open.indexOf("padTally.connected()"), "each connection counted from its connect: $open")
    assertTrue("padTally.closed()" in body(sink, "override suspend fun close()"))
    assertTrue("fun padded(video: Boolean, added: Int) = padTally.padded(video, added)" in sink)
  }

  /**
   * N63: the PCR's rule is core's ([com.seazn.capture.engine.srt.connect.TsPcrRewriter], `TsPcrRewriterTest`); this
   * pins the seam. One rewriter per sink, with the record's line; each connection counted from its connect, after the
   * gate's and before the socket is held; every admitted packet rewritten once, after the start gate and before the send,
   * so what libsrt reads carries the new PCR; the line said at the close. The send itself stays as `302` pins it.
   */
  @Test
  fun `N63 the SRT sink rewrites each PCR after the gate and before the send, and says it per connection`() {
    val sink = code(glue("SeaznSrtSink.kt"))
    assertTrue("private val pcr = TsPcrRewriter(line)" in sink, "one rewriter per sink, with the record's line")
    val open = body(sink, "override suspend fun openImpl(")
    val counted = open.indexOf("pcr.connected()")
    assertTrue(open.indexOf("startGate.connected()") in 0 until counted && counted < open.indexOf("socket = opened"), "from its connect: $open")
    val write = body(sink, "override suspend fun write(packet: Packet)")
    val rewritten = write.indexOf("pcr.rewrite(packet.buffer)")
    assertTrue(write.indexOf("if (!startGate.admits(packet.buffer)) return -1") in 0 until rewritten, "after the gate: $write")
    assertTrue(rewritten < write.indexOf("connection.send"), "before the send: $write")
    assertEquals(1, Regex("""\.rewrite\(""").findAll(write).count(), "once a packet")
    assertTrue("pcr.closed()" in body(sink, "override suspend fun close()"), "the line at the close")
  }

  /**
   * N65: the media count's rule is core's ([com.seazn.capture.engine.srt.connect.MediaTally], `MediaTallyTest`); this pins
   * the seam. One count per sink; each connection counted from its connect, after the gate's and before the socket is
   * held; every packet the muxer hands the sink counted once, before the start gate, so a gate's drop, a full send buffer
   * and SRT's retransmits never change it; and the Link poller's reading carries it as the media bytes.
   */
  @Test
  fun `N65 the SRT sink counts every packet the muxer hands it, before the gate, and the reading carries the count`() {
    val sink = code(glue("SeaznSrtSink.kt"))
    assertTrue("private val media = MediaTally()" in sink, "one count per sink")
    val open = body(sink, "override suspend fun openImpl(")
    val counted = open.indexOf("media.connected()")
    assertTrue(open.indexOf("startGate.connected()") in 0 until counted && counted < open.indexOf("socket = opened"), "from its connect: $open")
    val write = body(sink, "override suspend fun write(packet: Packet)")
    val wrote = write.indexOf("media.wrote(packet.buffer.remaining())")
    assertTrue(write.indexOf("val held = socket ?: throw") in 0 until wrote, "a write with a socket held: $write")
    assertTrue(wrote < write.indexOf("if (!startGate.admits(packet.buffer)) return -1"), "before the gate: $write")
    assertEquals(1, Regex("""media\.wrote\(""").findAll(sink).count(), "once a packet")
    val counters = body(sink, "fun counters(forAttempt: Int): LinkCounters?")
    assertTrue("mediaBytes = media.bytes," in counters, "the reading carries it: $counters")
  }

  /**
   * Stall fix A (the on-air stall diagnosis §4 A): the media path's threads are scheduled through a lock, a wake and a
   * focus change. The threads the app owns (the SRT sink's, RTMP's) are [com.seazn.capture.engine.threads.MediaThreads]
   * at video priority, whose rule core's tests run (`MediaThreadsTest`); StreamPack's own (the encoders' output, the
   * collector that runs the muxer and the sink's send, the GL thread, the microphone's) are pinned through the streamer's
   * dispatcher provider. This pins the wiring, which only the device proves.
   */
  @Test
  fun `stall fix A the media path runs on video and audio priority threads, never the shared pools`() {
    val adapter = code(glue("StreamerAdapter.kt"))
    assertTrue(
      "SeaznSrtSink(MediaThreads.pool(2, \"srt-io-\", Process.THREAD_PRIORITY_VIDEO, Process::setThreadPriority).asCoroutineDispatcher(), signals, calls.report, calls.line)" in adapter,
      "the sink's own two threads at video priority",
    )
    assertEquals(0, uses(adapter, "limitedParallelism"), "no shared IO pool for the sink")
    assertTrue(
      "LooperDispatchers(Process.THREAD_PRIORITY_AUDIO, Process.THREAD_PRIORITY_VIDEO, ::encoderDispatch)" in adapter,
      "StreamPack's media threads, pinned, through ours (N66)",
    )
    val looper = code(glue("LooperDispatchers.kt"))
    assertTrue("DispatcherProvider(audioThreadPriority = audioPriority, videoThreadPriority = videoPriority)" in looper, "StreamPack's own for every media thread")
    assertEquals(1, uses(adapter, "dispatcherProvider = dispatchers"), "the one streamer is built with them")
    assertEquals(1, adapter.split("cameraSingleStreamer(").size - 1, "and there is one streamer")
    val rtmp = code(glue("RtmpDispatcher.kt"))
    assertTrue(
      "MediaThreads.pool(2, \"rtmp-io-\", Process.THREAD_PRIORITY_VIDEO, Process::setThreadPriority, TlsGuard.handler(previous = null))" in rtmp,
      "RTMP's two threads at video priority, each keeping the TLS guard",
    )
    val overlay = code(glue("OverlayProcessorFactory.kt"))
    assertTrue("dispatcherProvider.createVideoHandlerExecutor(THREAD_NAME_GL)" in overlay, "the GL thread at the provider's video priority")
  }

  /**
   * N66: StreamPack 3.2.1 makes both codecs inside `withContext(dispatcherProvider.default)` (EncodingPipelineOutput's
   * `withContextMutex`) and sets their callback with no handler, so the events go to the making thread's looper, else
   * main. Our provider's `default` is a looper thread at video priority; every other dispatcher is StreamPack's, and the
   * encoders' own are only watched, to say once a broadcast which thread their events came on.
   *
   * N72 (R-528Z, build 1580): that looper lives for the process and is never quit. Quit after a Stop's release, the old
   * streamer's CameraSource, still the preview view's source, dispatched its stopPreview onto a dead looper at the
   * viewfinder's rebuild; kotlinx cancelled the job, the new camera was never previewed, and the next Go live sent black.
   * Every StreamPack object made with the provider (CameraSource and its controller, both codecs, the pipeline) captures
   * `default` and may dispatch onto it after its streamer is released. Such a late call runs now: a stop or reset finds the
   * released controller's outputs cleared, but a set then start would add the output again and reopen the camera, so the
   * release retires its camera first (review 2 I1 and its re-review, the next rules but one). The callbacks' thread is
   * device-only.
   */
  @Test
  fun `N72 the codecs are made on one media looper that lives for the process, never main, never quit`() {
    val looper = code(glue("LooperDispatchers.kt"))
    assertTrue("HandlerThread(DEFAULT_THREAD, Process.THREAD_PRIORITY_VIDEO).apply { start() }" in looper, "a looper thread at video priority, whoever makes it (review 2 m6)")
    assertTrue("override val default: CoroutineDispatcher = Handler(mediaLooper()).asCoroutineDispatcher(DEFAULT_THREAD)" in looper, "StreamPack's default runs on the one looper")
    assertEquals(1, looper.split("HandlerThread(").size - 1, "made in one place")
    assertTrue(Regex("""@Synchronized\s+fun mediaLooper\(\): Looper\s+=\s+\(shared \?: HandlerThread""").containsMatchIn(looper), "made at most once, for the process, under the companion's lock")
    assertTrue("private var shared: HandlerThread? = null" in looper, "held by the companion, never by a streamer")
    assertTrue(".apply { start() }.also { shared = it }).looper" in looper, "kept once made, so the next streamer finds it")
    for (quit in listOf(".quit()", ".quitSafely()", "fun close(")) assertFalse(quit in looper, "never quit: $quit")
    assertTrue("const val ENCODER = \"encoder-\"" in looper, "StreamPack's encoder dispatchers' name (DispatcherProvider.THREAD_NAME_ENCODER_PREFIX)")
    assertTrue("if (componentName == ENCODER) watched(it, video = false)" in looper, "the audio encoder's dispatcher is watched")
    assertTrue("if (componentName == ENCODER) watched(it, video = true)" in looper, "the video encoder's dispatcher is watched")
    assertTrue("encoderDispatch(video, Thread.currentThread().name)\n      delegate.dispatch(context, block)" in looper, "the dispatching thread, then StreamPack's own")
    val adapter = code(glue("StreamerAdapter.kt"))
    assertFalse("mediaDispatchers" in adapter, "nothing holds a streamer's dispatchers to quit them")
    assertFalse(".close()" in body(adapter, "override suspend fun build("), "a failed build quits nothing")
    assertTrue("threads.arm()" in body(adapter, "override suspend fun afterBroadcast()"), "each broadcast says its threads")
    assertTrue("private fun encoderDispatch(video: Boolean, thread: String) = threads.seen(video, thread)?.let(calls.line)" in adapter)
  }

  /**
   * N72: no dispatcher or thread we hand to StreamPack is quit while a StreamPack object may still hold it. The RTMP and
   * SRT IO pools are the adapter's, made once with it and never shut down; the GL thread is the processor's own, made by
   * the provider and quit by the processor's own release, StreamPack's DefaultSurfaceProcessor's rule (3.2.1).
   */
  @Test
  fun `N72 no dispatcher handed to StreamPack is shut down under it`() {
    for (name in listOf("StreamerAdapter.kt", "LooperDispatchers.kt", "RtmpDispatcher.kt", "RtmpDispatcherProvider.kt", "CaptureEndpointFactory.kt", "MediaThreads.kt")) {
      val src = code(glue(name))
      for (stop in listOf(".shutdown()", ".shutdownNow()", ".quit()", ".quitSafely()")) assertFalse(stop in src, "$name: $stop")
    }
    val adapter = code(glue("StreamerAdapter.kt"))
    assertTrue("private val endpoints = CaptureEndpointFactory(tally, sink, RtmpDispatcher.create(), clock, SERVICE, encoder)" in adapter, "RTMP's pool made once, with the adapter")
    assertEquals(1, adapter.split("MediaThreads.pool(").size - 1, "and the SRT sink's")
  }

  /**
   * N74 (R-ZEE5): the audio codec is asked for an input buffer of [MicPlan.INPUT_READS] reads, after StreamPack 3.2.1's
   * own `max-input-size` 0 (javap: the key is set, then `customize` runs), so a take from the mic's queue can hand a
   * starved encoder its backlog in one round trip; the take is the queue's (MicQueueJoinTest).
   */
  @Test
  fun `N74 the audio codec takes a backlog's reads in one buffer`() {
    val adapter = code(glue("StreamerAdapter.kt"))
    assertTrue("customize = { setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, MicPlan.inputBytes(AUDIO_BYTES_PER_FRAME)) }" in adapter, "asked of the codec")
    assertTrue("private const val AUDIO_BYTES_PER_FRAME = 4" in adapter && "channelConfig = AudioFormat.CHANNEL_IN_STEREO" in adapter && "byteFormat = AudioFormat.ENCODING_PCM_16BIT" in adapter, "4 bytes: stereo 16-bit")
    val fill = body(code(glue("ClockedMicSource.kt")), "override fun fillAudioFrame(")
    assertTrue("queue.take(buffer, plan.waitNanos, plan.startWaitNanos)" in fill, "the codec's whole buffer goes to the take: $fill")
  }

  /** N74 B: the media looper's priority is read and set again on the looper itself at every streamer's build (KeptPriorityTest). */
  @Test
  fun `N74 B media-default is kept at video priority at each build`() {
    val looper = code(glue("LooperDispatchers.kt"))
    assertTrue(".apply { start() }.also { shared = it }).looper.also(::keepPriority)" in looper, "each mediaLooper() call, so each build")
    val keep = body(looper, "private fun keepPriority(")
    assertTrue("Handler(looper).post {" in keep, "on the looper's own thread: $keep")
    assertTrue("KeptPriority.keep(Process.THREAD_PRIORITY_VIDEO, { Process.getThreadPriority(Process.myTid()) }, Process::setThreadPriority)" in keep, keep)
    assertTrue("Logger.w(" in keep, "what was found is said")
    assertTrue("shared?.looper?.let(::keepPriority)" in body(looper, "fun keepMediaPriority()"), looper)
    val start = body(code(glue("StreamerAdapter.kt")), "override suspend fun start(connect: Command.Connect): Boolean")
    val started = start.lastIndexOf("held.startStream(")
    assertTrue(started >= 0 && start.indexOf("LooperDispatchers.keepMediaPriority()") > started, "review N74 M4: after the codecs start: $start")
  }

  /**
   * Review N74 I2: the device round can tell the codec ignoring the size, jitter refusing joins and the join working
   * apart: the AAC encoder's name at each start, the input buffer granted at the first take after one, and the takes'
   * counts a minute (MicQueueJoinTest), as `vendor-log` lines with counts and names only.
   */
  @Test
  fun `N74 the device round's lines - the encoder, the buffer granted, the takes`() {
    val start = body(code(glue("StreamerAdapter.kt")), "override suspend fun start(connect: Command.Connect): Boolean")
    assertTrue("Logger.w(\"StreamerAdapter\", \"Audio encoder: \${runCatching { held.audioEncoder?.info?.name }.getOrNull() ?: \"unknown\"}\")" in start, start)
    val mic = code(glue("ClockedMicSource.kt"))
    val fill = body(mic, "override fun fillAudioFrame(buffer: ByteBuffer): Long")
    val said = fill.indexOf("Audio input buffer: \${buffer.capacity()} bytes, asked \${plan.readBytes * MicPlan.INPUT_READS}")
    assertTrue(said in 0 until fill.indexOf("queue.take("), "before the take fills it: $fill")
    assertTrue("capacityToSay = false" in fill && "queue.joinReport(SystemClock.elapsedRealtime())?.let(::reportJoins)" in fill, fill)
    assertTrue("capacityToSay = true" in body(mic, "override suspend fun startStream()"), "once a start")
    assertTrue("queue?.joinFlush()?.let { endLine(it.entry(TAG)) }" in body(mic, "private fun flushGaps()"), "a stop says what it holds, as a line about the broadcast (N76)")
    assertTrue("private fun reportJoins(report: MicQueue.JoinReport) = Logger.w(TAG, report.line())" in mic, "a vendor-log line, MicQueueJoinTest's words")
  }

  /**
   * N75: a broadcast's Stop or End (CaptureRun's `stopBroadcast`, CaptureRunAttemptTest) drains the SRT socket its close
   * closes, on the sink's own IO threads, never main or the media looper; every other close is at once, and the flag
   * never outlives the stop that set it (an RTMPS close never reaches the sink).
   */
  @Test
  fun `N75 only a broadcast's end drains the SRT socket, off the caller`() {
    val stop = body(code(glue("StreamerAdapter.kt")), "private suspend fun stopStreamer(drain: Boolean, end: (RecordEntry) -> Unit)")
    val held = stop.indexOf("val held = current.value ?: return StopGate.UNGATED")
    val set = stop.indexOf("sink.drainNextClose(drain, end)")
    val close = stop.indexOf("quietly(\"close\") { held.close() }")
    val reset = stop.indexOf("sink.drainNextClose(false)")
    assertTrue(held in 0 until set && set < close && close < reset, "set only with a streamer to close (review N74 M2), cleared after: $stop")
    val sink = code(glue("SeaznSrtSink.kt"))
    val closing = body(sink, "override suspend fun close()")
    // The decision is SrtConnection.release's (SrtConnectionTest, review N74 M3): a live socket asked to drain.
    val release = closing.indexOf("val draining = connection.release(drainNext, held != null) { held?.close() }")
    assertTrue(release >= 0 && closing.indexOf("drainNext = false") > release, "the flag cleared at every close: $closing")
    assertTrue("if (draining) drains.launch { drainThenClose(checkNotNull(held), said) }" in closing, "not awaited")
    assertTrue("private val drains = CoroutineScope(dispatcher + SupervisorJob())" in sink, "the sink's IO pool (srt-io)")
    val drained = body(sink, "private suspend fun drainThenClose(")
    assertTrue(Regex("""try \{\s+held\.close\(\)\s+\} catch \(e: Exception\)""").containsMatchIn(drained), "closed once drained or at the bound, never thrown on srt-io: $drained")
  }

  /**
   * N72, review 2 I1 and its re-review: the preview view's late `setPreview` then `startPreview` on a released StreamPack
   * 3.2.1 camera (its size change or return to visible before the rebind) adds the output again, and `addTarget` rebuilds
   * the device controller and opens the camera, the new streamer's id. The release retires the camera before any StreamPack call on the streamer, and every call the
   * preview wrapper makes on its real camera asks the gate first (core `Retired`, RetiredTest).
   */
  @Test
  fun `N72 no preview call reaches a released streamer's camera`() {
    val preview = code(glue("SixteenNinePreview.kt"))
    val wrapper = preview.substringAfter("class SixteenNineCamera(").substringBefore("class SixteenNineProvider(")
    val calls = Regex("""real\.(setPreview|startPreview|stopPreview|resetPreview)\(""").findAll(wrapper).toList()
    assertEquals(8, calls.size, "the wrapper's camera calls, each gated: a new one is counted here")
    for (call in calls) {
      val line = wrapper.substring(wrapper.lastIndexOf('\n', call.range.first) + 1, call.range.first)
      assertTrue(line.endsWith("onCamera(\"${call.groupValues[1]}\") { "), "every real call asks the gate: ...$line${call.value}")
    }
    assertTrue(Regex("""private inline fun onCamera\(call: String, block: \(\) -> Unit\) \{\s+if \(ReleasedCameras\.gate\.passes\(real, call\)\) block\(\)""").containsMatchIn(wrapper), "the gate, by this camera")
    val release = body(code(glue("StreamerAdapter.kt")), "private suspend fun releaseStreamer(end: (RecordEntry) -> Unit)")
    val retire = release.indexOf("(held.videoInput.sourceFlow.value as? ICameraSource)?.let(ReleasedCameras.gate::retire)")
    assertTrue(retire in 0 until release.indexOf("held.stopStream()"), "retired before any StreamPack call on the streamer")
    assertTrue(release.indexOf("current.value = null") < retire, "after the view's streamer is gone")
  }

  /**
   * N66, review 1: the codecs' looper is StreamPack's `default`, so nothing of ours blocks it and no per-frame work of the
   * RTMP endpoint runs on it. StreamPack's snapshot and source change call our processor there: the snapshot suspends on
   * the GL thread's answer (I1), and the input surface waits at most [GL_WAIT_MS] as the preview input does. The RTMP
   * endpoint's scope has a `default` of its own (I2). A cancelled build releases its streamer before the looper quits
   * (M8); a stop and a release say the gaps held (M3). The waits themselves are device-only.
   */
  @Test
  fun `N66 review 1 nothing of ours blocks the codecs' looper, RTMP is off it, and a cancelled build releases`() {
    val overlay = code(glue("OverlayProcessor.kt"))
    val snapshot = body(overlay, "override suspend fun takeSnapshot(")
    assertTrue("suspendCancellableCoroutine" in snapshot && "future.addListener(" in snapshot, "suspends on the GL thread's answer")
    assertTrue("invokeOnCancellation { future.cancel(false) }" in snapshot, "a cancelled photo stops waiting")
    assertTrue(".get(" !in snapshot.substringBefore("future.addListener("), "never a blocking get() on the looper")
    assertTrue("suspendCoroutine " !in snapshot, "never StreamPack's blocking shape")
    val input = body(overlay, "override fun createInputSurface(")
    assertTrue("future.get(INPUT_BACKSTOP_MS, TimeUnit.MILLISECONDS).surface" in input, "bounded by a backstop of its own (N1)")
    assertTrue("private const val INPUT_BACKSTOP_MS = 5_000L" in overlay, "5 s, past any GL wait a saturated phone showed")
    assertTrue(
      Regex("""catch \(e: TimeoutException\) \{\s*Logger\.e\(TAG, [^)]*\)\s*throw e""").containsMatchIn(input),
      "said as a vendor-log line when it fires, then failed",
    )
    assertTrue("future.get()" !in input, "no unbounded wait")
    val rtmp = code(glue("RtmpDispatcherProvider.kt"))
    assertTrue("override val default: CoroutineDispatcher = Dispatchers.Default" in rtmp, "the RTMP endpoint's scope is not the codecs' looper")
    val adapter = code(glue("StreamerAdapter.kt"))
    val configured = adapter.substringAfter("private suspend fun configured(").substringBefore("override suspend fun release()")
    assertTrue(
      Regex("""catch \(e: CancellationException\) \{\s*withContext\(NonCancellable\) \{ quietly\("release"\) \{ made\.release\(\) \} \}\s*throw e""")
        .containsMatchIn(configured),
      "a cancelled build releases its streamer, then rethrows",
    )
    val mic = code(glue("ClockedMicSource.kt"))
    assertTrue("AudioClock(config.sampleRate, frameBytes, made.bufferSizeInFrames * frameBytes)" in mic, "the recording's buffer, as granted, bounds the backlog (M4, N71)")
    assertTrue("flushGaps()" in body(mic, "override suspend fun stopStream()"), "a stop says the gaps held")
    assertTrue("flushGaps()" in body(mic, "override fun release()"), "and a release")
    assertTrue("MicReading(Recording(held), plan, clock, queue, epoch)" in mic, "the order is MicReading's and MicQueue's (M7, N71), core-tested")
    assertTrue("\"dropped\" to report.dropped" in mic, "the refused stamps are in the audio-gap line (N2)")
  }

  /**
   * N71 (R-489H): the microphone is read on a thread of its own into [MicQueue], never on the audio encoder's input path,
   * so a stalled encoder or muxer never leaves it unread. The reader runs at urgent-audio priority, asks its own flag
   * whether to stop (never `getRecordingState`, which waits on the stop's lock), and stamps every read; the encoder's
   * take waits at most [MicPlan.waitNanos]; the stop ends the reader before `AudioRecord.stop` wakes its read, then waits
   * a bounded join, and a release does the same before it frees the recording.
   */
  @Test
  fun `N71 the microphone is read on its own thread, and the encoder only takes`() {
    val mic = code(glue("ClockedMicSource.kt"))
    val fill = mic.substringAfter("override fun fillAudioFrame(").substringBefore("private fun ")
    assertEquals(0, Regex("""\.read\(""").findAll(fill).count(), "the encoder's thread never reads the mic")
    assertTrue("queue.take(buffer, plan.waitNanos, plan.startWaitNanos)" in fill, "it takes, the first take after a start waiting for the first read")
    assertFalse("recordingState" in fill, "nor asks the recording's state, which waits on a stop")
    val recording = mic.substringAfter("private class Recording(").substringBefore("class Factory(")
    assertTrue("held.read(pcm, size)" in recording, "the read is the port's, which only MicReading calls")
    assertTrue("getTimestamp(timestamp, AudioTimestamp.TIMEBASE_MONOTONIC)" in recording, "stamped at read time")
    assertFalse("recordingState" in recording, "the reader's own flag, never the recording's state")
    // Review 1 I2: the priority is asked in its own try, so a refusal is said once and the reader still reads.
    val priority = mic.substringAfter("fun readAtAudioPriority(reading: MicReading) {").substringBefore("fun errorWord(")
    assertTrue(
      Regex("""try \{\s*Process\.setThreadPriority\(Process\.THREAD_PRIORITY_URGENT_AUDIO\)\s*\} catch \(e: Exception\) \{""").containsMatchIn(priority),
      "urgent-audio priority, never fatal",
    )
    assertTrue(priority.indexOf("reading.run()") > priority.indexOf("catch (e: Exception)"), "then the reader runs, whatever the priority")
    assertTrue("Thread({ readAtAudioPriority(reading) }, THREAD_NAME).start()" in mic, "seazn-mic runs that body")
    assertTrue(".setBufferSizeInBytes(plan.recordBufferBytes)" in mic, "a recording of 500 ms, not the minimum")
    val start = body(mic, "override suspend fun startStream()")
    val mayStart = start.indexOf("if (!readers.mayStart(MicPlan.START_JOIN_MS)) throw")
    assertTrue(mayStart in 0 until start.indexOf("held.startRecording()"), "review 1 I1: no second reader while a stopped one still reads")
    assertTrue(start.indexOf("val epoch = queue.clear()") in 0 until start.indexOf("held.startRecording()"), "a start empties the queue first, its reader putting under the new epoch")
    assertTrue(start.indexOf("held.startRecording()") < start.indexOf("readers.start(reading)"), "and reads once recording")
    for (signature in listOf("override suspend fun stopStream()", "override fun release()")) {
      val ends = body(mic, signature)
      val stop = ends.indexOf("val stopping = readers.stop()")
      assertTrue(stop >= 0 && stop < ends.indexOf("held.stop()"), "$signature: the reader's flag falls before the stop wakes its read")
      assertTrue(ends.indexOf("held.stop()") < ends.indexOf("awaitReader(stopping)"), "$signature: then a bounded wait")
    }
    assertTrue("if (!stopping.awaitExit(MicPlan.JOIN_MS)) Logger.w(" in body(mic, "private fun awaitReader("), "a timed-out wait is said")
    val release = body(mic, "override fun release()")
    val freed = Regex("""\bheld\??\.release\(\)""").findAll(release).map { it.range.first }.toList()
    assertEquals(1, freed.size, "one free")
    assertTrue("if (readers.callerFrees()) held.release()" in release, "review 1 I1: only once no reader still runs, else the reader frees it")
    assertTrue(freed.single() > release.indexOf("awaitReader(stopping)"), "after the reader's wait")
    assertEquals(0, Regex("""\.join\(""").findAll(mic).count(), "no join of a thread: the reader's own bounded wait")
    assertTrue("clock.countLost(queue.takeOverflows())" in fill, "the queue's drops are lost gaps in the audio-gap line")
    assertTrue("clock.countLost(it.takeOverflows())" in body(mic, "private fun flushGaps()"), "and a stop's or a release's line counts them")
    val thrown = fill.substringAfter("reading.thrown?.let {")
    assertTrue(thrown.indexOf("restartOnce(it)") in 0 until thrown.indexOf("throw IllegalStateException(\"The microphone reader ended: "), "review 1 I2, re-review m7: restarted once, and this take's failure is what ended it")
    val restart = body(mic, "private fun restartOnce(")
    assertTrue("val again = readers.restart { MicReading(Recording(held), plan, clock, queue, queue.epoch()) } ?: return" in restart, "the core's once-a-start rule decides")
    assertTrue(restart.indexOf("Thread({ readAtAudioPriority(again) }, THREAD_NAME).start()") < restart.indexOf("Logger.w(TAG,"), "run as the first is, then said")
    val adapter = code(glue("StreamerAdapter.kt"))
    assertTrue(body(adapter, "private suspend fun stopStreamer(drain: Boolean, end: (RecordEntry) -> Unit)").let { it.indexOf("held.close()") < it.indexOf("flushVendor(end)") }, "re-review m2: a stop says the broadcast's held vendor lines")
    assertTrue(body(adapter, "private suspend fun releaseStreamer(end: (RecordEntry) -> Unit)").let { it.indexOf("held.release()") < it.indexOf("flushVendor(end)") }, "and a release")
    assertTrue("busyOpens, overlay, vendor::flush)" in code(glue("EngineHost.kt")), "the one VendorLines' flush")
    assertFalse("SilenceQueue" in mic, "the order moved into MicQueue")
  }

  /**
   * Stall fix C: the core's transition window ([com.seazn.capture.engine.core.Transitions]) is an inert seam unless the
   * glue reports every transition. The screen's are a receiver registered at run time, started with the other watches;
   * the activity's focus is the module's lifecycle, both ways, through the engine host.
   */
  @Test
  fun `stall fix C the glue reports the screen going off and on and the activity's focus to the core`() {
    val watch = code(glue("TransitionWatch.kt"))
    assertTrue("Intent.ACTION_SCREEN_OFF -> Transition.SCREEN_OFF" in watch)
    assertTrue("Intent.ACTION_SCREEN_ON -> Transition.SCREEN_ON" in watch)
    assertTrue("report(Input.Transitioned(transition))" in watch)
    assertTrue("context.registerReceiver(Receiver(), filter)" in watch)
    val host = code(glue("EngineHost.kt"))
    assertTrue("TransitionWatch(app, report, toCore, capture::transitioned).start()" in body(host, "private fun startWatchers("), "started with the other watches, telling the capture too (N76)")
    val focus = body(host, "fun focus(gained: Boolean)")
    assertTrue(Regex("""held\.core\.report\(Input\.Transitioned\(transition\)\)\s+held\.capture\.transitioned\(transition\)""").containsMatchIn(focus), focus)
    assertTrue("val transition = if (gained) Transition.FOCUS_GAINED else Transition.FOCUS_LOST" in focus, focus)
    val module = code(glue("CaptureEngineModule.kt"))
    assertTrue(Regex("""OnActivityEntersForeground \{[^}]*EngineHost\.focus\(true\)""").containsMatchIn(module), "regained")
    assertTrue(Regex("""OnActivityEntersBackground \{[^}]*EngineHost\.focus\(false\)""").containsMatchIn(module), "lost")
  }

  /**
   * N49, binding: `SrtBind`'s rule runs in core's tests (`SrtBindTest`); this pins its wiring, the inert seam otherwise.
   * The adapter hands the sink the network the attempt was asked on, the sink binds after every option and before the
   * connect, on the address it connects to, through the JNI shim; the shim's C name is the binder's, its library is the
   * one the binder loads and the module builds, and the fields read by name are kept for an app that minifies.
   */
  @Test
  fun `N49 the SRT sink binds each socket to its attempt's network before the connect, through the JNI shim`() {
    assertTrue("sink.next(plan, connect.attemptId, connect.network)" in code(glue("StreamerAdapter.kt")), "the adapter passes the attempt's network")
    val sink = code(glue("SeaznSrtSink.kt"))
    assertTrue("private val binding = SrtBind(SrtNetworkBinder, line)" in sink, "the sink binds through the shim, into the record")
    val open = body(sink, "override suspend fun openImpl(")
    val bind = open.indexOf("val opened = binding.open(id, network, target, { fresh(plan) }, ::socketId) { it.close() }")
    val connect = open.indexOf("connection.connect(Port(opened), id, target)")
    assertTrue(bind in 0 until connect, "the bind (a failed acquire's socket closed, a fresh one made), then the connect: $open")
    assertEquals(1, Regex("""CoroutineSrtSocket\(dispatcher\)""").findAll(sink).count(), "one place makes a socket")
    assertTrue("for ((option, value) in plan.before)" in body(sink, "private fun fresh(plan: SrtPlan)"), "every socket, the fresh one too, has every option")
    assertTrue("val (plan, id, network) = pending" in open, "the network is the one set with this attempt's plan")
    assertTrue(Regex("""getDeclaredField\("socket"\)[\s\S]*getDeclaredField\("srtsocket"\)""").containsMatchIn(sink), "srtdroid 1.10.1's socket id, read by name")
    val binder = code(glue("SrtNetworkBinder.kt"))
    assertTrue("System.loadLibrary(\"seazn_srt_bind\")" in binder, "the binder loads the shim")
    assertTrue("@JvmStatic private external fun nativeBind(srtSocket: Int, network: Long, ipv6: Boolean): Int" in binder)
    val shim = File(src, "main/cpp/srt_bind.c").readText()
    assertTrue("Java_com_seazn_capture_engine_srt_SrtNetworkBinder_nativeBind(JNIEnv *env, jclass type, jint srt_socket, jlong network, jboolean ipv6)" in shim, "the C name is the binder's")
    assertTrue("add_library(seazn_srt_bind SHARED srt_bind.c)" in File(src, "main/cpp/CMakeLists.txt").readText(), "the library the binder loads")
    assertTrue(Regex("""externalNativeBuild \{\s*cmake \{\s*path "src/main/cpp/CMakeLists.txt"""").containsMatchIn(File(src.parentFile, "build.gradle").readText()), "the module builds it")
    val rules = File(src.parentFile, "consumer-rules.pro").readText()
    assertTrue(Regex("""-keepclassmembers class io\.github\.thibaultbee\.srtdroid\.ktx\.CoroutineSrtSocket \{\s*private final io\.github\.thibaultbee\.srtdroid\.core\.models\.SrtSocket socket;\s*\}""").containsMatchIn(rules), "the ktx field kept")
    assertTrue(Regex("""-keepclasseswithmembernames class com\.seazn\.capture\.engine\.srt\.SrtNetworkBinder \{\s*native <methods>;\s*\}""").containsMatchIn(rules), "the native method kept")
  }

  /**
   * Security: `cred` is read in `Bodies` and nowhere else, onto the ingest host only (amendment, _Who reads
   * what_; the host is `Hosts.INGEST`, live.cloudflare.com, for both transports in both environments, owner
   * ruling A, 2026-10-05), and `SrtOptions.plan`'s own host check rests on Bodies being the only producer of a
   * target (review 19, m8). The glue receives targets; it never builds one.
   */
  @Test
  fun `the glue never builds an ingest target - Bodies alone reads cred`() {
    val built = Regex("""\b(?:SrtTarget|RtmpsTarget)\(""")
    val problems = sources().flatMap { file -> built.findAll(file.readText()).map { "${file.name}: ${it.value}" }.toList() }
    assertEquals(emptyList(), problems)
  }

  /**
   * Security: the scripted code server (Task 34) and its file are debug-only. A release build carries
   * none of it: nothing in main names it, the main manifest declares no part of it, and the debug
   * manifest declares its installer.
   */
  @Test
  fun `the scripted code server lives in the debug source set only, and nothing else names it`() {
    val debug = File(src, "debug/java")
    val scripted = debug.walkTopDown().filter { it.extension == "kt" && "ScriptedCodeServer" in it.readText() }.toList()
    assertTrue(scripted.isNotEmpty(), "no ScriptedCodeServer under ${debug.path}: wrong path")
    for (file in sources()) {
      val text = file.readText()
      for (banned in listOf("ScriptedCodeServer", "scripted-code.json")) assertFalse(banned in text, "${file.path}: $banned")
    }
    assertFalse(File(src, "release").exists(), "a release source set must not exist beside the debug one")
    val manifest = File(src, "main/AndroidManifest.xml").readText()
    assertFalse("scripted" in manifest.lowercase(), "the main manifest names the scripted server")
    assertTrue(File(src, "debug/AndroidManifest.xml").readText().contains("ScriptedServerInstaller"), "the installer is declared in the debug manifest")
  }

  /**
   * C1 (standing): every record line the glue writes, in `main` and `debug`, names a kind the allow-list
   * holds, and each key it names is plain or a scalar. Read from each `RecordEntry(` call's own argument text,
   * and (final review M3) from each `.log(level, "kind", …)` call's, the core's own entry point
   * (`BridgeCore.log`): one whose kind is no literal passes a line through, so names none of its own.
   */
  @Test
  fun `C1 every record kind and key the glue writes is in the allow-list`() {
    val list = Shared.read("scrub/allow-list.json")
    val kinds = list.getJSONObject("kinds").keySet()
    val plain = list.getJSONArray("plain").let { a -> (0 until a.length()).map { a.getString(it) }.toSet() }
    val scalars = list.getJSONObject("scalars").keySet()
    val call = Regex("""\bRecordEntry\(""")
    val files = src.walkTopDown().filter { it.extension == "kt" }.toList()
    val lines = files.flatMap { file -> call.findAll(file.readText()).map { file.name to arguments(file.readText(), it.range.last) }.toList() }
    assertTrue(lines.size >= 7, "a sweep of ${lines.size} record lines: the glue writes at least seven")
    val logCall = Regex("""\.log\(""")
    val logged =
      files.flatMap { file ->
        val text = file.readText()
        logCall.findAll(text).map { arguments(text, it.range.last) }.mapNotNull { args ->
          Regex("""^\(\s*(?:"[^"]*"|[^,()"]+),\s*"([^"]+)"""").find(args)?.let { file.name to "(" + args.substring(it.groups[1]!!.range.first - 1) }
        }.toList()
      }
    // EngineHost's vendor-log and exit-read watch-failed lines, at least.
    assertTrue(logged.size >= 2, "a sweep of ${logged.size} `.log(` lines with a literal kind: the glue writes at least two")
    val undecided =
      (lines + logged).flatMap { (name, args) ->
        val kind = Regex("""^\(\s*"([^"]+)"""").find(args)?.groupValues?.get(1) ?: return@flatMap listOf("$name: no literal kind in $args")
        val keys = Regex(""""(\w+)"\s+to\b""").findAll(args).map { it.groupValues[1] }.toList()
        listOfNotNull(kind.takeUnless { it in kinds }?.let { "$name: kind $it" }) + keys.filterNot { it in plain || it in scalars }.map { "$name: $kind.$it" }
      }
    assertEquals(emptyList(), undecided)
  }

  /** Spec §8, D2: nothing the photo is made of can reach the session. A source-text rule: a comment counts, so a KDoc must not say these words. */
  @Test
  fun `M6 the photo's source never reaches the session`() {
    val photo = sources().filter { "/capture/photo/" in it.path || it.name == "GalleryPhoto.kt" }
    assertEquals(listOf("GalleryPhoto.kt", "PhotoName.kt", "PhotoRun.kt"), photo.map { it.name }.sorted())
    val banned = listOf("failure(", "report(", "readiness(", "pairFailed", "cameraBusy", "CoreCalls", "BridgeCore", "runBlocking", "android.util.Log", "println(")
    var checked = 0
    for (file in photo) {
      val text = file.readText()
      for (word in banned) {
        assertFalse(word in text, "${file.name}: $word")
        checked++
      }
    }
    assertEquals(3 * banned.size, checked)
  }

  /** Spec §8, D2 (1): the photo runs on a scope with a handler of its own, which writes one line and fails nothing; takePhoto answers from it and from no other. */
  @Test
  fun `M5 StreamerAdapter's photo scope has its own handler, and takePhoto answers from it`() {
    val text = glue("StreamerAdapter.kt")
    val at = text.indexOf("private val photoScope")
    assertTrue(at >= 0, "the photo scope is declared")
    assertEquals(at, text.lastIndexOf("private val photoScope"), "declared once")
    val declaration = text.substring(at, text.indexOf('\n', at))
    assertTrue("CoroutineExceptionHandler" in declaration, declaration)
    assertTrue("\"action\" to \"photo\"" in declaration, declaration)
    assertFalse("calls.failure" in declaration, declaration)
    assertFalse("calls.report" in declaration, declaration)
    val take = body(text, "override fun takePhoto(")
    assertTrue("photoScope.launch" in take, take)
    assertTrue("done(photo.take().wire)" in take, "the answer is what the photo came to, not a constant and not dropped: $take")
    assertFalse(Regex("""\bscope\.launch|\brun\.|serial""").containsMatchIn(take), "never on the capture's scope or its queue: $take")
  }

  /**
   * I-1: the photo is refused unless the camera is ours and not failed or lost. StreamPack's snapshot blocks a thread holding the
   * input's source lock, which Stop, Go live and the slate take too, and cancellation cannot interrupt it. PhotoRun's
   * own tests prove the gate against a lambda; this is the wire: the lambda is the viewfinder's own readiness.
   */
  @Test
  fun `I-1 StreamerAdapter hands the photo the readiness the viewfinder reads`() {
    val text = glue("StreamerAdapter.kt")
    val at = text.indexOf("private val photo = PhotoRun(")
    assertTrue(at >= 0, "the photo is declared")
    assertEquals(at, text.lastIndexOf("private val photo = PhotoRun("), "declared once")
    val declaration = text.substring(at, text.indexOf('\n', at))
    assertTrue("{ current.value?.let(::cameraOurs) ?: false }" in declaration, declaration)
    assertTrue("private fun cameraOurs(held: SingleStreamer): Boolean = cameras.ready(held.videoInput.sourceFlow.value is ICameraSource)" in text, "the one readiness")
  }

  /** Spec §8, the seam: JS calls `takePhoto`; the module declares it once and hands it to the capture. Without this, every photo fails and nothing in a unit test says so. */
  @Test
  fun `M9 the bridge declares takePhoto once and asks the capture`() {
    val module = glue("CaptureEngineModule.kt")
    assertEquals(1, Regex("""AsyncFunction\("takePhoto"\)""").findAll(module).count())
    assertTrue(Regex("""AsyncFunction\("takePhoto"\)[^\n]*EngineHost\.capture\([^\n]*\.takePhoto \{ (\w+) -> promise\.resolve\(\1\) \}""").containsMatchIn(module), "it asks the capture and resolves with the word it is given")
  }

  /** R1, R2: no storage permission in the manifest; the still goes to MediaStore, is cleaned up when it fails, and is the camera's own. */
  @Test
  fun `M7 M8 M11 the still needs no permission, goes to MediaStore, is removed when it fails, and is the camera's`() {
    val manifest = File(src, "main/AndroidManifest.xml").readText()
    for (banned in listOf("READ_EXTERNAL_STORAGE", "WRITE_EXTERNAL_STORAGE", "READ_MEDIA_", "MANAGE_EXTERNAL_STORAGE")) assertFalse(banned in manifest, banned)
    assertTrue("CAMERA" in manifest, "the positive pair: this is the real manifest")
    val writer = glue("GalleryPhoto.kt")
    // IS_PENDING is written twice (hidden while it is written, shown once it is whole), so each value is its own needle.
    val needles =
      listOf(
        "MediaStore.Images.Media.EXTERNAL_CONTENT_URI",
        "RELATIVE_PATH, \"Pictures/Seazn Sports\"",
        "IS_PENDING, 1",
        "IS_PENDING, 0",
        "check(bitmap.compress(", // a failed compress is a failed photo, never an empty file reported as saved
        "check(resolver.update(", // so is a row that never became visible
        "resolver.delete(",
        "is ICameraSource",
      )
    var checked = 0
    for (needed in needles) {
      assertTrue(needed in writer, needed)
      checked++
    }
    assertEquals(8, checked)
    assertTrue(Regex("""finally \{\s+bitmap\.recycle\(\)""").containsMatchIn(writer), "the bitmap is recycled in a finally, a cancelled photo included")
  }

  /**
   * Carried from PR A: a record that was built but would not start still holds the microphone. `AudioRecord` is
   * Android's, which core's JVM cannot compile, so this is a source-text rule and there is no behavioural witness
   * off a device (Task 7, item 12).
   */
  @Test
  fun `M10 SoundMeter releases an AudioRecord whose start threw`() {
    val start = body(glue("SoundMeter.kt"), "fun start()")
    assertTrue(Regex("""catch \(e: Exception\) \{\s+it\.release\(\)""").containsMatchIn(start), start)
  }

  /**
   * Spec 2026-11-25-encoder-diagnostics §3: the dump is built in one place, behind the dev twin's gate on the app's own
   * package, so the production app (`com.seazn.capture`) never holds one; `EncoderDumpRulesTest` pins the gate itself,
   * and `test/encoderDumpGate.test.ts` pins its package to `app.config.ts`'s dev twin.
   */
  @Test
  fun `encoder diagnostics the dump is built once, only behind the dev twin's package gate`() {
    val built = Regex("""(?<!class )\bEncoderDump\(""")
    val sites = sources().flatMap { file -> file.readLines().filter { built.containsMatchIn(it) }.map { file.name to it.trim() } }
    assertEquals(1, sites.size, "one construction: $sites")
    val (name, line) = sites.single()
    assertEquals("StreamerAdapter.kt", name)
    assertTrue(
      line.startsWith("private val dump = if (EncoderDumpRules.allowed(context.packageName)) EncoderDump(") && line.endsWith(") else null"),
      line,
    )
    // The file name is written by the rules alone, in the dump's own folder: no other glue names a dump.
    for (file in sources()) if (file.name != "EncoderDump.kt") assertFalse("encoder-dump-" in file.readText(), file.path)
  }

  /**
   * Spec §2, §3: the tap never moves what goes to the network. The endpoint shows the frame to the tap and then writes it,
   * unconditionally; the tap and the dump read the frame's buffers only through duplicates.
   */
  @Test
  fun `encoder diagnostics the tap reads through duplicates and the frame is always written on`() {
    val write = body(glue("CountingEndpoint.kt"), "override suspend fun write(")
    // Review of #72, Important 1: the write runs whatever the tap threw, an Error included (TapGuardsTest runs the rule).
    assertTrue("tapThenWrite({ if (video) encoder.videoFrame(frame) }, { inner.write(frame, streamPid) })" in write, write)
    assertEquals(1, Regex("""inner\.write\(""").findAll(write).count(), "one write, inside tapThenWrite: $write")
    assertEquals(1, Regex("""encoder\.videoFrame\(""").findAll(write).count(), "one tap, inside tapThenWrite: $write")
    val tap = glue("EncoderTap.kt")
    // Minor 2: the format read and the dump each go quiet on their own throw only.
    val frame = body(tap, "fun videoFrame(")
    assertTrue("formatGuard.run { if (format.wanted) format.read(" in frame, frame)
    assertTrue("dumpGuard.run { held.frame(frame) }" in frame, frame)
    assertTrue("private val formatGuard = QuietAfterThrow()" in tap && "private val dumpGuard = QuietAfterThrow()" in tap, "two guards")
    for (helper in listOf("private fun whole(", "fun remaining(")) assertTrue("buffer.duplicate()" in body(tap, helper), helper)
    for ((name, text) in listOf("EncoderTap.kt" to tap, "EncoderDump.kt" to glue("EncoderDump.kt"))) {
      val uses = Regex("""rawBuffer\b.{0,14}""").findAll(text).map { it.value }.toList()
      assertTrue(uses.all { it.startsWith("rawBuffer.remaining()") || it.startsWith("rawBuffer)") }, "$name: $uses")
    }
    assertTrue("EncoderTap.remaining(frame.rawBuffer)" in glue("EncoderDump.kt"), "the dump copies through the duplicating helper")
  }

  /**
   * Stage A, Task 6, spec §6.2.9: the score page's web view and display are set exactly as the spec says. They compile
   * only in the Android build and run only on a phone (Task 8), so each setting is pinned here; the page's rules
   * themselves are OverlayHostRulesTest's and TitleSignalTest's.
   */
  @Test
  fun `Task 6 the score page is on a private display with no way out, no bridge and no dialog`() {
    val web = code(glue("OverlayWebClients.kt"))
    for (setting in listOf(
      "javaScriptEnabled = true",
      "allowFileAccess = false",
      "allowContentAccess = false",
      "allowFileAccessFromFileURLs = false",
      "mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW",
      "setSupportMultipleWindows(false)",
      "view.setBackgroundColor(Color.TRANSPARENT)",
    )) {
      assertTrue(setting in web, "spec §6.2.9: $setting")
    }
    assertFalse("addJavascriptInterface" in web, "no bridge object")
    assertTrue(Regex("""override fun shouldOverrideUrlLoading\(view: WebView, request: WebResourceRequest\): Boolean =\s+!events\.follows\(view, request\.isForMainFrame, request\.isRedirect, request\.url\.toString\(\)\)""").containsMatchIn(web), "refused unless the tested rule follows it, which sees where it goes (fix round 1)")
    assertTrue(Regex("""override fun onPageStarted\(view: WebView, url: String\?, favicon: Bitmap\?\) = events\.started\(view, url\.orEmpty\(\)\)""").containsMatchIn(web), "every main frame's start is checked, the ways shouldOverrideUrlLoading never sees included")
    assertTrue(Regex("""override fun onRenderProcessGone\(view: WebView, detail: RenderProcessGoneDetail\): Boolean \{\s+events\.rendererGone\(view\)\s+return true""").containsMatchIn(web), "a renderer gone never ends the app")
    assertTrue(Regex("""if \(request\.isForMainFrame\) events\.failed\(view\)""").findAll(web).count() == 2, "an error counts for the main frame only")
    for (dialog in listOf("onJsAlert", "onJsConfirm", "onJsPrompt", "onJsBeforeUnload")) {
      assertTrue(Regex("""override fun $dialog\([^)]*\): Boolean =\s+cancel\(result\)""").containsMatchIn(web), "$dialog is cancelled")
    }
    assertTrue(Regex("""override fun onConsoleMessage\(consoleMessage: ConsoleMessage\): Boolean = true""").containsMatchIn(web), "console lines swallowed unread")
    assertTrue("override fun onReceivedTitle(view: WebView, title: String?) = events.title(view, title)" in web)

    val host = code(glue("ScoreOverlayHost.kt"))
    assertTrue("const val PRIVATE_DISPLAY = 0" in host, "flags 0: no PUBLIC, no PRESENTATION")
    assertTrue(Regex("""createVirtualDisplay\(NAME, PAGE_WIDTH, PAGE_HEIGHT, DENSITY_DPI, surface, PRIVATE_DISPLAY\)""").containsMatchIn(host))
    assertTrue("const val DENSITY_DPI = 160" in host, "the spike's density")
    assertFalse(Regex("""VIRTUAL_DISPLAY_FLAG_""").containsMatchIn(host), "no display flag at all")
    assertTrue(Regex("""TitleSignal\.parse\(title\)\?\.let\(::say\)""").containsMatchIn(host), "the title's one channel, parsed in core")
    assertTrue(Regex("""if \(view !== web \|\| !page\.hears\) return""").containsMatchIn(host), "only the current load's page is heard")
    assertTrue(Regex("""when \(page\.navigate\(mainFrame, redirect, url\)\)""").containsMatchIn(host), "the core rule decides every navigation, on its target")
    assertTrue(Regex("""if \(view === web && !page\.started\(url\)\) offSeazn\(view\)""").containsMatchIn(host), "a start off the Seazn host is stopped and fails")
    assertTrue(Regex("""PageNavigation\.FAIL -> \{\s+main\.post \{ if \(view === web\) offSeazn\(view\) \}\s+false""").containsMatchIn(host), "an off-host redirect is refused and fails")
    assertFalse("AttachedTexture" in host, "one texture filter, the pairing's PairingPage (fix round 1, 5a)")
    for (banned in listOf("Logger.", "toString", "message")) assertFalse(banned in host, "the URL never reaches a line or a string: $banned")

    val platform = code(glue("AndroidPlatform.kt"))
    assertTrue(Regex("""Command\.Hold -> \{[^}]*overlay\.open\(\)\s*\}""").containsMatchIn(platform), "the page's host is the pairing's, made at its Hold")
    assertTrue(Regex("""Command\.Release -> \{\s*try \{\s*keeper\.release\(\)\s*pose\.stop\(\)\s*\} finally \{\s*overlay\.close\(\)\s*\}""").containsMatchIn(platform), "and released at its Release, whatever the keeper or the pose watch throws (final review M1)")
    assertEquals(1, Regex("""overlay\.open\(\)""").findAll(platform).count(), "opened at the Hold only")
    assertEquals(1, Regex("""overlay\.close\(\)""").findAll(platform).count(), "closed at the Release only")
    assertTrue(Regex("""val overlay =\s+PairingOverlay\(\s+make = \{ ScoreOverlayHost\(app\)""").containsMatchIn(glue("EngineHost.kt")), "one source for the engine's life")
    // Task 7: the session drives it (AGENTS §13 class 1: each hand-off wired, not only typed).
    // Sponsor airtime: and the pairing's score frames and the proof reader's answer, from the same one source.
    // N70: and the frame tally, told of each repeat drawn.
    assertTrue("private val overlayFactory = OverlayProcessorFactory(overlay, overlay::targets, overlay::routed, overlay.scoreFrames, overlay::answer, tally::repeated)" in code(glue("StreamerAdapter.kt")), "the processors read the session's targets")
    assertTrue("override fun overlay(order: PageOrder) = overlay.order(order)" in platform, "the policy's orders reach the pairing's page")
    assertTrue("override fun overlayTargets(targets: OverlayTargets) = overlay.aim(targets)" in platform, "and its targets")
    assertTrue(Regex("""make = \{ ScoreOverlayHost\(app\) \{ epoch, signal -> core\.overlaySignal\(epoch, signal\) \} \}""").containsMatchIn(glue("EngineHost.kt")), "what the page says reaches the policy, with the number of the load it serves (fix round 2)")
    // Sponsor airtime (AGENTS §13 class 1): the reader's answers reach the session, and the session reads the pairing's overlay.
    assertTrue("answered = { ticket, picture, inVideo, glMs -> core.scoreLayerPicture(ticket, picture, inVideo, glMs) }" in glue("EngineHost.kt"), "the proof reader's answers reach the session")
    assertTrue("override val scoreLayer: ScoreLayerReader = overlay" in platform, "the session's proofs read the pairing's score layer")
    val tagged = code(glue("ScoreOverlayHost.kt"))
    assertTrue("quietly { onSignal(serving, signal) }" in tagged && "serving = epoch" in tagged, "each word carries the number of the load it serves: the core is the one numberer")
    assertFalse("made" in code(glue("PairingOverlay.kt")), "the glue numbers nothing of its own")
    assertTrue("override fun overlayRoute(routed: Boolean) = overlay.route(routed)" in platform, "the session's route reaches the preview")
    val pairing = code(glue("PairingOverlay.kt"))
    assertTrue("is PageOrder.Load -> slot.open().load(order.url, order.env, order.epoch)" in pairing, "the load carries the build's environment (carry 4)")
    assertTrue("fun targets(): OverlayTargets = aimed" in pairing && "@Volatile private var aimed" in pairing, "a volatile read on the GL thread (carry 6)")
    // RootEncoder copy, item 1: routed from the process's start, page or none, so no first preview set is the camera's own.
    assertTrue("@Volatile private var routes = true" in pairing && "fun routed(): Boolean = routes" in pairing, "the viewfinder is routed from the start: $pairing")
    assertTrue("rerouting = scope.launch { EngineHost.overlay(context).routeHandOvers.collect { rerouted() } }" in code(glue("CapturePreviewView.kt")), "the preview sets itself again when the route moves (carry 5)")
    val preview = code(glue("CapturePreviewView.kt"))
    assertTrue("sixteenNine.reroute(::onAir)" in preview && "EngineHost.core(context).broadcastHeld()" in preview, "the reroute reads on air when it runs, not when it was queued (fix round 2)")
  }

  /**
   * Device finding on PR #81: on air, PreviewView's stop and reset at Home or a lock reached the real camera, whose
   * `resetPreview` removes the preview output and recreates the camera session (StreamPack 3.2.1
   * `CameraController.removeOutput` -> `restartSessionUnsafe`), the encoder's surface with it. The camera wrapper reaches
   * the real camera's stop and reset only through the tested rules (core `HiddenViewfinder.keepsCamera`, `KeptPreview`),
   * and pays a kept pair once at the broadcast's end hand-over. Pinned as text: the glue compiles only in the Android build.
   */
  @Test
  fun `on air a hidden viewfinder never reaches the camera's reset except through the rule`() {
    val camera = body(code(glue("SixteenNinePreview.kt")), "class SixteenNineCamera(")
    assertEquals(2, Regex("""real\.resetPreview\(\)""").findAll(camera).count(), "the reset and the broadcast's end, nowhere else: $camera")
    assertEquals(3, Regex("""real\.stopPreview\(\)""").findAll(camera).count(), "the stop, the broadcast's end and the reroute's STOP (never on air): $camera")
    val stop = body(camera, "override suspend fun stopPreview()")
    assertTrue("if (kept.stop(keeps())) onCamera(\"stopPreview\") { real.stopPreview() }" in stop, "the stop reaches the camera only when the rule lets it: $stop")
    val reset = body(camera, "private suspend fun reset()")
    assertTrue("if (kept.reset(keeps())) onCamera(\"resetPreview\") { real.resetPreview() }" in reset, "the reset reaches the camera only when the rule lets it: $reset")
    assertTrue("private fun keeps(): Boolean = HiddenViewfinder.keepsCamera(routed = routedNow, held = held(), current = current())" in camera, "the tested rule decides: $camera")
    val settle = body(camera, "private suspend fun settle(")
    assertTrue(Regex("""if \(!kept\.settle\(held = air\)\) return\s+try \{\s+onCamera\("stopPreview"\) \{ real\.stopPreview\(\) \}\s+onCamera\("resetPreview"\) \{ real\.resetPreview\(\) \}\s+\} catch \(t: Throwable\) \{\s+kept\.failed\(\)\s+throw t\s+\}""").containsMatchIn(settle), "a kept pair is paid once, stop then reset, off air, and stays owed when it throws: $settle")
    val reroute = body(camera, "suspend fun reroute(onAir: () -> Boolean)")
    assertTrue(Regex("""val air = onAir\(\)\s+settle\(air\)""").containsMatchIn(reroute), "the broadcast's end hand-over pays it first: $reroute")
    for (shown in listOf("private suspend fun showRouted(", "private suspend fun direct(", "private suspend fun start()")) {
      assertTrue("kept.shown()" in body(camera, shown), "$shown takes the camera's preview output back: nothing owed")
    }
  }
}
