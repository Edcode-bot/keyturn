import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@keyturn/config", "@keyturn/sdk"],
  // The house seller's files must ship with the serverless functions that serve them.
  outputFileTracingIncludes: {
    "/api/seller/**": ["./catalog/**"],
  },
};

export default nextConfig;
