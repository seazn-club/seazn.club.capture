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
  private var onFinish: ((ScanOutcome) -> Void)?

  init(onFinish: @escaping (ScanOutcome) -> Void) {
    self.onFinish = onFinish
    super.init(nibName: nil, bundle: nil)
    modalPresentationStyle = .fullScreen
    overrideUserInterfaceStyle = .dark
    presentationController?.delegate = self
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("ScannerSheet is only built in code")
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = Self.ground
    scanner.delegate = self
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

  /// The system's own Cancel item, so its word is Apple's and not a string of ours outside the dictionaries.
  private func cancelBar() -> UINavigationBar {
    let look = UINavigationBarAppearance()
    look.configureWithOpaqueBackground()
    look.backgroundColor = Self.ground
    look.shadowColor = .clear
    let item = UINavigationItem()
    item.leftBarButtonItem = UIBarButtonItem(
      barButtonSystemItem: .cancel, target: self, action: #selector(cancel))
    let bar = UINavigationBar()
    bar.standardAppearance = look
    bar.scrollEdgeAppearance = look
    bar.tintColor = Self.ink
    bar.items = [item]
    return bar
  }

  /// Once the sheet is up, when the camera view is on screen.
  func start() {
    guard onFinish != nil else { return }
    do {
      try scanner.startScanning()
    } catch {
      finish(.failed)
    }
  }

  @objc private func cancel() {
    finish(.cancelled)
  }

  /// The first outcome wins, and it is told only once the sheet is gone: a scan begun from the answer would otherwise
  /// be presented over a sheet still leaving, and dropped.
  private func finish(_ outcome: ScanOutcome) {
    guard let tell = onFinish else { return }
    onFinish = nil
    scanner.stopScanning()
    guard let presenter = presentingViewController, !isBeingDismissed else {
      tell(outcome)
      return
    }
    presenter.dismiss(animated: true) { tell(outcome) }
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
    finish(error == .cameraRestricted ? .denied : .failed)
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
