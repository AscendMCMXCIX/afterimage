# AFTERIMAGE

**Playlist creation & management.** Build playlists from artists, tracks, albums, genres, moods or a description; edit, sequence and lock them; import existing playlists and optimise, refresh or rebuild them; and keep them fresh on Spotify with scheduled, server-side refreshes. One free platform: every member has the same features, with usage limits that protect the service ([docs/LIMITS.md](docs/LIMITS.md)).

> **Status:** private development. Runs end to end locally in demo mode (a fictional catalogue). The real Spotify integration is written but **has not been verified against Spotify yet**: it needs the owner's Spotify app credentials. See [PROJECT_STATUS.md](PROJECT_STATUS.md) and [docs/OWNER_ACTIONS.md](docs/OWNER_ACTIONS.md).

## Quick start (local demo)

Requirements: Node 22+, pnpm 10, PostgreSQL 15+.

```sh
pnpm install
# Postgres: a role and database "afterimage" (password "afterimage"); see docs/TESTING.md for the test database.
cp .env.example .env.local          # then set AFTERIMAGE_DEMO_MODE=1
pnpm db:migrate
pnpm dev                            # http://127.0.0.1:3000
```

On `/signin`, choose **Demo listener** or **Demo owner** (owner opens `/admin`). Demo mode uses a fictional catalogue and a simulated library stored in the database; nothing touches Spotify. It only works on a loopback `APP_URL` and never on a deployment.

To try the real Spotify integration locally, create a Spotify app, add the redirect URI `http://127.0.0.1:3000/api/auth/callback/spotify`, put the client id and secret in `.env.local` (never in a file that is committed), and leave `AFTERIMAGE_DEMO_MODE` unset. Development mode allows up to 5 Spotify accounts, which must be added in the Spotify dashboard.

Scheduled refreshes run from `pnpm jobs:worker` locally, or from an external scheduler calling `/api/cron/tick` in production.

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` / `pnpm build` / `pnpm start` | Next.js development server, production build, production server (127.0.0.1:3000) |
| `pnpm verify` | Typecheck, lint, unit tests, secret scan |
| `pnpm test:db` | Database and server integration tests (needs Postgres) |
| `pnpm test:e2e` | Playwright end-to-end, accessibility and responsive tests (demo mode) |
| `pnpm eval:engine` | Recommendation-engine quality report on the demo catalogue |
| `pnpm db:generate` / `pnpm db:migrate` | Create a migration from the schema / apply migrations |
| `pnpm jobs:worker` / `pnpm jobs:tick` | Run the scheduler continuously / once |
| `pnpm preview:invite --label "Name"` | Create a private-preview invite code (shown once) |
| `pnpm secrets:scan` | Scan every committable file for credentials |

## Documentation

| Document | Contents |
|---|---|
| [HANDOVER.md](HANDOVER.md) | The handover: what exists, what's verified, what you need to do next |
| [PROJECT_STATUS.md](PROJECT_STATUS.md) | What works, what's verified, what's blocked |
| [docs/OWNER_ACTIONS.md](docs/OWNER_ACTIONS.md) | Persistent checklist of things only the owner can do |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Structure, data model, request flow, decisions |
| [docs/RECOMMENDATIONS.md](docs/RECOMMENDATIONS.md) | How curation and sequencing work, and their limits |
| [docs/AUTOMATION.md](docs/AUTOMATION.md) | Scheduled refreshes, the job queue, failure handling |
| [docs/LIMITS.md](docs/LIMITS.md) | Usage limits for guests and members, and how the owner changes them |
| [docs/SECURITY.md](docs/SECURITY.md) | Threat model and controls |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Hosting, scheduling, backups, rollback |
| [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md) | Every environment variable |
| [docs/TESTING.md](docs/TESTING.md) | Test suites and how to run them |
| [docs/COMPLIANCE.md](docs/COMPLIANCE.md) | Legal and platform obligations, launch blockers (draft, not legal advice) |
| [docs/COSTS.md](docs/COSTS.md) | Running costs now and at launch |
| [docs/ROADMAP.md](docs/ROADMAP.md) | What comes next |
| [docs/OWNER_GUIDE.md](docs/OWNER_GUIDE.md) | Using the owner dashboard |
| [docs/DESIGN.md](docs/DESIGN.md) | Visual language and components |

AFTERIMAGE is not affiliated with or endorsed by Spotify.
