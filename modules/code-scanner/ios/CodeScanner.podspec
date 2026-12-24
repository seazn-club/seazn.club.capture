Pod::Spec.new do |s|
  s.name           = 'CodeScanner'
  s.version        = '1.0.0'
  s.summary        = 'Scans one QR code with the system scanner, for Seazn Capture.'
  s.description    = 'A local Expo module: presents VisionKit\'s DataScannerViewController and answers with the QR code it read.'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  # iOS only: VisionKit's scanner does not exist on tvOS.
  s.platforms      = {
    :ios => '16.4'
  }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
