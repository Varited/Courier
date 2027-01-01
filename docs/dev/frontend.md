---
description: The React app, the pill, the Airmail theme, and how to test it in a browser.
---

# Frontend and pill

The code in `src/` is built with **React 19**, **TypeScript**, **Tailwind CSS v4**, and **Motion** (`motion/react`), styled with **Mona Sans Variable**.

## Theme system ("Airmail")

All colors live in CSS custom properties in `src/index.css`:
- **Day (`:root`):** Pale paper (`--sheet: #f6f9fc`, `--window: #dfe7f0`, `--raised: #ffffff`) with deep navy ink (`--ink: #10203a`) and airmail blue/red accents (`--blue: #1c55d6`, `--red: #d9342b`).
- **Night (`html.theme-dark`):** Night flight (`--sheet: #101a2b`, `--window: #0a111e`, `--raised: #18243a`, `--ink: #eaf0f9`).

Red and blue only ever appear together on the diagonal airmail envelope edge, or individually with a specific meaning: **blue acts, red asks for attention**.

## Key modules

| Path | Role |
|---|---|
| `src/lib/platform.ts` | Single bridge to Tauri IPC, window sync (`courier:sync`), native drop replay, and browser fallbacks. |
| `src/state/courier-store.tsx` | Central state for auth, connections, presence, active transfers, and pill modes (`idle`, `expanded`, `drop`, `compose`, `transferring`, `incoming`, `delivered`, `notice`). |
| `src/components/pill/` | `FloatingPill.tsx`, `views.tsx`, `geometry.ts` (edge-aware sizing & `ResizeObserver`), and `LensFilter.tsx`. |
| `src/components/screens/` | `Home.tsx`, `Connections.tsx`, `Files.tsx`, `Settings.tsx`, `SignIn.tsx`. |
| `src/lib/ai/` | Local heuristics and optional Cloud AI helpers (`recipients.ts`, `firewall.ts`, `rename.ts`, `compress.ts`, `summarize.ts`, `troubleshoot.ts`). |

## Testing in a browser

Because `src/lib/platform.ts` stubs Tauri IPC when `window.__TAURI_INTERNALS__` is absent, you can develop and test the entire UI, including the floating pill and welcome tour, directly in Chrome or Firefox via `npm run dev`, and run the Vitest suite with `npm test`.
