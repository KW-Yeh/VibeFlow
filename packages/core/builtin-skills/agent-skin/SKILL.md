---
name: agent-skin
description: Make or change a skin for VibeFlow's Agent page — the look of its agents (sheep, cats, robots, ships, the user's own drawings), their status words, colours, scene and dashboard — with the `vibeflow skin` CLI. Use when the user says "change the Agent page style", "make my agents sheep", "skin", "造型", "換造型", "調整風格", "把 Agent 換成…".
---

# Agent page skin

Talk to the user in their language. A skin is data only: `skin.json` plus images in one
folder, `<storeDir>/skins/<name>/`. It never holds HTML, CSS, JavaScript, URLs or fonts.

1. Read the format first — it is the source of truth and may be newer than this file:
   `vibeflow skin schema` (inside a VibeFlow card: `node "$VIBEFLOW_CLI" skin schema`,
   with `--store-path "$VIBEFLOW_STORE_DIR"` on every command).
2. Start from a skeleton: `vibeflow skin init <name>` (a-z, 0-9, -). Or edit an existing
   skin folder the user names.
3. Edit `skin.json`: `title`, `unit`, the five `states` (label ≤ 12, hint ≤ 40),
   `avatars` (each with an `idle` sprite at least), `scene`, `palette`, `dashboard`.
   Draw sprites as SVG files when no images are given; keep each image ≤ 512 KB and the
   whole skin ≤ 5 MB. Paths are relative to the skin folder.
4. `vibeflow skin validate <name>` until it reports no errors. Contrast warnings only
   mean that colour falls back to the default.
5. `vibeflow skin apply <name>`. The Agent page changes without a reload.

Never touch files outside the skin folder. Buttons, dialogs and error messages cannot be
restyled by a skin; do not try.
