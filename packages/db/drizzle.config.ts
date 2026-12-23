import dotenv from "dotenv";
import { defineConfig } from "drizzle-kit";

dotenv.config({
  path: "../../apps/server/.env",
});

const databaseUrl =
  process.env.DATABASE_URL ?? "postgres://localhost:5432/rallycasts_dev";

export default defineConfig({
  dbCredentials: {
    url: databaseUrl,
  },
  dialect: "postgresql",
  out: "./src/migrations-pg",
  schema: "./src/schema",
});
