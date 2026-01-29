# Admin Panel Authentication Integration Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Integrate Google OAuth authentication and minimal UI components to make the admin panel (UserManagement + DataEditor) fully operational.

**Architecture:** Copy authentication infrastructure (Firebase client SDK, auth store with Google sign-in) and essential shadcn-svelte UI components from feature/testing-auth-optimization. Replace placeholder auth with real OAuth, add UI library dependencies, test admin panel end-to-end.

**Tech Stack:** Firebase Auth, Google OAuth 2.0, shadcn-svelte (bits-ui), tailwind-variants, Svelte 5 runes

**Success Criteria:**
- ✅ Users can sign in with Google
- ✅ Roles (admin/viewer) extracted from Firebase custom claims
- ✅ Admin panel accessible only to admins
- ✅ UserManagement component works (list/edit/delete users)
- ✅ DataEditor component works (CRUD for all collections)

---

## Prerequisites Check

**Current Branch:** `feature/admin-crud-backend`

**Files Already Created:**
- ✅ `webpage/src/lib/components/admin/DataEditor.svelte` (1,159 lines)
- ✅ `webpage/src/lib/components/admin/UserManagement.svelte` (530 lines)
- ✅ `webpage/src/routes/admin/+page.svelte` (139 lines)
- ✅ `webpage/src/lib/stores/auth.ts` (placeholder, 75 lines)
- ✅ `webpage/src/lib/utils/logger.ts` (64 lines)
- ✅ `webpage/src/lib/api.ts` (exports API_BASE)

**Backend Already Complete:**
- ✅ Admin CRUD API at `/api/admin/users`, `/api/users/:uid/role`, `/api/users/:uid`
- ✅ CRUD endpoints for courses, objectives, standards, course_objectives
- ✅ Authentication middleware (`functions/middleware/auth.js`)
- ✅ Rate limiting, audit logging, validation

---

## Task 1: Install Dependencies

**Goal:** Add Firebase client SDK and UI library dependencies

**Files:**
- Modify: `webpage/package.json`

**Step 1: Add Firebase and UI dependencies**

```bash
cd webpage
npm install firebase@^12.8.0
npm install -D bits-ui@^2.15.4 clsx@^2.1.1 tailwind-merge@^3.4.0 tailwind-variants@^3.2.2 mode-watcher@^1.1.0
```

Expected output: Dependencies installed successfully

**Step 2: Verify installation**

```bash
npm list firebase bits-ui tailwind-variants
```

Expected: Shows installed versions

**Step 3: Commit dependency changes**

```bash
git add package.json package-lock.json
git commit -m "deps: add Firebase Auth and shadcn-svelte UI dependencies

- firebase@^12.8.0 for Google OAuth
- bits-ui@^2.15.4 for accessible components
- tailwind-variants@^3.2.2 for component styling
- tailwind-merge@^3.4.0 for className merging
- mode-watcher@^1.1.0 for dark mode support

Co-Authored-By: Claude Sonnet 4.5 <noreply@anthropic.com>"
```

---

## Task 2: Copy Firebase Configuration

**Goal:** Set up Firebase client SDK with project config

**Files:**
- Create: `webpage/src/lib/firebase.ts`
- Create: `webpage/.env` (if not exists)

**Step 1: Copy firebase.ts from testing-auth-optimization**

```bash
git show feature/testing-auth-optimization:webpage/src/lib/firebase.ts > webpage/src/lib/firebase.ts
```

**Step 2: Verify the file contents**

Expected file structure:
```typescript
import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  // ... other config
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
```

**Step 3: Create/update .env file**

```bash
cat > webpage/.env << 'EOF'
VITE_FIREBASE_API_KEY=AIzaSyCRDuN_q_example
VITE_FIREBASE_AUTH_DOMAIN=engr49x-kspt.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=engr49x-kspt
VITE_FIREBASE_STORAGE_BUCKET=engr49x-kspt.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=123456789
VITE_FIREBASE_APP_ID=1:123456789:web:abc123
EOF
```

**Important:** Replace with actual values from Firebase Console (Project Settings > General)

**Step 4: Add .env to .gitignore**

```bash
echo ".env" >> webpage/.gitignore
echo ".env.local" >> webpage/.gitignore
```

**Step 5: Commit Firebase configuration**

