require 'json'
pkg = JSON.parse(File.read(File.join(__dir__, 'package.json')))

Pod::Spec.new do |s|
  s.name         = 'WatchtowerRN'
  s.version      = pkg['version']
  s.summary      = pkg['description']
  s.license      = pkg['license']
  s.homepage     = 'https://github.com/watchtowerobservability/watchtower-react-native'
  s.authors      = 'Watchtower'
  s.platforms    = { :ios => '13.0', :tvos => '13.0' } # react-native-tvos: Apple TV builds the same pod
  s.source       = { :git => 'https://github.com/watchtowerobservability/watchtower-react-native.git', :tag => "v#{s.version}" }
  s.source_files = 'ios/*.{h,m,swift}'
  s.swift_version = '5.9'
  s.dependency 'React-Core'
  # The native iOS SDK (sdks/ios/WatchtowerSDK.podspec, mirrored as watchtower-ios).
  s.dependency 'WatchtowerSDK', '~> 0.1' # the bridge uses the 0.1 native API; do not tie it to this package's version
end
