import "dotenv/config";
import { resolve } from "node:path";
import { liveSocket } from "./src/server/live-socket.js";
import { db } from "./src/server/db.js";
import { defineConfig } from "vite";
import { solidStart } from "@solidjs/start/config";
import { nitro } from "nitro/vite";
export default defineConfig({
  plugins: [
    solidStart({ devOverlay: false }),
    nitro(),
    {
      name: "live-games",
      configureServer({ httpServer }) {
        if (httpServer) liveSocket(db(), httpServer);
      },
    },
  ],
  server: { port: Number(process.env.PORT || 6229), strictPort: true },
  environments: {
    nitro: {
      build: {
        rolldownOptions: {
          external: ["knex", "mysql2", "better-sqlite3", "pdfkit", "socket.io"],
        },
      },
    },
  },
  nitro: {
    preset: "node-server",
    entry: resolve("src/server/entry.js"),
    traceDeps: ["knex", "mysql2", "better-sqlite3", "pdfkit", "socket.io"],
  },
});
