import { Server } from "socket.io";
import { validKey } from "./live.js";
export function liveSocket(db, http) {
  const io = new Server({
    cors: { origin: process.env.LIVE_DISPLAY_ORIGIN || false },
  });
  io.use(async (socket, next) => {
    const { key, round_id, after = 0 } = socket.handshake.auth;
    if (
      !(validKey(key) || validKey(key, process.env.LIVE_DISPLAY_KEY || "")) ||
      !Number.isSafeInteger(round_id) ||
      round_id < 1 ||
      !Number.isSafeInteger(after) ||
      after < 0
    )
      return next(new Error("Invalid subscription"));
    try {
      const round = await db("live_rounds").where({ id: round_id }).first();
      if (!round || after > round.revision)
        return next(new Error("Invalid round or cursor"));
      next();
    } catch {
      return next(new Error("Database unavailable"));
    }
  });

  // The API and server entry may be compiled into separate bundles.
  function deliver(event) {
    const members = io.sockets.adapter.rooms.get(String(event.id));
    if (!members) return;
    for (const id of members) io.sockets.sockets.get(id)?.data.enqueue(event);
  }
  const events = new BroadcastChannel("doorprize:committed");
  events.onmessage = ({ data }) => deliver(data);
  http.once("close", () => events.close());
  io.attach(http, { destroyUpgrade: false });

  io.on("connection", (socket) => {
    const { round_id, after = 0 } = socket.handshake.auth;
    let cursor = after;
    const pending = new Map();
    // Subscribe before taking the replay snapshot. Merge concurrent commits
    // by revision so a live update cannot overtake or duplicate history.
    socket.data.enqueue = (event) => {
      if (event.revision <= cursor) return;
      pending.set(event.revision, event);
      while (pending.has(cursor + 1)) {
        cursor++;
        socket.emit("doorprize", pending.get(cursor));
        pending.delete(cursor);
      }
    };
    socket.join(String(round_id));
    async function replay() {
      const { revision } = await db("live_rounds")
        .where({ id: round_id })
        .first("revision");
      while (socket.connected && cursor < revision) {
        const rows = await db("live_events")
          .where({ round_id })
          .whereBetween("revision", [cursor + 1, revision])
          .orderBy("revision")
          .limit(50);
        if (!rows.length) throw new Error("Missing event history");
        for (const row of rows) socket.data.enqueue(JSON.parse(row.payload));
      }
    }
    replay().catch((error) => {
      console.error("Live replay failed", error);
      socket.conn.close();
    });
  });
  return io;
}
