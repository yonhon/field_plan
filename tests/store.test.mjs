// ローカルの保存（app/store.js）のテスト。実行: node --test "tests/*.test.mjs"
import { beforeEach, test } from "./test-api.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createLocalStore, createSupabaseStore, currentOperation, duringOperation, fetchWithOperation, forgetImageUrls, inOrder, startOperation } from "../app/store.js";

const bed = { id: "bed1", plan_id: "p1", block_id: "b1", seq: 1, shape: [[0, 0], [1, 0], [1, 1], [0, 1]] };
const planting = { id: "pl1", plan_id: "p1", bed_id: "bed1", seq: 1 };

beforeEach(() => {
  const items = new Map();
  globalThis.localStorage = {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
    removeItem: (key) => items.delete(key),
  };
  localStorage.setItem("field_plan_local", JSON.stringify({ zones: [{ id: "z1", plan_id: "p1" }], blocks: [{ id: "b1", plan_id: "p1", zone_id: "z1" }] }));
});

function signingStore() {
  const signed = [];
  const client = {
    storage: {
      from: () => ({
        createSignedUrl: async (path) => {
          signed.push(path);
          return { data: { signedUrl: `https://example.test/${path}?token=${signed.length}` }, error: null };
        },
      }),
    },
  };
  return { store: createSupabaseStore(client, {}), signed };
}

test("下絵の URL は、次の起動でも同じものを使う", async () => {
  const first = signingStore();
  const url = await first.store.imageUrl("f1/a.png");
  const second = signingStore();
  assert.equal(await second.store.imageUrl("f1/a.png"), url);
  assert.deepEqual(second.signed, []);
  await second.store.imageUrl("f1/b.png");
  assert.deepEqual(second.signed, ["f1/b.png"]);
});

test("下絵の URL は、期限が近いと発行し直し、切れた分を忘れる", async () => {
  const day = 24 * 60 * 60 * 1000;
  const items = { "f1/a.png": { url: "old", expires: Date.now() + day / 2 }, "f1/b.png": { url: "gone", expires: Date.now() - 1 } };
  localStorage.setItem("field_plan_image_urls", JSON.stringify(items));
  const { store, signed } = signingStore();
  assert.notEqual(await store.imageUrl("f1/a.png"), "old");
  assert.deepEqual(signed, ["f1/a.png"]);
  assert.deepEqual(Object.keys(JSON.parse(localStorage.getItem("field_plan_image_urls"))), ["f1/a.png"]);
});

test("ログアウトで下絵の URL を忘れる", async () => {
  await signingStore().store.imageUrl("f1/a.png");
  forgetImageUrls();
  const { store, signed } = signingStore();
  await store.imageUrl("f1/a.png");
  assert.deepEqual(signed, ["f1/a.png"]);
});

test("ふつうのローカルの保存は、親のない行も入る", async () => {
  const store = createLocalStore();
  await store.upsert("plantings", [planting]);
  assert.equal((await store.list("plantings", "p1")).length, 1);
});

test("strict では、親のない行を 23503 で断る", async () => {
  const store = createLocalStore({ strict: true });
  await assert.rejects(store.upsert("plantings", [planting]), { code: "23503" });
  assert.equal((await store.list("plantings", "p1")).length, 0);
});

test("strict では、親の保存を待てば入る", async () => {
  const store = createLocalStore({ strict: true });
  await store.upsert("beds", [bed]);
  await store.upsert("plantings", [planting]);
  assert.equal((await store.list("plantings", "p1")).length, 1);
});

test("strict では、同時に保存すると親が遅れて、子が断られる", async () => {
  const store = createLocalStore({ strict: true });
  const [parent, child] = await Promise.allSettled([store.upsert("beds", [bed]), store.upsert("plantings", [planting])]);
  assert.equal(parent.status, "fulfilled");
  assert.equal(child.reason?.code, "23503");
});

test("inOrder は、同時に呼んでも呼んだ順に保存する", async () => {
  const store = inOrder(createLocalStore({ strict: true }));
  const writes = [store.upsert("beds", [bed]), store.upsert("plantings", [planting])];
  assert.equal(store.writing(), true);
  await Promise.all(writes);
  assert.equal(store.writing(), false);
  assert.equal((await store.list("plantings", "p1")).length, 1);
});

