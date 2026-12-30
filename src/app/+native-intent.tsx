import { quickCapture } from '@/lib/quick-capture';
import { parseCaptureLink, routeForCaptureLink } from '@/lib/quick-capture-logic';

/**
 * Every link that opens Scribe from outside passes here before the router sees it (M15).
 *
 * `scribe://capture` is not a screen: it opens the capture sheet over whatever is showing. So the
 * link is kept for the capture provider, and the router is told to go nowhere when the app is
 * already running (null), or to start on Ask when the link started the app. Any other link is
 * handed back unchanged.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  try {
    const request = parseCaptureLink(path);
    if (!request) return path;
    quickCapture.push(request);
    return routeForCaptureLink(initial);
  } catch {
    // Never keep the app from opening over a link it could not read.
    return path;
  }
}
