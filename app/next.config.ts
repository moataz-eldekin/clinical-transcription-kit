import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  // Bundle the sample sessions and the editable config read at runtime.
  outputFileTracingIncludes: {
    "/**/*": ["./test-data/**/*", "./config/**/*"],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
