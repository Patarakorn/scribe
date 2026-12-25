Pod::Spec.new do |s|
  s.name           = 'EmojiKeyboard'
  s.version        = '1.0.0'
  s.summary        = 'Opens the system emoji keyboard and reports the emoji that is picked'
  s.description    = 'A field that is never seen: it brings up the emoji keyboard, so an Area can take any emoji.'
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
