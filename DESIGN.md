---
name: 智能便签 (agy-plugin-notes)
description: Calm, micro-tactile desk-pad design system for local-first sticky notes and AI task workflows inside Google Antigravity.
colors:
  cobalt-focus: "#8ca3ff"
  cobalt-focus-light: "#2f4ee6"
  note-amber: "#e3b341"
  running-cobalt: "#60a5fa"
  running-cobalt-light: "#1d4ed8"
  done-emerald: "#22c55e"
  done-emerald-light: "#146c34"
  warn-ochre: "#f59e0b"
  warn-ochre-light: "#9a4408"
  danger-vermilion: "#fb7b7b"
  danger-vermilion-light: "#b91c1c"
  danger-solid: "#dc2626"
  sky-wash: "#5a8fd6"
  sage-leaf: "#6dae52"
  rose-blush: "#d9799a"
  iris-mist: "#9b6fd6"
  pewter-fog: "#9a9a9a"
  graphite-desk: "#1e1f22"
  slate-card: "#26272b"
  charcoal-raised: "#2d2f34"
  obsidian-pop: "#2a2c31"
  chalk-ink: "#f0f1f5"
  ink-on-chalk: "#141416"
  warm-washi: "#f3f1ec"
  ivory-paper: "#fdfcf9"
  pure-sheet: "#ffffff"
  espresso-ink: "#23211c"
typography:
  headline:
    fontFamily: "'PingFang SC', 'HarmonyOS Sans SC', 'MiSans', 'Microsoft YaHei UI', 'Segoe UI Variable Text', system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    lineHeight: 1.4
  title:
    fontFamily: "'PingFang SC', 'HarmonyOS Sans SC', 'MiSans', 'Microsoft YaHei UI', 'Segoe UI Variable Text', system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: 1.45
  body:
    fontFamily: "'PingFang SC', 'HarmonyOS Sans SC', 'MiSans', 'Microsoft YaHei UI', 'Segoe UI Variable Text', system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "'PingFang SC', 'HarmonyOS Sans SC', 'MiSans', 'Microsoft YaHei UI', 'Segoe UI Variable Text', system-ui, sans-serif"
    fontSize: "11.5px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0em"
  mono:
    fontFamily: "ui-monospace, 'Cascadia Code', 'JetBrains Mono', Consolas, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.55
rounded:
  xs: "6px"
  sm: "8px"
  field: "9px"
  md: "10px"
  lg: "12px"
  xl: "16px"
  2xl: "18px"
  full: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
components:
  button-primary:
    backgroundColor: "{colors.chalk-ink}"
    textColor: "{colors.ink-on-chalk}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    height: "30px"
    padding: "0 13px"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.chalk-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.field}"
    height: "30px"
    padding: "0 12px"
  button-danger:
    backgroundColor: "{colors.danger-solid}"
    textColor: "{colors.pure-sheet}"
    typography: "{typography.body}"
    rounded: "{rounded.field}"
    height: "30px"
    padding: "0 12px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.chalk-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.field}"
    height: "30px"
    padding: "0 12px"
  icon-button:
    backgroundColor: "transparent"
    textColor: "{colors.chalk-ink}"
    rounded: "{rounded.sm}"
    width: "28px"
    height: "28px"
  input-field:
    backgroundColor: "{colors.graphite-desk}"
    textColor: "{colors.chalk-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.field}"
    height: "32px"
    padding: "0 10px"
  tab-bar:
    backgroundColor: "{colors.graphite-desk}"
    textColor: "{colors.chalk-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    height: "34px"
    padding: "2px"
  chip:
    backgroundColor: "{colors.slate-card}"
    textColor: "{colors.chalk-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.xs}"
    height: "20px"
    padding: "0 7px"
  note-card:
    backgroundColor: "{colors.slate-card}"
    textColor: "{colors.chalk-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.2xl}"
    padding: "10px 11px 7px 13px"
  dialog-surface:
    backgroundColor: "{colors.charcoal-raised}"
    textColor: "{colors.chalk-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.2xl}"
    padding: "16px 20px 20px"
  task-sheet:
    backgroundColor: "{colors.slate-card}"
    textColor: "{colors.chalk-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.xl}"
    width: "292px"
    padding: "14px 16px"
