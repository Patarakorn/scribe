// The share card (PRD 6.14): a small Swift program that iOS runs inside the app a link is shared
// from. It reaches Scribe's App Group folder for the capture token and for the links it keeps.
/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: 'share',
  name: 'ScribeShare',
  displayName: 'Scribe',
  bundleIdentifier: '.share',
  deploymentTarget: '16.4',
  frameworks: ['SwiftUI'],
  images: { ScribeMark: '../../assets/images/icon.png' },
  entitlements: {
    'com.apple.security.application-groups': config.ios.entitlements['com.apple.security.application-groups'],
  },
});
