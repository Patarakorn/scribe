Pod::Spec.new do |s|
  s.name           = 'ClipboardLink'
  s.version        = '1.0.0'
  s.summary        = 'Says whether the clipboard holds a web link, without reading it'
  s.description    = 'Asks iOS what kind of thing is on the clipboard (a link, or words that read like one). The contents are never read, so iOS shows no paste notice.'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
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