---

# Design System: 智能便签 (agy-plugin-notes)

## Overview

**Creative North Star: "The Engineer's Desk Pad"**

智能便签 (`agy-plugin-notes`) lives side by side with active AI coding sessions inside Google Antigravity, serving both a ~400px right-side auxiliary pane and a full-screen workspace board. Its visual system pairs the calm precision of a developer IDE with the quiet warmth of physical stationery: neutral dark graphite or warm washi paper surfaces carry 0.5px hairline dividers, while paper-inspired details—dog-ear folded corners on pinned notes, a 327° tinted glow in the lower-right corner of each card, hanging color bookmark ribbons beneath the editor sheet, and a seamlessly docked slide-out task sheet—signal state without cluttering daily scanning.

Controls stay restrained and micro-tactile so rapid capture and Kanban triage feel effortless rather than theatrical. Routine buttons, inputs, and segmented tabs rely on quiet contrast, crisp 120–180ms state feedback, subtle press compression (`scale(0.92)`–`scale(0.97)`), and spring-driven sliding indicators, reserving expressive craft strictly for the stationery motifs and card spatial continuity (WAAPI FLIP reordering).

The system explicitly rejects full-bleed saturated candy-colored sticky blocks, heavy permanent drop shadows, neon glow effects, and marketing-style decorative chrome. Every color wash, badge, and confirmation earns its space by conveying note identity, execution status, or irreversible action risk.

**Key Characteristics:**
- **Dual-theme parity:** Cool graphite dark mode (`#1e1f22`) by default and warm washi paper light mode (`#f3f1ec`) synced automatically with the Antigravity host.
- **Tinted corner identity, never saturated slabs:** Note color appears as a subtle 327° corner glow on neutral cards, a folded dog-ear pin flap, and slim hanging bookmark ribbons.
- **Flat-by-default elevation:** Resting surfaces separate via tonal steps and 0.5px borders; shadows activate on hover lift, pinned fold marks, and floating layers.
- **Dual-surface discipline:** Layouts scale smoothly from ~400px narrow side panes to multi-column Kanban and 42-cell Calendar views without horizontal breakage.
- **Offline CSP self-containment:** Zero external fonts, CDN stylesheets, or remote assets; native CJK-first system sans and monospace stacks render identically offline.

## Colors

A restrained dual-theme neutral canvas anchored by high-contrast ink actions, a single cobalt focus accent, warm sticky-note amber for brand identity, and six muted stationery hues applied strictly as corner accents rather than full-card fills.

### Primary
- **Cobalt Focus** (`#8ca3ff` dark / `#2f4ee6` light): Interactive focus rings (`color-mix` at 16–18% spread), active filter pills, selected option highlights, inline links, active weekday toggles, and editor carets.
- **Note Amber** (`#e3b341`): Brand signature derived from `assets/logo.svg` folded-paper amber; used for the default yellow note corner glow, active filter count badges, and the DSH import call-to-action highlight.
- **Chalk Ink / Espresso Ink** (`#f0f1f5` dark / `#23211c` light): Inverted high-contrast fill for primary action buttons (`新建便签`, `保存`, Kanban run button) and floating toasts, paired with **Ink on Chalk** (`#141416`) or **Ivory Paper** (`#fdfcf9`) foreground text.

### Secondary
- **Running Cobalt** (`#60a5fa` dark / `#1d4ed8` light): Active AI task execution (`进行中` lane dot, spinning ring, pulsing status badge, calendar due indicator, and today ring).
- **Done Emerald** (`#22c55e` dark / `#146c34` light): Completed tasks (`已完成`), checked toggle switches, enabled schedule chips, auto-save confirmation, and positive status messages.
- **Warn Ochre** (`#f59e0b` dark / `#9a4408` light): Approaching due dates (`soon`), pending unsaved dot, stale running lease indicators, and calendar run history dots.
- **Danger Vermilion** (`#fb7b7b` dark / `#b91c1c` light; solid fill `#dc2626` for white-on-red destructive buttons and error toasts): Failed tasks (`已失败`), overdue dates, destructive confirmation buttons (`确认删除`), error banners, and destructive hover tints.

