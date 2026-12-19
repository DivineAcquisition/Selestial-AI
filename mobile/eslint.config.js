// Lint for the mobile app only; the web app and backend have their own config at the repository root.
const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  { ignores: ["dist/*", ".expo/*", ".convex-types/*", "android/*", "ios/*"] },
  {
    rules: {
      // Never log through console in app code: src/lib/telemetry.ts redacts before anything is written.
      "no-console": "error",
      // TypeScript already checks names imported from a namespace; this rule can't follow expo-notifications' re-exports.
      "import/namespace": "off",
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["**/convex/_generated/server*", "**/convex/lib/**", "**/src/app/**/*.server*", "next", "next/*", "@clerk/nextjs*", "stripe", "openai", "@anthropic-ai/*"], message: "Server, Next.js and secret-holding modules never go into the mobile bundle." },
          ],
        },
      ],
    },
  },
  { files: ["src/lib/telemetry.ts"], rules: { "no-console": "off" } },
]);
