# Vertex Studio Roadmap

## Phase 1

- Fix broken runtime paths in terminal and run flows.
- Make Vertex AI behave as a built-in app feature with hidden backend configuration.
- Add file-aware Vertex AI actions for write, edit, and refactor flows.
- Guard extension tabs and null models from runtime crashes.
- Remove duplicated or conflicting function definitions.
- Stabilize file/tab path handling to avoid duplicate tabs on Windows paths.

## Phase 2

- Split `src/renderer.js` into modules: editor, terminal, explorer, ai, extensions, settings, i18n.
- Replace direct renderer Node access with `preload` + safe IPC bridges.
- Rebuild global search to be async and non-blocking on large folders.
- Rework the explorer into a recursive tree instead of single-level folder swapping.
- Normalize encoding and clean broken Turkish strings across the UI.

## Phase 3

- Decide product direction for add-ons:
  real extension host, or curated Vertex add-ons only.
- Add provider-based AI architecture for Ollama, OpenAI-compatible APIs, and GitHub-backed flows.
- Add inline completion for Monaco instead of chat-only assistance.
- Add project-aware run profiles and per-language environment checks.
- Add smoke tests for startup, file open/save, AI chat, and terminal actions.

## Notes

- Vertex AI should be presented as a native product feature, not as a third-party extension.
- Backend provider details should stay implementation-only and not leak into the user-facing UI.
