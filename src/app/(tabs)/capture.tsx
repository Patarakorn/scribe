import { Redirect } from 'expo-router';

/**
 * Capture has a place in the tab bar but no screen: the + opens the capture sheet over whichever
 * tab is showing. A link that lands here goes to Ask.
 */
export default function Capture() {
  return <Redirect href="/" />;
}
