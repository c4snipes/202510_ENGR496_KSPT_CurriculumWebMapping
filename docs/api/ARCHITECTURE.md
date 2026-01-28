# KSPT System Architecture

## Overview

The KSPT (CAPTE Standards Tracking) system is a full-stack web application built on Firebase services, with a SvelteKit frontend and Express API backend.

## System Architecture Diagram

```mermaid
graph TB
    subgraph "Client Layer"
        Browser[Web Browser]
        Mobile[Mobile Browser]
    end

    subgraph "CDN & Hosting"
        Hosting[Firebase Hosting<br/>Static Assets]
        CDN[Global CDN<br/>Edge Caching]
    end

    subgraph "Frontend Application"
        Svelte[SvelteKit App<br/>Svelte 5 + TypeScript]
        Router[SvelteKit Router<br/>Static Site]
        Components[UI Components<br/>shadcn-svelte]
        AuthStore[Auth Store<br/>Google OAuth]
    end

    subgraph "Firebase Services"
        Auth[Firebase Auth<br/>Google OAuth]
        Functions[Cloud Functions<br/>Express API]
        Firestore[Cloud Firestore<br/>NoSQL Database]
    end

    subgraph "Backend API Layer"
        Express[Express Router]
        CORS[CORS Middleware<br/>Origin Whitelist]
        RateLimit[Rate Limiter<br/>Firestore-backed]
        AuthMid[Auth Middleware<br/>Token Verification]
        Cache[In-Memory Cache<br/>5-minute TTL]
    end

    subgraph "Data Collections"
        Courses[courses<br/>Course data]
        Objectives[objectives<br/>Learning objectives]
        Standards[capte_standards_v2<br/>CAPTE standards]
        Mappings[course_objectives<br/>Relationships]
        AuditLog[audit_log<br/>Change tracking]
    end

    Browser --> CDN
    Mobile --> CDN
    CDN --> Hosting
    Hosting --> Svelte
    Svelte --> Router
    Router --> Components
    Components --> AuthStore
    AuthStore --> Auth

    Svelte -->|API Requests| Functions
    Functions --> Express
    Express --> CORS
    CORS --> RateLimit
    RateLimit --> AuthMid
    AuthMid --> Cache

    Cache --> Firestore
    Firestore --> Courses
    Firestore --> Objectives
    Firestore --> Standards
    Firestore --> Mappings
    Firestore --> AuditLog

    AuthMid --> Auth

    style Browser fill:#e1f5ff
    style Mobile fill:#e1f5ff
    style Hosting fill:#fff4e6
    style Functions fill:#fff4e6
    style Firestore fill:#e8f5e9
    style Auth fill:#f3e5f5
```

## Component Architecture

### Frontend Architecture

```mermaid
graph LR
    subgraph "Pages"
        Home[Home Page<br/>Overview.svelte]
        Admin[Admin Panel<br/>/admin/+page.svelte]
    end

    subgraph "Components"
        Standards[Standards.svelte<br/>Standard display]
        StandardRow[StandardRow.svelte<br/>Single standard]
        Filter[FilterBar.svelte<br/>Search & filters]
        DataEditor[DataEditor.svelte<br/>CRUD interface]
        UserMgmt[UserManagement.svelte<br/>User admin]
    end

    subgraph "UI Library"
        Button[Button]
        Card[Card]
        Dialog[Dialog]
        Table[Table]
        Select[Select]
        Input[Input]
    end

    subgraph "State Management"
        AuthStore[auth.ts<br/>Authentication]
        Filters[filters.ts<br/>Filter state]
    end

    subgraph "API Client"
        API[api.ts<br/>fetchFromAPI]
    end

    Home --> Standards
    Home --> Filter
    Standards --> StandardRow
    Admin --> DataEditor
    Admin --> UserMgmt

    DataEditor --> Table
    DataEditor --> Dialog
    DataEditor --> Button
    UserMgmt --> Table
    UserMgmt --> Select
    Filter --> Input

    DataEditor --> AuthStore
    UserMgmt --> AuthStore
    Standards --> API
    DataEditor --> API

    AuthStore -->|Firebase SDK| Auth[Firebase Auth]
    API -->|HTTP| Functions[Cloud Functions]

    style AuthStore fill:#f3e5f5
    style API fill:#fff4e6
```

