import type { NextConfig } from "next";

const release = process.env.SEER_RELEASE_ID;
if (release && !/^[0-9a-f]{24}$/.test(release)) throw new Error("Invalid release id");

const config: NextConfig = {
  output: "standalone",
  images: {
    localPatterns: [{ pathname: "/visuals/*", search: "" }],
  },
  poweredByHeader: false,
  devIndicators: false,
  logging: { incomingRequests: false },
  async headers() {
    return [
      {
        source: "/((?!api/v1/frame$).*)",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
          },
        ],
      },
      ...(release
        ? [{ source: "/sign-in", headers: [{ key: "X-Seer-Release", value: release }] }]
        : []),
    ];
  },
};
export default config;