### Tertiary
Six stationery corner-glow hues (mapped to `--ring` in `src/shared/constants.ts`; `.colorChip` swatches and `.neRibbon` hanging tabs pair each with its soft pastel paper fill):
- **Note Amber** (`#e3b341`): Default sticky note hue (`黄`).
- **Sky Wash** (`#5a8fd6`): Cool sky-blue note hue (`蓝`).
- **Sage Leaf** (`#6dae52`): Botanical green note hue (`绿`).
- **Rose Blush** (`#d9799a`): Muted rose note hue (`粉`).
- **Iris Mist** (`#9b6fd6`): Soft violet note hue (`紫`).
- **Pewter Fog** (`#9a9a9a`): Neutral stone-gray note hue (`灰`).

### Neutral
- **Graphite Desk / Warm Washi** (`#1e1f22` dark / `#f3f1ec` light): Root application canvas (`--bg`).
- **Slate Card / Ivory Paper** (`#26272b` dark / `#fdfcf9` light): Resting note cards and editor paper base (`--card`).
- **Charcoal Raised / Pure Sheet** (`#2d2f34` dark / `#ffffff` light): Elevated segmented tab indicators, dialogs, confirm boxes, and inline workspace buttons (`--raised`).
- **Obsidian Pop / Pure Sheet** (`#2a2c31` dark / `#ffffff` light): Popovers, dropdown option menus, and floating update banners (`--pop`).
- **Translucent Ink & Hairline Layers**: Four-step foreground opacity hierarchy (`100% / 78% / 66–70% / 60–65%` for `--label-1` through `--label-4`, passing WCAG AA >= 4.5:1 across dark and light surfaces), recessed `--lane` (`2.8–3.5%`) and `--field` (`4.5%`) washes, and three border strengths (`--border-1` at `7.5–8%`, `--border-2` at `13–14%`, `--border-3` at `22–24%`) tinted cool-white in dark mode and warm-umber (`rgba(46, 42, 34, ...)`) in light mode.

### Named Rules
**The Neutral Paper, Tinted Corner Rule.** Note cards never render as solid colored blocks. The card body always stays neutral (`--card`); note color enters only via a `327deg` gradient glow (`30%` dark / `36%` light fading to transparent by `32%`), the folded dog-ear flap, or 20–22px swatch chips and bookmark ribbons.

**The Monochrome CTA Rule.** Primary submit and create buttons use the inverted ink-on-paper pair (`--primary` / `--on-primary`) rather than Cobalt Focus or Note Amber, keeping Cobalt Focus unambiguous for keyboard focus, active selection, and links.

**The Warm Light Shadow & Border Rule.** Light mode never uses pure `#000000` alpha borders or cold gray shadows; dividers use warm espresso ink (`rgba(46, 42, 34, ...)`) and shadows use warm umber (`rgba(60, 48, 20, ...)`) to preserve the feel of physical paper on a warm washi desk.

## Typography

**Display Font:** None (Operate-mode developer tool; no hero marketing display text).
**Body Font:** `'PingFang SC', 'HarmonyOS Sans SC', 'MiSans', 'Microsoft YaHei UI', 'Segoe UI Variable Text', system-ui, sans-serif` (offline CJK-first system sans stack respecting `--font-sans` host injection).
**Label/Mono Font:** `ui-monospace, 'Cascadia Code', 'JetBrains Mono', Consolas, monospace` (for keyboard hints, file paths, snapshot identifiers, and editor code blocks).

**Character:** Compact, high-clarity developer typography tuned for Chinese and Latin mixed scannability inside narrow 400px panes, relying on weight steps (`500 / 600 / 650`) and `tabular-nums` alignment rather than oversized scale jumps.

