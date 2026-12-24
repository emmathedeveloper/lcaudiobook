# CONVENTION.md

Coding conventions for LCAudioBook. These rules describe how new and modified code should be written. Existing code is not fully consistent with them yet; do not reformat unrelated code just to comply.

For project orientation, commands, architecture, and known issues, read [AGENTS.md](./AGENTS.md).

## 1. Formatting

There is no Prettier, EditorConfig, or formatter script configured. Formatting is not automatically enforced.

- For **new or fully rewritten** TypeScript/TSX files, use:
  - 2-space indentation
  - double quotes
  - semicolons
  - trailing commas in multiline literals, parameters, and lists
- Keep changes in existing files consistent with that file's current style; do not mix a whole-file reformat into a feature change.
- Preserve the generated style of shadcn primitives in `src/components/ui/`. Re-generating or updating a primitive through the shadcn CLI is preferred over hand-restyling it.
- Config files (`vite.config.ts`, `.eslintrc.cjs`, JSON files) keep their existing formatting style.
- Use LF line endings. End files with a single newline.
- Avoid lines that exceed roughly 100 characters when a clean wrap is possible; do not wrap long Tailwind class strings if it hurts readability.

## 2. TypeScript

- `strict` mode is on. `noUnusedLocals`, `noUnusedParameters`, and `noFallthroughCasesInSwitch` are enabled.
- Prefer inferred types for obvious local values; type exported functions, public APIs, IPC payloads, and shared contracts explicitly.
- Use `type` for unions, object contracts, and function types. Use `interface` only when extension/declaration merging is actually needed.
- Use `import type` / `export type` for type-only imports. This is required for renderer files importing types from `electron-updater`, Electron, or `shared/types`.
- Do not use `any` to silence errors. Use `unknown` plus narrowing, generics, or a validated parser instead.
- Avoid non-null assertions (`!`), especially after optional chaining (`value?.x!`). Narrow with an `if` check, render a fallback, or restructure state so data is present.
- Do not leave unused parameters named `_`; the current ESLint config flags them. Omit unused parameters where the signature allows it, or configure `argsIgnorePattern` before adopting that style.
- Validate data at trust boundaries: IPC arguments, URL/search params, engine responses, update metadata, and persisted data. Use explicit checks or zod, and make sure any direct import is declared in `package.json`.
- Prefer `as const` objects and literal unions to enums.
- Use built-in `node:` specifiers for Node modules (`node:path`, `node:url`, `node:child_process`).

## 3. Imports and aliases

Path aliases exist in both `tsconfig.json` and `vite.config.ts`:

| Alias | Target |
| --- | --- |
| `@src/*` | `src/*` |
| `@shared/*` | `shared/*` |
| `@screens/*` | `src/screens/*` |

- Use aliases for imports that cross top-level areas (for example `@src/components/ui/button`, `@shared/...`, `@screens/main`).
- Use relative imports for siblings or files inside the same feature folder.
- Do not import from `electron/main.ts` in other modules; it is the application entry point. Extract shared main-process constants into their own module first.
- Import `cn` from `@src/lib/utils` in application code. (`src/components/ui/button.tsx` currently imports it directly from `cn`; leave generated primitives alone unless editing them.)
- Preferred import order: Node built-ins, external packages, alias imports, relative imports, side-effect/style imports. Separate groups with a blank line when it improves readability.
- Adding or renaming an alias requires updating `tsconfig.json`, `vite.config.ts`, and `components.json` when it affects shadcn paths.

## 4. Naming and file organization

### Files and folders

- Use lowercase, kebab-case file/folder names for multi-word names: `window-manager/`, `live-stream-store.ts`. Existing simple names (`main.tsx`, `splash.tsx`, `updater.tsx`) stay as they are.
- Renderer features live under `src/features/<feature>/`, keeping each feature's stores, components, and helpers together:
  - `store.ts` defines the store directly for small features, or re-exports the feature's store hooks, selectors, and option types when split across multiple files under `stores/`.
  - Store files under `stores/` use `<name>-store.ts` exporting `use<Name>Store`. Components subscribe with selectors and call actions directly; do not add controller hooks or pass screen-owned controller objects as props.
  - `components/` holds feature-specific React components.
  - `lib/` holds feature-specific API clients, formatters, and helpers.
- Shared UI primitives live in `src/components/ui/` (shadcn primitives). Shared pure helpers live in `src/lib/`.
- Top-level window views live in `src/screens/` and are mapped by the `view` search param in `src/routes/index.tsx`.
- Electron main-process features live in `electron/features/<feature>/`. `index.ts` is the public entry for the feature; implementation files and classes sit beside it.

### Symbols

