import { defineConfig } from "vite";

// base "./" so the static build also works under a GitHub Pages project
// subpath (e.g. sandi215.github.io/tebak/) as well as at a domain root.
export default defineConfig({
  base: "./",
});