test("inOrder は、前の書き込みが失敗しても次を送り、失敗はその呼び出しに返す", async () => {
  const store = inOrder(createLocalStore({ strict: true }));
  const failed = store.upsert("plantings", [planting]);
  const next = store.upsert("beds", [bed]);
  await assert.rejects(failed, { code: "23503" });
  await next;
  assert.equal((await store.list("beds", "p1")).length, 1);
  assert.equal(store.writing(), false);
});

// 書き込みの中で送るリクエストの見出しを集める
async function sentHeaders(run) {
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    sent.push(new Headers(options.headers).get("x-op-id"));
    return { ok: true };
  };
  try {
    await run();
  } finally {
    globalThis.fetch = realFetch;
  }
  return sent;
}

const REST = "https://example.supabase.co/rest/v1/works";
const fakeStore = () => ({ upsert: (url) => fetchWithOperation(url, { method: "POST" }) });

test("書き込みには、呼んだ時点の操作の ID が付く。操作が変わっても、待っている書き込みの ID は変わらない", async () => {
  const store = inOrder(fakeStore());
  startOperation();
  const first = currentOperation();
  const sent = await sentHeaders(async () => {
    const writes = [store.upsert(REST)];
    startOperation();
    writes.push(store.upsert(REST));
    await Promise.all(writes);
  });
  assert.deepEqual(sent, [first, currentOperation()]);
  assert.notEqual(sent[0], sent[1]);
});

test("あとから送る保存は、duringOperation で元の操作の ID になる", async () => {
  const store = inOrder(fakeStore());
  const sent = await sentHeaders(async () => {
    await duringOperation("op-old", () => store.upsert(REST));
    await store.upsert(REST);
  });
  assert.equal(sent[0], "op-old");
  assert.equal(sent[1], currentOperation());
});

test("読み取り、認証、書き込みの外のリクエストには、操作の ID を付けない", async () => {
  const store = inOrder({
    upsert: async () => {
      await fetchWithOperation(REST);
      await fetchWithOperation("https://example.supabase.co/auth/v1/token", { method: "POST" });
    },
  });
  const sent = await sentHeaders(async () => {
    await store.upsert();
    await fetchWithOperation(REST, { method: "POST" });
  });
  assert.deepEqual(sent, [null, null, null]);
});

test("inOrder は、持っていない書き込みの関数を足さない", () => {
  const store = inOrder({ upsert: async () => {} });
  assert.equal(store.saveLog, undefined);
});

test("strict でも、親を指さない行は入る", async () => {
  const store = createLocalStore({ strict: true });
  await store.upsert("works", [{ id: "w1", plan_id: "p1", block_id: "b1", planting_id: null, work_type: "rotary", seq: 1 }]);
  assert.equal((await store.list("works", "p1")).length, 1);
});

// DB の not null をまねる（2026-12-09 に、作業の cancel_note と肥料の n_pct が、ローカルの保存でだけ通っていた）
const work = { id: "w1", plan_id: "p1", block_id: "b1", planting_id: null, work_type: "rotary", seq: 1 };

test("strict では、not null の列に null を入れる行を 23502 で断る（既定値のある列でも）", async () => {
  const store = createLocalStore({ strict: true });
  await assert.rejects(store.upsert("works", [{ ...work, cancel_note: null }]), { code: "23502", message: /"cancel_note" of relation "works"/ });
  await assert.rejects(store.upsert("fertilizers", [{ id: "fe1", name: "肥料", n_pct: null }]), { code: "23502", message: /"n_pct"/ });
  assert.equal((await store.list("works", "p1")).length, 0);
});

