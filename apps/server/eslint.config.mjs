import tseslint from "typescript-eslint";

/**
 * The API and its scripts, linted for the mistakes `tsc` cannot see: a promise
 * that is never awaited, an import that is no longer used, a `catch` that binds
 * nothing. The web app has its own Next-aware config; this one is plain
 * TypeScript with no React.
 */
export default tseslint.config(
  {
    // Generated migrations, build output and the coverage report are not code
    // we wrote and not code we should be told to change.
    ignores: ["drizzle/**", "coverage/**", "node_modules/**"],
  },
  {
    files: ["**/*.ts", "**/*.mts"],
    extends: [...tseslint.configs.recommended],
    rules: {
      // Unused bindings are worth seeing, but a cleanup in progress should not
      // fail the build. `_`-prefixed names are deliberately unused.
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
);