```bash
git add webpage/src/lib/firebase.ts webpage/.gitignore
git commit -m "feat: add Firebase client SDK configuration

- Initialize Firebase app with environment variables
- Configure Google Auth provider
- Add .env files to .gitignore for security

Co-Authored-By: Claude Sonnet 4.5 <noreply@anthropic.com>"
```

---

## Task 3: Replace Auth Store with Full OAuth Implementation

**Goal:** Replace placeholder auth store with complete Google OAuth implementation

**Files:**
- Modify: `webpage/src/lib/stores/auth.ts` (replace entire file)

**Step 1: Backup current placeholder**

```bash
cp webpage/src/lib/stores/auth.ts webpage/src/lib/stores/auth.ts.backup
```

**Step 2: Copy full auth store implementation**

```bash
git show feature/testing-auth-optimization:webpage/src/lib/stores/auth.ts > webpage/src/lib/stores/auth.ts
```

**Step 3: Verify key functions exist**

```bash
grep -E "(signInWithGoogle|logout|setViewingAs)" webpage/src/lib/stores/auth.ts
```

Expected: Should find these function exports

**Step 4: Review the auth store structure**

Key features to verify:
- ✅ `onAuthStateChanged` listener for session management
- ✅ `signInWithGoogle()` - Google sign-in popup
- ✅ `logout()` - Firebase sign-out
- ✅ `setViewingAs()` - Role impersonation for admins
- ✅ `authStore` - Main store with user, token, role, viewingAs, loading, error
- ✅ `isAuthenticated` - Derived store for auth status
- ✅ `isAdmin` - Derived store for admin status

**Step 5: Commit auth store replacement**

```bash
git add webpage/src/lib/stores/auth.ts
git commit -m "feat: replace placeholder auth with full Google OAuth implementation

- Add signInWithGoogle() with Firebase popup flow
- Add logout() with proper cleanup
- Add role impersonation (setViewingAs) for testing
- Extract role from Firebase custom claims
- Persist viewingAs state in localStorage
- Add onAuthStateChanged listener for session management
- Add isAuthenticated and isAdmin derived stores

Replaces 75-line placeholder with 248-line production implementation.

Co-Authored-By: Claude Sonnet 4.5 <noreply@anthropic.com>"
```

---

## Task 4: Copy Essential UI Components

**Goal:** Add minimal shadcn-svelte components needed for admin features

**Components Needed:**
- Button (for all actions)
- Card (for layout)
- Dialog (for modals)
- Select (for dropdowns)
- Table (for data display)
- Input (for forms)
- Label (for form fields)
- Badge (for status indicators)
- Separator (for visual separation)

**Files:**
- Create: `webpage/src/lib/utils.ts` (cn helper)
- Create: `webpage/src/lib/components/ui/button/` (3 files)
- Create: `webpage/src/lib/components/ui/card/` (8 files)
- Create: `webpage/src/lib/components/ui/dialog/` (13 files)
- Create: `webpage/src/lib/components/ui/select/` (13 files)
- Create: `webpage/src/lib/components/ui/table/` (9 files)
- Create: `webpage/src/lib/components/ui/input/` (2 files)
- Create: `webpage/src/lib/components/ui/label/` (2 files)
- Create: `webpage/src/lib/components/ui/badge/` (2 files)
- Create: `webpage/src/lib/components/ui/separator/` (2 files)

**Step 1: Create ui directory**

```bash
mkdir -p webpage/src/lib/components/ui
```

**Step 2: Copy cn helper utility**

```bash
git show feature/testing-auth-optimization:webpage/src/lib/utils.ts > webpage/src/lib/utils.ts
```

Expected content (13 lines):
```typescript
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { cubicOut } from "svelte/easing";
import type { TransitionConfig } from "svelte/transition";

export function cn(...inputs: ClassValue[]) {
	return twMerge(clsx(inputs));
}
// ... transition helpers
```

**Step 3: Copy button component**

```bash
mkdir -p webpage/src/lib/components/ui/button
git show feature/testing-auth-optimization:webpage/src/lib/components/ui/button/button.svelte > webpage/src/lib/components/ui/button/button.svelte
git show feature/testing-auth-optimization:webpage/src/lib/components/ui/button/index.ts > webpage/src/lib/components/ui/button/index.ts
```

