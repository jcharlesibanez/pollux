import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
import { readFileSync } from "node:fs";
import { rendererCsp } from "./src/shared/renderer-policy";

const mediaPipePackage = import.meta.resolve("@mediapipe/tasks-vision");
const wasmoonPackage = import.meta.resolve("wasmoon/package.json");

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    // The MediaPipe WASM loader is itself an ES module loaded by the worker.
    worker: { format: "es" },
    // Discover the worker-only dependency before the first opt-in so Vite doesn't reload the UI.
    optimizeDeps: { include: ["@mediapipe/tasks-vision", "wasmoon"] },
    server: { headers: { "Content-Security-Policy": rendererCsp(true) } },
    plugins: [
      react(),
      {
        name: "third-party-license-files",
        generateBundle() {
          for (const name of ["LICENSE", "NOTICE"]) {
            this.emitFile({
              type: "asset",
              fileName: `licenses/mediapipe/${name}`,
              source: readFileSync(new URL(name, mediaPipePackage)),
            });
          }
          this.emitFile({
            type: "asset",
            fileName: "licenses/mediapipe/face-landmarker.md",
            source: readFileSync(new URL("./src/renderer/gaze/assets/README.md", import.meta.url)),
          });
          this.emitFile({
            type: "asset",
            fileName: "licenses/wasmoon/LICENSE",
            source: readFileSync(new URL("./LICENSE", wasmoonPackage)),
          });
          this.emitFile({
            type: "asset",
            fileName: "licenses/wasmoon/LUA-LICENSE.txt",
            source: readFileSync(new URL("./src/lua/LUA-LICENSE.txt", import.meta.url)),
          });
        },
      },
    ],
  },
});
