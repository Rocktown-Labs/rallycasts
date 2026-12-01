import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

const databaseUrl =
  process.env.DATABASE_URL ??
  "postgres://postgres:postgres@127.0.0.1:5432/rallycasts_test";

export default defineConfig({
  plugins: [
    cloudflareTest({
      miniflare: {
        bindings: {
          ADMIN_EMAILS: "platform-admin-allowlist@example.com",
          BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-test-secret",
          BETTER_AUTH_URL: "http://localhost:3000",
          CORS_ORIGIN: "http://localhost:3001",
          DATABASE_URL: databaseUrl,
          GITHUB_CLIENT_ID: "",
          GITHUB_CLIENT_SECRET: "",
          GOOGLE_CLIENT_ID: "",
          GOOGLE_CLIENT_SECRET: "",
          GOOGLE_GENERATIVE_AI_API_KEY: "test-google-key",
          GOOGLE_PLACES_API_KEY: "test-google-places-key",
          MUX_TOKEN_ID: "test-mux-id",
          MUX_TOKEN_SECRET: "test-mux-secret",
          R2_ACCESS_KEY_ID: "test-r2-key",
          R2_ACCOUNT_ID: "test-account",
          R2_PUBLIC_URL: "https://media.example.com",
          R2_SECRET_ACCESS_KEY: "test-r2-secret",
          RADAR_SECRET_KEY: "test-radar-key",
        },
        hyperdrives: {
          HYPERDRIVE: databaseUrl,
        },
      },
      wrangler: {
        configPath: "./wrangler.jsonc",
      },
    }),
  ],
  test: {
    exclude: ["dist/**", "node_modules/**"],
    fileParallelism: false,
    globalSetup: ["./src/test/global-setup.ts"],
    onUnhandledError(error) {
      // postgres.js's Cloudflare socket polyfill emits this when an idle
      // connection is closed; it is not a test failure.
      if (error.message?.includes("Stream was cancelled")) {
        return false;
      }
    },
    setupFiles: ["./src/test/setup.ts"],
    testTimeout: 60_000,
  },
});