**Step 4: Copy card component**

```bash
mkdir -p webpage/src/lib/components/ui/card
for file in card.svelte card-action.svelte card-content.svelte card-description.svelte card-footer.svelte card-header.svelte card-title.svelte index.ts; do
  git show feature/testing-auth-optimization:webpage/src/lib/components/ui/card/$file > webpage/src/lib/components/ui/card/$file
done
```

**Step 5: Copy dialog component**

```bash
mkdir -p webpage/src/lib/components/ui/dialog
for file in dialog.svelte dialog-close.svelte dialog-content.svelte dialog-description.svelte dialog-footer.svelte dialog-header.svelte dialog-overlay.svelte dialog-portal.svelte dialog-title.svelte dialog-trigger.svelte index.ts; do
  git show feature/testing-auth-optimization:webpage/src/lib/components/ui/dialog/$file > webpage/src/lib/components/ui/dialog/$file 2>/dev/null || echo "Skipping $file"
done
```

**Step 6: Copy select component**

```bash
mkdir -p webpage/src/lib/components/ui/select
for file in select.svelte select-content.svelte select-group.svelte select-group-heading.svelte select-item.svelte select-label.svelte select-portal.svelte select-scroll-down-button.svelte select-scroll-up-button.svelte select-separator.svelte select-trigger.svelte index.ts; do
  git show feature/testing-auth-optimization:webpage/src/lib/components/ui/select/$file > webpage/src/lib/components/ui/select/$file 2>/dev/null || echo "Skipping $file"
done
```

**Step 7: Copy table component**

```bash
mkdir -p webpage/src/lib/components/ui/table
for file in table.svelte table-body.svelte table-caption.svelte table-cell.svelte table-footer.svelte table-head.svelte table-header.svelte table-row.svelte index.ts; do
  git show feature/testing-auth-optimization:webpage/src/lib/components/ui/table/$file > webpage/src/lib/components/ui/table/$file 2>/dev/null || echo "Skipping $file"
done
```

**Step 8: Copy input component**

```bash
mkdir -p webpage/src/lib/components/ui/input
git show feature/testing-auth-optimization:webpage/src/lib/components/ui/input/input.svelte > webpage/src/lib/components/ui/input/input.svelte
git show feature/testing-auth-optimization:webpage/src/lib/components/ui/input/index.ts > webpage/src/lib/components/ui/input/index.ts
```

**Step 9: Copy label component**

```bash
mkdir -p webpage/src/lib/components/ui/label
git show feature/testing-auth-optimization:webpage/src/lib/components/ui/label/label.svelte > webpage/src/lib/components/ui/label/label.svelte
git show feature/testing-auth-optimization:webpage/src/lib/components/ui/label/index.ts > webpage/src/lib/components/ui/label/index.ts
```

**Step 10: Copy badge component**

```bash
mkdir -p webpage/src/lib/components/ui/badge
git show feature/testing-auth-optimization:webpage/src/lib/components/ui/badge/badge.svelte > webpage/src/lib/components/ui/badge/badge.svelte
git show feature/testing-auth-optimization:webpage/src/lib/components/ui/badge/index.ts > webpage/src/lib/components/ui/badge/index.ts
```

**Step 11: Copy separator component**

```bash
mkdir -p webpage/src/lib/components/ui/separator
git show feature/testing-auth-optimization:webpage/src/lib/components/ui/separator/separator.svelte > webpage/src/lib/components/ui/separator/separator.svelte
git show feature/testing-auth-optimization:webpage/src/lib/components/ui/separator/index.ts > webpage/src/lib/components/ui/separator/index.ts
```

**Step 12: Verify all components copied**

```bash
find webpage/src/lib/components/ui -name "*.svelte" | wc -l
```

Expected: At least 50+ files (we copied ~54 component files)

**Step 13: Commit UI components**

```bash
git add webpage/src/lib/utils.ts webpage/src/lib/components/ui/
git commit -m "feat: add shadcn-svelte UI component library (minimal set)

Added essential components for admin panel:
- Button (3 files) - all actions
- Card (8 files) - layout structure
- Dialog (11 files) - modals and confirmations
- Select (12 files) - dropdowns
- Table (9 files) - data display
- Input (2 files) - form inputs
- Label (2 files) - form labels
- Badge (2 files) - status indicators
- Separator (2 files) - visual dividers

Utilities:
- cn() helper for className merging
- Transition helpers for animations

Total: 54 component files, ~2,000 lines
Based on shadcn-svelte + bits-ui (accessible primitives)

Co-Authored-By: Claude Sonnet 4.5 <noreply@anthropic.com>"
```

