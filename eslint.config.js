import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [".npm-cache/**", "coverage/**", "dist/**", "node_modules/**", "out/**", "release/**"],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@cleodoc/*/src/**",
                "**/packages/*/src/**",
                "../*/src/**",
                "../../*/src/**",
                "../../../*/src/**",
                "../../../../*/src/**",
              ],
              message: "Import workspace packages through @cleodoc/<pkg> entrypoints only.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["packages/cdm/src/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["electron", "electron/*", "@tiptap/*", "@cleodoc/*", "**/apps/**"],
              message: "packages/cdm is a pure leaf protocol package.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["packages/project/src/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "electron",
                "electron/*",
                "@tiptap/*",
                "**/apps/**",
                "@cleodoc/material",
                "@cleodoc/database",
                "@cleodoc/rag",
                "@cleodoc/agent",
                "@cleodoc/agent-tools",
                "@cleodoc/*/src/**",
                "**/packages/*/src/**",
                "../*/src/**",
                "../../*/src/**",
              ],
              message:
                "packages/project must not depend on UI, Electron, database, rag, agent, or material adapters.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["packages/{database,rag,config,filesystem,contracts}/src/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "electron",
                "electron/*",
                "@tiptap/*",
                "**/apps/**",
                "@cleodoc/*/src/**",
                "**/packages/*/src/**",
                "../*/src/**",
                "../../*/src/**",
              ],
              message:
                "Domain and infrastructure packages must not depend on Electron, DOM editors, apps, or deep package internals.",
            },
          ],
        },
      ],
    },
  },
);