- React components, classes, and type aliases: `PascalCase` (`UpdaterScreen`, `WindowManager`, `AppWindowConfig`).
- Functions, variables, hooks, and store hooks: `camelCase`; hooks and store hooks start with `use` (`useUpdaterState`, `useLiveStreamStore`).
- Event handlers: `handleX` (`handleDownload`, `handleGoToMainWindow`); callback props: `onX` (`onDownload`).
- Booleans: `is`, `has`, `should`, or `can` prefix (`isPackaged`, `hasUpdate`).
- Constants: `UPPER_SNAKE_CASE` for true constants (`SCORE_LIMITS`, `DEFAULT_PORT`); module-level mutable collections may use `camelCase`.
- Type parameters: descriptive PascalCase (`TData`, `TResult`) for non-trivial generics.

### Exports

- Screens default-export a PascalCase component (`SplashScreen`, `UpdaterScreen`). New screens follow `<Name>Screen`.
- shadcn primitives in `src/components/ui/` use named exports (`Button`) and `cva` variants. Do not add non-component exports to component files; React Fast Refresh warns on mixed exports (the existing `buttonVariants` export already triggers this warning).
- Electron feature entry points (`index.ts`) default-export the ready-to-use singleton or manager. Keep implementation classes in sibling files when the feature grows.
- Route files under `src/routes/` must export `Route` as required by TanStack Router.

## 5. React and UI

- Use function components and hooks only.
- Keep state local until it genuinely needs to be shared. Use a discriminated/literal union for explicit UI states (as in `UpdaterScreen`), and derive values instead of storing duplicates.
- Shared reactive state belongs in a Zustand store under `src/stores/` (`<feature>-store.ts` exporting `use<Feature>Store`). Components read stores directly through selectors and invoke actions from the store instead of receiving controller objects.
- Expose store lifecycle as actions (`connect`/`disconnect`, `init`/`dispose`, `setEnabled`, `sync`) and call them from minimal effects in the owning screen. Keep non-reactive resources (WebSockets, timers, `MediaStream`, `IngestSession`, `Hls`, IPC unsubscribe functions, counters) in module-scoped runtime state inside the store file and clean them up in the store's dispose action.
- Model async states (`idle`, `loading`, `success`, `error`) explicitly; render every state, including empty/error cases.
- Handle every IPC/event subscription with matching cleanup. Never copy the current `removeAllListeners` pattern: the preload bridge does not expose it, and `on` wraps callbacks so `off` with the original callback is unreliable. When adding or reworking subscriptions, expose a typed preload method that returns an unsubscribe function (or returns the wrapped listener) and call it from the effect cleanup.
- Guard effects against setting state after unmount when work is async, and include all reactive dependencies.
- Use semantic Tailwind tokens derived from CSS variables (`bg-background`, `text-foreground`, `text-muted-foreground`, `bg-secondary`, `bg-destructive`, `border-border`, etc.) instead of raw palette values. Use raw colors only for a status meaning that has no semantic token.
- Theme tokens live in `src/index.css` under `@theme inline`, `:root`, and `.dark`. Tailwind v4 is CSS-first: there is no `tailwind.config.*`. Add design tokens there, not in ad-hoc class constants.
- Use `cn()` from `@src/lib/utils` for conditional or merged classes. Prefer `className="..."` over `className={'...'}` when the value is static.
- Icons come from `lucide-react`. Size icons inside UI primitives through the component's existing SVG sizing; standalone icons use an explicit `size` prop (commonly 15–16px) or size class.
- Add shadcn components through the CLI (`bunx shadcn add <component>`) so they follow the `base-lyra` / Base UI setup in `components.json`.
- Accessibility: use real `button`/Base UI primitives for actions, label icon-only buttons, associate form labels, and never attach click handlers to plain `div`/`span` elements.
- Do not pass untrusted or update-supplied content to `dangerouslySetInnerHTML` without sanitizing it first. Prefer rendering it as text.

## 6. Electron, IPC, and windows

- Keep privileged work in the main process: child processes, filesystem access, storage, auto-updates, logging, and dialogs. The renderer is a normal web page with `contextIsolation` enabled and no Node integration; do not weaken those defaults.
- Add main-process capabilities as feature modules under `electron/features/<feature>/`:
  - create a class or functions that own the behavior
  - expose `registerIPC()` (and a cleanup function when needed)
  - default-export the singleton or manager from `index.ts`
  - call `registerIPC()` from `electron/main.ts` inside `app.whenReady()`
