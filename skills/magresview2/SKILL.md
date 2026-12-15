---
name: magresview2
description: MagresView 2 feature work. Use when adding or changing a feature slice (interface, state, listener/event, sidebar, mode), touching session save/restore or new state keys, or when edits to a locally-linked crystvis-js have no effect in the dev server.
---

# MagresView 2

Architecture, naming rules and the listener system: `docs/DevArchitecture.md`. Read it before the first change.

**Invariant:** CrystVis is touched only from interfaces and listeners. Components go through `use<Name>Interface()` hooks.

## Adding a feature slice

Done when the feature renders, `npm test` passes, and a session save/load round-trips it.

1. `src/core/store/interfaces/<Name>Interface.js`: `initial<Name>State`, a class extending `BaseInterface`, and a `use<Name>Interface` hook (`makeSelector` + `shallowEqual`).
2. Spread `initial<Name>State` into `store.js`; export the hook from `store/index.js`.
3. Re-render on atom or selection change: add an event in `listeners/events.js` (with a priority), a listener file, and the mapping in `listeners/index.js`.
4. Every dispatch that must trigger a listener carries `listen_update: [Events.X]`. Nothing queues events for you, and nothing guards against cycles.
5. `MVSidebar<Name>.jsx` + `.css`, mounted in `MagresViewApp.jsx` with `show={appint.sidebar === '<name>'}`. Add it to the `sidebars` array in `MVModeToolbar.jsx` and give it a `sidebar-<name>` entry in `hotkeys/hotkeys.js`.
6. Session: plain JSON state keys are serialised automatically. Keys holding live objects, `ModelView`s or transient dispatch state go in `NON_SERIALIZABLE_KEYS` (`store/session.js`). Bump `SESSION_VERSION` only when a rename, type change or restructure would make old files load wrongly. Old versions are rejected, not migrated. Details: `docs/DevArchitecture.md` §Session save / restore.

## Linked crystvis-js

When `package.json` points `@ccp-nc/crystvis-js` at `file:../crystvis-js`, Vite's pre-bundle cache hides source edits. Rebuild it with `rm -rf node_modules/.vite && npm start -- --force`. Fixing this via `optimizeDeps.exclude` breaks CommonJS deps; see `docs/DevArchitecture.md` §Working against a locally-linked crystvis-js.
