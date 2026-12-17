import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { io } from "socket.io-client";
import { testDatabase } from "./helpers/database.js";
import { seed } from "../seeds/001_admin.js";
import { tokenFor } from "../src/server/auth.js";
import { handleApi } from "../src/server/api.js";
import { liveSocket } from "../src/server/live-socket.js";

test(
  "live games separate operator and upstream actions and replay committed results",
  { timeout: 15000 },
  async (t) => {
    Object.assign(process.env, {
      LIVE_API_KEY: "upstream",
      LIVE_DISPLAY_KEY: "screen",
      JWT_SECRET: "a".repeat(40),
      ADMIN_USERNAME: "liveadmin",
      ADMIN_PASSWORD: "Test-admin-password-123",
    });
    const fixture = await testDatabase(),
      { db } = fixture;
    t.after(() => fixture.close());
    await db.migrate.latest();
    await seed(db);
    const cookie =
      "admin_session=" + (await tokenFor(await db("users").first()));
    const initial = await handleApi(
      new Request("http://localhost/api/live", { headers: { cookie } }),
      db,
    );
    assert.equal(initial.status, 200);
    assert.deepEqual(await initial.json(), { data: [] });
    async function call(path, data = {}, status = 200, admin = false) {
      const response = await handleApi(
        new Request("http://localhost/api/live" + path, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(admin ? { cookie } : { authorization: "Bearer upstream" }),
          },
          body: JSON.stringify(data),
        }),
        db,
      );
      const payload = await response.json();
      assert.equal(response.status, status, JSON.stringify(payload));
      return payload.data;
    }
    const create = async (data) => "/" + (await call("", data, 201, true)).id;
    const join = async (data) => ({
      id: (await call("/participants", data)).player_id,
    });
    await call("", { mode: "roulette" }, 401);
    await call(
      "",
      { mode: "toggle", slots: 2, codes: ["01", "01"], prize: "Tea" },
      400,
      true,
    );
    const a = await join({
      external_id: "guest",
      phone: "private",
      seating_number: "A01",
    });
    assert.deepEqual(await join({ external_id: "guest" }), a);
    const r = await create({ mode: "roulette", prize: "Bike" });
    const b = await join();
    const read = async (path) =>
      (
        await (
          await handleApi(
            new Request("http://localhost/api/live/" + path, {
              headers: { authorization: "Bearer upstream" },
            }),
            db,
          )
        ).json()
      ).data;
    const pool = await read("participants");
    assert.equal(pool.length, 2);
    assert.ok(!JSON.stringify(pool).includes("private"));
    await call(r + "/result", { ...a, prize: "Car" }, 400);
    const event = await call(r + "/result", { ...a, prize: "Bike" });
    assert.equal(event.player.id, a.id);
    assert.equal((await call(r + "/status", b)).player.outcome, "lost");
    await call(r + "/result", { ...b, prize: "Bike" }, 409);
    const http = createServer();
    const server = liveSocket(db, http);
    http.listen(0, "127.0.0.1");
    await once(http, "listening");
    const client = io("http://127.0.0.1:" + http.address().port, {
      auth: { key: "screen", round_id: Number(r.slice(1)), after: 0 },
    });
    try {
      const [message] = await once(client, "doorprize", {
        signal: AbortSignal.timeout(3000),
      });
      assert.deepEqual(message, event);
      assert.ok(!JSON.stringify(message).includes("private"));
    } finally {
      client.close();
      await server.close();
    }
    const g = await create({
      mode: "toggle",
      slots: 2,
      codes: ["001", "002"],
      prize: "Tea",
    });
    assert.ok(!JSON.stringify(await read("rounds")).includes("001"));
    const p = a,
      q = b;
    const submit = (who, code, status) =>
      call(g + "/submit", { ...who, code }, status);
    assert.equal((await submit(p, "2")).correct, false);
    assert.equal((await submit(p, "002")).rank, 1);
    await submit(p, "001", 409);
    assert.equal((await submit(q, "002")).correct, false);
    assert.equal((await submit(q, "001")).state, "finished");
    const shared = await create({
      mode: "toggle",
      prize: "Book",
      codes: ["0"],
    });
    const move = { direction: "up", position: 2 };
    await call(shared + "/move", move, 401);
    await call(shared + "/move", move, 200, true);
    await call(shared + "/move", move, 409, true);
    const ordered = await read("rounds");
    assert.deepEqual(
      ordered
        .filter((row) => row.mode === "toggle")
        .map((row) => ["/" + row.id, row.position]),
      [
        [shared, 1],
        [g, 2],
      ],
    );
    assert.equal(ordered.find((row) => row.mode === "roulette").position, 1);
    const guests = await Promise.all([join(), join()]);

    const race = await Promise.all(
      guests.map((guest) =>
        handleApi(
          new Request("http://localhost/api/live" + shared + "/submit", {
            method: "POST",
            headers: {
              authorization: "Bearer upstream",
              "content-type": "application/json",
            },
            body: JSON.stringify({ ...guest, code: "0" }),
          }),
          db,
        ),
      ),
    );
    assert.deepEqual(race.map((x) => x.status).sort(), [200, 409]);
    const item = { prize: "Coffee", amount: 1, percentage: 100 };
    await call(
      "",
      { mode: "claw", inventory: [item, { ...item, prize: "Tea" }] },
      400,
      true,
    );
    const c = await create({ mode: "claw", inventory: [item] });
    const draws = await Promise.all(
      [a, b].map((guest) => call(c + "/draw", guest)),
    );
    assert.deepEqual(draws.map((d) => d.player.outcome).sort(), [
      "lost",
      "won",
    ]);
    assert.equal(
      draws.find((d) => d.player.outcome === "lost").player.prize,
      null,
    );
    assert.equal(
      draws.find((d) => d.player.outcome === "won").player.prize,
      "Coffee",
    );
    await call(c + "/draw", a, 409);
    await call(c + "/result", { ...a, prize: "Coffee" }, 409);
    assert.equal(
      JSON.parse(
        (
          await db("live_rounds")
            .where({ id: c.slice(1) })
            .first()
        ).inventory,
      )[0].remaining,
      0,
    );
  },
);
