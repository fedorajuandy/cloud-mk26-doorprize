import "#nitro/virtual/polyfills";
import { serve } from "srvx/node";
import { useNitroApp, useNitroHooks } from "nitro/app";
import { tracingSrvxPlugins } from "#nitro/virtual/tracing";
import { db } from "./db.js";
import { liveSocket } from "./live-socket.js";

const {
  NITRO_PORT,
  PORT,
  NITRO_HOST,
  HOST,
  NITRO_SSL_CERT: cert,
  NITRO_SSL_KEY: key,
} = process.env;
const server = serve({
  port: Number(NITRO_PORT ?? PORT ?? 3000),
  hostname: NITRO_HOST || HOST,
  tls: cert && key ? { cert, key } : undefined,
  fetch: useNitroApp().fetch,
  plugins: [...tracingSrvxPlugins],
});
const http = server.node.server;
liveSocket(db(), http);
http.once("close", () => useNitroHooks().callHook("close"));
