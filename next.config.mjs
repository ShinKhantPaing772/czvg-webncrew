import { fileURLToPath } from "node:url";
import { securityHeaders } from "./src/lib/http-security.mjs";

/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingRoot: fileURLToPath(new URL(".", import.meta.url)),
  // Load Sequelize with Node's require instead of bundling it. It references the
  // optional pg-hstore package, which is not installed and which Turbopack
  // treats as a build error.
  serverExternalPackages: ["sequelize"],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
  images: {
    unoptimized: true,
    dangerouslyAllowSVG: true,
    contentSecurityPolicy: "default-src 'self'; script-src 'none'; sandbox;",
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**",
      },
      {
        protocol: "https",
        hostname: "global.discourse-cdn.com",
      },
      {
        protocol: "https",
        hostname: "sea1.discourse-cdn.com",
      },
      {
        protocol: "https",
        hostname: "upload.wikimedia.org",
      },
      {
        protocol: "https",
        hostname: "dubaiva.weebly.com",
      },
      {
        protocol: "https",
        hostname: "aireuropavirtual.digitalweb.app",
      },
      {
        protocol: "https",
        hostname: "static.wixstatic.com",
      },
    ],
  },
};

export default nextConfig;
