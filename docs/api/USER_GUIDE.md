# KSPT API User Guide

Complete guide to using the KSPT Accreditation Tracking API.

## Table of Contents

- [Quick Start](#quick-start)
- [Authentication](#authentication)
- [Common Operations](#common-operations)
- [Code Examples](#code-examples)
- [Error Handling](#error-handling)
- [Rate Limiting](#rate-limiting)
- [Best Practices](#best-practices)

## Quick Start

### Base URL

```
https://us-central1-engr49x-kspt.cloudfunctions.net/api
```

### Your First API Call

```bash
# Get all courses (no authentication required)
curl https://us-central1-engr49x-kspt.cloudfunctions.net/api/courses
```

### Response Format

All responses are JSON with this structure:

```typescript
// Successful GET request
{
  "id": "ABC123",
  "code": "PT-501",
  "name": "Clinical Anatomy",
  ...
}

// Successful mutation (POST/PUT/DELETE)
{
  "success": true,
  "message": "Course created successfully",
  "id": "ABC123"  // For POST requests
}

// Error response
{
  "error": "Validation failed",
  "details": [...]
}
```

## Authentication

### Getting Started with Google OAuth

1. **Sign in to the web app**: https://engr49x-kspt.web.app
2. **Click "Sign In with Google"**
3. **Open browser DevTools** → Console
4. **Copy your ID token**:

```javascript
// Run in browser console after signing in
firebase.auth().currentUser.getIdToken().then(token => {
  console.log('Your token:', token);
  navigator.clipboard.writeText(token);  // Copies to clipboard
});
```

### Using Your Token

Include the token in the `Authorization` header:

```bash
curl -X POST https://us-central1-engr49x-kspt.cloudfunctions.net/api/courses \
  -H "Authorization: Bearer YOUR_TOKEN_HERE" \
  -H "Content-Type: application/json" \
  -d '{"code":"PT-501","name":"Clinical Anatomy","credits":3}'
```

### Token Expiration

Firebase ID tokens expire after **1 hour**. When you get a 401 error, refresh your token:

```javascript
// In browser console
firebase.auth().currentUser.getIdToken(true).then(token => {
  console.log('Refreshed token:', token);
});
```

## Common Operations

### 1. List All Courses

Get all courses with expanded objectives.

```bash
curl https://us-central1-engr49x-kspt.cloudfunctions.net/api/courses
```

**Response**:
```json
[
  {
    "id": "ABC123",
    "code": "PT-501",
    "name": "Clinical Anatomy",
    "credits": 3,
    "objectives": ["obj1", "obj2"],
    "objectives_expanded": [
      {
        "code": "PLO-1",
        "description": "Apply anatomical knowledge to clinical scenarios"
      }
    ],
    "createdAt": "2024-01-15T10:00:00Z",
    "updatedAt": "2024-01-22T14:30:00Z"
  }
]
```

### 2. Create a Course (Editor/Admin)

```bash
curl -X POST https://us-central1-engr49x-kspt.cloudfunctions.net/api/courses \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "code": "PT-502",
    "name": "Biomechanics",
    "credits": 4,
    "objectives": ["obj1", "obj2", "obj3"]
  }'
```

**Response**:
```json
{
  "success": true,
  "id": "DEF456",
  "message": "Course created successfully"
}
```

### 3. Update a Course (Editor/Admin)

```bash
curl -X PUT https://us-central1-engr49x-kspt.cloudfunctions.net/api/courses/ABC123 \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "code": "PT-501",
    "name": "Advanced Clinical Anatomy",
    "credits": 4,
    "objectives": ["obj1", "obj2", "obj3"]
  }'
```

**Response**:
```json
{
  "success": true,
  "message": "Course updated successfully"
}
```

### 4. Delete a Course (Admin Only)

```bash
curl -X DELETE https://us-central1-engr49x-kspt.cloudfunctions.net/api/courses/ABC123 \
  -H "Authorization: Bearer YOUR_TOKEN"
```

**Response**:
```json
{
  "success": true,
  "message": "Course deleted successfully"
}
```

### 5. List Users (Admin Only)

```bash
curl https://us-central1-engr49x-kspt.cloudfunctions.net/api/admin/users \
  -H "Authorization: Bearer YOUR_TOKEN"
```

**Response**:
```json
{
  "success": true,
  "count": 3,
  "users": [
    {
      "uid": "abc123",
      "email": "admin@example.com",
      "displayName": "Admin User",
      "role": "admin",
      "emailVerified": true,
      "disabled": false,
      "createdAt": "2024-01-15T10:00:00Z",
      "lastSignIn": "2024-01-22T14:30:00Z"
    }
  ]
}
```

### 6. Change User Role (Admin Only)

```bash
curl -X PUT https://us-central1-engr49x-kspt.cloudfunctions.net/api/users/USER_UID/role \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"role": "editor"}'
```

**Response**:
```json
{
  "success": true,
  "message": "Role updated from 'viewer' to 'editor' for user john@example.com",
  "user": {
    "uid": "abc123",
    "email": "john@example.com",
    "oldRole": "viewer",
    "newRole": "editor"
  }
}
```

### 7. Export Data as CSV (Admin Only)

```bash
curl https://us-central1-engr49x-kspt.cloudfunctions.net/api/export/courses \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -o courses_export.csv
```

Available collections: `courses`, `objectives`, `standards`, `course_objectives`, `audit_log`

### 8. Query Audit Logs (Admin Only)

```bash
# Get all audit logs
curl https://us-central1-engr49x-kspt.cloudfunctions.net/api/audit-log \
  -H "Authorization: Bearer YOUR_TOKEN"

# Filter by collection
curl "https://us-central1-engr49x-kspt.cloudfunctions.net/api/audit-log?collection=courses" \
  -H "Authorization: Bearer YOUR_TOKEN"

# Filter by action
curl "https://us-central1-engr49x-kspt.cloudfunctions.net/api/audit-log?action=delete" \
  -H "Authorization: Bearer YOUR_TOKEN"

# Pagination
curl "https://us-central1-engr49x-kspt.cloudfunctions.net/api/audit-log?limit=50&startAfter=1705933200000" \
  -H "Authorization: Bearer YOUR_TOKEN"
```

**Response**:
```json
{
  "success": true,
  "count": 15,
  "logs": [
    {
      "id": "log123",
      "timestamp": 1705933200000,
      "userId": "user123",
      "userEmail": "admin@example.com",
      "action": "update",
      "collection": "courses",
      "documentId": "ABC123",
      "originalData": {
        "code": "PT-501",
        "name": "Clinical Anatomy"
      }
    }
  ],
  "pagination": {
    "limit": 50,
    "hasMore": false,
    "nextCursor": null
  }
}
```

## Code Examples

### JavaScript/TypeScript (Browser)

```typescript
import { initializeApp } from 'firebase/app';
import { getAuth, signInWithPopup, GoogleAuthProvider } from 'firebase/auth';

// Initialize Firebase (use your config)
const app = initializeApp({ /* config */ });
const auth = getAuth(app);
const provider = new GoogleAuthProvider();

// Sign in
async function signIn() {
  const result = await signInWithPopup(auth, provider);
  const token = await result.user.getIdToken();
  return token;
}

// API call with authentication
async function createCourse(courseData) {
  const token = await auth.currentUser.getIdToken();

  const response = await fetch(
    'https://us-central1-engr49x-kspt.cloudfunctions.net/api/courses',
    {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(courseData)
    }
  );

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'API request failed');
  }

  return await response.json();
}

// Usage
const newCourse = await createCourse({
  code: 'PT-502',
  name: 'Biomechanics',
  credits: 4,
  objectives: ['obj1', 'obj2']
});

console.log('Created course:', newCourse.id);
```

### Python

```python
import requests
import json

# Your Firebase ID token
TOKEN = "your_firebase_id_token_here"
BASE_URL = "https://us-central1-engr49x-kspt.cloudfunctions.net/api"

def create_course(course_data):
    """Create a new course"""
    headers = {
        'Authorization': f'Bearer {TOKEN}',
        'Content-Type': 'application/json'
    }

    response = requests.post(
        f'{BASE_URL}/courses',
        headers=headers,
        json=course_data
    )

    response.raise_for_status()
    return response.json()

def get_courses():
    """Get all courses (no auth required)"""
    response = requests.get(f'{BASE_URL}/courses')
    response.raise_for_status()
    return response.json()

# Usage
courses = get_courses()
print(f'Found {len(courses)} courses')

new_course = create_course({
    'code': 'PT-502',
    'name': 'Biomechanics',
    'credits': 4,
    'objectives': ['obj1', 'obj2']
})
print(f"Created course: {new_course['id']}")
```

### Node.js

```javascript
const fetch = require('node-fetch');
const admin = require('firebase-admin');

// Initialize Firebase Admin SDK
admin.initializeApp({
  credential: admin.credential.applicationDefault()
});

const BASE_URL = 'https://us-central1-engr49x-kspt.cloudfunctions.net/api';

async function createCourse(courseData) {
  // Get a token for a service account or user
  const token = await admin.auth().createCustomToken('user-uid');

  const response = await fetch(`${BASE_URL}/courses`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(courseData)
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'API request failed');
  }

  return await response.json();
}

// Usage
(async () => {
  const newCourse = await createCourse({
    code: 'PT-502',
    name: 'Biomechanics',
    credits: 4,
    objectives: ['obj1', 'obj2']
  });

  console.log('Created course:', newCourse.id);
})();
```

## Error Handling

### HTTP Status Codes

| Code | Meaning | Cause | Solution |
|------|---------|-------|----------|
| 200 | OK | Request successful | - |
| 201 | Created | Resource created | - |
| 400 | Bad Request | Invalid request data | Check validation errors in response |
| 401 | Unauthorized | Missing/invalid token | Include valid Bearer token |
| 403 | Forbidden | Insufficient permissions | Request admin to upgrade your role |
| 404 | Not Found | Resource doesn't exist | Check document ID |
| 429 | Too Many Requests | Rate limit exceeded | Wait and retry |
| 500 | Internal Server Error | Server error | Retry or contact support |

### Common Error Responses

#### Validation Error (400)
```json
{
  "error": "Validation failed",
  "details": [
    {
      "path": ["code"],
      "message": "Required"
    },
    {
      "path": ["credits"],
      "message": "Expected number, received string"
    }
  ]
}
```

#### Authentication Error (401)
```json
{
  "error": "Unauthorized",
  "message": "No authorization header found"
}
```

#### Permission Error (403)
```json
{
  "error": "Forbidden",
  "message": "Requires role: admin. You have role: viewer"
}
```

#### Rate Limit Error (429)
```json
{
  "error": "Too Many Requests",
  "message": "Rate limit exceeded. Please try again later.",
  "retryAfter": 60
}
```

### Error Handling Best Practices

```typescript
async function apiCall(url, options) {
  try {
    const response = await fetch(url, options);

    // Handle non-2xx responses
    if (!response.ok) {
      const error = await response.json();

      switch (response.status) {
        case 401:
          // Token expired - refresh and retry
          const newToken = await refreshToken();
          options.headers['Authorization'] = `Bearer ${newToken}`;
          return await fetch(url, options);

        case 403:
          // Insufficient permissions
          throw new Error('You do not have permission for this action');

        case 429:
          // Rate limited - wait and retry
          const retryAfter = error.retryAfter || 60;
          await new Promise(resolve => setTimeout(resolve, retryAfter * 1000));
          return await fetch(url, options);

        default:
          throw new Error(error.message || 'API request failed');
      }
    }

    return await response.json();
  } catch (error) {
    console.error('API call failed:', error);
    throw error;
  }
}
```

## Rate Limiting

### Limits

| Endpoint Type | Limit | Window |
|--------------|-------|--------|
| Standard (GET, POST, PUT, DELETE) | 100 requests | per minute |
| Admin (user management, role changes) | 20 requests | per minute |

### Rate Limit Headers

Response headers indicate your current limit status:

```
X-RateLimit-Limit: 100
X-RateLimit-Remaining: 85
X-RateLimit-Reset: 1705933200
```

### Handling Rate Limits

```typescript
async function apiCallWithRetry(url, options, maxRetries = 3) {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const response = await fetch(url, options);

    if (response.status === 429) {
      if (attempt === maxRetries) {
        throw new Error('Rate limit exceeded after retries');
      }

      // Exponential backoff
      const delay = Math.min(1000 * Math.pow(2, attempt), 30000);
      console.log(`Rate limited, retrying in ${delay}ms...`);
      await new Promise(resolve => setTimeout(resolve, delay));
      continue;
    }

    return response;
  }
}
```

## Best Practices

### 1. Cache Responses

The API has server-side caching (5-minute TTL). Additionally cache on client:

```typescript
class APIClient {
  private cache = new Map();
  private cacheTTL = 5 * 60 * 1000; // 5 minutes

  async getCached(key, fetcher) {
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.timestamp < this.cacheTTL) {
      return cached.data;
    }

    const data = await fetcher();
    this.cache.set(key, { data, timestamp: Date.now() });
    return data;
  }

  async getCourses() {
    return this.getCached('courses', () =>
      fetch(`${BASE_URL}/courses`).then(r => r.json())
    );
  }
}
```

### 2. Batch Operations

Instead of multiple single requests, batch when possible:

```typescript
// ❌ Bad: Multiple sequential requests
for (const courseData of courses) {
  await createCourse(courseData);  // 10 courses = 10 requests
}

// ✅ Better: Parallel requests
await Promise.all(
  courses.map(courseData => createCourse(courseData))
);

// ✅ Best: Use a batch endpoint (if available)
await createCoursesBatch(courses);  // 1 request
```

### 3. Handle Token Expiration

```typescript
class AuthenticatedAPIClient {
  private token: string | null = null;
  private tokenExpiry: number = 0;

  async getToken() {
    // Refresh if expired or expiring soon (5 min buffer)
    if (!this.token || Date.now() > this.tokenExpiry - 5 * 60 * 1000) {
      this.token = await firebase.auth().currentUser.getIdToken(true);
      this.tokenExpiry = Date.now() + 55 * 60 * 1000; // 55 minutes
    }
    return this.token;
  }

  async apiCall(url, options = {}) {
    const token = await this.getToken();
    return fetch(url, {
      ...options,
      headers: {
        ...options.headers,
        'Authorization': `Bearer ${token}`
      }
    });
  }
}
```

### 4. Implement Retry Logic

```typescript
async function fetchWithRetry(url, options, retries = 3) {
  for (let i = 0; i < retries; i++) {
    try {
      const response = await fetch(url, options);

      if (response.ok) {
        return response;
      }

      // Don't retry client errors (4xx)
      if (response.status >= 400 && response.status < 500) {
        throw new Error(`Client error: ${response.status}`);
      }

      // Retry server errors (5xx) with exponential backoff
      if (i < retries - 1) {
        const delay = Math.min(1000 * Math.pow(2, i), 10000);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    } catch (error) {
      if (i === retries - 1) throw error;
    }
  }
}
```

### 5. Validate Before Sending

```typescript
import { z } from 'zod';

const courseSchema = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
  credits: z.number().min(0),
  objectives: z.array(z.string()).optional()
});

async function createCourse(courseData) {
  // Validate locally before sending
  const validated = courseSchema.parse(courseData);

  return fetch(`${BASE_URL}/courses`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(validated)
  });
}
```

### 6. Monitor Usage

```typescript
class MonitoredAPIClient {
  private metrics = {
    totalRequests: 0,
    successfulRequests: 0,
    failedRequests: 0,
    averageLatency: 0
  };

  async request(url, options) {
    const start = Date.now();
    this.metrics.totalRequests++;

    try {
      const response = await fetch(url, options);
      const latency = Date.now() - start;

      // Update metrics
      this.metrics.averageLatency =
        (this.metrics.averageLatency * (this.metrics.totalRequests - 1) + latency)
        / this.metrics.totalRequests;

      if (response.ok) {
        this.metrics.successfulRequests++;
      } else {
        this.metrics.failedRequests++;
      }

      return response;
    } catch (error) {
      this.metrics.failedRequests++;
      throw error;
    }
  }

  getMetrics() {
    return {
      ...this.metrics,
      successRate: (this.metrics.successfulRequests / this.metrics.totalRequests) * 100
    };
  }
}
```

## Next Steps

- **API Reference**: See [OpenAPI Specification](./openapi.yaml)
- **Architecture**: Read [Architecture Documentation](./ARCHITECTURE.md)
- **Interactive Docs**: Visit the Swagger UI at `/docs` (when deployed)
- **Examples**: Check the [/examples](./examples) directory for more code samples

## Support

- **Issues**: Report bugs at https://github.com/RBASOE-Class-Projects/202510_ENGR496_KSPT/issues
- **Documentation**: https://engr49x-kspt.web.app
- **Source Code**: https://github.com/RBASOE-Class-Projects/202510_ENGR496_KSPT
