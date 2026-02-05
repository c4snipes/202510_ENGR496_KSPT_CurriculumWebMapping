<!-- src/lib/components/MetricsTiles.svelte (replace your hardcoded “value={12}” tiles with this) -->
<script lang="ts">
  import { onMount } from "svelte";
  import KeyMetrics from "$lib/components/KeyMetrics.svelte";

  // must match whatever your cache writer used
  const PREFIX = "kspt_cache_v1:";

  function safeParse(json: string) {
    try { return JSON.parse(json); } catch { return null; }
  }

  function readCacheData(key: string) {
    if (typeof window === "undefined") return null;
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed = safeParse(raw);
    return parsed?.data ?? null; // expects { data, savedAt }
  }

  type Course = any;
  type Standard = any;

  let courses: Course[] = [];
  let standards: Standard[] = [];

  // computed metrics + drawer rows
  let m1 = { value: 0, rows: [] as any[] }; // courses with 0 linked standards
  let m2 = { value: 0, rows: [] as any[] }; // courses with > threshold linked standards
  let m3 = { value: 0, rows: [] as any[] }; // courses with < threshold linked standards (but >0)
  let m4 = { value: 0, rows: [] as any[] }; // standards used > threshold times
  let m5 = { value: 0, rows: [] as any[] }; // standards used < threshold times (but >0)
  let unusedStandards = { value: 0, rows: [] as any[] };

  // thresholds (dynamic so it works with any dataset)
  let courseHigh = 0;
  let courseLow = 0;
  let stdHigh = 0;
  let stdLow = 0;

  function courseLinkedCount(c: any) {
    const objs = Array.isArray(c?.Objectives) ? c.Objectives : [];
    const standards = new Set(objs.flatMap((o: any) => o.CAPTEStandards || []));
    return standards.size;
  }

  function getCourseLabel(c: any) {
    return c?.CourseID ?? c?.id ?? "—";
  }

  function getCourseName(c: any) {
    return c?.CourseName ?? "—";
  }

  function computeAll() {
    const linkedCounts = courses.map(courseLinkedCount);
    const totalLinks = linkedCounts.reduce((s, n) => s + n, 0);

    // course thresholds from distribution (simple + stable)
    const avgCourseLinks = courses.length ? totalLinks / courses.length : 0;
    courseHigh = Math.max(3, Math.ceil(avgCourseLinks * 2));     // “meeting > # standards”
    courseLow = Math.max(1, Math.floor(avgCourseLinks * 0.5));   // “meeting < # standards”

    const notMeeting = courses.filter((c) => courseLinkedCount(c) === 0);
    const meetingMore = courses.filter((c) => courseLinkedCount(c) > courseHigh);
    const meetingLess = courses.filter((c) => {
      const n = courseLinkedCount(c);
      return n > 0 && n < courseLow;
    });

    m1 = {
      value: notMeeting.length,
      rows: notMeeting.map((c) => ({
        course: getCourseLabel(c),
        name: getCourseName(c),
        semester: c?.Timeline ?? "—",
        linkedStandardsCount: 0
      }))
    };

    m2 = {
      value: meetingMore.length,
      rows: meetingMore.map((c) => ({
        course: getCourseLabel(c),
        name: getCourseName(c),
        semester: c?.Timeline ?? "—",
        linkedStandardsCount: courseLinkedCount(c)
      }))
    };

    m3 = {
      value: meetingLess.length,
      rows: meetingLess.map((c) => ({
        course: getCourseLabel(c),
        name: getCourseName(c),
        semester: c?.Timeline ?? "—",
        linkedStandardsCount: courseLinkedCount(c)
      }))
    };

    // standards usage counts
    const counts = new Map<string, number>();
    for (const c of courses) {
      const objs = Array.isArray(c?.Objectives) ? c.Objectives : [];
      const ls = new Set(objs.flatMap((o: any) => o.CAPTEStandards || []));
      for (const sid of ls) {
        const k = String(sid);
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
    }

    const stdDenom = standards.length || Math.max(1, counts.size);
    const avgStdUsage = stdDenom ? totalLinks / stdDenom : 0;
    stdHigh = Math.max(2, Math.ceil(avgStdUsage * 2));
    stdLow = Math.max(1, Math.floor(avgStdUsage * 0.5));

    const byId = new Map<string, any>();
    for (const s of standards) {
      const id = String(s?.id ?? s?.code ?? "");
      if (id) byId.set(id, s);
    }

    const overUsed: any[] = [];
    const underUsed: any[] = [];

    for (const [sid, n] of counts.entries()) {
      const s = byId.get(sid);
      const desc = s?.description ?? s?.objective_text ?? "—";

      const row = { standard: sid, count: n, description: desc };

      if (n > stdHigh) overUsed.push(row);
      if (n > 0 && n < stdLow) underUsed.push(row);
    }

    // keep drawers readable: sort by count
    overUsed.sort((a, b) => b.count - a.count);
    underUsed.sort((a, b) => a.count - b.count);

    m4 = { value: overUsed.length, rows: overUsed };
    m5 = { value: underUsed.length, rows: underUsed };
// Standards NOT used by any course (0 linked courses)
    const unused = standards.filter((s) => {
    const id = String(s?.id ?? s?.code ?? "");
    return id && !counts.has(id);
    });

    unusedStandards = {
    value: unused.length,
    rows: unused.map((s) => ({
      standard: s?.id ?? s?.code ?? "—",
      description: s?.description ?? s?.objective_text ?? "—"
    }))
    };
      
  }

  onMount(() => {
    // read whatever Overview already cached
    courses = readCacheData("courses") ?? [];
    standards = readCacheData("standards") ?? [];
    computeAll();
  });
</script>

<section class="metricsGrid">
  <KeyMetrics
    title="Number of Courses Not Meeting A Standard"
    value={m1.value}
    subtitle={`linked standards = 0`}
    tone="bad"
    description="Courses with no linked standards."
    rows={m1.rows}
    columns={[
      { key: "course", label: "Course" },
      { key: "name", label: "Name" },
      { key: "semester", label: "Semester" }
    ]}
    emptyStateText="All courses have at least one linked standard."
    filters={{ search: true, status: false }}
  />

  <KeyMetrics
    title="Number of Courses Meeting > # Standards"
    value={m2.value}
    subtitle={`threshold > ${courseHigh}`}
    tone="good"
    description="Courses linked to many standards."
    rows={m2.rows}
    columns={[
      { key: "course", label: "Course" },
      { key: "name", label: "Name" },
      { key: "semester", label: "Semester" },
      { key: "linkedStandardsCount", label: "# Linked Standards" }
    ]}
    emptyStateText="No courses exceed the current threshold."
    filters={{ search: true, status: false }}
  />

  <KeyMetrics
    title="Number of Courses Meeting < # Standards"
    value={m3.value}
    subtitle={`threshold < ${courseLow}`}
    tone="bad"
    description="Courses linked to very few standards (but not zero)."
    rows={m3.rows}
    columns={[
      { key: "course", label: "Course" },
      { key: "name", label: "Name" },
      { key: "semester", label: "Semester" },
      { key: "linkedStandardsCount", label: "# Linked Standards" }
    ]}
    emptyStateText="No courses fall under the current threshold."
    filters={{ search: true, status: false }}
  />

  <KeyMetrics
    title="Number of Standards Met > # of Times"
    value={m4.value}
    subtitle={`threshold > ${stdHigh}`}
    tone="warn"
    description="Standards that appear in many courses."
    rows={m4.rows}
    columns={[
      { key: "standard", label: "Standard" },
      { key: "count", label: "Times Used" },
      { key: "description", label: "Description" }
    ]}
    emptyStateText="No standards exceed the current usage threshold."
    filters={{ search: true, status: false }}
  />

  <KeyMetrics
    title="Standards Not Used by Any Course"
    value={unusedStandards.value}
    subtitle="0 linked courses"
    tone="bad"
    description="Accreditation standards that are not currently linked to any course."
    rows={unusedStandards.rows}
    columns={[
      { key: "standard", label: "Standard" },
      { key: "description", label: "Description" }
    ]}
    emptyStateText="All standards are linked to at least one course."
    filters={{ search: true, status: false }}
  />
</section>

<style>
  .metricsGrid {
    display: grid;
    grid-template-columns: repeat(5, minmax(180px, 1fr));
    gap: 16px;
    margin: 16px 0 24px 0;
    align-items: stretch;
  }

  @media (max-width: 1200px) {
    .metricsGrid {
      grid-template-columns: repeat(3, minmax(180px, 1fr));
    }
  }

  @media (max-width: 768px) {
    .metricsGrid {
      grid-template-columns: repeat(1, minmax(180px, 1fr));
    }
  }
</style>