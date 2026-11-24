# Ewog-specific rules

These add to `.rules` (upstream Equicord's file; CLAUDE.md/AGENTS.md/GEMINI.md link to it). Do not edit `.rules` — it causes upstream merge conflicts. Put Ewog rules here.

## Repo
- Private fork of Equicord, rebranded to Ewog. Runs inside Ewog Desktop (`~/projects/Ewog-Desktop`).
- Never create issues, PRs or comments on upstream Equicord/Equibop.
- License headers were removed on purpose; don't add them. Sharing the repo or a build requires restoring GPL notices first.

## Naming contract (shared with Ewog-Desktop — change both sides together)
- Globals: `Ewog` (was Vencord), `EwogNative`, `EwogDesktopNative`, `IS_EWOG_DESKTOP`.
- Client folder `<ewogDir>/ewogdesktop`, state key `ewogDir`, env `EWOG_USER_DATA_DIR`.
- Schemes: `ewog://` (client themes), `ewogdesktop://` (desktop static). App data `~/.config/ewog`.
- Keep real names of external npm packages (`@vencord/monaco-editor`, `@vencord/venmic`) and real asset URLs (equicord.org, Equicord/Equibored).
- Bulk renames: skip URLs/domains, check brand-twin collisions, grep for duplicated string literals tsc can't catch.

## User plugins
- Live in `src/userplugins/<name>/index.tsx` (tracked). Every new plugin gets an `E` prefix (EInbox, ERadar...).
- Author: `EwogDevs.OWog`. Report to EInbox via `addReport` from `@userplugins/eInbox`.
- If a plugin runs a catch-up from both `start()` and `CONNECTION_OPEN`, share one in-flight promise (otherwise duplicate reports).

## Verify
- Quick: `pnpm testTsc && pnpm lint`
- Full: `pnpm test` (standalone build, tsc, lint:fix, fmt check, intl/patch lint, plugin json)

## Build and pin
- `pnpm build` → `dist/ewogdesktop/{main,preload,renderer}.js`; `pnpm watch` for dev, reload Ewog with Ctrl+R.
- Ewog launches through `ewog-audit-guard`, which pins the dist files. After a build, commit first, then `ewog-audit-guard --pin-ewog` (refuses on dirty repos). Without a re-pin Ewog won't start.
- Never re-pin without the user knowing.
- Desktop type packages (`@ewog/types`, `@ewog/discord-types`): when the client API changes, run `pnpm generateTypes`, then `pnpm exec tsx ./prepare.ts` and `pnpm pack` in `packages/ewog-types`, output to `~/.local/lib/ewog/types`.