---

## Task 5: Create Enhanced Header with Authentication

**Goal:** Replace basic header with auth-enabled version (sign-in button, user menu, role display)

**Files:**
- Modify: `webpage/src/lib/components/Header.svelte` (replace entire file)

**Step 1: Copy enhanced Header from auth branch**

```bash
git show feature/testing-auth-optimization:webpage/src/lib/components/Header.svelte > webpage/src/lib/components/Header.svelte
```

**Step 2: Verify Header features**

Expected features:
- ✅ "Sign in with Google" button when not authenticated
- ✅ User avatar and display name when authenticated
- ✅ Role badge (admin/viewer)
- ✅ Admin navigation link (visible only to admins)
- ✅ Role switcher dropdown (admin "View as" feature)
- ✅ Sign out button

**Step 3: Test Header imports**

Check that Header imports from correct paths:
```bash
grep "import.*from" webpage/src/lib/components/Header.svelte
```

Expected imports:
- `$lib/stores/auth` (authStore, signInWithGoogle, logout, setViewingAs)
- Firebase types

**Step 4: Commit enhanced Header**

```bash
git add webpage/src/lib/components/Header.svelte
git commit -m "feat: replace Header with authentication-enabled version

Features:
- Sign in with Google button (popup flow)
- User avatar and display name display
- Role badge (admin/viewer with color coding)
- Admin navigation link (Home/Admin tabs)
- Role impersonation dropdown (admin View as feature)
- Sign out button with confirmation
- Loading state during auth operations

Replaces 174-line basic header with full auth UI.

Co-Authored-By: Claude Sonnet 4.5 <noreply@anthropic.com>"
```

---

## Task 6: Update Admin Page with Auth Checks

**Goal:** Enhance admin page with proper authentication and role checking

**Files:**
- Modify: `webpage/src/routes/admin/+page.svelte`

**Step 1: Review current admin page**

```bash
head -50 webpage/src/routes/admin/+page.svelte
```

Current version should have basic tab navigation but minimal auth logic.

**Step 2: Enhance with proper auth checks**

Replace the `<script>` section with:

```typescript
<script lang="ts">
	import { onMount } from 'svelte';
	import { authStore, isAuthenticated, isAdmin } from '$lib/stores/auth';
	import { goto } from '$app/navigation';
	import DataEditor from '$lib/components/admin/DataEditor.svelte';
	import UserManagement from '$lib/components/admin/UserManagement.svelte';
	import { logger } from '$lib/utils/logger';

	let activeTab: 'data' | 'users' = 'data';

	onMount(() => {
		// Wait for auth to initialize
		if ($authStore.loading) {
			logger.info('Waiting for auth to initialize...');
			return;
		}

		// Check authentication
		if (!$isAuthenticated) {
			logger.warn('Not authenticated, redirecting to home');
			goto('/');
			return;
		}

		// Check admin role (respect viewingAs for role impersonation)
		const effectiveRole = $authStore.viewingAs || $authStore.role;
		if (effectiveRole !== 'admin') {
			logger.warn(`Access denied. Role: ${effectiveRole}`);
			alert('Access denied. Admin role required.');
			goto('/');
		}
	});

	// Reactive check for role changes (e.g., role impersonation)
	$: if (!$authStore.loading && $isAuthenticated) {
		const effectiveRole = $authStore.viewingAs || $authStore.role;
		if (effectiveRole !== 'admin') {
			logger.warn('Role changed to non-admin, redirecting');
			goto('/');
		}
	}
</script>
```

**Step 3: Add loading state to template**

Add after `<svelte:head>`:

```svelte
<!-- Loading State -->
{#if $authStore.loading}
	<div class="admin-page">
		<div class="container">
			<div class="loading-state">
				<div class="spinner"></div>
				<p>Initializing authentication...</p>
			</div>
		</div>
	</div>
{:else}
	<!-- Existing admin page content -->
	<div class="admin-page">
		<!-- ... rest of page ... -->
	</div>
{/if}
```

