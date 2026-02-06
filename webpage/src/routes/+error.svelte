<script lang="ts">
  import { page } from '$app/stores';
</script>

<div class="flex min-h-[60vh] flex-col items-center justify-center px-4 text-center">
  <h1 class="text-6xl font-bold text-gray-800">
    {$page.status}
  </h1>
  <p class="mt-4 text-xl text-gray-600">
    {$page.error?.message || 'Page not found'}
  </p>
  <div class="mt-8 flex gap-4">
    <a
      href="/"
      class="rounded-md bg-blue-600 px-6 py-2 text-white transition-colors hover:bg-blue-700"
    >
      Go Home
    </a>
    <a
      href="/admin"
      class="rounded-md border border-gray-300 px-6 py-2 text-gray-700 transition-colors hover:bg-gray-50"
    >
      Admin Dashboard
    </a>
  </div>
</div>
