# Design

AFTERIMAGE is a working tool for people who care about playlists. The interface should feel quiet, precise and fast: content first, chrome second. It takes UNIIVERSE's discipline (tokens, shared components, one-screen thinking) but has its own palette, type scale and character.

## Principles

- **Content first.** Track lists, figures and actions carry the page; headings are modest.
- **One accent.** Crimson, from the logo, marks what can be pressed, what is chosen, focus and progress. The interface is otherwise near-black, charcoal, ivory and neutral grey; states (good, warn, bad, info) keep their own hues.
- **The logo carries the expression.** The interface stays quiet so the mark can be distinctive.
- **No decoration.** No gradients behind content, no emoji, one controlled glow (a primary button on hover), few icons (only where they speed recognition: drag handle, lock, pin, menu). Motion only for feedback (hover, focus, a sheet opening), with `prefers-reduced-motion` respected.
- **Honest labels.** Estimates say "estimated"; nothing claims audio analysis or popularity.
- **Desktop and iPhone equally.** Navigation is a side rail on large screens and a bottom tab bar on phones; menus and dialogs become bottom sheets on phones; tap targets are at least 44 px.

## Colour (`src/app/globals.css`)

Three layers, so the brand can be refined or replaced without touching components:

1. **Brand** (`:root`, `--brand-*`): the colours taken from the logo. Rebranding starts and usually ends here.
2. **Roles** (`@theme`, `--color-*`): what components use, each pointing at a brand or neutral value.
3. **Effects** (`@theme`, `--shadow-*`): the few controlled glows.

| Role | Token | Value | Contrast (WCAG 2.2 AA) |
|---|---|---|---|
| Page | `bg` (`--brand-black`) | #0b0b0d | |
| Surfaces, in steps | `chrome`, `surface`, `surface-2`, `surface-3`; `elevated` for menus and dialogs | #0f0f12, #121215, #1a1a1f, #242429; #1e1e23 | |
| Borders | `border`, `border-strong`, `border-control` | #28282e, #3a3a42, #71717b | control border 3:1+ on every surface |
| Primary text | `fg` (`--brand-ivory`) | #f5f3ef | 13.9:1 on the lightest surface |
| Secondary text | `fg-muted`, `fg-subtle` | #c9c8cc, #a1a1aa | 9.3:1, 6.0:1 on the lightest surface |
| Disabled | `fg-disabled` | #71717a | disabled controls only |
| Accent text, lines, chosen icons | `accent` (`--brand-crimson-light`), hover `accent-strong` | #ff4f6b, #ff7086 | 4.8:1+ on every surface |
| Accent fills (primary buttons, switches, badges, checkboxes) | `accent-fill`, hover `accent-fill-hover`, text `accent-ink` | #c8102e, #d81b3c, ivory | ivory on fill 5.3:1, on hover 4.6:1 |
| Chosen rows and chips | `accent-soft` | crimson at 12% | accent text on it 4.6:1+ |
| Brand touches (never text) | `brand` (`--brand-crimson`) | #e50935 | the logo's crimson |
| Focus ring | `focus` | #ff4f6b, 2 px | 6:1 on the page |
| States | `good`, `warn`, `bad`, `info` | #63cf94, #e8bb55, #ff8466, #80b9f2 | 6.4:1+ on every surface; `bad` is coral so an error never reads as brand |
| Glow | `shadow-glow` | crimson, 18 px, soft | primary button hover only |

Dark is the only theme: `color-scheme: dark`, the page colour on `<html>` before any CSS, and the same colour as the browser theme colour and app-icon background, so nothing flashes white. Motion respects `prefers-reduced-motion`.

## Brand

The approved logo is the master: `design/brand/afterimage-logo-master.png`, kept byte for byte as supplied. Every other file is built from it by `design/brand/build-assets.py` (crop, resize, black to transparency; never redrawn):

| File | Use |
|---|---|
| `public/brand/afterimage-mark-{24,48,72,96}.png` | The mark beside the wordmark (`BrandMark`, 1x–4x) |
| `public/brand/afterimage-logo.png`, `.webp` | The full logo, transparent, for large uses and designers |
| `src/app/favicon.ico` (16, 32, 48) | Browser tab; 16 and 32 px framed closer around the A and its main ring |
| `src/app/icon.png` (192), `src/app/apple-icon.png` (180) | Browser and iPhone home-screen icons |
| `public/brand/icon-192.png`, `icon-512.png`, `icon-maskable-512.png` | Web app manifest (`src/app/manifest.ts`) |

The transparent files are for dark backgrounds: the logo's black shading becomes transparency. Names and colours used outside CSS (theme colour, manifest, file paths) live in `src/lib/brand.ts`. The wordmark is text (`Wordmark`), unchanged.

## Other tokens

| Group | Tokens |
|---|---|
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
