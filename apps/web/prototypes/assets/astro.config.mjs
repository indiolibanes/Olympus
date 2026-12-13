import { defineConfig } from 'astro/config';
export default defineConfig({
  root: new URL('./', import.meta.url).pathname,
  output: 'static',
  telemetry: false,
});
