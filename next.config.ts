import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_SIMPLE_STUDIO: process.env.NEXT_PUBLIC_SIMPLE_STUDIO ?? (process.env.VERCEL_ENV === "preview" || process.env.NODE_ENV === "development" ? "true" : "false"),
    NEXT_PUBLIC_ANIME_STUDIO: process.env.VERCEL_ENV === "preview" || process.env.NODE_ENV === "development" || process.env.NEXT_PUBLIC_ANIME_STUDIO === "true" ? "true" : "false",
    // Written into both the page and the server, so an open tab can tell a newer build is live. Empty when run locally.
    NEXT_PUBLIC_BUILD_ID: process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || "",
  },
  // These films never change under the same name, so a returning visitor plays them from their own computer.
  async headers() {
    return ["/film/:file*", "/home/:file*"].map((source) => ({
      source, headers: [{ key: "Cache-Control", value: "public, max-age=2592000, stale-while-revalidate=86400" }],
    }));
  },
  turbopack: {
    root: process.cwd(),
  },
  // Bundling ffmpeg-static rewrites its __dirname to a "/ROOT/..." placeholder,
  // so the binary path it exports does not exist at runtime. Require it from
  // node_modules instead so it resolves to the traced binary below.
  serverExternalPackages: ["ffmpeg-static"],
  // FFmpeg is required for video/audio reference analysis in Node functions.
  // Make the platform binary explicit in traces so deployment does not rely
  // on a system-level `ffmpeg` being preinstalled by the host.
  outputFileTracingIncludes: {
    "/api/media/references/analyse": ["./node_modules/ffmpeg-static/ffmpeg"],
    "/api/takes/*/inspect": ["./node_modules/ffmpeg-static/ffmpeg"],
    "/api/ad/production-crew": ["./node_modules/ffmpeg-static/ffmpeg"],
    "/api/production/worker": ["./node_modules/ffmpeg-static/ffmpeg"],
    "/api/timeline/render": ["./node_modules/ffmpeg-static/ffmpeg", "./assets/fonts/**"],
    "/api/timeline/reframe": ["./node_modules/ffmpeg-static/ffmpeg"],
    "/api/timeline/music": ["./node_modules/ffmpeg-static/ffmpeg"],
    "/api/timeline/captions": ["./node_modules/ffmpeg-static/ffmpeg"],
    "/api/timeline/agent": ["./node_modules/ffmpeg-static/ffmpeg"],
    "/api/reels/reference": ["./node_modules/ffmpeg-static/ffmpeg"],
    // Its server actions read the singing and find the beat.
    "/dashboard/music": ["./node_modules/ffmpeg-static/ffmpeg"],
    "/api/kie/callback": ["./node_modules/ffmpeg-static/ffmpeg"],
    "/api/usage/sweep": ["./node_modules/ffmpeg-static/ffmpeg"],
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'oaidalleapiprodscus.blob.core.windows.net',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.supabase.co',
        port: '',
        pathname: '/storage/v1/object/public/**',
      },
      {
          protocol: 'https',
          hostname: 'tempfile.aiquickdraw.com',
          port: '',
          pathname: '/**',
      }
    ],
  },
};

export default nextConfig;
