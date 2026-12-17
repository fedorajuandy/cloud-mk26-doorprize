export async function up(db) {
  await db.schema.createTable("live_participants", (t) => {
    t.uuid("id").primary();
    t.string("external_id").unique();
    t.string("full_name");
    t.string("phone");
    t.string("seating_number");
  });
  await db.schema.alterTable("live_rounds", (t) => {
    t.string("round_name");
    t.text("inventory");
  });
  await db.schema.alterTable("live_players", (t) => {
    t.uuid("participant_id").references("live_participants.id");
    t.unique(["round_id", "participant_id"]);
  });
  // Retain legacy per-round IDs and results while linking repeated external identities.
  for (const row of await db("live_players").orderBy("round_id")) {
    const { id, external_id, full_name, phone, seating_number } = row;
    const previous =
      external_id &&
      (await db("live_participants").where({ external_id }).first());
    if (!previous)
      await db("live_participants").insert({
        id,
        external_id,
        full_name,
        phone,
        seating_number,
      });
    await db("live_players")
      .where({ id })
      .update({ participant_id: previous?.id ?? id });
  }
  await db("live_rounds")
    .where({ state: "waiting" })
    .update({ state: "active", started_at: Date.now() });
}
export async function down(db) {
  await db.schema.alterTable("live_players", (t) => {
    if (db.client.config.client === "mysql2") t.dropForeign("participant_id");
    t.dropUnique(["round_id", "participant_id"]);
    t.dropColumn("participant_id");
  });
  await db.schema.alterTable("live_rounds", (t) =>
    t.dropColumns("round_name", "inventory"),
  );
  await db.schema.dropTable("live_participants");
}
