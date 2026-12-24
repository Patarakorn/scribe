// Fails if the exported app bundle contains anything that looks like a server-side secret
// (PRD agreement 3: no provider key, AWS key or Supabase secret key in the app).
// Usage: npx expo export --platform ios --output-dir <dir> && node scripts/check-bundle-secrets.mjs <dir>
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) {
  console.error('Usage: node scripts/check-bundle-secrets.mjs <export directory>');
  process.exit(2);
}

const PATTERNS = [
  // A real key has at least 20 letters and digits right after the prefix. The library's own
  // `startsWith('sb_secret_')` check does not, so it is not reported.
  ['Supabase secret key', /sb_secret_[A-Za-z0-9]{20,}/],
  // A legacy service-role key is a JWT whose payload contains "role":"service_role" (base64url of that text).
  ['Supabase service-role key', /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*(?:InNlcnZpY2Vfcm9sZSI|c2VydmljZV9yb2xl|ic2VydmljZV9yb2xlI)[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+/],
  ['AWS access key id', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['OpenAI key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/],
  ['Private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Server-only variable name', /SUPABASE_SERVICE_ROLE_KEY|SUPABASE_SECRET_KEY|AWS_SECRET_ACCESS_KEY|OPENAI_API_KEY|SUPADATA_API_KEY/],
];

function files(root) {
  return readdirSync(root).flatMap((name) => {
    const path = join(root, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

let found = 0;
for (const file of files(dir)) {
  // latin1 keeps every byte, so text inside Hermes bytecode is still searchable.
  const text = readFileSync(file, 'latin1');
  for (const [label, pattern] of PATTERNS) {
    if (pattern.test(text)) {
      found += 1;
      console.error(`FOUND ${label} in ${file}`);
    }
  }
}

if (found) process.exit(1);
console.log(`No secrets found in ${files(dir).length} exported files.`);
