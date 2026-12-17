export async function up(db) {
  await db.schema.alterTable("live_rounds", (t) => {
    t.integer("position").unsigned().notNullable().defaultTo(0);
  });
  const positions = new Map();
  for (const { id, mode } of await db("live_rounds")
    .select("id", "mode")
    .orderBy("id")) {
    const position = (positions.get(mode) || 0) + 1;
    positions.set(mode, position);
    await db("live_rounds").where({ id }).update({ position });
  }
  await db.schema.alterTable("live_rounds", (t) =>
    t.unique(["mode", "position"]),
  );
}
export async function down(db) {
  await db.schema.alterTable("live_rounds", (t) => {
    t.dropUnique(["mode", "position"]);
    t.dropColumn("position");
  });
}