test("strict では、DB の check 制約に触れる行を 23514 で断る: 片方だけの日付、前後が逆の日付、範囲を外れた日数（#17、#18）", async () => {
  const store = createLocalStore({ strict: true });
  await assert.rejects(store.upsert("works", [{ ...work, plan_start: null, plan_end: "2026-11-20" }]), { code: "23514", message: /works_plan_dates_paired/ });
  await assert.rejects(store.upsert("works", [{ ...work, plan_start: "2026-11-20", plan_end: null }]), { code: "23514", message: /works_plan_dates_paired/ });
  await assert.rejects(store.upsert("works", [{ ...work, plan_start: "2026-11-21", plan_end: "2026-11-20" }]), { code: "23514", message: /works_plan_dates_ordered/ });
  await assert.rejects(store.saveWorkType({ code: "ridge", label: "畝立て", sort: 1, default_days: 3651, min_gap_days: 0 }), { code: "23514", message: /work_types_default_days_range/ });
  await assert.rejects(store.saveWorkType({ code: "ridge", label: "畝立て", sort: 1, default_days: 0, min_gap_days: 0 }), { code: "23514", message: /work_types_default_days_range/ });
  await assert.rejects(store.saveWorkType({ code: "ridge", label: "畝立て", sort: 1, default_days: 1, min_gap_days: 99999999 }), { code: "23514", message: /work_types_min_gap_days_range/ });
  await assert.rejects(store.upsert("crops", [{ id: "c1", name: "試験菜", grow_days: 99999999 }]), { code: "23514", message: /crops_grow_days_range/ });
  await assert.rejects(store.upsert("crops", [{ id: "c1", name: "試験菜", harvest_days: -1 }]), { code: "23514", message: /crops_harvest_days_range/ });
  assert.equal((await store.list("works", "p1")).length, 0);
  // 両方の日付、両方空、同じ日、上限ちょうどの日数、空の日数は入る
  await store.upsert("works", [{ ...work, plan_start: "2026-11-20", plan_end: "2026-11-20" }, { ...work, id: "w2", plan_start: null, plan_end: null }]);
  await store.saveWorkType({ code: "ridge", label: "畝立て", sort: 1, default_days: 3650, min_gap_days: 0 });
  await store.upsert("crops", [{ id: "c1", name: "試験菜", grow_days: 3650, harvest_days: null }]);
  assert.equal((await store.list("works", "p1")).length, 2);
});

test("strict では、新しい行に既定値のない not null の列がなければ断る。前からある行や既定値のある列は、なくてよい", async () => {
  const store = createLocalStore({ strict: true });
  const noType = { ...work, work_type: undefined }; // 列を送らない
  await assert.rejects(store.upsert("works", [noType]), { code: "23502", message: /"work_type"/ });
  await store.upsert("works", [work]); // note、cancel_note、detail は DB の既定値になる
  await store.upsert("works", [noType]); // 前からある行
  assert.equal((await store.list("works", "p1")).length, 1);
});

test("strict では、作業時間と変更の記録の書き込みも not null を確かめる", async () => {
  const store = createLocalStore({ strict: true });
  await assert.rejects(store.saveSession({ field_id: "f1", started_at: "2026-01-01T00:00:00Z", label: null }), { code: "23502" });
  await assert.rejects(store.saveSession({ field_id: "f1" }), { code: "23502", message: /"started_at"/ });
  await assert.rejects(store.addChange({ id: "ch1", no: null, day: "2026-01-01", kind: "k" }), { code: "23502", message: /"text"/ });
  assert.equal(await store.addChange({ id: "ch1", no: null, day: "2026-01-01", kind: "k", text: "t" }), 1);
});

test("ふつうのローカルの保存は、not null を確かめない", async () => {
  const store = createLocalStore();
  await store.upsert("works", [{ ...work, cancel_note: null }]);
  assert.equal((await store.list("works", "p1")).length, 1);
});

// DB の関数と PostgREST は、同じ記録をキーの順番を変えて返すことがある。どちらもそろえた形にする
function logStore(rpcResult) {
  const row = {
    id: "l1", note: "", field_id: "f1", date: "2026-01-02", created_at: "2026-01-02T00:00:00+00:00",
    targets: [{ label: "A", id: "t1", log_id: "l1" }, { id: "t2", label: "B", log_id: "l1" }],
    inputs: [{ seq: 2, id: "i2", name: "乙" }, { name: "甲", id: "i1", seq: 1 }],
  };
  const query = {
    select: () => query,
    eq: () => query,
    order: () => query,
    range: async () => ({ data: [structuredClone(row)], error: null }),
  };
  const client = {
    from: () => query,
    rpc: async () => ({ data: rpcResult(row), error: null }),
  };
  return createSupabaseStore(client, {});
}

