import AVFoundation
import ExpoModulesCore
import UIKit
import VisionKit

/// VisionKit's code scanner (iPhone design §5.3), the iOS side of Google's on Android. Every outcome resolves and the
/// promise never rejects, so JavaScript maps one closed set of results (`toScanResult.ts`).
public class CodeScannerModule: Module {
  private let scans = OneScan()

  public func definition() -> ModuleDefinition {
    Name("CodeScanner")

    AsyncFunction("scan") { (promise: Promise) in
      let scans = self.scans
      let appContext = self.appContext
      MainActor.assumeIsolated { scans.begin(promise, in: appContext) }
    }
    .runOnQueue(.main)

    // Nothing to fetch ahead: VisionKit is part of iOS. Android's fetches Play services' scanner.
    Function("prepare") {}
  }
}

/// What a scan can end as, and the words `toScanResult.ts` reads.
enum ScanOutcome: Sendable {
  case scanned(String)
  case cancelled
  case failed
  case denied
  case unsupported

  /// Why VisionKit would not scan, whether `startScanning()` threw it or the delegate was told it.
  init(refusedBy error: Error) {
    switch error as? DataScannerViewController.ScanningUnavailable {
    case .cameraRestricted: self = .denied
    case .unsupported: self = .unsupported
    default: self = .failed
    }
  }

  var answer: [String: String] {
    switch self {
    case .scanned(let raw): return ["outcome": "scanned", "raw": raw]
    case .cancelled: return ["outcome": "cancelled"]
    case .failed: return ["outcome": "unavailable", "reason": "failed"]
    case .denied: return ["outcome": "unavailable", "reason": "denied"]
    // A phone older than the A12 chip, such as an iPhone 8 or X. The word is Android's, for its line, "This phone can't
    // open the code scanner.", which is the true one here; `failed` says "Try again", which never helps (the
    // controller's ruling, 2026-12-24). A name both platforms own is a change to the port, left for later.
    case .unsupported: return ["outcome": "unavailable", "reason": "noPlayServices"]
    }
  }
}

/// A scan's one answer. The first `give` tells it and the rest do nothing. If it is let go unanswered, because UIKit
/// dropped the `present` or `dismiss` whose completion would have given it, it answers `cancelled` as it goes: Home waits
/// on the answer with no time limit, so a scan that never answered would lock scanning until the app restarts.
@MainActor
final class ScanAnswer {
  private var tell: (@Sendable (ScanOutcome) -> Void)?

  init(_ tell: @escaping @Sendable (ScanOutcome) -> Void) {
    self.tell = tell
  }

  deinit {
    tell?(.cancelled)
  }

  func give(_ outcome: ScanOutcome) {
    guard let tell else { return }
    self.tell = nil
    tell(outcome)
  }
}

/// One scan at a time, from the tap until its sheet is off the screen, the permission question included. A second call
/// answers `cancelled` at once and leaves the first alone.
@MainActor
private final class OneScan {
  private var scanning = false

  /// The module, which builds this, is not made on the main thread.
  nonisolated init() {}

  func begin(_ promise: Promise, in appContext: AppContext?) {
    guard !scanning else {
      promise.resolve(ScanOutcome.cancelled.answer)
      return
    }
    scanning = true
    // The first call's promise is resolved here and nowhere else. The answer may be told as its box is let go, on any
    // thread, so it comes back to the main one.
    let answer = ScanAnswer { outcome in
      Task { @MainActor in
        self.scanning = false
        promise.resolve(outcome.answer)
      }
    }
    Task { await scan(in: appContext, answer) }
  }

  private func scan(in appContext: AppContext?, _ answer: ScanAnswer) async {
    guard DataScannerViewController.isSupported else { return answer.give(.unsupported) }
    guard await cameraAllowed() else { return answer.give(.denied) }
    // UIKit drops a `present` from a controller that is off screen or already presenting, and never calls back: the
    // sheet would never be seen. So the presenter is checked first, and read only after the permission question.
    // `isAvailable` is not asked: it may still be false just after the first yes to the camera. `startScanning()` decides
    // once the sheet is up.
    guard let presenter = appContext?.utilities?.currentViewController(),
      presenter.viewIfLoaded?.window != nil,
      presenter.presentedViewController == nil
    else { return answer.give(.failed) }
    let sheet = ScannerSheet(answer: answer)
    // Weak, so a `present` UIKit drops lets the sheet go, and the answer with it.
    presenter.present(sheet, animated: true) { [weak sheet] in sheet?.start() }
  }

  private func cameraAllowed() async -> Bool {
    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .authorized: return true
    case .notDetermined: return await AVCaptureDevice.requestAccess(for: .video)
    default: return false
    }
  }
}
