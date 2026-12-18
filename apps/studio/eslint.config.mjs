import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,
  // `const { id: _, ...rest } = value` drops a field.
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { varsIgnorePattern: "^_+$" },
      ],
    },
  },
  // Features are colocated with their routes. One feature never reaches into another
  // feature's private folders; shared code moves to app/_components or app/_lib.
  {
    files: ["app/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@/app/(workspace)/*/_components",
                "@/app/(workspace)/*/_components/**",
                "@/app/(workspace)/*/_lib",
                "@/app/(workspace)/*/_lib/**",
                "../../*/_components/**",
                "../../*/_lib/**",
                "../../../*/_components/**",
                "../../../*/_lib/**",
              ],
              message:
                "Do not import another feature's _components or _lib. Import within the feature with a relative path, or move shared code to app/_components or app/_lib.",
            },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
    "blob-report/**",
  ]),
]);

export default eslintConfig;
