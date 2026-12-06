import { defineConfig } from "mygo-cli";

export default defineConfig({
  name: "DMplan",
  slug: "dmplan",
  identifier: "com.dmplan.studyapp",
  version: "1.0.6",
  copyright: "Copyright © 2026 DMplan Studio",
  publisher: "DMplan Studio",
  license: "MIT",
  icon: "build/icon.png",
  out: "build",
  frontendDist: "dist",
  bindings: "src/mygo.ts",
  devCommand: "pnpm run dev",
  buildCommand: "pnpm run build:web",
  devUrl: "http://127.0.0.1:5178",
  updates: {
    publicKey: "5DA+cuTxg8HEvdwRmnNO80Uy70rjmljUf8zhav5bPGg=",
    github: "dmouD/DMplan",
    deltas: 3,
  },
  windows: {
    displayName: "DMplan",
    installDirName: "DMplan",
  },
  linux: {
    maintainer: "DMplan Studio <dev@dmplan.app>",
    comment: "Cross-platform Spaced Repetition & Incremental Reading Study App",
    categories: ["Education", "Utility"],
    command: "dmplan",
    formats: ["deb"],
  },
});
