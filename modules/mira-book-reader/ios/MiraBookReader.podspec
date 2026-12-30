require 'json'
package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))
Pod::Spec.new do |s|
  s.name = 'MiraBookReader'
  s.version = package['version']
  s.summary = 'Local PDF text and OCR'
  s.description = s.summary
  s.license = { :type => 'MIT' }
  s.author = 'Mira'
  s.homepage = 'https://github.com/xhslam/Mira'
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'PDFKit', 'Vision', 'UIKit'
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