### Data Flow Diagram

```mermaid
sequenceDiagram
    participant User
    participant Browser
    participant SvelteKit
    participant Firebase Auth
    participant Cloud Functions
    participant Firestore

    User->>Browser: Visit site
    Browser->>SvelteKit: Load static app
    SvelteKit->>Browser: Render UI

    User->>Browser: Click "Sign In"
    Browser->>Firebase Auth: signInWithGoogle()
    Firebase Auth->>Browser: Google OAuth popup
    User->>Firebase Auth: Approve in Google
    Firebase Auth->>Browser: ID Token + Custom Claims
    Browser->>SvelteKit: Update auth state

    User->>Browser: View courses
    Browser->>Cloud Functions: GET /courses
    Note over Cloud Functions: Check cache (5-min TTL)
    Cloud Functions->>Firestore: Query courses + objectives
    Firestore->>Cloud Functions: Course data
    Cloud Functions->>Browser: JSON response
    Browser->>SvelteKit: Update UI

    User->>Browser: Edit course (admin)
    Browser->>Cloud Functions: PUT /courses/ABC123<br/>Auth: Bearer <token>
    Cloud Functions->>Firebase Auth: Verify token
    Firebase Auth->>Cloud Functions: Token valid, role=admin
    Cloud Functions->>Firestore: Update course
    Cloud Functions->>Firestore: Log to audit_log
    Cloud Functions->>Cloud Functions: Invalidate cache
    Firestore->>Cloud Functions: Success
    Cloud Functions->>Browser: 200 OK
    Browser->>SvelteKit: Refresh data
```

## Technology Stack

### Frontend

| Component | Technology | Version | Purpose |
|-----------|-----------|---------|---------|
| Framework | SvelteKit | 2.x | Static site generation |
| UI Library | Svelte | 5.x | Reactive UI with runes |
| Styling | Tailwind CSS | 4.x | Utility-first CSS |
| Components | shadcn-svelte | Latest | Accessible UI components |
| Type Safety | TypeScript | 5.x | Static typing |
| Build Tool | Vite | 6.x | Fast development & builds |
| Auth SDK | Firebase JS SDK | 12.x | Client authentication |

### Backend

| Component | Technology | Version | Purpose |
|-----------|-----------|---------|---------|
| Runtime | Node.js | 22.x | JavaScript runtime |
| Functions | Firebase Functions | v1 | Serverless compute |
| Framework | Express | 4.x | REST API routing |
| Database | Cloud Firestore | Latest | NoSQL document database |
| Auth | Firebase Auth | Latest | User authentication |
| Admin SDK | Firebase Admin SDK | Latest | Backend auth verification |
| Validation | Zod | Latest | Schema validation |

### Infrastructure

| Component | Technology | Purpose |
|-----------|-----------|---------|
| Hosting | Firebase Hosting | Static file delivery with CDN |
| CI/CD | GitHub Actions | Automated testing & deployment |
| Version Control | Git/GitHub | Source control |

## Security Architecture

### Authentication Flow

```mermaid
graph TD
    A[User clicks Sign In] --> B[Firebase Auth Popup]
    B --> C[Google OAuth]
    C --> D{User Approves?}
    D -->|Yes| E[Firebase creates user]
    D -->|No| F[Return to app]
    E --> G[Admin assigns role]
    G --> H[Custom claims set]
    H --> I[User token includes role]
    I --> J[Frontend gets role from token]
    J --> K{Role?}
    K -->|admin| L[Full CRUD + User Management]
    K -->|viewer| N[Read-only access]
```

### Authorization Layers

1. **CORS Protection**
   - Whitelist of allowed origins
   - Blocks unauthorized domains
   - Located in: `functions/index.js:27-54`

2. **Rate Limiting**
   - 100 req/min for standard endpoints
   - 20 req/min for admin endpoints
   - Firestore-backed for distributed enforcement
   - Located in: `functions/middleware/rateLimiter.js`

