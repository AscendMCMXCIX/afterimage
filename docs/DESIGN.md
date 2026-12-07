# Design

AFTERIMAGE is a working tool for people who care about playlists. The interface should feel quiet, precise and fast: content first, chrome second. It takes UNIIVERSE's discipline (tokens, shared components, one-screen thinking) but has its own palette, type scale and character.

## Principles

- **Content first.** Track lists, figures and actions carry the page; headings are modest.
- **One accent.** Ember (`--color-accent`) marks what can be pressed and what is chosen. Nothing else is coloured except states (good, warn, bad, info).
- **No decoration.** No gradients behind content, no glows, no emoji, few icons (only where they speed recognition: drag handle, lock, pin, menu). Motion only for feedback (hover, focus, a sheet opening), with `prefers-reduced-motion` respected.
- **Honest labels.** Estimates say "estimated"; nothing claims audio analysis or popularity.
- **Desktop and iPhone equally.** Navigation is a side rail on large screens and a bottom tab bar on phones; menus and dialogs become bottom sheets on phones; tap targets are at least 44 px.

## Tokens (`src/app/globals.css`)

| Group | Tokens |
|---|---|
| Surfaces | `bg` #0b0b0d → `chrome` → `surface` → `surface-2` → `surface-3`; `elevated` for menus and dialogs |
| Borders | `border`, `border-strong`, `border-control` (3:1 against page and panels for controls, WCAG 1.4.11) |
| Text | `fg` (16:1), `fg-muted` (11:1), `fg-subtle` (6.4:1), `fg-disabled` (disabled controls only) |
| Accent | `accent` #f2a365 (9.6:1 on bg), `accent-strong`, `accent-ink` for text on an accent fill, `accent-soft` |
| States | `good`, `warn`, `bad`, `info` |
| Type | Inter Variable; `text-2xs` (11 px captions), `text-xs`, `text-sm`, `text-md` (15 px: a row's primary text), up to `text-2xl` for page titles only |
| Radii | `sm` 4 px, `md` 6 px (controls), `panel` 8 px, `card` 12 px (dialogs and sheets only) |
| Spacing | `--content-max` 72 rem, `--nav-width` 15 rem, `--tabbar-height` 3.5 rem |
| Motion | `--ease-emphasized`; durations 120–200 ms |

Contrast figures are measured against the surfaces they're used on; the e2e suite runs axe on every main page.

## Components

- **UI kit** (`src/components/ui/`): `Button` and `Spinner`; fields (`Label`, `Input`, `Textarea`, `Select`, `Switch`, `Range`, `Segmented`); `Badge`, `PageHeader`, `Notice`, `EmptyState`, `Stat`, `Artwork`; and overlays: `Dialog` (native `<dialog>`, a bottom sheet on phones) and `Menu` (keyboard-navigable, a bottom sheet on phones).
- **Shell** (`src/components/shell/`): the side rail and bottom tab bar, the wordmark, the plan and unread-refresh indicators; `Standalone` for sign-in, preview and legal pages.
- **Editor** (`src/components/editor/`): track rows with drag handle, artwork, title, artists, duration and reason; lock and pin; a per-row menu; a duration meter; a sticky save bar.

## Copy

Plain, short, specific. Sentence case. Say what happened and what to do next ("Saved in AFTERIMAGE, but writing to Spotify failed. It will be retried."). No marketing slogans inside the app. Australian/British spelling.

## Accessibility

Semantic landmarks and headings, visible focus rings, labels on every control, live regions for asynchronous results (search counts, saves, drag-and-drop announcements), keyboard alternatives for drag and drop (move up/down, keyboard sensor), and dialogs that trap and return focus.
