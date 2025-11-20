import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

const config = {
  preprocess: vitePreprocess(),
    kit: {
        adapter: adapter({
              fallback: 'index.html', // 👈 this allows dynamic routes
                    strict: false
                        })
                          }
                          };

                          export default config;
                          