### Hierarchy
- **Headline** (`600–650`, `16–19px`, line-height `1.35–1.4`): Editor title input (`17px`), editor Markdown H1 (`19px`), dialog and calendar month headings (`16px`), and settings summary counters (`20px`, `tabular-nums`).
- **Title** (`600–650`, `14–15px`, line-height `1.45`): Topbar brand title (`15px`, `letter-spacing: 0.02em`), paper-wall card titles (`14px`), empty-state headings (`15px`), and confirm dialog titles (`14.5px`).
- **Body** (`400–500`, `13px`, line-height `1.45`; editor prose `14px`, line-height `1.7`): Base interface chrome, buttons, form controls, and list rows; editor prose loosens to `14px / 1.7` for sustained note reading and writing. Card body snippets tighten to `12.5px / 1.55` with multi-line clamping (`2` lines with thumbnail, `7` lines without).
- **Label** (`500–600`, `10.5–12px`, line-height `1.4`): Status badges (`10.5px`), metadata chips (`11px`), timestamps and form labels (`11.5–12px`), and filter counter badges (`10px`, `700`).
- **Mono** (`400`, `11–13px`, line-height `1.55`): Inline `<kbd>` shortcuts (`11px`), snapshot rows and storage paths (`11.5–12px`), and fenced Markdown code blocks (`13px` on fixed dark code plate `#18191c`).

### Named Rules
**The Tabular Alignment Rule.** Every numeric counter, calendar date, elapsed run timer, version pill, and image resize HUD applies `font-variant-numeric: tabular-nums` so live updates and multi-row lists never jitter horizontally.

**The Tight Chrome, Roomy Prose Rule.** Workspace chrome stays compact at `13px` (`1.45` line-height) to maximize visible cards in the 400px auxiliary pane, while rich note writing inside `.neProse` steps up to `14px` (`1.7` line-height) for comfortable reading.

## Layout

Full-height flex shell (`height: 100%`, `overflow: hidden` on `body`) divided into a fixed header zone (`.topbar` + `.toolbar` + collapsible `.colorRow` and `.bannerWrap`) and a dedicated scrollable `.viewport` that keeps all three views mounted with CSS `contain: layout style` for instant switching.

- **Shell inset rhythm:** `16px` horizontal padding across desktop viewports, tightening to `12px` at `<= 480px` (right auxiliary pane).
- **Paper Wall (`纸卡墙`):** Responsive auto-fill grid (`repeat(auto-fill, minmax(225px, 1fr))`, `12px` gap) with `240px` minimum card height, incremental lazy windowing (`16` initial + `20` per load), and a dashed-top collapsible Archive drawer below.
- **Kanban (`看板`):** Horizontal 5-lane track (`grid-auto-flow: column`, `grid-auto-columns: minmax(268px, 1fr)`, `10px` gap) with independently scrolling `.laneBody` columns; switches to `scroll-snap-type: x proximity` at `<= 720px` (disabled mid-drag so dragging never fights scroll snap). Lanes also support a `compact` density mode (`data-density="compact"` / `@container style(--lane-density: compact)`) that tightens card radius to `12px`, padding to `7px 14px 6px 12px`, and title clamp to 1 line.
- **Calendar (`日历`):** Flex column combining a 7-column, 6-row fixed 42-cell month grid (`4px` gap, `minmax(42px, 1fr)`) with a docked bottom `.dayPanel` (`max-height: min(42%, 320px)`).
- **Editor Stage:** Centered `680px` paper sheet (`.nePaper`) paired with an adjacent `292px` slide-out `.neTaskSheet` (`268px` at `<= 1020px`); at `<= 820px`, the task sheet converts from a docked side extension into an overlaid drawer (`min(300px, 86%)`) with a dimming scrim so editing stays usable inside narrow side panes.
- **Key responsive breakpoints:**
  - `<= 1020px`: Task sheet narrows (`292px` → `268px`).
  - `<= 820px`: Toolbar search and project filter wrap to a clean second row; editor task sheet switches to overlay drawer with scrim.
  - `<= 720px`: Settings two-column `.formGrid` collapses to single column; Kanban enables horizontal proximity scroll-snap.
  - `<= 520px`: Calendar legend wraps full width; calendar cells and dialog chrome compact their padding.
  - `<= 480px`: Narrow side-pane mode—topbar/toolbar/scroll areas tighten to `12px` horizontal inset, view tabs shrink from `78px` to `64px` each, and floating update banners span full inset width.

### Named Rules
**The 400px Parity Rule.** Every toolbar action, filter popover, editor dialog, and task sheet must remain reachable without horizontal overflow or clipped buttons at `400px` viewport width; controls wrap or convert to overlay drawers before shrinking touch/click targets below `24px`.

