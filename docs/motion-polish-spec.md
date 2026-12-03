# 智能便签 (`agy-plugin-notes`) Motion, Interaction & Copy Polish Spec

> **Audit Scope**: Read-only state-transition audit of all 23 files under `src/ui/` (`styles.css`, `App.tsx`, `mcp-bridge.ts`, `components/*`, `views/*`, `editor/*`) across narrow `aux_pane` (`~400px`), medium (`720px`), wide (`1440px`), Dark (`#1e1f22`) and Light (`#f3f1ec`) themes, keyboard/touch input, and `prefers-reduced-motion: reduce`.
>
> **Ownership Split**:
> - **Section 1**: Shared motion tokens, CSS `@property` definitions, and TypeScript cross-boundary contracts.
> - **Section 2**: Complete state-transition audit matrix (every appear, disappear, move, resize, swap, counter, press, hover, load, succeed, and fail transition).
> - **Section 3 (`frontend-board`)**: `src/ui/{styles.css,App.tsx,components/**,views/**}` ONLY.
> - **Section 4 (`frontend-editor`)**: `src/ui/editor/**` ONLY.
> - **Section 5 (`verifier`)**: Quantitative Chrome acceptance benchmarks & regression matrix.

---

## 1. Unified Motion Language & Shared Contracts

### 1.1 Timing & Easing Tokens

Consolidate the currently divergent curves and ad-hoc durations across `src/ui/styles.css` and `src/ui/editor/editor.css` into one restrained token set in `:root` (`styles.css`), with safe `var(..., fallback)` values in `editor.css`:

| Token | Value | Purpose |
| :--- | :--- | :--- |
| `--ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | Primary expo-out deceleration: panel/sheet open, FLIP card glide, view/month enter, accordion expand |
| `--ease-snappy` | `cubic-bezier(0.2, 0, 0, 1)` | Crisp exit, opacity cross-fade, hover/press feedback, toast/popover/dialog dismiss |
| `--ease-spring` | `cubic-bezier(0.32, 1.15, 0.56, 1)` | Damped settle (replaces `1.32` wobble): switches, tab pills, hanging color ribbons, popovers |
| `--ease` | `var(--ease-out)` | Alias kept for backward compatibility |
| `--dur-micro` | `120ms` | Press scale, hover tint, cell/swatch highlight, icon swap |
| `--dur-fast` | `180ms` | Popover/toast/confirm/banner enter & exit, badge change, fade |
| `--dur-med` | `260ms` | FLIP card move, view/tab transition, drawer collapse, dialog enter |
| `--dur-sheet` | `300ms` | `TaskSheet` slide-out, `SettingsDialog`, `EditorPageDialog` overlay |

### 1.2 CSS `@property` Registrations (Zero-Snap Morphs)

Register in `src/ui/styles.css` (global document scope; Chromium 85+ / Antigravity Electron):

```css
@property --ring {
  syntax: '<color>';
  inherits: true;
  initial-value: #e3b341;
}