- For **new** IPC channels, use namespaced kebab-case: `domain:action` (for example `updater:check`, `window:open`). Define channel names and payload/response types once, and import them on both sides. Existing bare channels (`goto-window`, `check-for-update`, `download-update`, update events) are legacy; keep both sides aligned until a deliberate migration.
- Prefer `ipcMain.handle` + `ipcRenderer.invoke` for request/response work. Use `send`/`on` only for one-way messages and streams. Validate all arguments in the main process; never trust renderer input.
- Do not expose raw `ipcRenderer`, `webContents`, or Node APIs to the renderer in new code. Add narrowly scoped methods in `electron/preload.ts` and declare them in `electron/electron-env.d.ts`. The existing generic `window.ipcRenderer` bridge is legacy and should be replaced feature by feature.
- Preload source lives in `electron/preload.ts` and is built to `dist-electron/preload.mjs`. Keep it limited to `contextBridge` wiring, with no renderer-only code or heavy modules.
- Avoid importing `electron/main.ts` from feature modules. Main-process path/environment constants needed elsewhere should move to a dedicated module before reuse.
- Window types are registered in several places: `SupportedAppWindows` in `shared/types.ts`, `appWindowConfigs` in `electron/features/window-manager/index.ts`, the zod `view` enum and switch in `src/routes/index.tsx`, and the screen in `src/screens/`. Update all of them together.
- Updater/store compatibility: `com.lumencorelabs.lcaudiobook`, `LCAudioBook`, `grader-storage`, the existing updater IPC channel names, and `dev-app-update.yml` are compatibility surfaces. Changing any of them requires checking existing installs, persisted data, and update publishing before merge.
- External audio engines: spawn executables only from the main process with `child_process.spawn` (`windowsHide: true`, explicit `cwd`, health polling before use). Treat `resources/*_API_DOCS.md` as the contract for ports, endpoints, and WebSocket messages. Packaging engine binaries/models requires `extraResources` (or equivalent) in `electron-builder.json`; do not assume `resources/` is included. Renderer code may consume documented localhost HTTP/WebSocket endpoints, but engine lifecycle stays in main.

## 7. Shared code

- `shared/` holds contracts used by both main and renderer. New shared modules must be runtime-neutral: no Electron, Node, DOM, or main-process imports at runtime.
- Existing `shared/types.ts` imports `BrowserWindow` from Electron. Treat it as main-process-only and import it with `import type` elsewhere. When practical, move Electron-dependent types under `electron/` and keep only plain data contracts in `shared/`.
- `shared/constants.ts` contains unused school/exam data from the previous Grader project. Do not reuse those values for LCAudioBook; remove or replace them only as part of an explicit cleanup.
- Type-only exports are preferred for cross-process contracts. Runtime constants shared across processes must be serializable plain values.

## 8. Error handling and logging

- Throw `Error` for programmer errors and invalid internal inputs (as `bytesToMB` does for negative/NaN values). For expected failures (network, engine startup, update checks, IPC operations), return or surface a structured failure instead of crashing the renderer.
- Main-process failures should be logged through `electron-log` (the updater already configures it). Include context (operation, engine/service, and safe identifiers), never secrets or full user documents.
- Renderer error states should be short, actionable, and offer recovery where possible (retry, skip, open logs). Do not display raw stack traces to users.
- Never swallow errors with empty `catch` blocks. If an error is intentionally ignored, log it at debug/warn level or comment why.
- For new request/response IPC, either let `ipcMain.handle` reject and catch in the renderer, or return a discriminated result (`{ ok: true; data } | { ok: false; error }`). Pick one per feature and keep it consistent.

## 9. Dependencies and configuration

- Use Bun commands only. Never commit a second lockfile.
- Every direct import must be a declared dependency. Before adding a package, check whether the existing stack already covers it (React, TanStack Router, Base UI/shadcn, Tailwind, lucide-react, zod, electron-log, electron-store, electron-updater).
- Keep the shadcn CLI and build-only tools in `devDependencies`, not `dependencies`.
- Do not put secrets in renderer code, shared files, or committed env files. Engine processes are local; treat any future API keys as main-process-only configuration.
- Update configuration at its source of truth: aliases in `tsconfig.json` + `vite.config.ts`, renderer base/CSS in `src/index.css`, UI generator settings in `components.json`, packaging/resources in `electron-builder.json`, dev update feed in `dev-app-update.yml`.
- `resources/` is gitignored and can contain large binaries. Link to its API docs in prose; do not copy engine binaries or archives into tracked folders without an explicit packaging decision.

## 10. Testing and verification

- There is no test framework configured. Do not introduce one implicitly; if tests are added, use Bun's built-in runner (`bun test`) with `*.test.ts` / `*.test.tsx` files and keep tests next to the code they cover or under a clearly named `tests/` folder.
- Minimum local checks:
  1. `bun run typecheck`
  2. `bun run lint` (no new issues; fix baseline issues in files you touch)
  3. Manual smoke test with `bun run dev` for UI, routing, window, IPC, or updater changes
  4. `bun run build` for packaging, resource, preload, or dependency changes
- Do not claim a check passed unless it was run in the final state of the change. If a step is skipped (for example packaging needs platform tools), say so.
- When changing an IPC contract, window type, engine endpoint, or persisted key, update both sides, the shared types, and the docs (`AGENTS.md`/`CONVENTION.md` or feature docs) together.
