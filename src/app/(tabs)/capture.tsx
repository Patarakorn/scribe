import { Redirect } from 'expo-router';

/**
 * Capture has a place in the tab bar but no screen: the + opens the capture sheet over whichever
 * tab is showing. A link that lands here goes to Ask.
 *
 * `scribe://capture` does not land here: it is caught before the router
 * (src/app/+native-intent.tsx) and opens the capture sheet (M15). This screen opens nothing by
 * itself, since the tab bar may draw it without anyone having asked for it.
 */
export default function Capture() {
  return <Redirect href="/" />;
}
