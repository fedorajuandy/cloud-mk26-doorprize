import { untrack, createSignal, For, Show, onMount } from "solid-js";
import AdminLayout, { useAdmin } from "../components/AdminLayout.jsx";
import { api } from "../lib/api.js";

const modes = { roulette: "Roulette", toggle: "Toggle", claw: "Claw machine" };
function Editor(props) {
  const row = untrack(() => props.round);
  const [items, setItems] = createSignal(
    row.inventory?.length ? row.inventory : [{}],
  );
  const claw = row.mode === "claw";
  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const data = {
      mode: row.mode,
      round_name: form.get("round_name").trim() || undefined,
    };
    if (claw) {
      const amounts = form.getAll("amount"),
        percentages = form.getAll("percentage");
      data.inventory = form.getAll("prize").map((prize, i) => ({
        prize,
        amount: Number(amounts[i]),
        percentage: Number(percentages[i]),
      }));
    } else {
      data.prize = form.get("prize");
      data.slots = Number(form.get("slots"));
      if (row.mode === "toggle")
        data.codes = form
          .get("codes")
          .trim()
          .split(/[\s,]+/);
    }
    props.save(data, row.id);
  }
  return (
    <form class="card settings-card integration-card" onSubmit={submit}>
      <h2>{row.id ? "Edit round #" + row.position : "New round"}</h2>
      <label>
        Round name
        <input
          name="round_name"
          value={row.round_name || ""}
          maxlength="255"
          placeholder="Optional"
        />
      </label>
      <Show
        when={!claw}
        fallback={
          <>
            <For each={items()}>
              {(item, i) => (
                <fieldset>
                  <legend>Prize {i() + 1}</legend>
                  <label>
                    Prize name
                    <input
                      name="prize"
                      required
                      maxlength="255"
                      value={item.prize || ""}
                    />
                  </label>
                  <div class="form-grid">
                    <label>
                      Amount
                      <input
                        name="amount"
                        type="number"
                        required
                        min="1"
                        max="100000000"
                        value={item.amount ?? 1}
                      />
                    </label>
                    <label>
                      Chance (%)
                      <input
                        name="percentage"
                        type="number"
                        required
                        min="0.01"
                        max="100"
                        step="0.01"
                        value={item.percentage ?? ""}
                      />
                    </label>
                  </div>
                  <Show when={items().length > 1}>
                    <button
                      class="secondary"
                      type="button"
                      onClick={() =>
                        setItems(items().filter((x) => x !== item))
                      }
                    >
                      Remove prize
                    </button>
                  </Show>
                </fieldset>
              )}
            </For>
            <button
              class="secondary"
              type="button"
              disabled={items().length >= 30}
              onClick={() => setItems([...items(), {}])}
            >
              Add prize
            </button>
            <p class="muted">
              Unused chances and sold-out prizes give zonk. Total chance must be
              100% or less.
            </p>
          </>
        }
      >
        <div class="form-grid">
          <label>
            Prize
            <input
              name="prize"
              maxlength="255"
              value={row.prize || ""}
              required
            />
          </label>
          <label>
            Winners
            <input
              name="slots"
              type="number"
              min="1"
              max="100"
              required
              value={row.slots || 1}
            />
          </label>
        </div>
        <Show when={row.mode === "toggle"}>
          <label>
            Winning codes
            <input
              required
              name="codes"
              value={row.codes?.join(", ") || ""}
              placeholder="0123, 7294"
            />
            <small>
              Enter one shared code or one distinct code per winner, separated
              by commas.
            </small>
          </label>
        </Show>
      </Show>
      <div class="form-grid">
        <button class="primary" disabled={props.busy}>
          {row.id ? "Save changes" : "Create round"}
        </button>
        <Show when={row.id}>
          <button
            type="button"
            class="secondary"
            onClick={() => props.cancel()}
          >
            Cancel
          </button>
        </Show>
      </div>
    </form>
  );
}
function Games() {
  const user = useAdmin();
  const [draft, setDraft] = createSignal({ mode: "roulette" }),
    [rounds, setRounds] = createSignal([]),
    [busy, setBusy] = createSignal(false),
    [error, setError] = createSignal("");
  const mode = () => draft().mode;
  const visible = () => rounds().filter((r) => r.mode === mode());
  function reset(next = mode()) {
    setDraft({ mode: next });
    setError("");
  }
  async function refresh(data, id, direction) {
    setBusy(true);
    setError("");
    try {
      if (direction) {
        await api("/live/" + id + "/move", {
          method: "POST",
          body: JSON.stringify({ direction, position: data.position }),
        });
      } else if (data) {
        await api("/live" + (id ? "/" + id : ""), {
          method: id ? "PUT" : "POST",
          body: JSON.stringify(data),
        });
        reset();
      }
      setRounds(await api("/live"));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  onMount(() => {
    if (user.role_id === 1) void refresh();
  });
  return (
    <Show when={user.role_id === 1} fallback="Super Admin access required.">
      <h1>Live games</h1>
      <div class="tabs">
        <For each={Object.keys(modes)}>
          {(key) => (
            <button
              disabled={busy()}
              classList={{ active: mode() === key }}
              aria-pressed={mode() === key}
              onClick={() => reset(key)}
            >
              {modes[key]}
            </button>
          )}
        </For>
      </div>
      <Show when={draft()} keyed>
        {(row) => (
          <Editor
            round={row}
            save={refresh}
            busy={busy()}
            cancel={() => reset()}
          />
        )}
      </Show>
      <Show when={error()}>
        <p class="error" role="alert">
          {error()}
        </p>
      </Show>
      <section class="card settings-card integration-card">
        <div class="form-grid">
          <h2>{modes[mode()]} rounds</h2>
          <button class="secondary" disabled={busy()} onClick={() => refresh()}>
            Refresh
          </button>
        </div>
        <For each={visible()} fallback={<p class="muted">No rounds yet.</p>}>
          {(row) => (
            <fieldset>
              <legend>
                Round #{row.position} {row.round_name}
              </legend>
              <div class="round-order">
                <small class="muted">ID {row.id}</small>
                <button
                  class="secondary"
                  disabled={busy() || !!draft().id || row.position === 1}
                  onClick={() => refresh(row, row.id, "up")}
                >
                  ↑ Move up
                </button>
                <button
                  class="secondary"
                  disabled={
                    busy() || !!draft().id || row.position === visible().length
                  }
                  onClick={() => refresh(row, row.id, "down")}
                >
                  ↓ Move down
                </button>
              </div>
              <Show when={row.mode !== "claw"}>
                <p>
                  {row.prize || "Prize required"} · {row.slots} winner(s)
                </p>
              </Show>
              <Show when={row.codes.length > 0}>
                <p>Codes · {row.codes.join(", ")}</p>
              </Show>
              <For each={row.inventory}>
                {(item) => (
                  <p>
                    {item.prize} · {item.percentage}% · {item.remaining} of{" "}
                    {item.amount} left
                  </p>
                )}
              </For>
              <Show
                when={row.revision === 0 && row.state === "active"}
                fallback={
                  <small>
                    {row.state === "finished" ? "Quota reached" : "In use"}
                  </small>
                }
              >
                <button
                  class="secondary"
                  disabled={busy()}
                  onClick={() => {
                    setDraft(row);
                    setError("");
                    window.scrollTo(0, 0);
                  }}
                >
                  Edit round
                </button>
              </Show>
            </fieldset>
          )}
        </For>
      </section>
    </Show>
  );
}
export default function Live() {
  return (
    <AdminLayout>
      <Games />
    </AdminLayout>
  );
}
