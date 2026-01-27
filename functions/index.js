import { https } from "firebase-functions/v1";
import { https } from "firebase-functions/v1";
import express from "express";
import cors from "cors";
import admin from "firebase-admin";

if (!admin.apps.length) {
  admin.initializeApp();
}
const db = admin.firestore();

const app = express();
app.use(cors({ origin: true }));

// TTL Cache implementation
function createTTLCache(ttlMs) {
  const map = new Map();

  return {
    get(key) {
      const entry = map.get(key);
      if (!entry) return null;
      if (Date.now() > entry.expiresAt) {
        map.delete(key);
        return null;
      }
      return entry.value;
    },
    set(key, value) {
      map.set(key, { value, expiresAt: Date.now() + ttlMs });
    },
    delete(key) {
      map.delete(key);
    },
    clear() {
      map.clear();
    }
  };
}

const OBJECTIVE_TTL_MS = 10 * 60 * 1000;
const STANDARD_TTL_MS = 10 * 60 * 1000;

const objectiveCache = createTTLCache(OBJECTIVE_TTL_MS);
const standardCache = createTTLCache(STANDARD_TTL_MS);

// Bulk fetch objectives with caching
async function getObjectivesBulkCached(objIds) {
  const unique = Array.from(new Set((objIds || []).filter(Boolean)));

  const byId = new Map();
  const missing = [];

  // Check cache first
  for (const id of unique) {
    const cached = objectiveCache.get(id);
    if (cached) {
      byId.set(id, cached);
    } else {
      missing.push(id);
    }
  }

  // Fetch missing objectives in batches of 10 (Firestore 'in' query limit)
  for (let i = 0; i < missing.length; i += 10) {
    const chunk = missing.slice(i, i + 10);

    const qs = await db
      .collection("objectives")
      .where(admin.firestore.FieldPath.documentId(), "in", chunk)
      .get();

    for (const d of qs.docs) {
      const obj = { id: d.id, ...d.data() };
      objectiveCache.set(d.id, obj);
      byId.set(d.id, obj);
    }
  }

  return byId;
}

// TTL Cache implementation
function createTTLCache(ttlMs) {
  const map = new Map();

  return {
    get(key) {
      const entry = map.get(key);
      if (!entry) return null;
      if (Date.now() > entry.expiresAt) {
        map.delete(key);
        return null;
      }
      return entry.value;
    },
    set(key, value) {
      map.set(key, { value, expiresAt: Date.now() + ttlMs });
    },
    delete(key) {
      map.delete(key);
    },
    clear() {
      map.clear();
    }
  };
}

const OBJECTIVE_TTL_MS = 10 * 60 * 1000;
const STANDARD_TTL_MS = 10 * 60 * 1000;

const objectiveCache = createTTLCache(OBJECTIVE_TTL_MS);
const standardCache = createTTLCache(STANDARD_TTL_MS);

// Bulk fetch objectives with caching
async function getObjectivesBulkCached(objIds) {
  const unique = Array.from(new Set((objIds || []).filter(Boolean)));

  const byId = new Map();
  const missing = [];

  // Check cache first
  for (const id of unique) {
    const cached = objectiveCache.get(id);
    if (cached) {
      byId.set(id, cached);
    } else {
      missing.push(id);
    }
  }

  // Fetch missing objectives in batches of 10 (Firestore 'in' query limit)
  for (let i = 0; i < missing.length; i += 10) {
    const chunk = missing.slice(i, i + 10);

    const qs = await db
      .collection("objectives")
      .where(admin.firestore.FieldPath.documentId(), "in", chunk)
      .get();

    for (const d of qs.docs) {
      const obj = { id: d.id, ...d.data() };
      objectiveCache.set(d.id, obj);
      byId.set(d.id, obj);
    }
  }

  return byId;
}

app.get("/courses", async (req, res) => {
  try {
    const snapshot = await db.collection("courses").get();
    const courses = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));

    // Collect all objective IDs
    const allObjIds = [];
    for (const c of courses) {
      const ids = Array.isArray(c.objectives) ? c.objectives : [];
      allObjIds.push(...ids);
    }

    // Bulk fetch with caching
    const objectivesById = await getObjectivesBulkCached(allObjIds);

    // Expand objectives for each course
    const data = courses.map((course) => {
      const ids = Array.isArray(course.objectives) ? course.objectives : [];
      const expanded = ids.map((id) => objectivesById.get(id)).filter(Boolean);
    const courses = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));

    // Collect all objective IDs
    const allObjIds = [];
    for (const c of courses) {
      const ids = Array.isArray(c.objectives) ? c.objectives : [];
      allObjIds.push(...ids);
    }

    // Bulk fetch with caching
    const objectivesById = await getObjectivesBulkCached(allObjIds);

    // Expand objectives for each course
    const data = courses.map((course) => {
      const ids = Array.isArray(course.objectives) ? course.objectives : [];
      const expanded = ids.map((id) => objectivesById.get(id)).filter(Boolean);

      return {
        ...course,
        objectives_expanded: expanded
        objectives_expanded: expanded
      };
    });
    });

    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/objectives", async (req, res) => {
  try {
    const snapshot = await db.collection("objectives").get();
    const data = snapshot.docs.map(doc => {
      const obj = { id: doc.id, ...doc.data() };
      objectiveCache.set(doc.id, obj); // warm the cache
      return obj;
    });
    const data = snapshot.docs.map(doc => {
      const obj = { id: doc.id, ...doc.data() };
      objectiveCache.set(doc.id, obj); // warm the cache
      return obj;
    });
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/standards", async (req, res) => {
  try {
    // Check cache first
    const cachedAll = standardCache.get("__all__");
    if (cachedAll) {
      return res.json(cachedAll);
    }

    // Check cache first
    const cachedAll = standardCache.get("__all__");
    if (cachedAll) {
      return res.json(cachedAll);
    }

    const snapshot = await db.collection("capte_standards").get();
    const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));

    // Cache the results
    standardCache.set("__all__", data);
    
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/course_objectives", async (req, res) => {
  try {
    const snapshot = await db.collection("course_objectives").get();
    const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Cache management endpoint
app.post("/cache/clear", async (req, res) => {
  objectiveCache.clear();
  standardCache.clear();
  res.json({ ok: true, message: "All caches cleared" });
});

export const api = https.onRequest(app);