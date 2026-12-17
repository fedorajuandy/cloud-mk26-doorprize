import { randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { authenticate, authorize } from "./auth.js";
import { fail } from "./errors.js";
import { body, json, idSchema } from "./http.js";

// Nitro may run API handlers in a separate Vite worker during development.
const events = new BroadcastChannel("doorprize:committed");
events.unref();

const label = z.string().trim().min(1).max(255).nullish();
const digits = z.string().regex(/^\d{1,32}$/);
const name = z.string().trim().min(1).max(255);
const item = z.strictObject({
  prize: name,
  amount: z.number().int().min(1).max(100000000),
  percentage: z.number().positive().max(100).multipleOf(0.01),
});
const config = z.strictObject({
  mode: z.enum(["roulette", "toggle", "claw"]),
  round_name: name.optional(),
  slots: z.number().int().min(1).max(100).default(1),
  codes: z.array(digits).max(100).default([]),
  prize: label,
  inventory: z.array(item).max(30).default([]),
});
const registration = z.strictObject({
  full_name: label,
  phone: label,
  seating_number: label,
  external_id: label,
});
const player = z.strictObject({ id: z.uuid() });
export function validKey(value, key = process.env.LIVE_API_KEY) {
  if (!key || typeof value !== "string") return false;
  const a = Buffer.from(value),
    b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}
function summary({
  id,
  mode,
  round_name,
  position,
  state,
  revision,
  started_at,
  slots,
  prize,
}) {
  return {
    id,
    mode,
    round_name,
    position,
    state,
    revision,
    started_at,
    slots,
    prize,
  };
}
const points = (item) => Math.round(item.percentage * 100);
function settings(input) {
  const data = config.parse(input);
  const { mode, slots, codes, inventory } = data;
  if (
    mode === "toggle" &&
    (![1, slots].includes(codes.length) || new Set(codes).size !== codes.length)
  )
    fail(400, "Enter one shared code or one distinct code per winner.");
  if (mode !== "toggle" && codes.length) fail(400, "Only toggle uses codes.");
  if (mode === "claw") {
    if (
      !inventory.length ||
      inventory.reduce((sum, i) => sum + points(i), 0) > 10000 ||
      new Set(inventory.map((i) => i.prize)).size !== inventory.length
    )
      fail(400, "Use distinct prizes with percentages totaling at most 100%.");
    data.slots = 0;
    data.prize = null;
  } else if (!data.prize || inventory.length)
    fail(400, "Specify one prize for this round.");
  return {
    ...data,
    round_name: data.round_name ?? null,
    codes: JSON.stringify(codes),
    inventory: JSON.stringify(
      inventory.map((i) => ({ ...i, remaining: i.amount })),
    ),
  };
}
function draw(inventory) {
  let roll = randomInt(10000);
  for (const item of inventory) {
    roll -= points(item);
    if (roll < 0) {
      if (!item.remaining) return null;
      item.remaining--;
      return item.prize;
    }
  }
  return null;
}
async function register(db, input) {
  const data = registration.parse(input);
  const id = randomUUID();
  const insert = db("live_participants").insert({ ...data, id });
  if (!data.external_id) {
    await insert;
    return { player_id: id };
  }
  await insert.onConflict("external_id").ignore();
  const row = await db("live_participants")
    .where({ external_id: data.external_id })
    .first();
  return { player_id: row.id };
}
const actions = {
  submit: player.extend({ code: digits }),
  result: player.extend({ prize: name }),
  draw: player,
  status: player,
};
const modes = { roulette: "result", toggle: "submit", claw: "draw" };
export async function liveApi(req, db, id, action) {
  const post = req.method === "POST",
    get = req.method === "GET";
  const upstream =
    id === "participants" || id === "rounds" || Object.hasOwn(actions, action);
  if (upstream) {
    const header = req.headers.get("authorization") || "";
    if (!header.startsWith("Bearer ") || !validKey(header.slice(7)))
      fail(401, "Invalid integration key.");
  } else authorize(await authenticate(req, db));
  if (id === "participants" && !action) {
    if (post) return json(await register(db, await body(req)));
    if (get)
      return json(
        await db("live_participants").select(
          "id",
          "full_name",
          "seating_number",
        ),
      );
  }
  if (id === "rounds" && !action && get)
    return json(
      (await db("live_rounds").orderBy(["mode", "position"])).map(summary),
    );
  if (!id && get)
    return json(
      (await db("live_rounds").orderBy(["mode", "position"])).map((row) => ({
        ...row,
        codes: JSON.parse(row.codes),
        inventory: JSON.parse(row.inventory || "[]"),
      })),
    );
  if (!id && post) {
    const data = settings(await body(req));
    const [round] = await db.transaction(async (tx) => {
      const last = await tx("live_rounds")
        .where({ mode: data.mode })
        .orderBy("position", "desc")
        .forUpdate()
        .first("position");
      return tx("live_rounds").insert({
        position: (last?.position ?? 0) + 1,
        ...data,
        state: "active",
        started_at: Date.now(),
      });
    });
    return json({ id: round }, 201);
  }
  idSchema.parse(id);
  if (action === "move" && post) {
    const { direction, position } = z
      .strictObject({
        direction: z.enum(["up", "down"]),
        position: z.number().int().positive(),
      })
      .parse(await body(req));
    const target = position + (direction === "up" ? -1 : 1);
    return json(
      await db.transaction(async (tx) => {
        const round = await tx("live_rounds").where({ id }).first("mode");
        if (!round) fail(404, "Round not found.");
        const pair = await tx("live_rounds")
          .where({ mode: round.mode })
          .whereIn("position", [position, target])
          .orderBy("position")
          .forUpdate()
          .select("id", "position");
        const current = pair.find((r) => r.position === position);
        const neighbor = pair.find((r) => r.position === target);
        if (current?.id !== Number(id) || !neighbor)
          fail(
            409,
            "Round order changed or reached the edge. Refresh the list.",
          );
        // Position zero is reserved for swapping under the unique mode/position index.
        const move = (id, position) =>
          tx("live_rounds").where({ id }).update({ position });
        await move(current.id, 0);
        await move(neighbor.id, position);
        await move(current.id, target);
        return { id: current.id, position: target };
      }),
    );
  }
  const edit = req.method === "PUT" && !action;
  if (!edit && !(get && !action) && !(post && Object.hasOwn(actions, action)))
    fail(404, "Unknown endpoint.");
  const input = edit
    ? settings(await body(req))
    : post
      ? actions[action].parse(await body(req))
      : null;
  let committedEvent;
  const result = await db.transaction(async (tx) => {
    // Serialize quota and inventory decisions per round, including edits.
    const round = await tx("live_rounds").where({ id }).forUpdate().first();
    if (!round) fail(404, "Round not found.");
    const round_id = round.id;
    const results = () => tx("live_players").where({ round_id });
    if (get)
      return {
        ...summary(round),
        results: await results()
          .select(
            "participant_id as id",
            "full_name",
            "seating_number",
            "place",
            "prize",
            "outcome",
          )
          .whereNotNull("outcome")
          .orderBy("place"),
      };
    if (edit) {
      if (
        round.mode !== input.mode ||
        round.state !== "active" ||
        (await results().whereNotNull("outcome").first())
      )
        fail(409, "Only unused rounds of the same mode can be edited.");
      await tx("live_rounds").where({ id }).update(input);
      return { id: round_id };
    }
    const guest = await tx("live_participants")
      .where({ id: input.id })
      .first("id", "full_name", "seating_number");
    if (!guest) fail(404, "Participant not found.");
    const existing = await results()
      .where({ participant_id: guest.id })
      .first();
    if (action === "status")
      return {
        round: summary(round),
        player: {
          ...guest,
          place: existing?.place ?? null,
          prize: existing?.prize ?? null,
          outcome:
            existing?.outcome ?? (round.state === "finished" ? "lost" : null),
        },
      };
    if (modes[round.mode] !== action || round.state !== "active")
      fail(409, "Wrong mode or quota reached.");
    if (existing?.outcome) fail(409, "Participant already has a result.");
    let prize = round.prize,
      place = null,
      code_slot = null;
    if (action === "draw") {
      const inventory = JSON.parse(round.inventory || "[]");
      if (!inventory.length) fail(409, "Configure claw prizes first.");
      prize = draw(inventory);
      round.inventory = JSON.stringify(inventory);
    } else {
      if (!prize) fail(409, "Configure a prize for this round first.");
      const taken = await results().whereNotNull("outcome").pluck("code_slot");
      place = taken.length + 1;
      if (place > round.slots) fail(409, "Quota reached.");
      if (action === "result") {
        if (input.prize !== prize)
          fail(400, "Prize does not match this round.");
      } else {
        const codes = JSON.parse(round.codes);
        code_slot =
          codes.length === 1 && codes[0] === input.code
            ? place
            : codes.indexOf(input.code) + 1;
        if (!code_slot || taken.includes(code_slot)) return { correct: false };
      }
      if (place === round.slots) round.state = "finished";
    }
    const outcome = prize ? "won" : "lost";
    const record = {
      place,
      code_slot,
      prize,
      outcome,
      elapsed_ms: Date.now() - Number(round.started_at),
    };
    if (existing) await results().where({ id: existing.id }).update(record);
    else
      await tx("live_players").insert({
        ...guest,
        ...record,
        id: randomUUID(),
        participant_id: guest.id,
        round_id,
      });
    round.revision++;
    await tx("live_rounds").where({ id }).update({
      state: round.state,
      revision: round.revision,
      inventory: round.inventory,
    });
    const event = {
      ...summary(round),
      type: action === "draw" ? "result" : "winner",
      player: { ...guest, place, prize, outcome },
      ...(action === "submit" ? { correct: true, rank: place } : {}),
    };
    await tx("live_events").insert({
      round_id,
      revision: round.revision,
      payload: JSON.stringify(event),
    });
    committedEvent = event;
    return event;
  });
  if (committedEvent) events.postMessage(committedEvent);
  return json(result);
}
