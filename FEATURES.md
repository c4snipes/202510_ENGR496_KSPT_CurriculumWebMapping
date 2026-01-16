# Frontend Feature Checklist

This document tracks frontend features to be implemented for the KSPT DS Project (CAPTE Accreditation Tracking System).

**Developers:** Cole & Cherry
**Last Updated:** 2026-01-16

---

## Authentication & Authorization

### Google Auth + ROLA (Role Level Access)
**Branch:** `feature/auth-rola`

- [ ] Google OAuth 2.0 integration via Firebase Auth
- [ ] Login/Logout UI in header
- [ ] User session management
- [ ] Role-based access control (ROLA)
  - [ ] Admin role - full CRUD access
  - [ ] Editor role - read/edit access
  - [ ] Viewer role - read-only access
- [ ] Protected routes based on role
- [ ] Admin dashboard (separate GUI for ROLA management)
  - [ ] View all users
  - [ ] Assign/modify user roles
  - [ ] Audit log of role changes

---

## Key Tab (CAPTE Standards Editor)
**Branch:** `feature/key-tab`

- [ ] New "Key" tab in Overview component
- [ ] Display CAPTE standards PDF content with:
  - [ ] Proper formatting preserved
  - [ ] Bullet point syntax normalization
  - [ ] Section headers styled
  - [ ] Key criteria highlighted
- [ ] Edit mode for admins:
  - [ ] Inline editing of standard descriptions
  - [ ] Formatting toolbar (bold, bullets, headers)
  - [ ] Save changes to Firestore
- [ ] Export formatted standards as PDF

---

## Filter System
**Branch:** `feature/filtering`

- [ ] Connect FilterBar UI to backend
- [ ] CAPTE Year filter
  - [ ] API endpoint for filtering by year
  - [ ] Dropdown populated from available years
- [ ] Semester filter
  - [ ] Filter courses by semester (I, II, III, Summer)
- [ ] Course Year filter
  - [ ] Filter by academic year
- [ ] Multi-filter combination support
- [ ] Clear filters button
- [ ] Filter state persistence (URL params or localStorage)

---

## CRUD Operations (Edit DB)
**Branch:** `feature/crud-operations`

### Courses
- [ ] Add new course
- [ ] Edit existing course
- [ ] Delete course (admin only)
- [ ] Link/unlink standards to course

### Objectives
- [ ] Add new objective
- [ ] Edit objective text
- [ ] Delete objective
- [ ] Reorder objectives within course

### Standards
- [ ] Add new CAPTE standard
- [ ] Edit standard description
- [ ] Delete standard (admin only)
- [ ] Bulk import from CSV/Excel

### Concurrent Edit Handling (2 Admins Editing)
- [ ] Optimistic locking with version numbers
- [ ] Detect stale data before save
- [ ] Conflict resolution UI (show diff, choose version)
- [ ] Real-time presence indicators (show who's editing)
- [ ] Auto-refresh when another user saves
- [ ] Merge changes where possible

### API Endpoints (Backend)
- [ ] POST `/api/courses` - Create course
- [ ] PUT `/api/courses/:id` - Update course
- [ ] DELETE `/api/courses/:id` - Delete course
- [ ] POST `/api/objectives` - Create objective
- [ ] PUT `/api/objectives/:id` - Update objective
- [ ] DELETE `/api/objectives/:id` - Delete objective
- [ ] POST `/api/standards` - Create standard
- [ ] PUT `/api/standards/:id` - Update standard
- [ ] DELETE `/api/standards/:id` - Delete standard

---

## Upload/Download
**Branch:** `feature/upload-download`

### Upload
- [ ] CSV/Excel import for courses
- [ ] CSV/Excel import for objectives
- [ ] CSV/Excel import for standards
- [ ] Bulk upload validation with error reporting
- [ ] Preview before commit

### Download/Export
- [ ] Export courses to CSV
- [ ] Export objectives to CSV
- [ ] Export standards to CSV
- [ ] Export all data as JSON backup
- [ ] Generate formatted PDF report

---

## UI/UX Improvements
**Branch:** `feature/ui-ux`

### Loading States
- [ ] Skeleton loaders for tables
- [ ] Loading spinner for data fetches
- [ ] Progress indicator for bulk operations

### Error Handling
- [ ] Toast notifications for success/error
- [ ] Form validation with inline errors
- [ ] Connection status indicator (online/offline)

### Accessibility
- [ ] Keyboard navigation support
- [ ] ARIA labels on interactive elements
- [ ] Screen reader compatibility
- [ ] Color contrast compliance

### Responsive Design
- [ ] Mobile-friendly table layouts
- [ ] Collapsible sidebar on mobile
- [ ] Touch-friendly buttons

### Component Library Integration
- [ ] Integrate shadcn/ui components
- [ ] Use Radix UI primitives for:
  - [ ] Dialogs/Modals
  - [ ] Dropdown menus
  - [ ] Tabs
  - [ ] Tooltips
  - [ ] Toast notifications

---

## Agenda/Dashboard
**Branch:** `feature/agenda`

- [ ] Statistics dashboard (bind Alerts component)
  - [ ] Total courses count
  - [ ] Total standards count
  - [ ] Coverage percentage
  - [ ] Unmapped standards alert
- [ ] Recent changes log
- [ ] Quick actions panel
- [ ] Upcoming tasks/reminders

---

## Testing
**Branch:** `feature/testing`

- [ ] Unit tests for components (Vitest)
- [ ] API endpoint tests
- [ ] Integration tests
- [ ] E2E tests (Playwright)
- [ ] Test coverage reporting
- [ ] CI/CD test pipeline

---

## Implementation Order

| Priority | Feature | Branch | Dependencies |
|----------|---------|--------|--------------|
| 1 | Google Auth + ROLA | `feature/auth-rola` | None |
| 2 | Key Tab | `feature/key-tab` | Auth (for edit mode) |
| 3 | CRUD Operations | `feature/crud-operations` | Auth |
| 4 | Filter System | `feature/filtering` | None |
| 5 | Upload/Download | `feature/upload-download` | CRUD, Auth |
| 6 | UI/UX Improvements | `feature/ui-ux` | None |
| 7 | Agenda/Dashboard | `feature/agenda` | CRUD |
| 8 | Testing | `feature/testing` | All features |

---

## Resources

- **shadcn/ui Components:** https://ui.shadcn.com/docs/components
- **Radix UI Primitives:** https://www.radix-ui.com/primitives/docs/overview/getting-started
- **Firebase Auth:** https://firebase.google.com/docs/auth
- **Svelte 5 Runes:** https://svelte.dev/docs/svelte/$state

---

## Notes

- Each feature should be implemented in its own branch
- Google Auth and ROLA should be in the same branch (`feature/auth-rola`)
- ROLA requires a separate admin GUI for user management
- Key tab should preserve CAPTE PDF formatting with improved bullet syntax
- Use shadcn/ui and Radix UI for consistent component styling