## Elevation & Depth

**Flat-by-Default + Reactive Lift.** At rest, workspace surfaces rely on tonal stepping (`--bg` → `--lane` → `--card` → `--raised`) and `0.5px` hairline borders rather than drop shadows. Shadows appear strictly to communicate physical lift, pinned paper fold, or modal/floating separation—darkening cleanly in dark mode and warming into espresso-umber tones in light mode.

### Shadow Vocabulary
- **Card Hover Lift** (`box-shadow: 0 12px 26px -8px rgba(0, 0, 0, 0.5)` dark / `0 12px 24px -10px rgba(60, 48, 20, 0.22), 0 1px 2px rgba(60, 48, 20, 0.06)` light): Applied only on `.cardWrap:hover` alongside `translateY(-2px)` on unpinned cards.
- **Pinned Fold Drop** (`filter: drop-shadow(0 2px 10px rgba(0, 0, 0, 0.22))` resting / `drop-shadow(0 12px 22px rgba(0, 0, 0, 0.44))` hover dark; warm `rgba(60, 48, 20, 0.12 / 0.2)` light): Uses CSS `filter: drop-shadow()` on `.cardWrap[data-pinned='true']` instead of `box-shadow` so the shadow follows the `clip-path` dog-ear silhouette cleanly.
- **Floating Surface** (`box-shadow: 0 18px 44px -10px rgba(0, 0, 0, 0.6), 0 0 0 0.5px rgba(255, 255, 255, 0.07)` dark / `0 18px 40px -12px rgba(60, 48, 20, 0.28), 0 0 0 0.5px rgba(46, 42, 34, 0.1)` light): Shared by modals (`.dialog`, `.nePaper`, `.neConfirmBox`), popovers (`.popover`, `.nePopover`), toasts (`.toast`), and floating update banners (`.updateBanner`).
- **Task Sheet Seam** (`box-shadow: inset 12px 0 18px -14px rgba(0, 0, 0, 0.38)` dark / `inset 10px 0 14px -12px rgba(60, 48, 20, 0.16)` light): Subtle recessed crease separating the docked task sheet from the primary editor paper.
- **Segmented Pill Micro-Lift** (`box-shadow: 0 1px 2px rgba(0, 0, 0, 0.18), 0 0 0 0.5px var(--border-1)`): Gives the sliding `.tabIndicator` and `.segIndicator` just enough separation inside their recessed `--lane` track.

### Named Rules
**The Flat-By-Default Rule.** Resting note cards, Kanban lanes, calendar cells, and form controls carry zero ambient shadow. Shadows appear only on interactive lift, clipped pinned notes, or floating overlay layers.

**The Clipped-Shadow Rule.** Because pinned cards clip their top-right corner via `clip-path: polygon(...)`, pinned cards suppress `.card` `box-shadow` and delegate depth to wrapper `filter: drop-shadow(...)` so no ghost square corner ever bleeds behind the dog-ear fold.

## Shapes

A softly rounded concentric radius scale (`6px` → `8px` → `9–10px` → `12px` → `16px` → `18px`) paired with hairline borders (`0.5px` on containers and cards, `1px` on interactive inputs and buttons) and two signature stationery cutouts:

- **Concentric corner hierarchy:** Outer cards and modals use `18px` (`16px` on the editor paper and docked task sheet; `12px` on lanes, compact cards, and popovers); medium interactive controls use `9–10px`; compact buttons, chips, and inner cells use `6–8px`; switches and count pills use full capsule `999px`.
- **Dog-ear fold geometry:** Pinned cards animate custom CSS `@property --fold-cut` from `0px` to `22px` (`18px` on Kanban cards), clipping the top-right corner with `clip-path: polygon(...)`, zeroing `border-top-right-radius`, and seating an SVG triangular flap (`PinnedCornerMark`) with a subtle highlight-to-shadow fold gradient.
- **Docked sheet join:** When the editor task sheet opens on desktop (`> 820px`), `.nePaper` transitions its right corners from `16px` to `0` (`16px 0 0 16px`) so `.neTaskSheet` (`0 16px 16px 0`) joins like an attached paper addendum without a double border.
- **Hanging bookmark ribbons:** Six `22px`-wide color tabs (`border-radius: 0 0 6px 6px`) hang directly below the bottom-left edge of `.nePaper`, elongating smoothly when selected or hovered.

