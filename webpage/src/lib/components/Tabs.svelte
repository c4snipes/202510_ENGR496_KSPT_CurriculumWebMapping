<script lang="ts">
  export let activeTab: "accreditation" | "course";
  export let setActiveTab: (tab: "accreditation" | "course") => void;
</script>

<div class="flex justify-center gap-3 mb-4">
  <button
    class="px-4 py-2 rounded-md text-sm font-semibold transition"
    class:bg-[#a51d36]={activeTab === 'accreditation'}
    class:text-white={activeTab === 'accreditation'}
    class:bg-gray-200={activeTab !== 'accreditation'}
    on:click={() => setActiveTab('accreditation')}
  >
    Accreditation
  </button>

  <button
    class="px-4 py-2 rounded-md text-sm font-semibold transition"
    class:bg-[#a51d36]={activeTab === 'course'}
    class:text-white={activeTab === 'course'}
    class:bg-gray-200={activeTab !== 'course'}
    on:click={() => setActiveTab('course')}
  >
    Courses
  </button>
</div>