@property --fold-cut {
  syntax: '<length>';
  inherits: false;
  initial-value: 0px;
}
```

- **`--ring`**: Enables smooth `260ms var(--ease-out)` gradient-glow color morphing on `.nePaper` (and `.card`, `.neSwitchTrack`) when switching pastel ribbons instead of hard-snapping `linear-gradient(327deg, ...)`.
- **`--fold-cut`**: Enables the top-right dog-ear clip (`clip-path: polygon(0 0, calc(100% - var(--fold-cut)) 0, 100% var(--fold-cut), 100% 100%, 0 100%)`) on `.card` to peel open and close smoothly (`0px <-> var(--fold)`) in lockstep with `.pinMark` instead of jumping between `clip-path: none` and `polygon(...)`.

### 1.3 Theme Parity Tokens

Add to `:root` and `:root[data-theme='light']` in `src/ui/styles.css`:

| Token | Dark (`:root`) | Light (`[data-theme='light']`) | Usage |
| :--- | :--- | :--- | :--- |
| `--shadow-sheet-seam` | `inset 12px 0 18px -14px rgba(0, 0, 0, 0.38)` | `inset 10px 0 14px -12px rgba(60, 48, 20, 0.16)` | Recessed inner edge of `.neTaskSheet` behind `.nePaper` |
| `--shadow-pinned` | `drop-shadow(0 2px 10px rgba(0, 0, 0, 0.22))` | `drop-shadow(0 2px 8px rgba(60, 48, 20, 0.12))` | Pinned `.cardWrap` idle shadow |
| `--shadow-pinned-hover` | `drop-shadow(0 12px 22px rgba(0, 0, 0, 0.44))` | `drop-shadow(0 10px 20px rgba(60, 48, 20, 0.20))` | Pinned `.cardWrap:hover` elevation (matches unpinned `--shadow-card`) |

### 1.4 Cross-Boundary TypeScript Contracts (`components/motion.ts` & `components/tokens.ts`)

`frontend-board` owns and exports; `frontend-editor` imports without duplicating:

1. `src/ui/components/motion.ts`:
   - `prefersReducedMotion(): boolean` — checks `window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false`.
   - `usePrefersReducedMotion(): boolean` — reactive hook subscribed to `MediaQueryList.addEventListener('change', ...)`.
   - `usePresence(open: boolean, exitMs = 180): { mounted: boolean; state: 'open' | 'closed' }` — **must** read `prefersReducedMotion()` on close and clamp the unmount timer to `0` ms when reduced motion is active so JS unmounts in step with CSS `0.01ms` transitions; **must** remain interruptible on rapid `open: true -> false -> true` toggling (`clearTimeout`, set `mounted(true)`, `requestAnimationFrame(() => setState('open'))`).
   - `useFlipBoard(containerRef: RefObject<HTMLElement | null>, deps: readonly unknown[], opts?: { skipIds?: ReadonlySet<string>; durationMs?: number; crossContainer?: boolean }): void` — FLIP spatial animator for `[data-note-id]` cards (detailed in Section 3.2).
   - `useCountBump(value: number): boolean` — returns `true` for `240ms` whenever `value` changes *after* initial mount (skips initial mount so badges don't pop on load).
2. `src/ui/components/tokens.ts`:
   - `formatModelLabel(m: AgyModelOption): string` — normalizes known English server `tagTitle` badges (`New` -> `新`, `Leaving Soon` -> `即将下线`, `Recommended` -> `推荐`, case-insensitive trim; unknown tags kept as-is). `TaskSheet.tsx` must call `formatModelLabel(m)` instead of duplicating the formatting expression.

---

## 2. State-Transition Audit Matrix

Every non-trivial UI state transition audited by **cause → trajectory → completion**:

| # | State Transition | Current Defect (Observed in Source) | Target Behavior | Owner |
| :-: | :--- | :--- | :--- | :--- |
| 1 | `DeleteConfirm` close (`App.tsx:80`) | `if (!mounted \|\| !note) return null;` short-circuits `usePresence` when `deleteTarget` turns `null` → **hard-cut exit**. | Cache `lastNoteRef` while `mounted`; fade/scale out over `180ms` with `pointer-events: none` on `.overlay[data-state='closed']`. | `frontend-board` |
| 2 | `ConfirmDialog` open/close (`ConfirmDialog.tsx:58`, `EditorPageDialog.tsx:723,748`) | No `usePresence`; parent conditionally unmounts `{pendingSchedule ? ...}` / `{dirtyConfirmOpen ? ...}` → **hard-cut exit**. | Keep `<ConfirmDialog open={...} />` rendered in `EditorSession` (caching last `pendingSchedule` in a ref); `ConfirmDialog` uses `usePresence(open, 180)` + `data-state`. | `frontend-editor` |
| 3 | `?` shortcut popover (`App.tsx:372`) & Link/Table popovers (`NoteEditor.tsx:427,498`) | Conditional `{open ? <div className="...popover"> : null}` → **hard-cut exit**; `.nePopover` overflows right edge in `400px` `aux_pane`. | Add `usePresence(..., 160)` + `data-state="open" \| "closed"`; align `.nePopover` right (`right: 0; left: auto`) on `<= 520px`. | `frontend-board` / `frontend-editor` |
| 4 | `Toast` (`App.tsx:567`) & `Error Banner` (`App.tsx:479`) | Hard-cut unmount when timer expires or `✕` clicked; banner removal snaps `.viewport` upward; toast overflows `400px` width. | `usePresence` + `lastToastRef` / `lastErrorRef`; toast fades/slides down `8px`; banner collapses via `grid-template-rows: 1fr -> 0fr` over `180ms`; `max-width: calc(100vw - 24px)` on `.toast`. | `frontend-board` |
| 5 | `PaperWallView` `已归档` drawer (`PaperWallView.tsx:179-189`) | `{archOpen ? <div className="wallGrid"> : null}` deletes DOM child immediately, defeating `.archiveBody` CSS `0.36s` grid collapse! `scrollIntoView` ignores reduced motion. | `usePresence(archOpen, 280)` keeps `.wallGrid` mounted during collapse; sync `data-open={archPresence.state === 'open'}`; respect `prefersReducedMotion()` in `scrollIntoView`. | `frontend-board` |
| 6 | `TaskSheet` schedule subform / `schedDetailsOpen` & `LaneRunBlock` `neRunSummary` | All sub-sections hard-cut on toggle/mode switch; `ChevronRight`/`ChevronDown` swap abruptly. | Wrap collapsibles in `.neCollapse` (`0fr <-> 1fr` + opacity) with `usePresence`; rotate a single `<ChevronRight>` `0deg <-> 90deg`. | `frontend-editor` |
| 7 | Main view tabs (`纸卡墙 ↔ 看板 ↔ 日历`) & `400px` toolbar wrap | Always slides vertically (`viewIn` `translateY(6px)`); at `400px` `aux_pane`, row 1 (`240+28+98+16=382px > 368px`) overflows and wraps `新建便签`. | Track `prevTabIndex` → directional `translateX(±12px)` (`data-dir="forward" \| "backward"`); at `<= 480px` tighten `--tab-w: 64px` & `.toolbar` padding so row 1 stays on 1 line. | `frontend-board` |
| 8 | `SettingsDialog` `.segTabs`, footer jump & `restoreOpen` / `dangerNote` | `.segTabs` has no sliding pill; footer vanishes on `基础` tab causing dialog height jump; 4 footer buttons overflow `400px`; `restoreOpen` & `dangerNote` hard-cut; duplicate `仅保存配置` / `保存配置` labels when `!enabled`. | Measured `.segIndicator` pill (`offsetLeft`/`offsetWidth`); directional panel enter (`translateX(±12px)`); persistent `.dialogFoot` on both tabs; `flex-wrap: wrap` on `<= 520px`; `usePresence` on `restoreOpen`, `armed`, `davMsg`, `importNote`; hide `仅保存配置` when `!enabled`. | `frontend-board` |
| 9 | `CalendarView` month nav & `aux_pane` header (`CalendarView.tsx:99,130,172`) | Month switch always plays vertical `viewIn`; clicking `今天` in current month unnecessarily re-keys `.calGrid`; `.calHead` (`~440px` min) overflows `400px` `aux_pane`. | Track month direction (`prevYm`) → `translateX(±14px)`; skip re-key if already current month; `.calHead { flex-wrap: wrap }` placing `.calLegend` on row 2 at `<= 520px`; fade-in `.dayNone`. | `frontend-board` |
| 10 | Card moves (Pin/Unpin, `执行`, `重置`, Poll `进行中 -> 已完成`, Pagination) | Cards teleport across positions/lanes and replay `cardIn` stagger (`min(i, 14) * 22ms` = `308ms` delay on pagination). | Distinguish initial load vs live update. Same-container FLIP via WAAPI (`260ms`, mid-flight interruptible); cross-lane Kanban moves (excluding manual HTML5 drag) via fixed-layer ghost clone (`<= 4` simultaneous) so `.laneBody` `overflow-y: auto` never clips moving cards. | `frontend-board` |
| 11 | Hover-only card/chip actions (`styles.css:859,1324`, `editor.css:642`) | `.actions`, `.laneActions`, and unpinned `.pinMark` have `opacity: 0` **without** `pointer-events: none` → invisible `删除`/`执行` buttons intercept taps! Hidden on touch (`hover: none`). | Set `pointer-events: none` when `opacity: 0`; `pointer-events: auto` on `:hover`, `:focus-within`, and `@media (hover: none)` (including `.neFileChipActions` on touch). | `frontend-board` / `frontend-editor` |
| 12 | `NoteMediaViews` image resize & double-click reset (`NoteMediaViews.tsx:78-167`) | Calls React `setDragPct` on every `pointermove` (60Hz ProseMirror re-render); no `%` HUD; no `setPointerCapture`; double-click reset hard-snaps. | `rAF`-throttled direct DOM `width` mutation (`data-resizing="true"`, zero React re-renders) + floating `%` pill HUD + `setPointerCapture` + WAAPI `beforeW -> afterW` double-click reset. | `frontend-editor` |
| 13 | `EditorPageDialog` ↔ `TaskSheet` seam, ribbons & `641–820px` squeeze | `.nePaper` `border: 2px` vs `.neTaskSheet` `border: 0.5px` creates seam step; at `641–820px` side-by-side sheet squeezes `.nePaper` prose; ribbon click hard-snaps glow; double bridge feedback (`Toast` + inline). | Unified `1px` border on both; switch `TaskSheet` to overlay drawer + scrim at `<= 820px` (and `--sheet-visible: 268px` at `821–1020px`); `@property --ring` smooth glow morph; remove duplicate `showToast` from `editorBridge` and manage inline feedback with `usePresence` + timer cleanup. | `frontend-editor` / `frontend-board` |
| 14 | Micro-feedback: `↻` refresh, `执行`/`重置`/`测试`, `自动保存`, `PinnedCornerMark`, count pills | `↻` click has zero feedback; `TaskSheet` `执行`/`重置` & Kanban `执行` lack loading spinner; `自动保存` has raw `⚠` and no `pending` cue; `PinnedCornerMark` clips abruptly & duplicates SVG IDs; `now` 1Hz tick re-renders 60+ static cards. | Spin `↻` (`min 450ms`); loading spinners + `actionBusy` guards; `自动保存` icon+text (`pending` dot → `Loader2` → `Check` → `AlertTriangle`); `@property --fold-cut` + `useId()` SVG defs; `useCountBump` on pills; pass 60s-quantized `minuteNow` to non-running cards. | `frontend-board` / `frontend-editor` |

---

## 3. Specification for `frontend-board` (`src/ui/{styles.css,App.tsx,components/**,views/**}`)

### 3.1 `src/ui/styles.css`

1. **Tokens & `@property`**:
   - Add `@property --ring` and `@property --fold-cut` at top of `styles.css` (Section 1.2).
   - Replace `--ease` / `--ease-spring` / `--ease-in` in `:root` with Section 1.1 tokens (`--ease-out`, `--ease-snappy`, `--ease-spring`, `--ease: var(--ease-out)`, `--dur-micro`..`--dur-sheet`) and Section 1.3 theme tokens (`--shadow-sheet-seam`, `--shadow-pinned`, `--shadow-pinned-hover`).
2. **Global Motion & Reduced Motion (`@media (prefers-reduced-motion: reduce)`)**:
   - Inside `@media (prefers-reduced-motion: reduce)`:
     - Set `--dur-micro: 0ms; --dur-fast: 0ms; --dur-med: 0ms; --dur-sheet: 0ms;`.
     - Keep `*, *::before, *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; }`.
     - Explicitly set `animation: none !important;` on infinite/ambient classes: `.spin`, `.badge[data-status='running'] .dot`, `.runRow .ring`, `.thumb.loading`, `.skeleton`, `.laneRunning::after`, `.importCta::after`, `.emptyArt i:nth-child(3)`.
     - Give `.laneRunning` under reduced motion a steady subtle indicator (`box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--business) 38%, transparent);`) and `.importCta::after { display: none; }`.
3. **Toolbar & View Tabs**:
   - Parameterize tab width: `.tabs { --tab-w: 78px; grid-auto-columns: var(--tab-w); }` and `.tabIndicator { width: var(--tab-w); transform: translateX(calc(var(--tab-index, 0) * var(--tab-w))); transition: transform var(--dur-med) var(--ease-spring); }`.
   - At `@media (max-width: 480px)`:
     - `.topbar { padding: 10px 12px 8px; }`, `.toolbar { padding: 8px 12px; gap: 6px; }`
     - `.tabs { --tab-w: 64px; }`, `.tab { font-size: 12px; gap: 4px; }`, `.toolbar .btn.primary { padding: 0 10px; font-size: 12.5px; }`
     - `.scrollArea { padding: 4px 12px 18px; }`, `.kanban { padding: 4px 12px 14px; }`, `.calendar { padding: 4px 12px 14px; }`
     - `.overlay { padding: 10px; }`, `.dialog { max-height: calc(100vh - 20px); }`.
   - Directional view entrance:
     - `.viewEnter[data-dir='forward'] { animation: viewSlideLeft var(--dur-med) var(--ease-out) both; }` (`from { opacity: 0; transform: translateX(12px); }`)
     - `.viewEnter[data-dir='backward'] { animation: viewSlideRight var(--dur-med) var(--ease-out) both; }` (`from { opacity: 0; transform: translateX(-12px); }`)
     - `.viewEnter[data-dir='none'] { animation: viewIn var(--dur-med) var(--ease-out) both; }`
4. **Presence-Driven Overlays, Popovers, Banner & Toast**:
   - `.overlay[data-state='closed']`: `opacity: 0; pointer-events: none;`
   - `.overlay[data-state='open'] .dialog`: `animation: dialogIn var(--dur-med) var(--ease-spring);` (exit uses `.overlay[data-state='closed'] .dialog` `transform: translateY(8px) scale(0.97); opacity: 0; transition: transform var(--dur-fast) var(--ease-snappy), opacity var(--dur-fast) var(--ease-snappy);`).
   - `.popover`: add `[data-state='open']` (`animation: popIn var(--dur-fast) var(--ease-spring) both;`) and `[data-state='closed']` (`opacity: 0; transform: scale(0.94) translateY(-4px); pointer-events: none; transition: opacity var(--dur-micro) var(--ease-snappy), transform var(--dur-micro) var(--ease-snappy);`).
   - `.toast`: add `max-width: calc(100vw - 24px);`, `[data-state='open']` (`animation: toastIn var(--dur-med) var(--ease-spring) both;`), `[data-state='closed']` (`opacity: 0; transform: translate(-50%, 8px) scale(0.96); pointer-events: none; transition: opacity var(--dur-fast) var(--ease-snappy), transform var(--dur-fast) var(--ease-snappy);`).
   - `.bannerWrap`: CSS grid collapse `display: grid; grid-template-rows: 0fr; opacity: 0; transition: grid-template-rows var(--dur-fast) var(--ease-out), opacity var(--dur-fast) var(--ease-snappy);` with `[data-open='true'] { grid-template-rows: 1fr; opacity: 1; }`, `.bannerWrap > div { overflow: hidden; }`. Remove standalone `animation: slideDown` jump from `.banner` or keep subtle inner fade.
5. **Cards, Dog-Ear Fold & Action Hit-Target Safety**:
   - `.cardWrap`: remove unconditional `animation: cardIn ...` from `.cardWrap` directly; apply it only when `data-enter='true'` (`animation: cardIn var(--dur-med) var(--ease-out) both; animation-delay: calc(min(var(--i, 0), 10) * 18ms);`) so FLIP-moved cards and post-mount updates never replay entrance stagger. **Do not** add permanent `will-change: transform` to `.cardWrap`.
   - `.cardWrap[data-pinned='true']`: `filter: var(--shadow-pinned);` and `.cardWrap[data-pinned='true']:hover { filter: var(--shadow-pinned-hover); }`.
   - `.card`: add `--fold-cut: 0px;` and `clip-path: polygon(0 0, calc(100% - var(--fold-cut)) 0, 100% var(--fold-cut), 100% 100%, 0 100%);`, transitioning `--ring var(--dur-med) var(--ease-out), --fold-cut var(--dur-fast) var(--ease-out), border-top-right-radius var(--dur-fast) var(--ease-out), box-shadow var(--dur-med) var(--ease-out), border-color var(--dur-fast) var(--ease-snappy), background-color var(--dur-med) var(--ease-out)`. On `.cardWrap[data-pinned='true'] .card { --fold-cut: var(--fold); border-top-right-radius: 0; }`.
   - `.pinMark`: add `pointer-events: none;` at rest; set `pointer-events: auto;` on `.cardWrap:hover .pinMark, .cardWrap:focus-within .pinMark, .cardWrap[data-pinned='true'] .pinMark, .pinMark:focus-visible`.
   - `.actions` & `.laneActions`: add `pointer-events: none;` at rest; set `pointer-events: auto;` on `.cardWrap:hover .actions, .cardWrap:focus-within .actions` (and `.laneActions`).
   - Add `@media (hover: none)` rule:
     ```css
     @media (hover: none) {
       .actions,
       .laneActions {
         opacity: 1;
         transform: none;
         pointer-events: auto;
       }
       .pinMark {
         opacity: 0.45;
         transform: scale(0.92);
         pointer-events: auto;
       }
     }
     ```
   - `.archiveBody`: add `opacity: 0; transition: grid-template-rows var(--dur-med) var(--ease-out), opacity var(--dur-fast) var(--ease-snappy);` and `[data-open='true'] { grid-template-rows: 1fr; opacity: 1; }`.
6. **Kanban, Calendar, Settings & Count Micro-Feedback**:
   - `.kanban`: add `scroll-padding-inline: 16px;` and at `@media (max-width: 720px)` `.kanban:not([data-has-dragging='true']) { scroll-snap-type: x proximity; }` + `.lane { scroll-snap-align: start; }`.
   - `.calHead`: add `flex-wrap: wrap; row-gap: 6px;`. At `@media (max-width: 520px)` set `.calLegend { order: 3; width: 100%; }` and tighten `.calCell { padding: 4px 5px; }` / `.calNum { font-size: 13px; line-height: 20px; }`.
   - `.calGrid[data-dir='forward']` (`translateX(14px)`), `[data-dir='backward']` (`translateX(-14px)`), `.dayNone { animation: fadeIn var(--dur-fast) var(--ease-out) both; }`.
   - `.segTabs`: `position: relative;` with `.segIndicator` (`position: absolute; top: 2px; bottom: 2px; left: 0; border-radius: 7px; background: var(--card); box-shadow: 0 1px 2px rgba(0,0,0,0.14); transform: translateX(var(--seg-x, 2px)); width: var(--seg-w, 56px); transition: transform var(--dur-med) var(--ease-spring), width var(--dur-med) var(--ease-spring);`) and `.segTabs button { position: relative; z-index: 1; }` (remove static `background: var(--card)` from `[aria-selected='true']` since `.segIndicator` renders it).
   - `.settingsPane[data-dir='forward']` / `[data-dir='backward']`: `240ms var(--ease-out)` horizontal slide (`±12px`).
   - `.dialogFoot`: add `flex-wrap: wrap;` (especially clean at `<= 520px`).
   - `.pill.is-bump`, `.laneCount.is-bump`: `@keyframes countBump { 0% { transform: scale(1); } 40% { transform: scale(1.16); } 100% { transform: scale(1); } }` (`220ms var(--ease-spring)`).
   - `.iconBtn.is-busy { opacity: 0.78; pointer-events: none; }` (avoids harsh `0.45` fade when `↻` spins).

### 3.2 `src/ui/components/motion.ts`

1. Implement `prefersReducedMotion()` and `usePrefersReducedMotion()`.
2. Update `usePresence(open, exitMs)`:
   - On close (`!open`), use `prefersReducedMotion() ? 0 : exitMs`.
   - Ensure rapid `open -> false -> true` toggles cancel any pending close timeout cleanly.
3. Implement `useCountBump(value: number)`:
   - Track `prevRef` + `mountedRef`; on post-mount change of `value`, set `bump = true` for `240ms` (using `prefersReducedMotion()` guard).
4. Implement `useFlipBoard` for spatial card continuity:
   - **Track rects per `[data-note-id]`**: Maintain `prevRectsRef = useRef<Map<string, { rect: DOMRect; scrollTop: number; scrollLeft: number; scrollEl: Element | null }>>(new Map())`, `activeAnimsRef = useRef<Map<string, Animation>>(new Map())`, and `initializedRef = useRef(false)`.
   - **Initial Load vs Live Update**: On first non-empty render (`!initializedRef.current`), record initial rects and do **not** run FLIP. On subsequent updates:
     - Before cancelling any in-flight WAAPI animation on an existing element, snapshot its current visual `getBoundingClientRect()`, call `anim.cancel()`, then measure target `getBoundingClientRect()`.
     - Compute `dx` / `dy` (adjusting for scroll delta if the card stayed in the same scroll container). Skip if `Math.hypot(dx, dy) < 1.5` or `prefersReducedMotion()` or `skipIds?.has(noteId)`.
     - **Same-container reorder** (e.g. `PaperWallView` pin/unpin/sort/filter, or same-lane Kanban reorder): animate the real `.cardWrap` via `el.animate([{ transform: \`translate3d(${dx}px, ${dy}px, 0)\` }, { transform: 'translate3d(0, 0, 0)' }], { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', composite: 'replace' })`, temporarily setting `el.style.willChange = 'transform'` and clearing it in `onfinish`/`oncancel`.
     - **Cross-lane Kanban move** (`crossContainer: true`, when a card unmounts from lane A and mounts in lane B via `执行`, `重置`, or background `poll` — **skip** when `noteId` was just dropped via manual HTML5 drag): because `.laneBody` has `overflow-y: auto` (which clips translated children outside the lane), append a lightweight `position: fixed; z-index: 45; pointer-events: none; margin: 0;` clone (`el.cloneNode(true)`) into a portal/container inside `#root`, hide the target `.cardWrap` (`visibility: hidden` during flight), animate the clone via WAAPI from `prevRect` to `nextRect` (`260ms cubic-bezier(0.22, 1, 0.36, 1)`), and restore target `visibility` + remove clone on `finished`/cancel (cap concurrent cross-lane ghosts at `4` so bulk updates stay crisp and lightweight).

### 3.3 `src/ui/components/tokens.ts` & `src/ui/components/NoteBits.tsx`

- **`tokens.ts`**: Update `formatModelLabel(m: AgyModelOption)` with a static tag map:
  `const TAG_ZH: Record<string, string> = { new: '新', 'leaving soon': '即将下线', recommended: '推荐' };`
  Look up `TAG_ZH[m.tagTitle.trim().toLowerCase()] ?? m.tagTitle`.
- **`NoteBits.tsx`**: Replace `const id = \`pinGrad\${size}\`` in `PinnedCornerMark` with `const rawId = useId(); const id = \`pinGrad\${rawId.replace(/:/g, '')}\`;` so multiple cards never share duplicate SVG gradient/filter IDs in the DOM.

### 3.4 `src/ui/App.tsx`

1. **`DeleteConfirm`**: Keep `lastNoteRef = useRef<NoteRecord | null>(null)` updated whenever `note` is non-null; check `if (!mounted || !displayNote) return null;` so `DeleteConfirm` completes its `180ms` exit animation cleanly.
2. **Presence Hooks**:
   - `helpPresence = usePresence(helpOpen, 160)` → render `.popover` whenever `helpPresence.mounted`, with `data-state={helpPresence.state}`.
   - `toastPresence = usePresence(Boolean(toast), 180)` + `lastToastRef` → render `.toast` with `data-state={toastPresence.state}` and `key={toastVersion}` when text/tone updates mid-display.
   - `bannerPresence = usePresence(Boolean(state.error), 200)` + `lastErrorRef` → wrap `.banner` in `.bannerWrap` with `data-open={bannerPresence.state === 'open'}`.
3. **Directional Tab Continuity**:
   - Track `prevTabRef` (updating via `useEffect` or synchronous render-phase ref pair) to compute `viewDir: 'forward' | 'backward' | 'none'`. Pass `data-dir={viewDir}` on `<div key={view} className="viewEnter" data-dir={viewDir}>`.
4. **Manual Refresh `↻` Feedback**:
   - Add `[reloading, setReloading] = useState(false)` in `App`. On click, set `reloading(true)`, run `Promise.all([api.reload(), new Promise(r => setTimeout(r, 450))])`, then `setReloading(false)`. Apply `className={reloading ? 'iconBtn is-busy' : 'iconBtn'}` and `<RefreshCw size={15} className={state.loading || reloading ? 'spin' : undefined} />`, plus `aria-busy={reloading}`.
5. **Count Bump & Duplicate Toast Removal**:
   - Use `useCountBump(activeTotal)` on `.brand .pill`.
   - Remove `showToast('已插入到当前对话上下文')` and `showToast('已发送到当前会话')` inside `editorBridge` (lines 288 & 294) because `EditorPageDialog` already renders inline bridge feedback right next to the clicked toolbar action.
6. **1Hz Tick Optimization**:
   - Compute `const minuteNow = Math.floor(now / 60_000) * 60_000;` and pass `minuteNow` to `PaperWallView` and `CalendarView` (and inside `KanbanView`, pass `now` only to `running` cards and `minuteNow` to non-running cards) so a single running task does not force 60+ static cards to re-render every 1 second.

### 3.5 `src/ui/views/PaperWallView.tsx`

1. **Memoize Card Text Extraction**: Wrap `mdSnippet(note.text, 140)` in `useMemo(() => mdSnippet(note.text, 140), [note.text])`.
2. **Initial-Load vs Pagination Stagger**: Track `initialMountRef` so only the first `INITIAL_WINDOW` batch plays `data-enter="true"`, or compute `--i` relative to newly appended window (`i >= prevWindowSize ? i - prevWindowSize : 0`) and omit `data-enter` once `wallRef` has completed initial load.
3. **`已归档` Drawer Presence**:
   - Add `const archPresence = usePresence(archOpen, 280);`.
   - Render `.wallGrid` inside `.archiveBody` when `archPresence.mounted` is true, and set `data-open={archPresence.state === 'open'}` on `.archiveBody`.
   - In the `archOpen` scroll `useEffect`, pass `behavior: prefersReducedMotion() ? 'auto' : 'smooth'` and `block: 'nearest'`.
4. **Spatial FLIP**: Add `data-note-id={n.id}` on `.cardWrap` and wire `useFlipBoard(wallContainerRef, [visible, colors, query])` so pinning/unpinning, clearing filters, and background poll updates glide cards smoothly to their new grid slots.

### 3.6 `src/ui/views/KanbanView.tsx`

1. **Spatial FLIP Across & Within Lanes**:
   - Add `data-note-id={n.id}` and `data-lane={status}` on `.cardWrap.laneCardWrap`.
   - Track `lastDroppedRef = useRef<Set<string>>(new Set())` (populated inside `onDrop` and cleared after `useLayoutEffect` runs) so manual HTML5 drag-and-drop cards settle immediately without redundant cross-screen flight, while button/poll lane changes (`执行`, `重置`, `置顶`, background poll settlement) glide smoothly via `useFlipBoard(kanbanRef, [notes], { skipIds: lastDroppedRef.current, crossContainer: true })`.
   - Add `data-has-dragging={Boolean(draggingId)}` on `.kanban` to disable mobile `scroll-snap` while dragging.
2. **Action Button Polish & Loading Feedback**:
   - On running card footer (`laneActions`), shorten label from `重置为待办` to `重置` (keeping `title="重置为待办"` and `aria-label="重置为待办"`), matching `TaskSheet` and preventing crowding on `268px` cards.
   - When `busy` is true on `执行` / `重跑` / `重置`, spin `<RefreshCw size={11} className="spin" />` (for `执行` swap `<Play>` -> `<Loader2 size={11} className="spin" />` + `派发中…`; for `重置` spin `<Loader2 size={11} className="spin" />` + `重置中…`) so the card gives immediate causal feedback before transitioning lanes.
3. **Count Bump & Touch**:
   - Apply `useCountBump(items.length)` to `.laneCount`.

### 3.7 `src/ui/views/CalendarView.tsx`

1. **Directional Month Transition**:
   - Track `calDir` (`'forward' | 'backward' | 'none'`) when `goMonth(delta)`, `goToday()`, or clicking an outside-month `.calCell` updates `cursor`.
   - In `goToday()`: if `cursor.y === d.getFullYear() && cursor.m === d.getMonth()`, only update `setSelected(today)` without setting `calDir` or re-triggering `.calGrid` slide.
   - Replace inline `style={{ animation: 'viewIn .3s var(--ease) both' }}` on `.calGrid` with `data-dir={calDir}` driven by CSS tokens.
2. **Responsive Header**:
   - Ensure `.calHead` wraps cleanly at `<= 520px` without horizontal overflow.

### 3.8 `src/ui/views/SettingsDialog.tsx`

1. **Sliding `.segIndicator` Pill + Directional Tab Pane**:
   - Measure active tab button (`offsetLeft`, `offsetWidth`) in `useLayoutEffect` (plus `ResizeObserver` on `.segTabs`) to set `--seg-x` and `--seg-w` on `.segTabs`.
   - Track `tabDir` (`'forward' | 'backward' | 'none'`) and apply `className="form settingsPane" data-dir={tabDir}` (removing inline `style={{ animation: 'viewIn .24s ...' }}`).
2. **Consistent Footer Across Tabs & Redundant Label Fix**:
   - Render `<footer className="dialogFoot">` on **both** tabs:
     - `tab === 'general'`: `[spacer, <button className="btn primary" disabled={savingGeneral}>保存基础设置</button>]` (moved out of `.dialogBody` into `.dialogFoot` so footer anchor stays stable when switching tabs).
     - `tab === 'webdav'`: if `enabled` is `false`, render a single primary `保存配置` button (`testing`, `恢复…`, `spacer`, `保存配置`) — eliminating the confusing `仅保存配置` + `保存配置` duplicate! When `enabled` is `true`, render `仅保存` + `保存并备份`.
   - Track `savingAction: null | 'save' | 'backup'` so only the clicked WebDAV save button shows spinner + `"保存中…"` / `"备份中…"`.
   - Add `aria-expanded={restoreOpen}` on `恢复…` button; show `<Loader2 size={13} className="spin" />` on `testing` and `loadingSnaps`.
3. **Zero Hard-Cut Exits Inside Settings**:
   - Use `usePresence` + `.neCollapse` (`0fr <-> 1fr` + opacity) for:
     - `restoreOpen` (`选择快照` drawer, `240ms`),
     - `armed` (`dangerNote` warning + `取消` button, `180ms`),
     - `davMsg` & `importNote` inline status lines (`180ms`).

---

## 4. Specification for `frontend-editor` (`src/ui/editor/**`)

### 4.1 `src/ui/editor/editor.css`

1. **Unified Motion Tokens & Seam Alignment**:
   - Replace all hardcoded `cubic-bezier(0.34, 1.32, 0.64, 1)` and ad-hoc `0.12s`–`0.32s` durations with `var(--ease-out, cubic-bezier(0.22, 1, 0.36, 1))`, `var(--ease-snappy, cubic-bezier(0.2, 0, 0, 1))`, `var(--ease-spring, cubic-bezier(0.32, 1.15, 0.56, 1))`, and `var(--dur-micro, 120ms)` .. `var(--dur-sheet, 300ms)`.
   - Harmonize borders: set `.nePaper` `border: 1px solid var(--border-2)` (down from `2px`) and `.neTaskSheet` `border: 1px solid var(--border-2); border-left: none;` so the top/bottom seam aligns cleanly to the pixel.
   - On `.nePaper`, set `transition: --ring var(--dur-med, 260ms) var(--ease-out, cubic-bezier(0.22, 1, 0.36, 1)), border-color var(--dur-fast, 180ms) var(--ease-snappy, ease);` so clicking color ribbons smoothly morphs the `327deg` corner glow.
   - Replace hardcoded `inset 12px 0 18px -14px rgba(0, 0, 0, 0.35)` on `.neTaskSheet` with `var(--shadow-sheet-seam, inset 12px 0 18px -14px rgba(0, 0, 0, 0.38)), var(--shadow-pop)`.
2. **Breakpoints for `TaskSheet` (`821–1020px` and `<= 820px`)**:
   - `@media (max-width: 1020px)`: `.neDialogStage { --sheet-visible: 268px; }`
   - Replace `@media (max-width: 640px)` sheet drawer rule with `@media (max-width: 820px)`:
     - `.neTaskSheetOuter` becomes an overlay slide-over drawer (`position: absolute; inset: 0 0 0 auto; z-index: 10; margin-left: 0; width: min(300px, 86%); border-radius: 18px; transform: translateX(100%);`), sliding cleanly to `translateX(0)` when `[data-state='open']` so `.nePaper` prose is **never** squeezed in the `641–820px` range or `400px` `aux_pane`.
     - `.neTaskSheet` in drawer mode gets `border-left: 1px solid var(--border-2); border-radius: 18px; padding: 16px;`.
     - Add `.neSheetScrim` (`display: none` above `820px`; at `<= 820px`, `position: absolute; inset: 0; z-index: 9; border-radius: 18px; background: rgba(0, 0, 0, 0.24); opacity: 0; pointer-events: none; transition: opacity var(--dur-med) var(--ease-snappy);` and `[data-open='true'] { opacity: 1; pointer-events: auto; }`).
   - Keep `@media (max-width: 640px)` for tightening `.neOverlay { padding: 12px 12px 44px; }` (ensuring room for the `38px` active hanging ribbon) and `.neDialogStage { max-height: calc(100vh - 56px); }`.
3. **Presence Exits for `ConfirmDialog`, `NoteEditor` Popovers & Inline Feedback**:
   - `.neConfirmOverlay`: `transition: opacity var(--dur-fast, 180ms) var(--ease-snappy, ease);` and `[data-state='closed'] { opacity: 0; pointer-events: none; }`.
   - `.neConfirmBox`: `animation: neDialogIn var(--dur-fast, 180ms) var(--ease-out) both;` when `[data-state='open']`, and `[data-state='closed'] .neConfirmBox { transform: translateY(8px) scale(0.96); opacity: 0; transition: transform var(--dur-fast) var(--ease-snappy), opacity var(--dur-fast) var(--ease-snappy); }`.
   - `.nePopover`: `[data-state='open']` plays `nePopIn var(--dur-fast) var(--ease-spring) both`; `[data-state='closed']` sets `opacity: 0; transform: translateY(-4px) scale(0.95); pointer-events: none; transition: opacity var(--dur-micro) var(--ease-snappy), transform var(--dur-micro) var(--ease-snappy);`. At `@media (max-width: 520px)`, `.nePopover { left: auto; right: 0; }` (or clamp within `.neToolbar`) so Link/Table popovers never clip off-screen in `aux_pane`.
   - `.neBridgeFeedback`: subtle pill/text fade (`data-state="open" | "closed"` via `usePresence`).
4. **Collapsible Utility (`.neCollapse`) & Rotating Chevrons**:
   - Add:
     ```css
     .neCollapse {
       display: grid;
       grid-template-rows: 0fr;
       opacity: 0;
       transition:
         grid-template-rows var(--dur-med, 260ms) var(--ease-out, cubic-bezier(0.22, 1, 0.36, 1)),
         opacity var(--dur-fast, 180ms) var(--ease-snappy, ease);
     }
     .neCollapse[data-open='true'] {
       grid-template-rows: 1fr;
       opacity: 1;
     }
     .neCollapse > div {
       overflow: hidden;
     }
     ```
   - `.neRunToggle svg`: `transition: transform var(--dur-fast) var(--ease-out);` and `.neRunToggle[aria-expanded='true'] svg { transform: rotate(90deg); }`.
5. **Image Resize Handle, HUD, File Chip Touch & Auto-Save States**:
   - `.neImageHandle`: animate entry/exit via `opacity` & `transform: scale(0.85 -> 1)` (`[data-selected='true']`) and `transition: transform var(--dur-micro) var(--ease-snappy), opacity var(--dur-micro) var(--ease-snappy)`.
   - `.neImageHud`: floating pill (`position: absolute; top: 8px; right: 8px; z-index: 6; padding: 2px 7px; border-radius: 999px; background: rgba(20, 21, 24, 0.82); color: #fff; font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums; pointer-events: none; opacity: 0; transform: translateY(-3px); transition: opacity var(--dur-micro), transform var(--dur-micro);`), visible when `.neImageWrap[data-resizing='true'] .neImageHud { opacity: 1; transform: translateY(0); }`.
   - Add `@media (hover: none)` rule in `editor.css` so `.neFileChipActions` stays visible (`width: auto; margin-left: 3px; opacity: 1;`) on touch devices.
   - `.neAutoStatus`: `display: inline-flex; align-items: center; gap: 5px; min-height: 20px; transition: color var(--dur-fast) var(--ease-snappy);` with `data-auto="pending" | "saving" | "saved" | "error" | "idle"`, styling `saved` with `var(--success)` icon tint, `error` with `var(--danger)`, and `pending` with a subtle `6px` dot.
   - `@media (prefers-reduced-motion: reduce)` inside `editor.css`: disable `.neImageLoading` pulse (`animation: none`) and match `transition-duration: 0.01ms !important` when standalone.

### 4.2 `src/ui/editor/ConfirmDialog.tsx`

1. Import `{ usePresence }` from `'../components/motion'`.
2. Call `const { mounted, state } = usePresence(open, 180);` and return `null` only when `!mounted`.
3. Add `data-state={state}` to `.neConfirmOverlay` so both open and close play smoothly before unmount.

### 4.3 `src/ui/editor/EditorPageDialog.tsx`

1. **Always Render `ConfirmDialog` for Presence Exits**:
   - Store `lastPendingScheduleRef = useRef<NoteSchedule | undefined>(undefined)` (updated when `pendingSchedule` is truthy).
   - Render `<ConfirmDialog open={Boolean(pendingSchedule)} ... />` and `<ConfirmDialog open={dirtyConfirmOpen} ... />` unconditionally inside `EditorSession` so `ConfirmDialog`'s `usePresence` animates exits cleanly.
2. **Auto-Save Status Indicator**:
   - Replace raw `'⚠ 自动保存失败'` string with structured Lucide icons (`Loader2` spinning for `saving`, `Check` for `saved`, `AlertTriangle` for `error`, `6px` pulsing dot for `pending`) + concise label (`待保存…`, `保存中…`, `已自动保存`, `自动保存失败`, `自动保存`) inside `.neAutoStatus` with `data-auto={autoState}`.
3. **Host Bridge Feedback Timer Cleanup & Presence**:
   - Replace raw `window.setTimeout` on `bridgeFeedback` with a `useRef<number>` cleared on re-trigger and unmount; pair with `usePresence(Boolean(bridgeFeedback), 160)` and `lastBridgeFeedbackRef` so the inline feedback pill fades out smoothly.
4. **Action Loading Guard (`actionBusy`)**:
   - Track `actionBusy: 'dispatch' | 'reset' | null` in `EditorSession` around `handleDispatchFromSheet` and `handleResetFromSheet`, passing `actionBusy` to `TaskSheet` to disable double-clicks and show spinners.
5. **Narrow-Screen Sheet Scrim (`<= 820px`)**:
   - Inside `.neDialogStage` (between `.nePaper` and `.neTaskSheetOuter`), render `<div className="neSheetScrim" data-open={sheetWanted} aria-hidden="true" onClick={() => setSheetOpen(false)} />`.

### 4.4 `src/ui/editor/NoteEditor.tsx`

1. **Popover Exit Presence**:
   - Add `linkPresence = usePresence(linkOpen, 160)` and `tablePresence = usePresence(tableOpen, 160)`. Render `.nePopover` while `mounted` with `data-state={state}`.
2. **Avoid Spurious Toolbar Re-renders**:
   - In `useEditor`: replace unconditional `onTransaction() { setTick((n) => n + 1); }` with `onTransaction({ transaction }) { if (transaction.docChanged || transaction.selectionSet || transaction.storedMarksSet) setTick((n) => n + 1); }` so focus/blur/meta transactions don't re-render the full toolbar unnecessarily.

### 4.5 `src/ui/editor/NoteMediaViews.tsx`

1. **Zero-Re-Render `rAF` Image Drag-Resize + `%` HUD**:
   - Replace `useState<number | null>(null)` (`dragPct`) with refs: `rafRef`, `hudRef`, `latestPctRef`.
   - In `onResizeStart`:
     - Call `e.currentTarget.setPointerCapture(e.pointerId)`.
     - Set `wrapRef.current.dataset.resizing = 'true'` and `document.body.style.cursor = 'nwse-resize'`.
     - On `pointermove`: store `latestX`, schedule `requestAnimationFrame` if none pending; inside `rAF`, compute `latestPct = Math.round(clampPct(...))`, directly assign `wrapRef.current.style.width = \`\${latestPct}%\``, `imgRef.current.style.width = '100%'`, and `hudRef.current.textContent = \`\${latestPct}%\`` — **zero React `setState` during drag**.
     - On `pointerup` / `pointercancel`: cancel pending `rAF`, release pointer capture, delete `wrapRef.current.dataset.resizing`, restore `document.body.style.cursor = ''`, and commit once with `updateAttributes({ width: \`\${latestPct}%\` })`.
   - Render `<span ref={hudRef} className="neImageHud" contentEditable={false} aria-hidden="true" />` inside `.neImageWrap`.
2. **Smooth Double-Click Width Reset**:
   - In `onDoubleClick`: measure `beforeW = wrapRef.current?.getBoundingClientRect().width`, call `updateAttributes({ width: null })`, then in `requestAnimationFrame` (unless `prefersReducedMotion()`) measure `afterW = wrapRef.current?.getBoundingClientRect().width` and run `wrapRef.current.animate([{ width: \`\${beforeW}px\` }, { width: \`\${afterW}px\` }], { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' })`.
3. **Attachment Chip Feedback**:
   - On `NoteFileView` when `busy` is true, disable buttons and show `<Loader2 size={12} className="spin" />` on the active button (`open` / `download`).

### 4.6 `src/ui/editor/TaskSheet.tsx` & `src/ui/editor/LaneRunBlock.tsx`

1. **Unified Model Labels**: Replace duplicated `m.tagTitle ? ...` logic in `TaskSheet.tsx` with `formatModelLabel(m)` imported from `'../components/tokens'`.
2. **Action Loading States**: Accept `actionBusy?: 'dispatch' | 'reset' | null`; disable the header action button when `Boolean(actionBusy)` and spin `<Loader2 size={12} className="spin" />` with `"派发中…"` / `"重置中…"`.
3. **Rotating Single Chevron + `.neCollapse` Presence**:
   - In `TaskSheet.tsx` and `LaneRunBlock.tsx`, render `<ChevronRight size={13} />` always (rotated 90° via CSS `[aria-expanded='true'] svg`) instead of swapping `<ChevronRight>` / `<ChevronDown>`.
   - Wrap `schedule` block (`usePresence(Boolean(schedule), 240)` + `lastScheduleRef`), `softGated` warning (`usePresence(softGated, 180)`), `endAt` date picker (`usePresence(Boolean(schedule?.endAt), 180)`), `schedDetailsOpen` content (`usePresence(schedDetailsOpen, 240)`), and `LaneRunBlock` `.neRunSummary` (`usePresence(expanded, 240)`) in `.neCollapse` (`data-open={presence.state === 'open'}`).

---

## 5. Acceptance Benchmarks & Verification Matrix (`verifier`)

Verify after `pnpm run typecheck && pnpm run build` using the built single-file `dist/app.html?preview=1` harness against a seeded `/__preview_rpc` proxy:

### 5.1 Test Matrix

- **Viewports**: `400×760` (`aux_pane`), `720×800` (medium), `1440×900` (wide).
- **Themes**: `dark` (`?theme=dark`) and `light` (`?theme=light`).
- **Motion Preferences**: `prefers-reduced-motion: no-preference` AND `emulateMedia({ reducedMotion: 'reduce' })`.
- **Stress Dataset**: `65` total notes (`35` active wall cards, `10` archived cards, `25` Kanban task cards distributed across all 5 lanes including `1` `running` card, `1` `failed` card with run summary, `3` scheduled cards, and `5+` cards containing `notes-asset:` PNG thumbnails).

### 5.2 Quantitative Targets

| Metric | Target | How Measured |
| :--- | :--- | :--- |
| Console / Network Errors | `0` console errors, `0` page errors, `0` failed requests, `0` broken `<img>` | Playwright listeners across all views, themes & editor sessions |
| Horizontal Overflow (`400px` `aux_pane`) | `document.documentElement.scrollWidth <= window.innerWidth` in PaperWall, Calendar, SettingsDialog, EditorPageDialog (with TaskSheet open/closed), Link/Table popovers | Computed layout check at `400×760` |
| Cumulative Layout Shift (`CLS`) | `<= 0.005` during idle load, card hover, error banner dismiss, auto-save status swap, and image drag-resize | `PerformanceObserver({ type: 'layout-shift', buffered: true })` |
| Frame Budget Under Rapid Transitions | Average frame `<= 16.7ms`, `p95 <= 24ms`, max single long task `< 50ms` | CDP / `PerformanceObserver('longtask')` + `rAF` delta sampler during: (a) 10× rapid `纸卡墙 ↔ 看板 ↔ 日历` switches, (b) 10× rapid `TaskSheet` `设置/收起` & `设为任务` toggles, (c) continuous 1.5s image drag-resize (`20% → 85% → 40%`), (d) `已归档` drawer open/close with 10 cards, (e) Kanban `执行` / `置顶` FLIP move |
| Exit Animation Integrity | Every closing overlay/popover/toast/drawer holds `data-state="closed"` (or `data-open="false"`) with `pointer-events: none` (for overlays/popovers/toasts) before unmount | DOM timing probe after trigger (`t = 50ms` present, `t = 360ms` unmounted) |
| Hidden Action Safety | At `hover: none` emulation (`hasTouch: true`), `.actions`, `.laneActions`, `.neFileChipActions` are visible (`opacity === 1`); on desktop idle mouse, `.actions` / `.laneActions` have `pointer-events: none` | `getComputedStyle` audit on card footers |
| Reduced Motion Compliance | Under `reducedMotion: 'reduce'`, all infinite animations report `animationName === 'none'` and `usePresence` unmounts within `<= 50ms` | `getComputedStyle` + DOM probe |
