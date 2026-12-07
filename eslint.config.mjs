import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const eslintConfig = [
  ...nextCoreWebVitals,
  ...nextTypescript,
  { ignores: [".next/**", ".claude/**", "out/**", "node_modules/**", "drizzle/**", "next-env.d.ts", "playwright-report/**", "test-results/**"] },
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      // Never log raw objects that may carry tokens; use src/server/log.ts which redacts.
      "no-console": ["error", { allow: ["warn", "error"] }],
      // Artwork is shown unmodified from the provider CDN (Spotify artwork guidelines); next/image would re-host it.
      "@next/next/no-img-element": "off",
    },
  },
  {
    files: ["scripts/**", "e2e/**", "tests/**", "src/server/log.ts"],
    rules: { "no-console": "off" },
  },
  {
    // Browser code must never import server-only modules (tokens, DB, secrets).
    files: ["src/components/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [{ regex: "^@/server/(?!actions/)", message: "Client components must not import server modules; call a server action instead." }] }],
    },
  },
];

export default eslintConfig;
