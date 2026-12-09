// Strict: every type checked (typescript-eslint's strictest sets), every switch over a union exhaustive, React's hook rules,
// and eslint-plugin-llm-core's rules for what coding agents get wrong (small files and functions, two parameters at most,
// named constants, no type escape hatches, no swallowed errors). `pnpm lint` fails on any warning.
import llmCore from "eslint-plugin-llm-core";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  // The database's types are generated from its schema: `supabase gen types typescript --local`.
  { ignores: ["dist", "release", "e2e", "scripts", "*.config.*", "src/main/cloud/database.ts"] },
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  reactHooks.configs.flat.recommended,
  llmCore.configs.recommended,
  {
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      "@typescript-eslint/switch-exhaustiveness-check": ["error", { considerDefaultExhaustiveForUnions: false, requireDefaultForNonUnion: true }],
      // `return done()` in a function that returns nothing, and `(x) => set(x)`, are plain.
      "@typescript-eslint/no-confusing-void-expression": ["error", { ignoreArrowShorthand: true, ignoreVoidReturningFunctions: true }],
      complexity: ["error", 10],
      "max-depth": ["error", 3],
      "no-else-return": "error",
      eqeqeq: "error",
      // Covered by the type-aware rules above, which know a string's `||` from a nullable's.
      "llm-core/prefer-nullish-coalescing": "off",
      "llm-core/no-floating-promise": "off",
      "llm-core/max-complexity": "off",
      "llm-core/max-nesting-depth": "off",
      // typescript-eslint's use-unknown-in-catch-callback-variable wants `(error: unknown)` where this would forbid it, and
      // parsing at a boundary (zod, JSON) takes `unknown` by design.
      "llm-core/no-unknown-parameters": "off",
    },
  },
);
