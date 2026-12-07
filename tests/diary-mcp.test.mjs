// 日記の MCP サーバー（supabase/functions/diary-mcp）のテスト。実行: node --test "tests/*.test.mjs"
// 本物の日記は使わない。日も見出しも言葉も、ここで作ったもの。
import { test } from "./test-api.mjs";
import assert from "node:assert/strict";
import { createDataSource, withTargets } from "../supabase/functions/diary-mcp/data.js";
import { createMcpHandler } from "../supabase/functions/diary-mcp/mcp.js";
import { createPhotoStore } from "../supabase/functions/diary-mcp/photos.js";
import { photoPath } from "../supabase/functions/diary-mcp/tools.js";

const TOKEN = "t".repeat(40);
const BASE = "https://example.supabase.co/functions/v1/diary-mcp";

const diary = (id, path, crops, work, body, extra = {}) => ({
  id, source: "日記", date: id.slice(0, 10), target_date: id.slice(0, 10), time: "", sender: "", group_name: "",
  day_title: "", path, crops, work, body, images: [], ...extra,
});
const line = (id, time, sender, crops, work, body, extra = {}) => ({
  id, source: "LINE", date: id.slice(0, 10), target_date: id.slice(0, 10), time, sender, group_name: "野菜専攻",
  day_title: "", path: [], crops, work, body, images: [], ...extra,
});

const RECORDS = [
  diary("2026-07-14-01", ["ハウス", "イチゴ"], ["イチゴ"], ["誘引"], "つるを誘引した。", { images: ["images/a.jpg"] }),
  diary("2026-07-14-02", ["ジャガイモ"], ["ジャガイモ"], ["農薬散布"], "アブラムシが出たのでスタークルをまいた。"),
  diary("2026-09-02-01", ["ジャガイモ"], ["ジャガイモ"], ["台風対策"], "倒れた株を起こした。カイガラムシも確認。", { day_title: "台風後" }),
  line("2026-07-13-Labcd-01", "17:30", "山田 先生", ["ジャガイモ"], ["農薬散布"], "明日の作業について\nジャガイモにアブラムシが出ています。防除します。", { target_date: "2026-07-14" }),
  line("2026-07-14-Labcd-01", "07:00", "山田 先生", [], [], "おはようございます。今日は暑いので水分補給を。"),
  line("2026-07-14-Labcd-02", "07:05", "同級生A", [], [], "了解しました"),
];