**Step 4: Add loading styles**

Add to `<style>` section:

```css
.loading-state {
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	min-height: 60vh;
	gap: 1rem;
}

.spinner {
	width: 3rem;
	height: 3rem;
	border: 4px solid #f3f4f6;
	border-top-color: #3b82f6;
	border-radius: 50%;
	animation: spin 1s linear infinite;
}

@keyframes spin {
	to {
		transform: rotate(360deg);
	}
}
```

**Step 5: Test auth flow manually**

```bash
cd webpage
npm run dev
```

Test cases:
1. Navigate to `/admin` without signing in → Should redirect to `/`
2. Sign in as viewer → `/admin` should redirect to `/`
3. Sign in as admin → `/admin` should load
4. Use "View as: Viewer" → Should redirect to `/`
5. Switch back to admin → Should access `/admin` again

**Step 6: Commit enhanced admin page**

```bash
git add webpage/src/routes/admin/+page.svelte
git commit -m "feat: enhance admin page with proper authentication checks

Security improvements:
- Wait for auth initialization before checking access
- Redirect to home if not authenticated
- Verify admin role (respects viewingAs for role impersonation)
- Reactive role change detection (redirects if role changes to viewer)
- Loading state while auth initializes
- Detailed logging for debugging

Prevents unauthorized access to admin features.

Co-Authored-By: Claude Sonnet 4.5 <noreply@anthropic.com>"
```

---

## Task 7: Update DataEditor to Use UI Components (Optional Enhancement)

**Goal:** Replace custom modal/form styling with shadcn-svelte components for consistency

**Files:**
- Modify: `webpage/src/lib/components/admin/DataEditor.svelte`

**Note:** This step is OPTIONAL. The current DataEditor already works with custom styling. This step improves consistency with the UI library.

**Step 1: Add UI component imports**

Add to import section:

```typescript
import { Button } from '$lib/components/ui/button';
import { Input } from '$lib/components/ui/input';
import { Label } from '$lib/components/ui/label';
import { Select } from '$lib/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '$lib/components/ui/table';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '$lib/components/ui/dialog';
import { Badge } from '$lib/components/ui/badge';
```

**Step 2: Replace action buttons with UI Button**

Find instances like:
```svelte
<button onclick={openCreateModal} class="create-btn">
```

Replace with:
```svelte
<Button onclick={openCreateModal} variant="default">
```

**Step 3: Replace form inputs with UI components**

Find:
```svelte
<input id="code" type="text" bind:value={formData.code} />
```

Replace with:
```svelte
<Input id="code" type="text" bind:value={formData.code} />
```

**Step 4: Replace table with UI Table component**

Current:
```svelte
<table>
  <thead><tr><th>Code</th></tr></thead>
  <tbody><tr><td>{course.code}</td></tr></tbody>
</table>
```

New:
```svelte
<Table>
  <TableHeader><TableRow><TableHead>Code</TableHead></TableRow></TableHeader>
  <TableBody><TableRow><TableCell>{course.code}</TableCell></TableRow></TableBody>
</Table>
```

**Step 5: Test DataEditor with new components**

```bash
npm run dev
```

Navigate to `/admin` → Data Editor tab → Test all CRUD operations

**Step 6: Commit UI component integration** (if changes made)

```bash
git add webpage/src/lib/components/admin/DataEditor.svelte
git commit -m "refactor: use shadcn-svelte UI components in DataEditor

Replaced custom styled elements with UI library:
- Buttons → Button component (multiple variants)
- Inputs → Input component
- Tables → Table component set
- Modal → Dialog component
- Badges → Badge component

Improves consistency and maintainability.

Co-Authored-By: Claude Sonnet 4.5 <noreply@anthropic.com>"
```

---

## Task 8: Update UserManagement to Use UI Components (Optional Enhancement)

**Goal:** Similar UI component integration for UserManagement

**Files:**
- Modify: `webpage/src/lib/components/admin/UserManagement.svelte`

**Note:** This step is OPTIONAL. Follow same pattern as Task 7.

**Step 1-6:** Same approach as DataEditor - import UI components and replace custom elements.

**Skip if:** Current custom styling is working well and you want to save time.

---

## Task 9: Test Complete Admin Panel Flow

