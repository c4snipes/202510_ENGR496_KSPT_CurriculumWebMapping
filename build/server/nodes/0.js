

export const index = 0;
let component_cache;
export const component = async () => component_cache ??= (await import('../entries/pages/_layout.svelte.js')).default;
export const imports = ["_app/immutable/nodes/0.COqwTQHH.js","_app/immutable/chunks/C9KC9nhL.js","_app/immutable/chunks/BT38JH3M.js","_app/immutable/chunks/C1Gphi5C.js"];
export const stylesheets = ["_app/immutable/assets/0.CBBqBe8Q.css"];
export const fonts = [];
