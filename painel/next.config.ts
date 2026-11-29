import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Functional tests use an isolated build directory and never contend with a developer's running server.
  distDir: process.env.NEXT_DIST_DIR || ".next",
};

export default nextConfig;