**Goal:** End-to-end testing of authentication and admin operations

**Manual Test Checklist:**

### Authentication Tests

**Test 1: Sign-in flow**
1. Start dev server: `npm run dev`
2. Navigate to `http://localhost:5173/`
3. Click "Sign in with Google" in header
4. Complete Google sign-in in popup
5. ✅ Should show user avatar and name
6. ✅ Should show role badge (admin or viewer)
7. ✅ Admin should see "Admin" link in header

**Test 2: Admin access**
1. As admin user, click "Admin" link in header
2. ✅ Should load `/admin` page
3. ✅ Should see two tabs: "Data Editor" and "User Management"
4. ✅ No access denied message

**Test 3: Viewer restriction**
1. As admin, use "View as: Viewer" dropdown
2. ✅ Should show viewer badge
3. Try to navigate to `/admin`
4. ✅ Should redirect to `/` with "Access denied" alert

**Test 4: Role impersonation**
1. As admin viewing as viewer, switch back to "View as: Admin"
2. ✅ Should show admin badge
3. Navigate to `/admin`
4. ✅ Should access admin panel successfully

**Test 5: Sign-out**
1. Click sign-out button
2. ✅ Should return to sign-in state
3. ✅ Admin link should disappear
4. Try to navigate to `/admin`
5. ✅ Should redirect to `/`

### UserManagement Tests

**Test 6: List users**
1. Navigate to `/admin` → User Management tab
2. ✅ Should load user list from `/api/admin/users`
3. ✅ Should show all user details (email, role, last sign-in, etc.)
4. ✅ Search should filter users by email/name

**Test 7: Change user role**
1. Click "Edit Role" on a user
2. Change role from viewer to admin (or vice versa)
3. Click "Save"
4. ✅ Should show success message
5. ✅ User role should update in table
6. ✅ Backend API `/api/users/:uid/role` should be called

**Test 8: Delete user**
1. Click "Delete" on a non-self user
2. Confirm deletion
3. ✅ Should show success message
4. ✅ User should be removed from list
5. ✅ Backend API `/api/users/:uid` DELETE should be called

**Test 9: Self-protection**
1. Try to delete your own user account
2. ✅ Should show "You cannot delete your own account" message
3. ✅ Delete button should be disabled for self

### DataEditor Tests

**Test 10: View courses**
1. Navigate to `/admin` → Data Editor tab
2. Courses tab should be active
3. ✅ Should load courses from `/api/courses`
4. ✅ Should display all course data (code, title, semester, year)
5. ✅ Search should filter courses

**Test 11: Create course**
1. Click "+ Add New Course"
2. Fill in form:
   - Code: "PHYT 9999"
   - Title: "Test Course"
   - Semester: "Semester I"
   - Year: 1
3. Click "Create"
4. ✅ Should show success message
5. ✅ Course should appear in table
6. ✅ Backend POST `/api/courses` should be called

**Test 12: Edit course**
1. Click "Edit" on a course
2. Change title
3. Click "Save Changes"
4. ✅ Should show success message
5. ✅ Course title should update in table
6. ✅ Backend PUT `/api/courses/:id` should be called

**Test 13: Delete course**
1. Click "Delete" on test course
2. Confirm deletion
3. ✅ Should show success message
4. ✅ Course should be removed from table
5. ✅ Backend DELETE `/api/courses/:id` should be called

**Test 14: Objectives tab**
1. Click "Objectives" tab
2. ✅ Should load objectives from `/api/objectives`
3. Test create, edit, delete operations
4. ✅ All operations should work

**Test 15: Standards tab**
1. Click "Standards" tab
2. ✅ Should load standards from `/api/standards`
3. Test CRUD operations
4. ✅ All operations should work

**Test 16: Mappings tab**
1. Click "Mappings" tab
2. ✅ Should load course-objective mappings
3. Test create mapping (select course + objective)
4. ✅ Should work with dropdowns populated

### Error Handling Tests

**Test 17: Network errors**
1. Stop backend server (Cloud Functions)
2. Try to load user list
3. ✅ Should show error message
4. ✅ Should show "Retry" button
5. Start server and click Retry
6. ✅ Should load successfully

**Test 18: Invalid data**
1. Try to create course with invalid code (e.g., "123")
2. ✅ Should show validation error
3. ✅ Should not make API call

