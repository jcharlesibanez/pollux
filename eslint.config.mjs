import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

// Mechanical enforcement of the dependency rule in AGENTS.md: core/ imports nothing from the
// app shell, and input/ and llm/ depend only on core/ interfaces (not on each other).
const layerBoundaries = (layer, forbiddenLayers) => ({
  "no-restricted-imports": [
    "error",
    {
      patterns: [
        {
          group: ["react", "react-dom", "react/*", "electron", "monaco-editor", "monaco-editor/*"],
          message: `${layer}/ must not depend on UI or Electron.`,
        },
        {
          group: ["**/renderer/**", "**/main/**", "**/preload/**", ...forbiddenLayers],
          message: `${layer}/ may only depend on core/.`,
        },
      ],
    },
  ],
});

const tests = ["**/*.test.ts"];

export default tseslint.config(
  { ignores: ["out/", "dist/", "coverage/", "node_modules/"] },
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
  },
  {
    files: ["**/*.mjs", "**/*.js"],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: globals.node },
  },
  {
    files: ["src/renderer/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: reactHooks.configs.recommended.rules,
    languageOptions: { globals: globals.browser },
  },
  {
    files: ["src/core/**/*.ts"],
    ignores: tests,
    rules: layerBoundaries("core", ["**/input/**", "**/llm/**", "node:*"]),
  },
  { files: ["src/input/**/*.ts"], ignores: tests, rules: layerBoundaries("input", ["**/llm/**"]) },
  { files: ["src/llm/**/*.ts"], ignores: tests, rules: layerBoundaries("llm", ["**/input/**"]) },
  prettier,
);
