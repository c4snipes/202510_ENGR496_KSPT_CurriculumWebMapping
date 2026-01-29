# KSPT Frontend

SvelteKit 2 application using Svelte 5 runes and Tailwind CSS v4.

## Development

```bash
cd webpage
npm install
npm run dev          # http://localhost:5173
npm run build        # Production build
npm run check        # TypeScript validation
npm run format       # Auto-format with Prettier
```

## Architecture

- **Framework**: SvelteKit 2 with static adapter (compiled to `build/`)
- **Styling**: Tailwind CSS v4
- **State**: Svelte 5 `$state()` runes, auth store in `$lib/stores/auth.ts`
- **API Client**: Centralized in `$lib/api.ts` with auth token injection

## Component Hierarchy

```
src/routes/+page.svelte (main page)
├── Header.svelte         # Auth state, sign in/out
├── FilterBar.svelte      # Semester/year filters
├── Alerts.svelte         # Info banners
└── Overview.svelte       # Main data display with tabs
    ├── Standards.svelte   # CAPTE standards tab
    └── KeyMetrics.svelte  # Summary statistics

src/routes/admin/+page.svelte (admin panel)
├── UserManagement.svelte  # Role assignments
├── AuditLog.svelte        # Change history, CSV export
├── DataEditor.svelte      # CRUD for courses/objectives
├── AlertsOverview.svelte  # System alerts
└── StandardsMapping.svelte # Standards mapping
```

## Key Files

| File | Purpose |
|------|---------|
| `src/lib/api.ts` | API client with `fetchFromAPI()` wrapper |
| `src/lib/stores/auth.ts` | Firebase auth state, role management |
| `src/lib/firebase.ts` | Firebase SDK initialization |
| `src/lib/components/Overview.svelte` | Main tabbed data display |
| `svelte.config.js` | SvelteKit config with static adapter |
