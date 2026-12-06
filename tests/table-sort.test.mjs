// 表の行の並び（app/table-sort.js）のテスト。実行: node --test "tests/*.test.mjs"
import { test } from "./test-api.mjs";
import assert from "node:assert/strict";
import { compareValues, nextSort, orderRows } from "../app/table-sort.js";

const ids = (rows) => rows.map((row) => row.id).join(",");
const rows = [
  { id: "a", name: "オクラ", days: 60, mulch: true },
  { id: "b", name: "かぼちゃ", days: null, mulch: false },
  { id: "c", name: "トマト", days: 120, mulch: true },
  { id: "d", name: "えだまめ", days: 60, mulch: false },
];

test("並べ替えなしは、元の並びのまま", () => {
  assert.equal(ids(orderRows(rows)), "a,b,c,d");
  assert.notEqual(orderRows(rows), rows, "元の配列は並べ替えない");
});

test("数の列: 昇順と降順。同じ値は元の並び、空は向きによらず最後", () => {
  assert.equal(ids(orderRows(rows, { sort: { key: "days", dir: 1 } })), "a,d,c,b");
  assert.equal(ids(orderRows(rows, { sort: { key: "days", dir: -1 } })), "c,a,d,b");
});

test("文字の列: 日本語の順。ひらがなとカタカナは読みで並ぶ", () => {
  assert.equal(ids(orderRows(rows, { sort: { key: "name", dir: 1 } })), "d,a,b,c");
  assert.equal(ids(orderRows(rows, { sort: { key: "name", dir: -1 } })), "c,b,a,d");
});

test("チェックの列: なし→あり", () => {
  assert.equal(ids(orderRows(rows, { sort: { key: "mulch", dir: 1 } })), "b,d,a,c");
});

test("valueFor で、並べ替えに使う値を変えられる", () => {
  const valueFor = (row, key) => (key === "days" ? row.name.length : row[key]);
  assert.equal(ids(orderRows(rows, { sort: { key: "days", dir: -1 }, valueFor })), "b,d,a,c");
});

test("compareValues: 数は大きさ、文字の中の数も大きさで比べる。空の文字は空として最後", () => {
  assert.ok(compareValues(9, 10) < 0);
  assert.ok(compareValues("品目 9", "品目 10") < 0);
  assert.ok(compareValues(false, true) < 0);
  const named = [{ id: "x", name: "" }, { id: "y", name: "あ" }];
  assert.equal(ids(orderRows(named, { sort: { key: "name", dir: 1 } })), "y,x");
});

test("nextSort: 同じ列は向きを入れ替え、ほかの列は昇順から", () => {
  assert.deepEqual(nextSort(null, "name"), { key: "name", dir: 1 });
  assert.deepEqual(nextSort({ key: "name", dir: 1 }, "name"), { key: "name", dir: -1 });
  assert.deepEqual(nextSort({ key: "name", dir: -1 }, "name"), { key: "name", dir: 1 });
  assert.deepEqual(nextSort({ key: "name", dir: -1 }, "days"), { key: "days", dir: 1 });
});

test("足した行は、並べ替えたあとで、上の行のすぐ下に置く。同じ行の下に続けて足すと、あとの行が上", () => {
  const added = [...rows, { id: "n1", name: "ん1" }, { id: "n2", name: "ん2" }, { id: "n3", name: "ん3" }];
  const placed = [
    { id: "n1", after: "a" },
    { id: "n2", after: "a" },
    { id: "n3", after: "n1" },
  ];
  assert.equal(ids(orderRows(added, { placed })), "a,n2,n1,n3,b,c,d");
  assert.equal(ids(orderRows(added, { sort: { key: "name", dir: -1 }, placed })), "c,b,a,n2,n1,n3,d");
});

test("上の行がないときと、まだ読んでいない行は、そのまま", () => {
  const added = [...rows, { id: "n1", name: "ん" }];
  assert.equal(ids(orderRows(added, { placed: [{ id: "n1", after: "gone" }] })), "a,b,c,d,n1");
  assert.equal(ids(orderRows(rows, { placed: [{ id: "n9", after: "a" }] })), "a,b,c,d");
});
