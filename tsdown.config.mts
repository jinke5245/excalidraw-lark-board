import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts"],
  dts: false,
  sourcemap: false,
  deps: {
    onlyBundle: ["commander"],
    onlyImport: [],
  },
});