3. **Authentication Middleware**
   - Verifies Firebase ID tokens
   - Extracts user info and role
   - Located in: `functions/middleware/auth.js:verifyToken`

4. **Role-Based Access Control**
   - `requireRole()` - Exact role match
   - `requireMinRole()` - Minimum role level
   - Located in: `functions/middleware/auth.js`

5. **Input Validation**
   - Zod schemas for all request bodies
   - Prevents invalid/malicious data
   - Located in: `functions/middleware/validation.js`

6. **Audit Logging**
   - All mutations logged to Firestore
   - Captures user, action, timestamp, original data
   - Located in: `functions/middleware/auth.js:auditLog`

## Data Model

### Collections

#### courses
```typescript
{
  id: string;              // Auto-generated
  code: string;            // e.g., "PT-501"
  name: string;            // e.g., "Clinical Anatomy"
  credits: number;         // e.g., 3
  objectives: string[];    // Array of objective IDs
  createdAt: Timestamp;
  createdBy: string;       // User UID
  updatedAt: Timestamp;
  updatedBy: string;       // User UID
}
```

#### objectives
```typescript
{
  id: string;              // Auto-generated
  code: string;            // e.g., "PLO-1"
  description: string;     // Full text
  createdAt: Timestamp;
  createdBy: string;
  updatedAt: Timestamp;
  updatedBy: string;
}
```

#### capte_standards_v2
```typescript
{
  id: string;              // Auto-generated
  standard_id: string;     // e.g., "4D1"
  text: string;            // Standard description
  category?: string;       // Optional category
  updatedAt: Timestamp;
  updatedBy: string;
}
```

#### course_objectives
```typescript
{
  id: string;              // Auto-generated
  courseId: string;        // Foreign key to courses
  objectiveId: string;     // Foreign key to objectives
  createdAt: Timestamp;
  createdBy: string;
  updatedAt: Timestamp;
  updatedBy: string;
}
```

#### audit_log
```typescript
{
  id: string;              // Auto-generated
  timestamp: Timestamp;
  userId: string;          // Who made the change
  userEmail: string;       // User's email
  action: string;          // create|update|delete|role_change
  collection: string;      // Which collection
  documentId: string;      // Which document
  originalData?: object;   // Snapshot before change
}
```

### Relationships

```mermaid
erDiagram
    COURSES ||--o{ COURSE_OBJECTIVES : has
    OBJECTIVES ||--o{ COURSE_OBJECTIVES : "mapped in"
    COURSES {
        string id PK
        string code
        string name
        number credits
        array objectives
    }
    OBJECTIVES {
        string id PK
        string code
        string description
    }
    COURSE_OBJECTIVES {
        string id PK
        string courseId FK
        string objectiveId FK
    }
    CAPTE_STANDARDS {
        string id PK
        string standard_id
        string text
        string category
    }
    AUDIT_LOG {
        string id PK
        timestamp timestamp
        string userId
        string action
        string collection
        string documentId
    }
```

## Performance Optimizations

### 1. Server-Side Caching
- **TTL**: 5 minutes
- **Implementation**: In-memory cache per Cloud Function instance
- **Invalidation**: Automatic on mutations
- **Cache keys**: courses, objectives, standards, courseObjectives
- **Location**: `functions/index.js:71-103`

### 2. Batch Queries
- **Problem**: N+1 queries when fetching courses with objectives
- **Solution**: Single `getAll()` batch query for all objectives
- **Impact**: Reduces 100+ queries to 2 queries for 100 courses
- **Location**: `functions/index.js:108-163`

### 3. CDN & Edge Caching
- **Provider**: Firebase Hosting + Google Cloud CDN
- **Cached**: All static assets (HTML, CSS, JS, images)
- **Edge locations**: 150+ globally
- **Cache control**: Set via `firebase.json`

### 4. Static Site Generation
- **Build time**: SvelteKit pre-renders all pages
- **Result**: No server-side rendering overhead
- **Deployment**: Pure static files to Firebase Hosting

## Scalability Considerations