## Components

Components feel **restrained and micro-tactile**: everyday controls stay crisp, quiet, and fast (`120–180ms` feedback, gentle active press scale, clear focus rings), while stationery personality concentrates in note cards, pinned dog-ears, hanging ribbons, and the slide-out task sheet.

### Buttons
- **Shape:** Softly rounded rectangles (`9px` for default/ghost/danger, `10px` for primary, `8px` for small and `28px` square icon buttons).
- **Primary (`.btn.primary` / `.runBtn`):** Monochrome high-contrast `--primary` fill with `--on-primary` semibold (`600`) text, `30px` height (`22px` compact run button), `0 13px` horizontal padding.
- **Hover / Focus:** Primary darkens/softens via `color-mix(in srgb, var(--primary) 88%, var(--bg))`; secondary/ghost gain `--hover` background and `--border-3` stroke; active press compresses slightly (`scale(0.97)` on buttons, `scale(0.92)` on icon buttons); `:focus-visible` shows a `2px` Cobalt Focus ring (`70%` opacity, `1px` offset).
- **Secondary / Ghost / Danger:** Secondary carries a `1px solid var(--border-2)` hairline over transparent background; Ghost drops the border and starts in `--label-2`; Danger Solid uses solid Danger Vermilion (`--danger`) with `#ffffff` text strictly for irreversible confirmations.

### Chips & Badges
- **Style:** Compact metadata chips (`.chip`, `20px` height, `6px` radius, `0.5px solid var(--border-2)`, `0 7px` padding, `11px`) and task/todo status badges (`.badge`, `17px` height, `9px` radius, `10.5px` semibold).
- **State:** Interactive chips brighten on hover; semantic tones (`running`, `done`, `failed`, `overdue`, `soon`, `on`, `danger`) tint text, border (`40%`), and subtle translucent background (`8–14%`) via `color-mix`. Running badges pulse a `6px` dot (`1.3s`, disabled under reduced motion); empty placeholder chips switch to a dashed border.
- **Color Filter Swatches (`.colorChip`):** `20px × 20px` squares (`6px` radius) filled with each note's pastel paper swatch; unselected filters dim to `0.38` opacity when any filter is active, while pressed swatches display a concentric double ring (`2px var(--bg)` + `4px var(--ring)`).

### Cards / Containers
- **Corner Style:** `18px` radius on Paper Wall and default Kanban cards (`12px` in compact Kanban density); top-right corner flattens to `0` when pinned to seat the dog-ear fold.
- **Background:** Neutral `--card` with a `327deg` lower-right corner glow tinted by `--ring` (`30%` dark / `36%` light fading out at `32%`).
- **Shadow Strategy:** Flat at rest (`0.5px solid var(--border-1)`); lifts `-2px` with `--shadow-card` on hover, or delegates to wrapper `filter: drop-shadow` when pinned. Running Kanban cards add a subtle diagonal sheen (`laneDiag`, `2.6s`, replaced by a static `1px` cobalt inset border under `prefers-reduced-motion`).
- **Internal Padding & Reveal:** `10px 11px 7px 13px` on Wall cards (`9px 10px 7px 12px` on Kanban). Card footer action clusters (`.actions` / `.laneActions`) stay hidden at rest and fade/slide in on hover or `:focus-within` (always visible on `@media (hover: none)` touch devices) over a soft card-colored gradient mask.

### Inputs / Fields
- **Style:** `32px` height (`29px` inside the compact Task Sheet, `30px` for toolbar search), `9px` radius (`8px` in editor/sheet), `1px solid var(--border-2)`, translucent `--field` fill, and `--label-4` placeholders. Custom `<select>` chevrons render as pure CSS geometric ticks with no external SVG dependency.
- **Focus:** Border shifts to `70%` Cobalt Focus with a `3px` translucent halo (`16–18%` Cobalt Focus); toolbar `.search` expands smoothly from `220px` to `260px` on `:focus-within` on desktop viewports.
- **Error / Disabled:** Validation errors tint the border with Danger Vermilion plus a `1px` inset danger ring and `11.5px` inline `.neFieldErr` copy; disabled controls drop to `0.45–0.5` opacity with `not-allowed` cursor. Forced-colors High Contrast Mode explicitly restores `2px solid Highlight` focus outlines.

