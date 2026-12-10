import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url: process.env.FFC_LEADS_DATABASE_URL_UNPOOLED ?? process.env.FFC_LEADS_DATABASE_URL ?? "" },
});