test("保存した記録は、読み込んだ記録と同じ形（キーの順、資材の並び）で返る", async () => {
  const reversed = (object) => Object.fromEntries(Object.entries(object).reverse());
  const store = logStore((row) => ({ ...reversed(row), targets: row.targets.map(reversed), inputs: row.inputs.map(reversed) }));
  const [loaded] = await store.loadLogs("f1");
  const saved = await store.saveLog({ id: "l1", targets: [], inputs: [] });
  assert.equal(JSON.stringify(saved), JSON.stringify(loaded));
  assert.deepEqual(loaded.inputs.map((input) => input.id), ["i1", "i2"]);
  assert.deepEqual(loaded.targets.map((target) => target.id), ["t1", "t2"]);
});

test("DB の関数が ID だけを返したときは、ID をそのまま返す", async () => {
  const store = logStore(() => "l1");
  assert.equal(await store.saveLog({ id: "l1", targets: [], inputs: [] }), "l1");
});

test("市況: 品目ごとの日付と値の並びを、1 日 1 行に広げる。品目名の一覧は、1,000 行で切れても分けて全部読む", async () => {
  const items = Array.from({ length: 1500 }, (_, i) => ({ item_name: `品目${i}`, days: i }));
  const calls = [];
  const client = {
    rpc: (name, args) => ({
      range: async (from, to) => {
        calls.push([name, args, from, to]);
        // DB の API と同じく、頼んだ範囲のうち 1,000 行までを返す
        const rows = name === "market_items" ? items : [
          { item_name: "あ", dates: ["2026-06-01", "2026-06-02"], prices: [100, 120.5] },
          { item_name: "い", dates: ["2026-07-01"], prices: ["300"] },
        ];
        return { data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null };
      },
    }),
  };
  const store = createSupabaseStore(client, {});
  assert.deepEqual(await store.marketPrices(["あ", "い"]), [
    { item_name: "あ", sale_date: "2026-06-01", avg_price: 100 },
    { item_name: "あ", sale_date: "2026-06-02", avg_price: 120.5 },
    { item_name: "い", sale_date: "2026-07-01", avg_price: 300 },
  ]);
  assert.deepEqual(calls[0].slice(0, 2), ["market_series", { p_names: ["あ", "い"] }]);
  assert.deepEqual(await store.marketPrices([]), [], "品目がなければ読まない");
  assert.equal(calls.length, 1);
  const read = await store.marketItems();
  assert.equal(read.length, 1500);
  assert.deepEqual(calls.slice(1).map((call) => call.slice(2)), [[0, 999], [1000, 1999]]);
});

test("前からある行と列の少ない新しい行を一緒に送るとき、足りない列は DB の既定値にする（null にしない）", async () => {
  // 画面と同じ supabase-js を読み、送る要求を見る。missing=default がないと、足りない列（cancel_note など）に null が入り、not null で断られる
  const code = readFileSync(new URL("../app/vendor/supabase-js-2.119.0.js", import.meta.url), "utf8");
  const supabase = vm.runInThisContext(`${code}\n;supabase`);
  const sent = [];
  const fetch = async (url, init) => {
    sent.push({ url: decodeURIComponent(String(url)), prefer: new Headers(init.headers).get("Prefer") });
    return new Response("", { status: 201 });
  };
  const client = supabase.createClient("https://example.test", "key", { global: { fetch }, auth: { persistSession: false, autoRefreshToken: false } });
  await createSupabaseStore(client, {}).upsert("works", [{ id: "w1", cancel_note: "" }, { id: "w2" }]);
  assert.equal(sent.length, 1);
  assert.match(sent[0].url, /columns="id","cancel_note"/);
  assert.match(sent[0].prefer, /missing=default/);
});
