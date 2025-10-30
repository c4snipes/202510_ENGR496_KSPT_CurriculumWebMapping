<script lang="ts">
  import { onMount } from "svelte";
  import Header from "$lib/components/Header.svelte";
  import FilterBar from "$lib/components/FilterBar.svelte";
  import Alerts from "$lib/components/Alerts.svelte";
  import Tabs from "$lib/components/Tabs.svelte";
  import Overview from "$lib/components/Overview.svelte";

  let activeTab: string = "accreditation";

  const alerts = [
    { value: 12, label: "Unmet Criteria" },
    { value: 21, label: "Courses Linked" },
    { value: 5, label: "Pending Reviews" },
    { value: 13, label: "Updated" },
    { value: 2, label: "In Progress" }
  ];

  const accreditation = [
    { code: "CAPTE 1A", desc: "Faculty Qualifications", status: "Met", linked: "PT101, PT202" },
    { code: "CAPTE 2B", desc: "Clinical Experience Standards", status: "Unmet", linked: "PT303" }
  ];

  const courses = [
    { code: "PT101", title: "Introduction to PT", instructor: "Dr. Smith", links: "CAPTE 1A, 2B" },
    { code: "PT202", title: "Patient Care Principles", instructor: "Dr. Johnson", links: "CAPTE 1A" }
  ];

  const overview = [
    { standard: "Standard 1", criteria: "Program Mission & Goals", status: "Met", updated: "2024-09-12" },
    { standard: "Standard 2", criteria: "Faculty Performance", status: "Unmet", updated: "2024-09-15" }
  ];
  let accreditations = [];

  onMount(async () => {
    const res = await fetch("http://localhost:8080/api/accreditations");
    accreditations = await res.json();
  });

</script>

<Header />
<FilterBar />
<Alerts {alerts} />
<Tabs bind:activeTab {accreditation} {courses} />
<Overview {overview} />
