import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

// Local dev: reuse the repo-root .env (scripts/setup.sh writes it). Next only reads web/.env* by itself.
// Existing env vars win; on Vercel the file does not exist and dashboard env vars are used.
const rootEnv = resolve(process.cwd(), "../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const nextConfig: NextConfig = {
  // @ripcord/shared ships raw TypeScript (src/index.ts), so Next must compile it.
  transpilePackages: ["@ripcord/shared"],
  reactStrictMode: true,
};

export default nextConfig;
