export async function up(db) {
  await db.schema.createTable("live_rounds", (t) => {
    t.increments("id");
    t.string("mode").notNullable();
    t.string("state").notNullable().defaultTo("waiting");
    t.integer("slots").notNullable();
    t.text("codes").notNullable();
    t.string("prize");
    t.integer("revision").notNullable().defaultTo(0);
    t.bigInteger("started_at");
  });
  await db.schema.createTable("live_players", (t) => {
    t.uuid("id").primary();
    t.integer("round_id").unsigned().references("live_rounds.id").notNullable();
    t.string("full_name");
    t.string("phone");
    t.string("seating_number");
    t.string("external_id");
    t.unique(["round_id", "external_id"]);
    t.string("outcome");
    t.integer("place");
    t.integer("code_slot");
    t.unique(["round_id", "place"]);
    t.string("prize");
    t.bigInteger("elapsed_ms");
  });
  await db.schema.createTable("live_events", (t) => {
    t.integer("round_id").unsigned().references("live_rounds.id").notNullable();
    t.integer("revision").notNullable();
    t.primary(["round_id", "revision"]);
    t.text("payload").notNullable();
  });
}
export async function down(db) {
  for (const table of ["live_events", "live_players", "live_rounds"])
    await db.schema.dropTable(table);
}
