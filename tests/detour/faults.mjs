// detour-test の verify faults で field_plan に仕込む壊れと、壊れごとの決まった手順。仕込んだときと仕込まないときで流し、
// detour-test の確かめが壊れを指摘するかを見る（docs/development.md の「detour-test で流す」）。
// アプリのファイルは変えない。app.mjs の fresh が、fault を渡されたときだけ、配るファイル（file）の中の 1 か所（find）を
// replace に書き換えて配る（アプリのソースに差分を当てずに済む）。find がファイルに 1 か所だけ
// ないとき（field_plan のコードが変わったとき）は、faultsReady が false になり、確かめを止める。
// 足す行は、品目（crops）の 1 行目の写し。データの写し（app.mjs の snapshot）に入る表で、画面を壊さない。
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cancelCheck, reloadCheck, settle, stateOf, undoRedo } from "detour-test";
import { addBeds, addRecord, openRecords } from "./goals.mjs";
import { DB, FIELD_PLAN, LOCAL_KEY } from "./store.mjs";

// localStorage の保存に、品目の行を 1 つ足す（アプリの画面の中の状態は変えない）
const ADD_ROW = `{ const d = JSON.parse(localStorage.getItem(${JSON.stringify(LOCAL_KEY)}) || "{}"); d.crops.push({ ...d.crops[0], id: crypto.randomUUID(), name: "壊れ" }); localStorage.setItem(${JSON.stringify(LOCAL_KEY)}, JSON.stringify(d)); }`;

export const FAULTS = {
  // 日程のタブを押すと、拾われない例外
  exception: {
    expect: "exception",
    file: "app.js",
    find: `button.addEventListener("click", () => showView(button.dataset.view === "schedule" ? scheduleTabView() : button.dataset.view));`,
    replace: `button.addEventListener("click", () => { if (button.dataset.view === "schedule") { throw new Error("detour fault: exception"); } showView(button.dataset.view); });`,
    run: async (page, watcher) => {
      watcher.drain();
      await page.locator('.tab-btn[data-view="schedule"]').click();
      await settle(page);
      await page.waitForTimeout(500);
      return watcher.drain();
    },
  },
  // ブラウザーの保存を使い始めるたびに（開くたびに）、行を 1 つ足す
  "reload-data": {
    expect: "reload-data",
    file: "store.js",
    find: "export function createLocalStore({ strict = false } = {}) {",
    replace: `export function createLocalStore({ strict = false } = {}) {\n  ${ADD_ROW}`,
    run: async (page, watcher, app) => {
      const screen = await settle(page);
      return (await reloadCheck(page, app, await stateOf(page, app, screen))).findings;
    },
  },
  // 元に戻すたびに、行を 1 つ足す。日程の畝の図で畝を 1 本足してから、元に戻してやり直す
  "undo-wrong": {
    expect: "undo-wrong",
    file: "store.js",
    find: "async undoOp(opId, limits = null) {\n      const data = read();",
    replace: `async undoOp(opId, limits = null) {\n      ${ADD_ROW}\n      const data = read();`,
    run: async (page, watcher, app) => {
      await settle(page);
      const before = await app.snapshot(page);
      await addBeds(page);
      await settle(page);
      const after = await app.snapshot(page);
      // 畝の数の欄にいると元に戻すが効かないので、寄り道つき Jev の回の終わりと同じく Escape で抜ける
      await page.keyboard.press("Escape");
      await settle(page);
      return (await undoRedo(page, app, { label: "add a bed", before, after })).findings;
    },
  },
  // 記録の窓で Escape を押すと、行を 1 つ足す。今日のタブの「記録」で、記録を足す窓を開いて Escape
  "cancel-data": {
    expect: "cancel-data",
    file: "log-view.js",
    find: `dialog.addEventListener("cancel", (event) => {\n    event.preventDefault();`,
    replace: `dialog.addEventListener("cancel", (event) => {\n    ${ADD_ROW}\n    event.preventDefault();`,
    run: async (page, watcher, app) => {
      await openRecords(page);
      const screen = await settle(page);
      const before = await stateOf(page, app, screen);
      const r = await cancelCheck(page, app, before, screen, () => page.locator("#logAddBtn").click(), "tap #logAddBtn");
      if (!r.cancelled) {
        throw new Error("記録を足す窓が開かなかった");
      }
      return r.findings;
    },
  },
  // 作業の記録の保存が失敗する。アプリは失敗を拾い、記録の窓の中に「入力できませんでした: …」と出す（#17 と同じく、拾われない
  // 例外にはならない）。app.mjs の failureText で見る
  "save-failed": {
    expect: "app-error",
    file: "store.js",
    find: "async saveLog({ targets, inputs, ...log }) {\n      const id = log.id || crypto.randomUUID();",
    replace: `async saveLog({ targets, inputs, ...log }) {\n      throw new Error("detour fault: save-failed");\n      const id = log.id || crypto.randomUUID();`,
    run: async (page, watcher) => {
      await addRecord(page, { kind: "weed", date: "2026-11-09", on: [0], commit: false });
      watcher.drain();
      await page.locator('dialog.log-dialog[open] [data-act="save"]').click();
      await settle(page);
      await page.waitForTimeout(500);
      return watcher.drain();
    },
  },
};

const source = (file) => readFileSync(join(FIELD_PLAN, "app", file), "utf8").replace(/\r\n/g, "\n");
const count = (text, part) => text.split(part).length - 1;

// 配るファイルを、壊れ name を仕込んだ中身にする。find が 1 か所だけでなければ null
export function faultedSource(name) {
  const { file, find, replace } = FAULTS[name];
  const text = source(file);
  return count(text, find) === 1 ? { file, text: text.replace(find, replace) } : null;
}

// どの壊れも仕込める（find が 1 か所だけある）か。手元の Supabase につなぐときは、保存がブラウザーにないので仕込めない
export const faultsReady = () => !DB && Object.keys(FAULTS).every((name) => faultedSource(name));
