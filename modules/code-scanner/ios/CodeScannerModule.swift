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

  var answer: [String: String] {
    switch self {
    case .scanned(let raw): return ["outcome": "scanned", "raw": raw]
    case .cancelled: return ["outcome": "cancelled"]
    case .failed: return ["outcome": "unavailable", "reason": "failed"]
    case .denied: return ["outcome": "unavailable", "reason": "denied"]
    }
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
    // The first call's promise is resolved here and nowhere else, so every path below answers it once.
    Task {
      let outcome = await scan(in: appContext)
      scanning = false
      promise.resolve(outcome.answer)
    }
  }

  private func scan(in appContext: AppContext?) async -> ScanOutcome {
    guard DataScannerViewController.isSupported else { return .failed }
    guard await cameraAllowed() else { return .denied }
    // UIKit drops a `present` from a controller that is off screen or already presenting, and never calls back: the
    // scan would never answer. So the presenter is checked first, and read only after the permission question.
    guard DataScannerViewController.isAvailable,
      let presenter = appContext?.utilities?.currentViewController(),
      presenter.viewIfLoaded?.window != nil,
      presenter.presentedViewController == nil
    else { return .failed }
    return await withCheckedContinuation { continuation in
      let sheet = ScannerSheet { continuation.resume(returning: $0) }
      presenter.present(sheet, animated: true) { sheet.start() }
    }
  }

  private func cameraAllowed() async -> Bool {
    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .authorized: return true
    case .notDetermined: return await AVCaptureDevice.requestAccess(for: .video)
    default: return false
    }
  }
}
