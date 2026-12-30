// The page's two settings. Both are public: they are the same two values the Scribe app ships
// with (EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY).
//
// Never put a secret key or the service-role key here: everything in this folder is sent to
// every browser that opens the page. The page refuses to start with one.
//
// `publishableKey` is left empty in the repository. Fill it in where the page is hosted
// (docs/verify/m16.md, V2). `node scripts/connect-local.mjs` serves this folder against the
// local stack with the local values in place of this file.
export const CONFIG = {
  supabaseUrl: 'https://thasvikhncxkztmxtqgd.supabase.co',
  publishableKey: '',
};
