import type { NextConfig } from "next";
import path from "node:path";

const API_ORIGIN =
  process.env.API_ORIGIN || "http://localhost:5001";

const config: NextConfig = {
  outputFileTracingRoot: path.resolve(__dirname, "../.."),

  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${API_ORIGIN}/api/:path*`,
      },
    ];
  },
};

console.log("Backend API Origin:", API_ORIGIN);

export default config;