function setup({ token = TOKEN, records = RECORDS } = {}) {
  const handle = createMcpHandler({ getRecords: async () => records, token });
  const post = (body, path = `/${TOKEN}`) =>
    handle(new Request(BASE + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  const call = async (name, args = {}) => {
    const res = await post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
    const { result } = await res.json();
    return { isError: Boolean(result.isError), text: result.content[0].text, data: result.isError ? null : JSON.parse(result.content[0].text) };
  };
  return { handle, post, call };
}

test("合言葉が違う呼び出しは 404 で、中身を返さない", async () => {
  const { post } = setup();
  const body = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  for (const path of ["", "/", "/wrong", `/${TOKEN}x`, `/${TOKEN.slice(1)}`]) {
    const res = await post(body, path);
    assert.equal(res.status, 404, path);
    assert.equal(await res.text(), "Not Found");
  }
  assert.equal((await post(body)).status, 200);
});

test("合言葉が未設定か短いときは、誰も通さない", async () => {
  for (const token of ["", "short"]) {
    const { handle } = setup({ token });
    const res = await handle(new Request(`${BASE}/${token}`, { method: "POST", body: "{}" }));
    assert.equal(res.status, 404);
  }
});

test("initialize と tools/list に応答する", async () => {
  const { post } = setup();
  const init = await (await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })).json();
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.match(init.result.instructions, /氏名/);
  assert.match(init.result.instructions, /LINE/);
  const list = await (await post({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
  assert.deepEqual(list.result.tools.map((t) => t.name), ["list_topics", "search_diary", "get_day", "list_days", "search_photos", "get_photos"]);
  assert.equal((await post({ jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
});

const ids = (list) => list.map((r) => r.id);

test("search_diary は日記と LINE の両方を、新しい順に返す", async () => {
  const { call } = setup();
  const all = await call("search_diary", { crop: "じゃがいも" });
  assert.deepEqual(ids(all.data.records), ["2026-09-02-01", "2026-07-14-02", "2026-07-13-Labcd-01"]);
  assert.deepEqual(all.data.by_source, { 日記: 2, LINE: 1 });
  const bug = await call("search_diary", { query: "あぶらむし" });
  assert.deepEqual(ids(bug.data.records), ["2026-07-14-02", "2026-07-13-Labcd-01"]);
  assert.equal(bug.data.records[0].heading, "ジャガイモ");
  const msg = bug.data.records[1];
  assert.deepEqual([msg.source, msg.group, msg.sender, msg.time, msg.about_date], ["LINE", "野菜専攻", "山田 先生", "17:30", "2026-07-14"]);
  const narrow = await call("search_diary", { crop: "ジャガイモ", query: "あぶらむし ｽﾀｰｸﾙ" });
  assert.deepEqual(ids(narrow.data.records), ["2026-07-14-02"]);
  const byHeading = await call("search_diary", { query: "ハウス" });
  assert.deepEqual(ids(byHeading.data.records), ["2026-07-14-01"]);
  const ranged = await call("search_diary", { date_from: "2026-08-01", limit: 1 });
  assert.equal(ranged.data.total, 1);
});

test("search_diary は出どころと送信者で絞れる", async () => {
  const { call } = setup();
  const lineOnly = await call("search_diary", { source: "line" });
  assert.deepEqual(ids(lineOnly.data.records), ["2026-07-14-Labcd-02", "2026-07-14-Labcd-01", "2026-07-13-Labcd-01"]);
  assert.equal(lineOnly.data.records[1].about_date, undefined);
  assert.equal((await call("search_diary", { source: "日記" })).data.total, 3);
  const teacher = await call("search_diary", { sender: "山田" });
  assert.equal(teacher.data.conditions.source, "LINE");
  assert.deepEqual(ids(teacher.data.records), ["2026-07-14-Labcd-01", "2026-07-13-Labcd-01"]);
  // 送信者の名前は本文の検索には含めない
  assert.equal((await call("search_diary", { query: "山田" })).data.total, 0);
});

test("入力の誤りは、指定できる値を添えて返す", async () => {
  const { call } = setup();
  const crop = await call("search_diary", { crop: "マンゴー" });
  assert.ok(crop.isError);
  assert.match(crop.text, /イチゴ、ジャガイモ/);
  assert.ok((await call("search_diary", { limit: 0 })).isError);
  assert.ok((await call("search_diary", { date_from: "7/14" })).isError);
  assert.match((await call("search_diary", { source: "メール" })).text, /日記 か LINE/);
  const day = await call("get_day", { date: "2026-08-01" });
  assert.match(day.text, /2026-07-14、2026-09-02/);
});

test("get_day は、その日の日記と、その日に向けた LINE の指示を返す", async () => {
  const { call } = setup();
  const day = await call("get_day", { date: "2026-07-14" });
  assert.deepEqual(ids(day.data.diary), ["2026-07-14-01", "2026-07-14-02"]);
  assert.equal(day.data.diary[0].image_count, 1);
  assert.match(day.data.diary[0].photos, /get_photos.*2026-07-14-01/);
  assert.equal(day.data.diary[1].photos, undefined);
  assert.deepEqual(ids(day.data.line), ["2026-07-13-Labcd-01", "2026-07-14-Labcd-01", "2026-07-14-Labcd-02"]);
  const lineOnlyDay = await call("get_day", { date: "2026-07-13" });
  assert.deepEqual([lineOnlyDay.data.diary.length, lineOnlyDay.data.line.length], [0, 1]);
});

test("list_topics / list_days", async () => {
  const { call } = setup();
  const topics = await call("list_topics");
  assert.deepEqual(topics.data.sources, [
    { name: "日記", records: 3, first_date: "2026-07-14", last_date: "2026-09-02" },
    { name: "LINE", records: 3, first_date: "2026-07-13", last_date: "2026-07-14" },
  ]);
  assert.deepEqual(topics.data.crops[0], { name: "ジャガイモ", records: 3, first_date: "2026-07-13", last_date: "2026-09-02" });
  assert.deepEqual(topics.data.line_senders, [{ name: "山田 先生", records: 2 }, { name: "同級生A", records: 1 }]);
  const days = await call("list_days", { date_to: "2026-07-31" });
  assert.deepEqual(days.data.days, [
    { date: "2026-07-13", headings: [], crops: ["ジャガイモ"], image_count: 0, line_messages: 1 },
    { date: "2026-07-14", headings: ["ハウス > イチゴ", "ジャガイモ"], crops: ["イチゴ", "ジャガイモ"], image_count: 1, line_messages: 2 },
  ]);
});

test("DB の読み込みに失敗しても、内容を漏らさずにエラーを返す", async () => {
  const handle = createMcpHandler({ getRecords: async () => { throw new Error("password=secret"); }, token: TOKEN });
  const res = await handle(new Request(`${BASE}/${TOKEN}`, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_topics" } }) }));
  const text = await res.text();
  assert.match(text, /isError/);
  assert.doesNotMatch(text, /secret/);
});

test("データは短時間だけ覚えておき、期限が過ぎたら読み直す", async () => {
  let calls = 0;
  let clock = 0;
  const data = createDataSource({ query: async () => { calls += 1; return RECORDS; }, now: () => clock });
  await data.getRecords();
  await data.getRecords();
  assert.equal(calls, 1);
  clock = 61_000;
  await data.getRecords();
  assert.equal(calls, 2);
});

test("GET には、登録時の確認用にサーバーの名前を返す（SSE の要求は 405）", async () => {
  const { handle } = setup();
  const probe = await handle(new Request(`${BASE}/${TOKEN}`, { method: "GET", headers: { Accept: "application/json" } }));
  assert.equal(probe.status, 200);
  assert.equal((await probe.json()).name, "inoo-farm-diary");
  const stream = await handle(new Request(`${BASE}/${TOKEN}`, { method: "GET", headers: { Accept: "text/event-stream" } }));
  assert.equal(stream.status, 405);
  assert.equal((await handle(new Request(`${BASE}/wrong`, { method: "GET" }))).status, 404);
});

test("呼び出しを記録する。合言葉や本文は記録に含めない", async () => {
  const log = [];
  const handle = createMcpHandler({ getRecords: async () => RECORDS, token: TOKEN, logAccess: (e) => log.push(e) });
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_diary", arguments: { query: "アブラムシ" } } });
  await handle(new Request(`${BASE}/${TOKEN}`, { method: "POST", headers: { "User-Agent": "test-agent" }, body }));
  await handle(new Request(`${BASE}/wrong`, { method: "POST", body }));
  assert.deepEqual(log.map((e) => [e.authorized, e.status, e.rpc_method, e.tool]), [[true, 200, "tools/call", "search_diary"], [false, 404, null, null]]);
  assert.equal(log[0].user_agent, "test-agent");
  assert.doesNotMatch(JSON.stringify(log), new RegExp(`${TOKEN}|アブラムシ`));
});

test("get_photos は写真と、その写真へのリンク、撮影日時と元のファイル名を返す", async () => {
  const asked = [];
  const photos = {
    download: async (path) => { asked.push(path); return "QUJD"; },
    signUrl: async (path, seconds) => `https://example.test/${path}?exp=${seconds}`,
  };
  const records = [
    {
      ...RECORDS[0],
      images: ["images/2026-07-14_01.jpg", "images/2026-07-14_02.jpg", "images/2026-07-14_03.jpg"],
      photo_meta: { "2026-07-14_02.jpg": { taken_at: "2026-07-14 09:14:32", original_name: "PXL_20260714_001432.jpg" } },
    },
    ...RECORDS.slice(1),
  ];
  const handle = createMcpHandler({ getRecords: async () => records, token: TOKEN, photos });
  const call = async (args) => {
    const res = await handle(new Request(`${BASE}/${TOKEN}`, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_photos", arguments: args } }) }));
    return (await res.json()).result;
  };
  const r = await call({ id: "2026-07-14-01", start: 2, count: 2 });
  const summary = JSON.parse(r.content[0].text);
  assert.deepEqual([summary.total, summary.showing, summary.link_expires_minutes], [3, "2〜3 枚目", 60]);
  assert.deepEqual(summary.photos, [
    { number: 2, name: "2026-07-14_02.jpg", url: "https://example.test/2026/photos/2026-07-14_02.jpg?exp=3600", taken_at: "2026-07-14 09:14:32", original_name: "PXL_20260714_001432.jpg" },
    { number: 3, name: "2026-07-14_03.jpg", url: "https://example.test/2026/photos/2026-07-14_03.jpg?exp=3600" },
  ]);
  assert.deepEqual(r.content.slice(1), [
    { type: "image", data: "QUJD", mimeType: "image/jpeg" },
    { type: "image", data: "QUJD", mimeType: "image/jpeg" },
  ]);
  assert.deepEqual(asked, ["2026/photos/2026-07-14_02.jpg", "2026/photos/2026-07-14_03.jpg"]);
  assert.ok((await call({ id: "2026-07-14-02" })).isError); // 写真のない節
  assert.ok((await call({ id: "2026-07-14-Labcd-01" })).isError); // LINE
  assert.ok((await call({ id: "nope" })).isError);
  assert.ok((await call({ id: "2026-07-14-01", start: 4 })).isError);
});

test("写真の置き場は年度ごと。1〜3 月は前の年のフォルダーになる。年度は写真の名前の日付で決める", () => {
  assert.equal(photoPath("2026-04-01", "images/2026-04-01_01.jpg"), "2026/photos/2026-04-01_01.jpg");
  assert.equal(photoPath("2027-03-31", "images/2027-03-31_02.jpg"), "2026/photos/2027-03-31_02.jpg");
  assert.equal(photoPath("2027-04-01", "images/2027-03-31_03.jpg"), "2026/photos/2027-03-31_03.jpg");
  assert.equal(photoPath("2026-05-01", "images/a.jpg"), "2026/photos/a.jpg");
});

test("写真の置き場には service_role キーで問い合わせる", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push([init.method ?? "GET", url, init.headers.Authorization, init.body]);
    return url.includes("/sign/")
      ? new Response(JSON.stringify({ signedURL: "/object/sign/diary-photos/2026/orig/a.jpg?token=t" }))
      : new Response(new Uint8Array([65, 66, 67]));
  };
  const store = createPhotoStore({ supabaseUrl: "https://x.supabase.co", serviceKey: "KEY", fetchImpl });
  assert.equal(await store.download("2026/small/a.jpg"), "QUJD");
  assert.equal(await store.signUrl("2026/orig/a.jpg", 3600), "https://x.supabase.co/storage/v1/object/sign/diary-photos/2026/orig/a.jpg?token=t");
  assert.deepEqual(calls, [
    ["GET", "https://x.supabase.co/storage/v1/object/diary-photos/2026/small/a.jpg", "Bearer KEY", undefined],
    ["POST", "https://x.supabase.co/storage/v1/object/sign/diary-photos/2026/orig/a.jpg", "Bearer KEY", '{"expiresIn":3600}'],
  ]);
});

// タグ（docs/diary-tags.md）を付けた日記の節。日も見出しも言葉も、ここで作ったもの
const TAGGED = [
  diary("2026-10-15-01", ["トマト"], ["トマト"], ["定植・播種"], "播種した。", {
    tag_source: "claude",
    labels: { crops: ["トマト"], work: ["定植・播種"], place: ["露地A"], stage: ["発芽"], targets: [{ kind: "planting", id: "p10", label: "区画1 畝12 トマト" }] },
    images: ["images/2026-10-15_01.jpg", "images/2026-10-15_02.jpg"],
    photo_meta: {
      "2026-10-15_01.jpg": { tags: { crops: ["トマト"], stage: ["発芽"], subject: ["芽・苗"], use: "記事向き" } },
      "2026-10-15_02.jpg": { tags: { crops: ["トマト"], subject: ["人"], use: "記録向き" } },
    },
  }),
  diary("2026-10-16-01", ["レタス"], ["レタス"], ["観察・調査"], "株が弱っている。", {
    tag_source: "manual",
    labels: { crops: ["レタス"], work: ["観察・調査"], place: ["ハウスA"], issues: ["萎れ・立枯れ"] },
  }),
  diary("2026-11-08-01", ["ゴボウ"], [], [], "発芽した。", { tag_source: null, labels: {} }),
  line("2026-10-15-Labcd-01", "07:00", "山田 先生", ["ジャガイモ"], ["農薬散布"], "ジャガイモの防除をします。"),
];

test("search_diary は、場所・症状・生育段階などのタグと、作付か区画（対象）で絞れる", async () => {
  const { call } = setup({ records: TAGGED });
  const place = await call("search_diary", { place: "はうすa" });
  assert.deepEqual(ids(place.data.records), ["2026-10-16-01"]);
  assert.equal(place.data.conditions.place, "ハウスA");
  assert.equal(place.data.records[0].tags, "本人が直した");
  assert.deepEqual(place.data.records[0].issues, ["萎れ・立枯れ"]);

  const target = await call("search_diary", { target_id: "p10" });
  assert.deepEqual(ids(target.data.records), ["2026-10-15-01"]);
  assert.deepEqual(target.data.records[0].targets, [{ id: "p10", kind: "planting", name: "区画1 畝12 トマト" }]);
  assert.equal(target.data.conditions.target_id, "p10");
  assert.equal(target.data.records[0].tags, "推定");

  const both = await call("search_diary", { crop: "トマト", stage: "発芽" });
  assert.deepEqual(ids(both.data.records), ["2026-10-15-01"]);
  // LINE は作物と作業だけ。日記の節の作物はタグ（labels）から読む
  assert.deepEqual(ids((await call("search_diary", { crop: "ジャガイモ" })).data.records), ["2026-10-15-Labcd-01"]);
  // まだタグのない節も、キーワードでは探せる
  const fresh = await call("search_diary", { query: "発芽" });
  assert.deepEqual(ids(fresh.data.records), ["2026-11-08-01"]);
  assert.equal(fresh.data.records[0].tags, "まだ付いていない");

  const wrong = await call("search_diary", { issue: "うどんこ病" });
  assert.ok(wrong.isError);
  assert.match(wrong.text, /萎れ・立枯れ/);
  // 対象のない ID は 0 件。名前では探せない（field-mcp の ID を使うよう知らせる）
  assert.equal((await call("search_diary", { target_id: "p99" })).data.total, 0);
  const byName = await call("search_diary", { target: "区画1 畝12" });
  assert.ok(byName.isError);
  assert.match(byName.text, /target_id/);
});

test("list_topics は、タグごとの件数と、写真のタグごとの枚数を返す", async () => {
  const { call } = setup({ records: TAGGED });
  const t = (await call("list_topics")).data;
  assert.deepEqual(t.place.map((e) => e.name), ["露地A", "ハウスA"]);
  assert.deepEqual(t.targets.map(({ id, name, records }) => [id, name, records]), [["p10", "区画1 畝12 トマト", 1]]);
  assert.deepEqual(t.diary_tags.map((e) => [e.name, e.records]), [["推定", 1], ["本人が直した", 1], ["まだ付いていない", 1]]);
  assert.deepEqual(t.photo_tags.use, [{ name: "記事向き", photos: 1 }, { name: "記録向き", photos: 1 }]);
  assert.deepEqual(t.crops.map((e) => e.name), ["トマト", "レタス", "ジャガイモ"]);
});

test("search_photos は写真のタグで探し、get_photos に渡す id と何枚目かを返す", async () => {
  const { call } = setup({ records: TAGGED });
  const article = await call("search_photos", { crop: "トマト", use: "記事向き" });
  assert.equal(article.data.total, 1);
  assert.deepEqual(article.data.photos[0], {
    id: "2026-10-15-01", number: 1, name: "2026-10-15_01.jpg", date: "2026-10-15", heading: "トマト",
    crops: ["トマト"], stage: ["発芽"], subject: ["芽・苗"], use: "記事向き",
  });
  const people = await call("search_photos", { subject: "人" });
  assert.deepEqual(people.data.photos.map((p) => [p.id, p.number]), [["2026-10-15-01", 2]]);
  assert.equal((await call("search_photos", { date_from: "2026-11-01" })).data.total, 0);
  assert.ok((await call("search_photos", { use: "すてき" })).isError);
});

test("get_photos は写真のタグも返す", async () => {
  const photos = { download: async () => "QUJD", signUrl: async (path) => `https://example.test/${path}` };
  const handle = createMcpHandler({ getRecords: async () => TAGGED, token: TOKEN, photos });
  const res = await handle(new Request(`${BASE}/${TOKEN}`, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_photos", arguments: { id: "2026-10-15-01", count: 1 } } }) }));
  const summary = JSON.parse((await res.json()).result.content[0].text);
  assert.deepEqual(summary.photos[0].tags, { crops: ["トマト"], stage: ["発芽"], subject: ["芽・苗"], use: "記事向き" });
});

test("対象は ID で探し、今の名前と圃場を返す。区画の ID なら、区画の中の作付を指す節も合う。同じ名前でも ID が違えば別の対象", async () => {
  const at = (id, targets) => diary(id, ["x"], [], [], "x", { tag_source: "claude", labels: { targets } });
  // 付けたときは畝13 だったキャベツが、振り直しで畝15 になった。当間にも同じ名前の区画1 がある
  const places = new Map([
    ["cab", { kind: "planting", field: "農大露地", name: "区画2 畝15 キャベツ", block_id: "k2" }],
    ["new", { kind: "planting", field: "農大露地", name: "区画2 畝13", block_id: "k2" }],
    ["k2", { kind: "block", field: "農大露地", name: "区画2", block_id: "k2" }],
    ["tom1", { kind: "planting", field: "農大露地", name: "区画1 畝3 トマト", block_id: "k1" }],
    ["tom2", { kind: "planting", field: "当間", name: "区画1 畝3 トマト", block_id: "t1" }],
  ]);
  const records = withTargets(
    [
      at("2026-11-01-01", [{ kind: "planting", id: "cab", label: "区画2 畝13 キャベツ" }]),
      at("2026-12-07-01", [{ kind: "planting", id: "new", label: "区画2 畝13" }]),
      at("2026-11-02-01", [{ kind: "block", id: "k2", label: "区画2" }]),
      at("2026-11-03-01", [{ kind: "planting", id: "tom1", label: "区画1 畝3 トマト" }]),
      at("2026-11-04-01", [{ kind: "planting", id: "tom2", label: "区画1 畝3 トマト" }]),
      at("2026-11-05-01", [{ kind: "planting", id: "gone", label: "区画9 畝1 ナス" }]), // プランから消えた作付
    ],
    places
  );
  const { call } = setup({ records });
  const find = async (id) => ids((await call("search_diary", { target_id: id })).data.records);
  // 付けたときの名前が同じ「区画2 畝13」でも、キャベツと新しい畝は別
  assert.deepEqual(await find("cab"), ["2026-11-01-01"]);
  assert.deepEqual(await find("new"), ["2026-12-07-01"]);
  assert.deepEqual((await call("search_diary", { target_id: "cab" })).data.records[0].targets, [{ id: "cab", kind: "planting", field: "農大露地", name: "区画2 畝15 キャベツ" }]);
  // 区画の ID は、区画を指す節と、区画の中の作付を指す節
  assert.deepEqual(await find("k2"), ["2026-12-07-01", "2026-11-02-01", "2026-11-01-01"]);
  // 同じ名前でも、圃場が違えば別
  assert.deepEqual(await find("tom2"), ["2026-11-04-01"]);
  const topics = (await call("list_topics")).data.targets;
  assert.deepEqual(
    topics.filter((e) => e.name === "区画1 畝3 トマト").map((e) => [e.id, e.field]),
    [["tom1", "農大露地"], ["tom2", "当間"]]
  );
  // プランから消えた作付は、付けたときの名前のまま
  assert.deepEqual(topics.find((e) => e.id === "gone"), { id: "gone", kind: "planting", name: "区画9 畝1 ナス", records: 1, first_date: "2026-11-05", last_date: "2026-11-05" });
});