### Navigation & Overlays
- **Segmented View Tabs (`.tabs` / `.segTabs`):** Recessed `--lane` capsule (`10px` radius, `2px` inner padding) with an absolute sliding `.tabIndicator` (`--raised` surface) driven by `--ease-spring` (`260ms`). View transitions slide directionally (`12px`, `260ms` `--ease-out`).
- **Project Filter & Popovers:** Toolbar `.projectFilterControl` combines a truncated label trigger, rotating chevron, and inline clear button when active; popovers animate in over `180ms` (`popIn`) with `12px` radius and `--shadow-pop`.
- **Dialogs, Confirmations & Toasts:** Centered modal overlays over `--mask` scrims managed by `usePresence` for interruptible mount/exit animations (`180–260ms`). Bottom-center `.toast` uses high-contrast `--primary`/`--on-primary` (or `--danger`/`#fff` for errors) and lifts in with `--ease-spring`.

### Signature Components
- **Pinned Dog-Ear Sticky Card (`.cardWrap[data-pinned='true']` + `PinnedCornerMark`):** Combines an animated `@property --fold-cut` polygon clip with a folded SVG flap tinted to `--ring`, giving pinned notes unmistakable visual priority without adding noisy badge clutter.
- **Editor Paper + Hanging Color Ribbons + Slide-Out Task Sheet (`.neDialogStage`):** A `680px` Tiptap Markdown paper surface (`16px` radius) with six hanging bottom-edge color ribbons (`.neRibbons`) for one-click note color switching, paired with an optional `292px` side sheet (`.neTaskSheet`) for progressive disclosure of workspace binding, model selection, Kanban lane, Cron schedules, and run history.

## Do's and Don'ts

### Do:
- **Do** keep note cards on neutral `--card` surfaces and express note color strictly through the `327deg` `--ring` corner glow, dog-ear fold, and 20–22px swatch/ribbon accents.
- **Do** pair every dark-mode color or shadow addition with a warm-ink light-mode equivalent under `:root[data-theme='light']` (using warm umber `rgba(46, 42, 34, ...)` / `rgba(60, 48, 20, ...)` alphas).
- **Do** verify layouts at both `~400px` auxiliary side-pane width and wide full-screen viewports, ensuring touch/keyboard reachability (`:focus-within` reveals, `@media (hover: none)` fallbacks, `forced-colors: active` outlines).
- **Do** gate every new animation and transition with `@media (prefers-reduced-motion: reduce)`, replacing continuous motion (like the running card sheen) with a calm static visual cue.
- **Do** use `font-variant-numeric: tabular-nums` on counts, dates, timers, and version badges, and preserve explicit confirmation dialogs (`.btn.dangerSolid` / `.dangerNote`) before destructive or overwriting actions.

### Don't:
- **Don't** paint entire sticky note cards with saturated pastel fills, neon borders, or heavy permanent resting shadows—cards stay flat and neutral at rest.
- **Don't** introduce external font imports, CDN stylesheets, remote images, or direct client-side `fetch` calls; the app runs inside an offline `default-src 'none'` CSP sandbox.
- **Don't** use Cobalt Focus (`--accent`) as the fill for routine primary buttons; keep primary buttons in high-contrast monochrome ink (`--primary` / `--on-primary`) so Cobalt Focus cleanly denotes focus, active filters, and links.
- **Don't** add persistent explanatory paragraphs, slogans, or helper blurbs below sections; rely on hierarchy, concise Chinese labels, and `infoTip` tooltips only when supplementary context is truly required.
- **Don't** apply `box-shadow` directly to clipped pinned cards (`.cardWrap[data-pinned='true'] .card`), which breaks at the diagonal dog-ear cut; always shadow the outer wrapper via `filter: drop-shadow(...)`.
