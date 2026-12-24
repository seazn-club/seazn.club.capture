import UIKit
import Vision
import VisionKit

/// The full-screen scanner: a Cancel bar in the app's colours over VisionKit's own camera view.
@MainActor
final class ScannerSheet: UIViewController {
  // The theme's `ground` and `ink` (AGENTS §5).
  private static let ground = UIColor(red: 0x15 / 255, green: 0x0b / 255, blue: 0x36 / 255, alpha: 1)
  private static let ink = UIColor(red: 0xf5 / 255, green: 0xf0 / 255, blue: 0xe8 / 255, alpha: 1)

  private let scanner = DataScannerViewController(
    recognizedDataTypes: [.barcode(symbologies: [.qr])],
    isHighlightingEnabled: true
  )
  private let cancelItem = UIBarButtonItem(systemItem: .cancel)
  /// Let go at the first outcome.
  private var answer: ScanAnswer?

  init(answer: ScanAnswer) {
    self.answer = answer
    super.init(nibName: nil, bundle: nil)
    modalPresentationStyle = .fullScreen
    overrideUserInterfaceStyle = .dark
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("ScannerSheet is only built in code")
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = Self.ground
    addChild(scanner)
    let bar = cancelBar()
    for part in [scanner.view!, bar] {
      part.translatesAutoresizingMaskIntoConstraints = false
      view.addSubview(part)
    }
    NSLayoutConstraint.activate([
      bar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
      bar.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
      bar.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
      scanner.view.topAnchor.constraint(equalTo: bar.bottomAnchor),
      scanner.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      scanner.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      scanner.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])
    scanner.didMove(toParent: self)
  }

  /// The system's own Cancel item, so its word is Apple's and not a string of ours outside the dictionaries. Off until
  /// `start()`: UIKit can drop a `dismiss` asked for while the sheet is still coming up.
  private func cancelBar() -> UINavigationBar {
    let look = UINavigationBarAppearance()
    look.configureWithOpaqueBackground()
    look.backgroundColor = Self.ground
    look.shadowColor = .clear
    let item = UINavigationItem()
    cancelItem.target = self
    cancelItem.action = #selector(cancel)
    cancelItem.isEnabled = false
    item.leftBarButtonItem = cancelItem
    let bar = UINavigationBar()
    bar.standardAppearance = look
    bar.scrollEdgeAppearance = look
    bar.tintColor = Self.ink
    bar.items = [item]
    return bar
  }

  /// Once the sheet is up, when the camera view is on screen. Everything that can end the scan is joined up here and not
  /// before, so nothing asks a sheet still coming up to leave. The presentation controller above all: one asked for
  /// before `present` may hold the sheet, and a dropped sheet has to be let go for its answer to be told.
  func start() {
    guard answer != nil else { return }
    scanner.delegate = self
    presentationController?.delegate = self
    cancelItem.isEnabled = true
    NotificationCenter.default.addObserver(
      self, selector: #selector(cameBack), name: UIApplication.didBecomeActiveNotification, object: nil)
    scan()
  }

  /// Back in the foreground with the sheet still up: the camera stops in the background, and nothing else starts it.
  @objc private func cameBack() {
    guard answer != nil, !scanner.isScanning else { return }
    scan()
  }

  private func scan() {
    do {
      try scanner.startScanning()
    } catch {
      finish(ScanOutcome(refusedBy: error))
    }
  }

  @objc private func cancel() {
    finish(.cancelled)
  }

  /// The first outcome wins, and it is told only once the sheet is gone: a scan begun from the answer would otherwise
  /// be presented over a sheet still leaving, and dropped. Every exit of a started sheet passes here, so the watch for the
  /// foreground ends here.
  private func finish(_ outcome: ScanOutcome) {
    guard let answer else { return }
    self.answer = nil
    NotificationCenter.default.removeObserver(self)
    scanner.stopScanning()
    guard let presenter = presentingViewController, !isBeingDismissed else {
      answer.give(outcome)
      return
    }
    presenter.dismiss(animated: true) { answer.give(outcome) }
  }

  /// The sheet taken down by anything but `finish`, such as a screen change under it: still an answer.
  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    if isBeingDismissed || presentingViewController == nil { finish(.cancelled) }
  }
}

/// A full-screen sheet has no swipe down today; this answers it if the style ever changes.
extension ScannerSheet: UIAdaptivePresentationControllerDelegate {
  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    finish(.cancelled)
  }
}

extension ScannerSheet: DataScannerViewControllerDelegate {
  func dataScanner(
    _ dataScanner: DataScannerViewController, didAdd addedItems: [RecognizedItem], allItems: [RecognizedItem]
  ) {
    read(addedItems)
  }

  /// A code first seen with no payload can gain one while it stays in view.
  func dataScanner(
    _ dataScanner: DataScannerViewController, didUpdate updatedItems: [RecognizedItem], allItems: [RecognizedItem]
  ) {
    read(updatedItems)
  }

  func dataScanner(
    _ dataScanner: DataScannerViewController,
    becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable
  ) {
    finish(ScanOutcome(refusedBy: error))
  }

  /// A code with no text payload is passed over and the scan goes on.
  private func read(_ items: [RecognizedItem]) {
    for case .barcode(let code) in items {
      guard let raw = code.payloadStringValue else { continue }
      finish(.scanned(raw))
      return
    }
  }
}