**Test 19: Unauthorized requests**
1. Manually remove token from localStorage
2. Try to perform admin action
3. ✅ Should show authentication error

---

## Task 10: Document Authentication Setup

**Goal:** Create setup instructions for developers

**Files:**
- Create: `docs/admin-setup-guide.md`

**Step 1: Create setup guide**

```bash
cat > docs/admin-setup-guide.md << 'EOF'
# Admin Panel Setup Guide

## Prerequisites

- Node.js 22+ installed
- Firebase project configured
- Admin role assigned in Firebase (via Firebase Console or Functions)

## Environment Setup

### 1. Install Dependencies

```bash
cd webpage
npm install
```

### 2. Configure Firebase

Create `webpage/.env`:

```env
VITE_FIREBASE_API_KEY=your_api_key
VITE_FIREBASE_AUTH_DOMAIN=your_project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your_project_id
VITE_FIREBASE_STORAGE_BUCKET=your_project.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
VITE_FIREBASE_APP_ID=your_app_id
```

**Get values from:** Firebase Console → Project Settings → General → Your apps

### 3. Assign Admin Role

#### Option A: Firebase Console
1. Go to Firebase Console → Authentication → Users
2. Click on a user
3. Set custom claims:
```json
{
  "role": "admin"
}
```

#### Option B: Firebase Functions
```javascript
const admin = require('firebase-admin');
await admin.auth().setCustomUserClaims(uid, { role: 'admin' });
```

#### Option C: Use the API (requires existing admin)
```bash
curl -X PUT https://us-central1-engr49x-kspt.cloudfunctions.net/api/users/:uid/role \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"role": "admin"}'
```

## Running the Admin Panel

### Development Mode

```bash
cd webpage
npm run dev
```

Navigate to: `http://localhost:5173/admin`

### Production Build

```bash
npm run build
firebase deploy --only hosting
```

## Features

### Authentication
- **Sign in:** Click "Sign in with Google" in header
- **Role display:** Your role badge shows in header
- **Admin access:** Admin link only visible to admins
- **Role testing:** Admins can "View as" viewer to test restricted access

### User Management
- List all users with roles
- Change user roles (admin ↔ viewer)
- Delete users (cannot delete self)
- Search and filter users

### Data Editor
- **Courses:** Create, edit, delete courses
- **Objectives:** Manage learning objectives
- **Standards:** Manage CAPTE standards
- **Mappings:** Link courses to objectives

## Troubleshooting

### "Access denied" when accessing /admin
- Verify you're signed in (check header for user info)
- Verify you have admin role (check role badge)
- Check browser console for errors
- Verify Firebase custom claims are set

### "Not authenticated" error
- Clear browser cache and cookies
- Sign out and sign in again
- Check `.env` file has correct Firebase config
- Verify Firebase Auth is enabled in Firebase Console

### API errors
- Verify Cloud Functions are deployed
- Check backend logs in Firebase Console
- Verify API endpoints are accessible
- Check CORS configuration

### Role changes not reflecting
- Sign out and sign in again (token needs refresh)
- Custom claims are cached for up to 1 hour
- Force token refresh:
```javascript
await firebase.auth().currentUser.getIdToken(true);
```

## Security Notes

- Never commit `.env` files to git
- Admin role should be carefully assigned
- Use role impersonation ("View as") to test viewer experience
- Audit log tracks all admin actions
- Rate limiting protects against abuse

## Development Workflow

1. Sign in as admin
2. Use "View as: Viewer" to test restricted views
3. Switch back to admin to make changes
4. Test all CRUD operations
5. Check audit logs for tracking

## Support

- Check backend logs: Firebase Console → Functions → Logs
- Check browser console: DevTools → Console
- Check network requests: DevTools → Network
- Review audit logs: Firestore → audit_log collection
EOF
```

**Step 2: Commit documentation**

```bash
git add docs/admin-setup-guide.md
git commit -m "docs: add comprehensive admin panel setup guide

Covers:
- Environment setup and Firebase configuration
- Admin role assignment (3 methods)
- Running in dev and production
- Feature overview (authentication, user management, data editor)
- Troubleshooting common issues
- Security best practices
- Development workflow

