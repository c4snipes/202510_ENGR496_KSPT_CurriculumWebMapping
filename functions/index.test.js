import { describe, test, expect, vi, beforeEach } from "vitest";
import request from "supertest";

// ── Mocks ──
const mockGet = vi.fn(),
  mockAdd = vi.fn(),
  mockUpdate = vi.fn(),
  mockDelete = vi.fn(),
  mockDocGet = vi.fn();
const mockDoc = vi.fn(() => ({
  get: mockDocGet,
  update: mockUpdate,
  delete: mockDelete,
}));
const chain = () => ({
  get: mockGet,
  add: mockAdd,
  doc: mockDoc,
  where: vi.fn(() => chain()),
  orderBy: vi.fn(() => chain()),
  limit: vi.fn(() => chain()),
});

vi.mock("firebase-admin", () => ({
  default: {
    apps: [{}],
    initializeApp: vi.fn(),
    auth: vi.fn(() => ({
      setCustomUserClaims: vi.fn(),
      listUsers: vi.fn(),
      getUser: vi.fn(),
      deleteUser: vi.fn(),
    })),
    firestore: Object.assign(
      vi.fn(() => ({ collection: vi.fn(() => chain()) })),
      { FieldValue: { serverTimestamp: vi.fn(() => "TS") } },
    ),
  },
}));
vi.mock("firebase-functions/v1", () => {
  const h = {
    onRequest: vi.fn((a) => a),
    onCall: vi.fn((a) => a),
    HttpsError: class extends Error {
      constructor(c, m) {
        super(m);
        this.code = c;
      }
    },
  };

  const storageBucket = {
    object: vi.fn(() => ({
      onFinalize: vi.fn((handler) => handler),
    })),
  };

  const storage = {
    object: vi.fn(() => ({
      onFinalize: vi.fn((handler) => handler),
    })),
    bucket: vi.fn(() => storageBucket),
  };

  const region = vi.fn(() => ({ storage }));

  return {
    default: { runWith: vi.fn(() => ({ https: h })), https: h, region },
    runWith: vi.fn(() => ({ https: h })),
    https: h,
    region,
  };
});
vi.mock("firebase-functions/params", () => ({
  defineSecret: vi.fn(() => ({ value: vi.fn(() => "") })),
}));
vi.mock("./middleware/rateLimiter.js", () => ({
  apiRateLimit: vi.fn((q, s, n) => n()),
  strictRateLimit: vi.fn((q, s, n) => n()),
}));
vi.mock("./middleware/auth.js", () => ({
  verifyToken: vi.fn((req, res, next) => {
    req.user = { uid: "u1", email: "admin@test.com", role: "admin" };
    next();
  }),
  optionalAuth: vi.fn((req, res, next) => {
    req.user = { uid: "u1", email: "admin@test.com", role: "admin" };
    next();
  }),
  requireRole: vi.fn(() => (req, res, next) => {
    req.user = req.user || {
      uid: "u1",
      email: "admin@test.com",
      role: "admin",
    };
    next();
  }),
  auditLog: vi.fn(() => (req, res, next) => next()),
  isAllowlistedAdmin: vi.fn(() => true),
}));
vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: vi.fn(() => ({
    getGenerativeModel: vi.fn(() => ({ generateContent: vi.fn() })),
  })),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

const { _testApp: app } = await import("./index.js");

const snap = (docs) => ({
  docs: docs.map((d) => ({
    id: d.id || "x",
    data: () => d,
    exists: true,
    ref: { update: mockUpdate, delete: mockDelete },
  })),
  empty: !docs.length,
  size: docs.length,
  forEach(fn) {
    this.docs.forEach(fn);
  },
});
const doc = (data, exists = true) => ({
  exists,
  id: data?.id || "x",
  data: () => data,
  ref: { update: mockUpdate, delete: mockDelete },
});
const auth = (r) => r;

