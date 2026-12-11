import { defineConfig } from "tsdown";

export default defineConfig({
  deps: {
    onlyBundle: ["commander"],
    onlyImport: [],
  },
});
