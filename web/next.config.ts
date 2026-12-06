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
  // Recorded fork rescues read with fs at request time (see app/api/rescues/stream); ship them with the function.
  // Replay lab results (Agent C, committed) are read the same way when the Risk API is unreachable.
  outputFileTracingIncludes: {
    "/api/rescues/stream": ["./data/**"],
    "/rescuers": ["./data/**"],
    "/replay": ["../risk/data/sample/replay/*.json"],
    "/": ["../risk/data/sample/replay/*.json", "./data/**"],
  },
  reactStrictMode: true,
};

export default nextConfig;
