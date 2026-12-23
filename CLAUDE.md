# Scribe

Mobile app built with **Expo (React Native)**, backed by **Supabase**, with **AWS** for extra infrastructure where needed.

## Stack
- App: Expo + Expo Router, TypeScript
- Backend: Supabase (Postgres, Auth, Storage, Edge Functions), managed via the Supabase CLI (`supabase/` folder) and the Supabase MCP server (`.mcp.json`, scoped to the scribe project)
- Expo MCP server (`.mcp.json`): docs, EAS builds and app screenshots for Claude
- Supabase project: `scribe`, ref `thasvikhncxkztmxtqgd`, region `us-east-2` (Ohio)
- Cloud: AWS via the AWS CLI / AWS MCP server, home region `us-east-2` (other regions are denied on this account)
- Design: Apple Human Interface Guidelines — native feel first

## Project skills (`.claude/skills/`)
Load the matching skill before starting work in its area:
- **Expo**: `expo-overview` first, then `expo-router`, `expo-native-ui`, `expo-ui`, `expo-data-fetching`, `expo-animation`, `eas-*` for builds, updates and App Store submission
- **Supabase**: `supabase` for anything Supabase; `supabase-postgres-best-practices` before any schema, migration, RLS or SQL change
- **AWS**: `signing-in-to-aws`, `aws-sdk-usage`, `aws-sdk-js-v3-usage`, `aws-iam`, `aws-storage`, `aws-serverless`
- **Design**: `apple-design` for any UI work
- **Skills**: `find-skills` to discover more, `skill-creator` to write project-specific ones

Skills from GitHub are pinned in `skills-lock.json`. Update them with `npx skills update -p`.

## Rules
- Never commit secrets. Keep keys in `.env` (gitignored); only `EXPO_PUBLIC_` vars reach the client, so never put the Supabase service-role key there.
- Every Supabase table gets RLS enabled with explicit policies.
- Schema changes go through `supabase migration new <name>`, never ad-hoc edits on the remote database.
