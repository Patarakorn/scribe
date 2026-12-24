/** True only in builds made for automated screen tests. Opens the component gallery route. */
export const E2E = process.env.EXPO_PUBLIC_E2E === '1';
