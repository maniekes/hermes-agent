// Renderer entry. The whole app (every store that reads localStorage when its
// module evaluates) enters through the dynamic import below, so nothing can
// read a shared preference before this machine's store hydrated it (#145213),
// in the production chunk graph and in dev's unbundled ESM alike. Keep this
// file's static imports free of app modules.
import { showBootFailure } from './lib/boot-failure'
import { bootRenderer } from './lib/ui-preferences/boot'

void bootRenderer(async () => {
  const search = new URLSearchParams(window.location.search)
  if (['pushAdmission', 'pushProfile', 'pushSession'].some(key => search.has(key))) {
    const { followBrowserPushClick } = await import('./lib/browser-web-push')
    await followBrowserPushClick()
  }

  return import('./main')
}).catch(showBootFailure)
