<!-- src/lib/components/Drawer.svelte -->
<script>
  export let open = false;
  export let title = "";
  export let description = "";
  export let width = "480px"; // can override per use

  const close = () => {
    open = false;
  };

  function onKeydown(e) {
    if (e.key === "Escape") close();
  }
</script>

<svelte:window on:keydown={onKeydown} />

{#if open}
  <div class="backdrop" on:click={close} aria-hidden="true"></div>

  <aside class="drawer" style="width:{width}" role="dialog" aria-modal="true" aria-label={title}>
    <header class="header">
      <div class="headerText">
        <div class="titleRow">
          <h2 class="title">{title}</h2>
          <button class="closeBtn" type="button" on:click={close} aria-label="Close">✕</button>
        </div>
        {#if description}
          <p class="desc">{description}</p>
        {/if}
      </div>
    </header>

    <div class="content">
      <slot />
    </div>

    <footer class="footer">
      <slot name="footer">
        <button class="btn" type="button" on:click={close}>Close</button>
      </slot>
    </footer>
  </aside>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0,0,0,0.45);
    z-index: 1000;
  }
  .drawer {
    position: fixed;
    top: 0;
    right: 0;
    height: 100vh;
    max-width: 95vw;
    background: white;
    z-index: 1001;
    display: flex;
    flex-direction: column;
    box-shadow: -12px 0 30px rgba(0,0,0,0.18);
    animation: slideIn 140ms ease-out;
  }
  @keyframes slideIn {
    from { transform: translateX(16px); opacity: 0.9; }
    to { transform: translateX(0); opacity: 1; }
  }
  .header {
    padding: 16px 16px 10px 16px;
    border-bottom: 1px solid #eee;
  }
  .titleRow {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .title {
    margin: 0;
    font-size: 18px;
    font-weight: 700;
  }
  .desc {
    margin: 8px 0 0 0;
    font-size: 13px;
    line-height: 1.4;
    color: #555;
  }
  .closeBtn {
    border: 1px solid #ddd;
    background: #fafafa;
    border-radius: 10px;
    padding: 6px 10px;
    cursor: pointer;
  }
  .content {
    padding: 14px 16px;
    overflow: auto;
    flex: 1;
  }
  .footer {
    padding: 12px 16px;
    border-top: 1px solid #eee;
    display: flex;
    justify-content: flex-end;
    gap: 10px;
  }
  .btn {
    border: 1px solid #ddd;
    background: #fafafa;
    border-radius: 12px;
    padding: 10px 12px;
    cursor: pointer;
    font-weight: 600;
  }
</style>