describe("GET endpoints", () => {
  test.each([
    "/courses",
    "/objectives",
    "/capte_standards_v2",
    "/client_mappings",
    "/course_objectives",
  ])("%s returns data", async (path) => {
    if (path === "/capte_standards_v2") {
      const emptySnap = snap([]);
      mockGet
        .mockResolvedValueOnce(emptySnap)
        .mockResolvedValueOnce(emptySnap)
        .mockResolvedValueOnce(snap([{ id: "d1", name: "test" }]));
    } else {
      mockGet.mockResolvedValueOnce(snap([{ id: "d1", name: "test" }]));
    }
    const res = await request(app).get(path);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
  });

  test("GET /courses returns 500 on error", async () => {
    mockGet.mockRejectedValueOnce(new Error("fail"));
    expect((await request(app).get("/courses")).status).toBe(500);
  });
});

describe("POST /client_mappings", () => {
  test("creates with valid data", async () => {
    mockAdd.mockResolvedValueOnce({ id: "n1" });
    const res = await auth(request(app).post("/client_mappings")).send({
      CourseID: "PT601",
      CourseName: "A",
    });
    expect(res.status).toBe(201);
    expect(res.body.mapping.CourseID).toBe("PT601");
  });
  test("400 without CourseID", async () => {
    expect(
      (
        await auth(request(app).post("/client_mappings")).send({
          CourseName: "A",
        })
      ).status,
    ).toBe(400);
  });
});

describe("PUT /client_mappings/:id", () => {
  test("updates existing", async () => {
    mockDocGet.mockResolvedValueOnce(doc({ CourseID: "PT601" }));
    expect(
      (
        await auth(request(app).put("/client_mappings/m1")).send({
          CourseName: "B",
        })
      ).status,
    ).toBe(200);
  });
  test("404 missing", async () => {
    mockDocGet.mockResolvedValueOnce(doc(null, false));
    expect(
      (await auth(request(app).put("/client_mappings/x")).send({})).status,
    ).toBe(404);
  });
});

describe("DELETE /client_mappings/:id", () => {
  test("deletes existing", async () => {
    mockDocGet.mockResolvedValueOnce(doc({ CourseID: "PT601" }));
    expect(
      (await auth(request(app).delete("/client_mappings/m1"))).status,
    ).toBe(200);
  });
  test("404 missing", async () => {
    mockDocGet.mockResolvedValueOnce(doc(null, false));
    expect((await auth(request(app).delete("/client_mappings/x"))).status).toBe(
      404,
    );
  });
});

describe("POST /courses", () => {
  test("creates with valid data", async () => {
    mockGet.mockResolvedValueOnce(snap([]));
    mockAdd.mockResolvedValueOnce({ id: "c1" });
    const res = await auth(request(app).post("/courses")).send({
      CourseID: "PT701",
      CourseName: "Research",
      Year: 1,
    });
    expect(res.status).toBe(201);
  });
  test("400 without CourseID", async () => {
    expect(
      (await auth(request(app).post("/courses")).send({ CourseName: "R" }))
        .status,
    ).toBe(400);
  });
  test("400 without CourseName", async () => {
    expect(
      (await auth(request(app).post("/courses")).send({ CourseID: "X" }))
        .status,
    ).toBe(400);
  });
});

describe("CRUD /courses/:id", () => {
  test("PUT updates existing", async () => {
    mockDocGet.mockResolvedValueOnce(doc({ CourseID: "PT601" }));
    expect(
      (
        await auth(request(app).put("/courses/c1")).send({
          CourseName: "Updated",
        })
      ).status,
    ).toBe(200);
  });
  test("PUT 404 missing", async () => {
    mockDocGet.mockResolvedValueOnce(doc(null, false));
    expect((await auth(request(app).put("/courses/x")).send({})).status).toBe(
      404,
    );
  });
  test("DELETE existing", async () => {
    mockDocGet.mockResolvedValueOnce(doc({ CourseID: "PT601" }));
    expect((await auth(request(app).delete("/courses/c1"))).status).toBe(200);
  });
  test("DELETE 404 missing", async () => {
    mockDocGet.mockResolvedValueOnce(doc(null, false));
    expect((await auth(request(app).delete("/courses/x"))).status).toBe(404);
  });
});

describe("POST /cache/clear", () => {
  test("admin clears", async () => {
    expect((await auth(request(app).post("/cache/clear"))).body.ok).toBe(true);
  });
});

describe("CORS", () => {
  test("OPTIONS returns CORS headers", async () => {
    expect(
      (await request(app).options("/courses").set("Origin", "http://localhost"))
        .headers["access-control-allow-origin"],
    ).toBeTruthy();
  });
});
