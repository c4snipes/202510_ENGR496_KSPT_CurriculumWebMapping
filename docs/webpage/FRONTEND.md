# Frontend Documentation

## Overview

The frontend is a web application that displays CAPTE standards data in an easy-to-read table format. It allows visitors to browse and search standards, while administrators can manage data, users, and view activity logs after logging in.

---

## File Structure

The frontend lives in the `webpage/src` folder and is organized like this:

```
webpage/src/
├── routes/              # Pages of the website
├── lib/                 # Reusable code
│   ├── components/      # UI pieces used across pages
│   ├── stores/          # Shared state (like login status)
│   ├── services/        # Business logic
│   └── utils/           # Helper functions
└── Config files at root # Settings for the build tools
```

### Routes (Pages)
Each folder in `routes/` becomes a page on the website:
- `/` - Home page with standards table
- `/admin` - Admin dashboard (requires login)

### Components (Reusable UI Pieces)
Svelte components are building blocks that can be used on multiple pages. They're like LEGO pieces for your website.

### Lib (Utilities and Services)
This folder contains the "behind the scenes" code that connects to Firebase, manages data, and provides helper functions.

---

## Main Files Explained

### Pages

**`routes/+layout.svelte`** - Wrapper for all pages
- Wraps around every page on the site
- Adds the Header navigation bar at the top
- Adds the Footer at the bottom
- Includes global styles (fonts, colors, spacing)
- Manages authentication state

**`routes/+page.svelte`** - Home page
- Shows the main standards table
- Includes filters and search functionality
- Displays key metrics and overview information
- Uses the `Standards.svelte` component to render the data

**`routes/admin/+page.svelte`** - Admin dashboard
- Requires login to access
- Shows admin management tools in tabs
- Includes user management, data editing, and audit logs

---

### Core Services

**`lib/firebase.ts`** - Connects to Firebase
- Sets up connection to Firebase (Google's backend service)
- Handles authentication (login/logout)
- Provides access to Firestore (database)
- Initialized once when the app starts

**`lib/api.ts`** - Talks to backend API
- Fetches standards data from the backend
- Handles error responses
- Uses caching to speed up repeat requests
- Main function: `fetchStandards()` gets all the standards data

**`lib/stores/auth.ts`** - Manages user login state
- Tracks whether a user is logged in
- Stores user information (email, ID)
- Checks if user is an admin
- Other components "subscribe" to this to know login status

---

### Main Components

**`components/Header.svelte`** - Top navigation bar
- Shows site logo and title
- Displays login/logout button
- Links to admin page (if logged in as admin)

**`components/Standards.svelte`** - Shows standards data
- Main table component displaying all standards
- Handles filtering, sorting, and pagination
- Shows expandable rows with detailed information
- Uses other components like `StandardRow`, `FilterBar`, and `Pagination`

**`components/admin/AdminManagement.svelte`** - Manages admin users
- Lists current admin users
- Allows adding/removing admin privileges
- Only accessible to current admins
- Communicates with backend via `adminService.ts`

**Other Key Components:**
- `FilterBar.svelte` - Search and filter controls
- `StandardRow.svelte` - Single row in standards table
- `Pagination.svelte` - Page navigation controls
- `Footer.svelte` - Bottom of page with credits/links

---

### Config Files

**`svelte.config.js`** - SvelteKit settings
- Configures the SvelteKit framework
- Sets up the Vite adapter for building
- Defines preprocessor options
- You rarely need to modify this

**`vite.config.ts`** - Build tool settings
- Configures Vite (the build tool)
- Sets up plugins
- Defines development server options
- Handles environment variables

---

## Quick Start

To run the frontend on your computer:

1. **Clone the repository**
   ```bash
   git clone <repository-url>
   cd 202510_ENGR496_KSPT
   ```

2. **Navigate to webpage folder**
   ```bash
   cd webpage
   ```

3. **Install dependencies**
   ```bash
   npm install
   ```

4. **Start development server**
   ```bash
   npm run dev
   ```

5. **Open in browser**
   - Visit `http://localhost:5173`
   - The page will auto-reload when you make changes

### Other useful commands:
- `npm run build` - Build for production
- `npm run preview` - Preview production build
- `npm run format` - Auto-format code with Prettier
- `npm run check` - Type-check TypeScript code

---

## Tech Stack

### Framework
- **SvelteKit** - Modern web framework (like React or Vue, but simpler)
  - Makes building interactive websites easier
  - Handles routing (URLs) automatically
  - Server-side rendering for fast page loads

### Build Tool
- **Vite** - Fast development server and bundler
  - Hot reload (instant updates when you save files)
  - Optimizes code for production
  - Much faster than older tools like Webpack

### Backend
- **Firebase** - Google's backend platform
  - **Authentication** - Handles user login/logout
  - **Firestore** - NoSQL database for storing data
  - **Hosting** - Deploys the website to the internet

### Styling
- **Tailwind CSS** - Utility-first CSS framework
  - Write styles directly in HTML using class names
  - Example: `class="text-blue-500 font-bold"`
  - No need to write custom CSS files for most things

### Languages
- **TypeScript** - JavaScript with type checking
  - Catches errors before runtime
  - Better code editor support (autocomplete, etc.)
  - Compiles to regular JavaScript

### UI Libraries
- **shadcn-svelte** - Pre-built UI components
  - Buttons, dialogs, tables, etc.
  - Accessible and customizable
  - Based on Radix UI primitives

---

## How Data Flows

1. **User visits homepage** → `+page.svelte` loads
2. **Page calls `fetchStandards()`** → `api.ts` makes request
3. **Backend returns data** → JSON with all standards
4. **Data passed to `Standards.svelte`** → Component displays table
5. **User applies filters** → Component re-renders with filtered data
6. **User clicks row** → Expands to show details

For admin features:
1. **User logs in** → `firebase.ts` authenticates
2. **Auth state stored** → `stores/auth.ts` updates
3. **Admin page accessible** → `admin/+page.svelte` loads
4. **Admin makes changes** → `adminService.ts` sends to backend
5. **Backend updates** → Changes reflected in Firestore
6. **Audit log created** → Action recorded for review

---

## Getting Help

- **SvelteKit Docs**: https://kit.svelte.dev/docs
- **Firebase Docs**: https://firebase.google.com/docs
- **Tailwind CSS Docs**: https://tailwindcss.com/docs
- **TypeScript Handbook**: https://www.typescriptlang.org/docs

---

## Common Tasks

### Adding a new page
1. Create new folder in `src/routes/` (e.g., `about/`)
2. Add `+page.svelte` file inside
3. Write your page content
4. It's automatically available at `/about`

### Creating a new component
1. Add `.svelte` file to `src/lib/components/`
2. Write component code
3. Import and use in pages: `import MyComponent from '$lib/components/MyComponent.svelte'`

### Styling with Tailwind
Just add class names to your HTML:
```svelte
<div class="bg-blue-500 text-white p-4 rounded">
  Hello, World!
</div>
```

### Accessing the database
```typescript
import { db } from '$lib/firebase';
import { collection, getDocs } from 'firebase/firestore';

const snapshot = await getDocs(collection(db, 'standards'));
const data = snapshot.docs.map(doc => doc.data());
```

---

## Notes

- Always run `npm run check` before committing to catch TypeScript errors
- The site uses server-side rendering, so some code runs on the server, some in the browser
- Environment variables go in `.env` file (not committed to git)
- Firebase config should never be committed to the repository