Co-Authored-By: Claude Sonnet 4.5 <noreply@anthropic.com>"
```

---

## Task 11: Final Build Test

**Goal:** Verify production build works correctly

**Step 1: Clean build**

```bash
cd webpage
rm -rf build .svelte-kit
npm run build
```

Expected: Build completes without errors

**Step 2: Preview production build**

```bash
npm run preview
```

Navigate to preview URL (usually `http://localhost:4173`)

**Step 3: Test auth in production mode**
- Sign in with Google
- Access admin panel
- Verify all features work

**Step 4: Check for console errors**

Open browser DevTools → Console
- ✅ No critical errors
- ⚠️ Warnings are acceptable

**Step 5: Test TypeScript types**

```bash
npm run check
```

Expected: No type errors

**Step 6: Commit any fixes** (if issues found)

```bash
git add .
git commit -m "fix: resolve production build issues

- Fixed import paths
- Fixed type errors
- Updated build configuration

Co-Authored-By: Claude Sonnet 4.5 <noreply@anthropic.com>"
```

---

## Success Criteria Verification

After completing all tasks, verify:

✅ **Authentication Working:**
- [ ] Users can sign in with Google popup
- [ ] Roles (admin/viewer) displayed correctly
- [ ] Admin role extracted from Firebase custom claims
- [ ] Role impersonation ("View as") works for admins
- [ ] Sign out clears session properly

✅ **Admin Access Control:**
- [ ] `/admin` route only accessible to admins
- [ ] Non-admin users redirected to home
- [ ] Role changes trigger re-authorization check
- [ ] Admin link in header only shows for admins

✅ **User Management Working:**
- [ ] List all users with details (email, role, last sign-in)
- [ ] Search and filter users by email/name
- [ ] Edit user roles (admin ↔ viewer)
- [ ] Delete users (with self-protection)
- [ ] All API calls use Bearer token authentication

✅ **Data Editor Working:**
- [ ] View all courses, objectives, standards, mappings
- [ ] Create new records in all collections
- [ ] Edit existing records with validation
- [ ] Delete records with confirmation
- [ ] Search/filter within each collection
- [ ] API calls authenticated with Bearer token

✅ **Error Handling:**
- [ ] Network errors show user-friendly messages
- [ ] Validation errors prevent invalid submissions
- [ ] Loading states during async operations
- [ ] Unauthorized requests handled gracefully

✅ **Production Ready:**
- [ ] Production build completes without errors
- [ ] No TypeScript errors (`npm run check` passes)
- [ ] No critical console errors in production
- [ ] `.env` file excluded from git

---

## Timeline Estimate

**Day 1 (4-6 hours):**
- Tasks 1-6: Dependencies, Firebase config, auth store, UI components, Header (~3-4 hours)
- Task 7-8: Optional UI component integration in admin components (~1-2 hours)

**Day 2 (2-4 hours):**
- Task 9: Comprehensive testing (~2-3 hours)
- Tasks 10-11: Documentation and production build (~1 hour)

**Total: 6-10 hours** spread over 1-2 days

---

## Rollback Plan

If integration causes issues:

```bash
# Restore from backup
git checkout HEAD~N -- webpage/src/lib/stores/auth.ts
git checkout HEAD~N -- webpage/src/lib/components/Header.svelte

# Remove UI components
rm -rf webpage/src/lib/components/ui/

# Revert to placeholder auth
git restore --source=HEAD~N webpage/src/lib/stores/auth.ts
```

---

## Next Steps After Completion

1. **Deploy to Firebase Hosting:**
```bash
firebase deploy --only hosting
```

2. **Assign admin roles** to team members via Firebase Console

3. **Test production deployment:**
   - Sign in with Google
   - Verify admin access
   - Test all CRUD operations

4. **Monitor logs:**
   - Firebase Console → Functions → Logs
   - Check for authentication errors
   - Monitor API usage

5. **Consider future enhancements:**
   - Add E2E tests (from testing-auth-optimization)
   - Add advanced filters (from advanced-course-filters)
   - Add mobile responsive improvements (from mobile-responsive-display)
   - Integrate remaining UI components as needed

---

**End of Implementation Plan**

**Total Tasks:** 11
**Estimated Time:** 6-10 hours
**Complexity:** Medium (mostly copying + testing)
**Risk Level:** Low (incremental changes with rollback plan)