### Current Limits
- Firebase Firestore: 1M reads/day (free tier)
- Cloud Functions: 2M invocations/month (free tier)
- Firebase Hosting: 10GB transfer/month (free tier)

### Scaling Strategy

**Phase 1** (Current): Free tier
- Supports ~1000 users/day
- 5-minute cache reduces reads by 60%

**Phase 2** (Growth): Blaze plan
- Pay-as-you-go pricing
- Auto-scales to millions of requests
- Increase cache TTL to 15 minutes

**Phase 3** (High scale): Optimizations
- CloudFlare CDN in front of Firebase
- Redis cache (Cloud Memorystore)
- Read replicas for Firestore
- WebSocket for real-time updates

## Monitoring & Observability

### Metrics Tracked
1. **Cloud Functions Logs**
   - Request/response logs
   - Error tracking
   - Performance timing
   - Located in: Google Cloud Console

2. **Firebase Performance Monitoring**
   - Page load times
   - API response times
   - Network requests
   - Located in: Firebase Console

3. **Audit Logs**
   - All data mutations
   - User actions
   - Role changes
   - Located in: Firestore `audit_log` collection

### Error Handling

```mermaid
graph TD
    A[API Request] --> B{Validation}
    B -->|Invalid| C[400 Bad Request]
    B -->|Valid| D{Authentication}
    D -->|No token| E[401 Unauthorized]
    D -->|Invalid token| E
    D -->|Valid| F{Authorization}
    F -->|Insufficient role| G[403 Forbidden]
    F -->|Authorized| H{Rate Limit}
    H -->|Exceeded| I[429 Too Many Requests]
    H -->|OK| J{Business Logic}
    J -->|Error| K[500 Internal Error]
    J -->|Success| L[200 OK / 201 Created]

    C --> M[Log Error]
    E --> M
    G --> M
    I --> M
    K --> M
```

## Deployment Architecture

### CI/CD Pipeline

```mermaid
graph LR
    A[Git Push] --> B[GitHub Actions]
    B --> C{Branch?}
    C -->|PR| D[Run Tests]
    C -->|main| E[Build & Deploy]
    D --> F[svelte-check]
    D --> G[npm run build]
    F --> H{Pass?}
    G --> H
    H -->|Yes| I[Merge OK]
    H -->|No| J[Block merge]
    E --> K[Build SvelteKit]
    E --> L[Install Functions]
    K --> M[Deploy Hosting]
    L --> N[Deploy Functions]
    M --> O[Live on Firebase]
    N --> O
```

### Environments

| Environment | Branch | URL | Purpose |
|------------|--------|-----|---------|
| Production | `main` | https://engr49x-kspt.web.app | Live site |
| Local Dev | any | http://localhost:5173 | Development |

## Security Best Practices

### 1. Secret Management
- API keys in environment variables (`.env`)
- Never committed to git (`.gitignore`)
- Firebase config uses public keys (safe to expose)

### 2. CORS Configuration
- Whitelist specific origins only
- No `*` wildcard allowed
- Production domains + localhost for dev

### 3. Input Validation
- All request bodies validated with Zod schemas
- SQL injection not possible (NoSQL database)
- XSS prevention via Svelte auto-escaping

### 4. Authentication
- Google OAuth (no password management)
- JWT tokens with custom claims
- Token verification on every protected endpoint

### 5. Authorization
- Role-based access control (RBAC)
- Three roles: viewer, editor, admin
- Middleware enforces permissions

### 6. Audit Trail
- All mutations logged
- Cannot be deleted by admins
- Includes before/after snapshots

## Future Enhancements

### Short Term
1. Enhanced admin panel UI with auth integration ✅ (In Progress)
2. Role impersonation ("View as" feature) ✅ (Implemented)
3. End-to-end testing with Playwright
4. Documentation site generation

### Medium Term
1. Real-time collaborative editing
2. Advanced search with full-text indexing
3. Data export/import workflows
4. Notification system for changes

### Long Term
1. Mobile app (React Native)
2. Offline-first architecture
3. Advanced analytics dashboard
4. Multi-tenant support
