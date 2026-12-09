// DB から読み直す仕組みを、Chrome で通して確かめる。実行: node --test "tests/e2e/*.test.mjs"
// 画面に戻ってきたときにほかの端末の変更を拾うことと、「元に戻す」が途中で失敗したら DB の内容にそろえること
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { DB_MODE, findChrome, ID, LOCAL_ONLY, openBrowser } from "./browser.mjs";
import { insertInDb } from "./db.mjs";

const AT = "2026-01-01T00:00:00Z";
const AREA = [[0, 0], [40, 0], [40, 20], [0, 20]];
const KEY = "field_plan_local";

const bed = (seq) => ({
  id: ID[`bed${seq}`],
  plan_id: ID.p1,
  block_id: ID.b1,
  seq,
  shape: [[seq * 3, 2], [seq * 3 + 1, 2], [seq * 3 + 1, 18], [seq * 3, 18]],
  start_date: null,
  removed_on: null,
});

// 圃場 1 つ、区画 1 つ、畝 count 本
const seed = (count) => ({
  fields: [{ id: ID.f1, name: "試験の圃場", outline: AREA, note: "", created_at: AT }],
  plans: [{ id: ID.p1, field_id: ID.f1, name: "プラン1" }],
  zones: [{ id: ID.z1, plan_id: ID.p1, kind: "tillable", name: "", shape: AREA, created_at: AT }],
  blocks: [{ id: ID.b1, plan_id: ID.p1, zone_id: ID.z1, name: "A", shape: [[1, 1], [39, 1], [39, 19], [1, 19]], start_date: null, end_date: null, created_at: AT }],
  beds: Array.from({ length: count }, (_, index) => bed(index + 1)),
  plantings: [],
  works: [],
  crops: [{ id: ID.c1, name: "試験菜", mulch: false, bed_width_cm: 100, aisle_width_cm: 60 }],
});

const CONFIRM = 'dialog.notice [data-action="delete"]';
const options = { skip: findChrome() ? false : "Chrome が見つかりません" };
let page;

before(async () => {
  if (!options.skip) {
    page = await openBrowser({ uuidIds: true });
  }
});

after(async () => {
  await page?.close();
});

beforeEach(() => {
  page?.errors.splice(0);
});

const shownBeds = () => page.run(`[...document.querySelectorAll("#strip .strip-bed")].map((box) => box.dataset.bed).join()`);
const waitBeds = (ids) => page.waitFor(`[...document.querySelectorAll("#strip .strip-bed")].map((box) => box.dataset.bed).join() === ${JSON.stringify(ids)}`, `図の畝が ${ids} になる`);
const status = () => page.run(`document.getElementById("saveStatus").textContent`);
const undoDisabled = () => page.run(`document.getElementById("undoBtn").disabled`);
const settle = (ms = 400) => new Promise((resolve) => setTimeout(resolve, ms));

async function openStrip(count) {
  await page.loadApp(seed(count));
  await page.click('.tab-btn[data-view="schedule"]');
  await page.waitFor(`document.querySelectorAll("#strip .strip-bed").length === ${count}`, `図に畝が ${count} 本出る`);
}

// 畝を 1 本、完全に削除する（「元に戻す」の履歴が 1 つできる）
async function deleteBed(id, left) {
  await page.click(`.strip-bed[data-bed="${id}"]`);
  await page.waitFor(`document.querySelector('.strip-bed[data-bed="${id}"]').classList.contains("is-selected")`, `${id} を選ぶ`);
  await page.click("#stripDeleteBtn");
  await page.click(CONFIRM);
  await waitBeds(left);
  await page.waitFor(`!document.querySelector("dialog.notice")`, "窓が閉じる");
  await page.waitFor(`document.getElementById("undoBtn").disabled === false`, "元に戻すの履歴ができる");
}

// ほかの端末が、畝 seq を足したことにする（本物の DB の通しテストでは DB に、ほかはブラウザーの保存に、じかに入れる）
const addBedElsewhere = (seq) =>
  DB_MODE
    ? insertInDb("beds", [bed(seq)])
    : page.run(`(() => {
        const data = JSON.parse(localStorage.getItem(${JSON.stringify(KEY)}));
        data.beds.push(${JSON.stringify(bed(seq))});
        localStorage.setItem(${JSON.stringify(KEY)}, JSON.stringify(data));
      })()`);
// 読んだ回数や書き込みの失敗など、ローカルの保存の仕掛けを使うテスト
const local = { ...options, skip: options.skip || LOCAL_ONLY };

// 画面を隠し、seconds 秒たってから戻ってきたことにする
const awayFor = (seconds) =>
  page.run(`(() => {
    const now = Date.now;
    const show = (value) => {
      Object.defineProperty(document, "visibilityState", { value, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    show("hidden");
    Date.now = () => now() + ${seconds} * 1000;
    show("visible");
    Date.now = now;
    delete document.visibilityState;
  })()`);

test("1 分より長く隠れてから戻ると、ほかの端末の変更を読み込み、元に戻すの履歴を空にする", options, async () => {
  await openStrip(3);
  await deleteBed(ID.bed3, `${ID.bed1},${ID.bed2}`);
  await addBedElsewhere(4);
  await awayFor(61);
  await waitBeds(`${ID.bed1},${ID.bed2},${ID.bed4}`);
  assert.equal(await undoDisabled(), true, "古い写しに戻すと、ほかの端末の変更を消すので、履歴は空");
  assert.equal(await status(), "ほかの画面での変更を読み込みました");
  assert.deepEqual(page.errors, []);
});

test("戻ってきても、DB が画面と同じなら、何も変えず、元に戻すの履歴も残す", options, async () => {
  await openStrip(3);
  await deleteBed(ID.bed3, `${ID.bed1},${ID.bed2}`);
  await page.waitFor(`document.getElementById("saveStatus").textContent === "保存しました"`, "保存の完了");
  await awayFor(61);
  await settle();
  assert.equal(await shownBeds(), `${ID.bed1},${ID.bed2}`);
  assert.equal(await undoDisabled(), false);
  assert.equal(await status(), "保存しました");
  await page.click("#undoBtn");
  await waitBeds(`${ID.bed1},${ID.bed2},${ID.bed3}`);
  assert.deepEqual(page.errors, []);
});

test("隠れていたのが 1 分より短ければ、読み直さない", options, async () => {
  await openStrip(2);
  await addBedElsewhere(3);
  await awayFor(30);
  await settle();
  assert.equal(await shownBeds(), `${ID.bed1},${ID.bed2}`);
});

test("窓を開いているあいだは読み直さず、窓を閉じたら、次に戻るのを待たずに読み直す", options, async () => {
  await openStrip(2);
  await page.click(`.strip-bed[data-bed="${ID.bed2}"]`);
  await page.click("#stripDeleteBtn");
  await page.waitFor(`Boolean(document.querySelector("dialog[open]"))`, "確かめの窓");
  await addBedElsewhere(3);
  await awayFor(61);
  await settle();
  assert.equal(await shownBeds(), `${ID.bed1},${ID.bed2}`, "窓が開いているあいだは、入れ替えない");
  await page.click('dialog.notice [data-action="cancel"]');
  await waitBeds(`${ID.bed1},${ID.bed2},${ID.bed3}`);
  assert.deepEqual(page.errors, []);
});

test("カーソルが欄にあるだけなら、戻ったときに読み直す（選ぶ欄、打っていない入力欄）", options, async () => {
  await openStrip(2);
  await page.run(`(() => {
    const holder = document.createElement("div");
    holder.innerHTML = '<select id="someSelect"><option>a</option><option>b</option></select>';
    document.body.append(holder);
    document.getElementById("someSelect").focus();
  })()`);
  assert.equal(await page.run(`document.activeElement.id`), "someSelect");
  await addBedElsewhere(3);
  await awayFor(61);
  await waitBeds(`${ID.bed1},${ID.bed2},${ID.bed3}`);

  // 打っていない文字の欄（中身が、描いたときのまま）
  await page.run(`(() => {
    const holder = document.createElement("div");
    holder.innerHTML = '<input id="cleanText" type="text" value="前のまま" />';
    document.body.append(holder);
    document.getElementById("cleanText").focus();
  })()`);
  await addBedElsewhere(4);
  await awayFor(61);
  await waitBeds(`${ID.bed1},${ID.bed2},${ID.bed3},${ID.bed4}`);
  assert.deepEqual(page.errors, []);
});

test("打ちかけの文字があるあいだは読み直さず、欄を離れたら、次に戻るのを待たずに読み直す", options, async () => {
  await openStrip(2);
  await page.run(`(() => {
    const holder = document.createElement("div");
    holder.innerHTML = '<input id="typedText" type="text" value="前の文字" />';
    document.body.append(holder);
    const input = document.getElementById("typedText");
    input.focus();
    input.value = "打ちかけ";
  })()`);
  await addBedElsewhere(3);
  await awayFor(61);
  await settle();
  assert.equal(await shownBeds(), `${ID.bed1},${ID.bed2}`, "打ちかけがあるあいだは、入れ替えない");
  assert.equal(await page.run(`document.getElementById("typedText").value`), "打ちかけ");
  await page.run(`document.getElementById("typedText").blur()`);
  await waitBeds(`${ID.bed1},${ID.bed2},${ID.bed3}`);
  assert.deepEqual(page.errors, []);
});

test("送り残しがあるあいだは読み直さず、送り終えたら読み直す", local, async () => {
  await openStrip(2);
  // 保存を失敗させて、畝 1 の幅を変える（送り残しができる）
  await page.run(`(() => {
    const setItem = Storage.prototype.setItem;
    window.restoreSaves = () => (Storage.prototype.setItem = setItem);
    Storage.prototype.setItem = function (key, value) {
      if (key === ${JSON.stringify(KEY)}) {
        throw new Error("保存の失敗");
      }
      return setItem.call(this, key, value);
    };
    window.prompt = () => "150";
  })()`);
  await page.click('[data-dim="width:0"]');
  await page.waitFor(`document.querySelector("dialog[open]")?.textContent.includes("保存の失敗")`, "失敗の窓");
  await page.click('dialog.notice [data-action="close"]');
  await page.waitFor(`!document.querySelector("dialog[open]")`, "窓が閉じる");
  // ほかの端末が畝を足す（保存は止めてあるので、じかに書く）
  await page.run(`(() => {
    window.restoreSaves();
    const data = JSON.parse(localStorage.getItem(${JSON.stringify(KEY)}));
    data.beds.push(${JSON.stringify(bed(3))});
    localStorage.setItem(${JSON.stringify(KEY)}, JSON.stringify(data));
    const setItem = Storage.prototype.setItem;
    window.restoreSaves = () => (Storage.prototype.setItem = setItem);
    Storage.prototype.setItem = function (key, value) {
      if (key === ${JSON.stringify(KEY)}) {
        throw new Error("保存の失敗");
      }
      return setItem.call(this, key, value);
    };
  })()`);
  await awayFor(61);
  await settle();
  assert.equal(await shownBeds(), `${ID.bed1},${ID.bed2}`, "送り残しがあるあいだは、入れ替えない");
  // 回線が戻る。送り残しを送り終えたら、読み直す。送った幅は残る
  await page.run(`window.restoreSaves(); window.dispatchEvent(new Event("online"))`);
  await waitBeds(`${ID.bed1},${ID.bed2},${ID.bed3}`);
  const [a, b] = (await page.saved()).beds.find((item) => item.id === ID.bed1).shape;
  assert.equal(Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) * 100), 150, "送り残しは、DB に入っている");
  assert.equal(await page.run(`document.querySelector('[data-dim="width:0"]').textContent`), "150cm");
});

test("知らせの出ない書きかけ（図の編集など）が終わったときも、間を空けた試しで拾って読み直す", options, async () => {
  await openStrip(2);
  // 閉じる知らせを出さない窓で、書きかけがある状態にする
  await page.run(`(() => {
    const box = document.createElement("dialog");
    box.id = "quietBox";
    box.setAttribute("open", "");
    document.body.append(box);
  })()`);
  await addBedElsewhere(3);
  await awayFor(61);
  await settle();
  assert.equal(await shownBeds(), `${ID.bed1},${ID.bed2}`);
  await page.run(`document.getElementById("quietBox").removeAttribute("open")`);
  await settle();
  assert.equal(await shownBeds(), `${ID.bed1},${ID.bed2}`, "知らせがないので、すぐには読み直さない");
  // 間を空けた試しは 3 秒後。時間は app/clock.js で進める
  await page.advance(3000);
  await waitBeds(`${ID.bed1},${ID.bed2},${ID.bed3}`);
  assert.deepEqual(page.errors, []);
});

test("ドラッグしているあいだは読み直さず、離したら読み直す。動かした結果は保存される", options, async () => {
  await openStrip(2);
  const shapeOf = async () => JSON.stringify((await page.saved()).beds.find((item) => item.id === ID.bed1).shape);
  const before = await shapeOf();
  // 読み直しを見送らせておく（閉じる知らせを出さない窓）。窓をなくすと、3 秒以内に、間を空けた試しが来る
  await page.run(`(() => {
    const box = document.createElement("dialog");
    box.id = "quietBox";
    box.setAttribute("open", "");
    document.body.append(box);
  })()`);
  await addBedElsewhere(3);
  await awayFor(61);
  await settle();
  await page.run(`document.getElementById("quietBox").remove()`);
  // 畝 1 を右へ動かし、押したまま 3 秒ぶん止まる（時間は app/clock.js で進める）。そのあいだに、間を空けた試しが来る
  let during = null;
  await page.drag(`.strip-bed[data-bed="${ID.bed1}"]`, 30, async () => {
    await page.advance(3000);
    during = await shownBeds();
  });
  assert.equal(during, `${ID.bed1},${ID.bed2}`, "ドラッグしているあいだは、入れ替えない");
  // 押しているあいだに見送った試しは、その 3 秒後にまた来る
  await page.advance(3000);
  await waitBeds(`${ID.bed1},${ID.bed2},${ID.bed3}`);
  await page.waitFor(`document.getElementById("saveStatus").textContent === "保存しました" || document.getElementById("saveStatus").textContent === "ほかの画面での変更を読み込みました"`, "保存の完了");
  assert.notEqual(await shapeOf(), before, "動かした結果は、DB に入っている");
  assert.deepEqual(page.errors, []);
});

test("元に戻すのに失敗したら（回線が切れていた）、画面も DB も変えず、履歴を残す。回線が戻れば、もう一度押して戻せる", local, async () => {
  await openStrip(3);
  await deleteBed(ID.bed3, `${ID.bed1},${ID.bed2}`);
  // 書き込みも読み込みもできない（回線が切れた）ことにする
  await page.run(`(() => {
    const { setItem, getItem } = Storage.prototype;
    window.offline = true;
    Storage.prototype.setItem = function (key, value) {
      if (key === ${JSON.stringify(KEY)} && window.offline) {
        throw new Error("回線が切れています");
      }
      return setItem.call(this, key, value);
    };
    Storage.prototype.getItem = function (key) {
      if (key === ${JSON.stringify(KEY)} && window.offline) {
        throw new Error("回線が切れています");
      }
      return getItem.call(this, key);
    };
  })()`);
  await page.click("#undoBtn");
  await page.waitFor(`document.getElementById("saveStatus").textContent.startsWith("元に戻せませんでした: 回線が切れています")`, "失敗の知らせ");
  assert.equal(await shownBeds(), `${ID.bed1},${ID.bed2}`, "画面は変わらない");
  assert.equal(await page.run(`document.body.classList.contains("plan-busy")`), false, "操作は止めたままにしない");
  assert.equal(await undoDisabled(), false, "履歴は残る");
  // 回線が戻ったら、もう一度押して戻せる
  await page.run(`window.offline = false`);
  await page.click("#undoBtn");
  await waitBeds(`${ID.bed1},${ID.bed2},${ID.bed3}`);
  assert.deepEqual((await page.saved()).beds.map((item) => item.id).sort(), [ID.bed1, ID.bed2, ID.bed3]);
});

// 起動と、戻ってきたときの読み直しで、圃場を読んだ回数（ローカルの保存が数える）
const reads = () => page.run('Number(localStorage.getItem("field_plan_local_reads") || 0)');

test("起動のときから、どこでも何も変わっていなければ、戻っても読み直さない（起動のあと最初に戻ったときも）", local, async () => {
  await openStrip(2);
  // 起動のときに、読んだ中身と同じ時点の DB の変更の印を覚えている
  const first = await reads();
  await awayFor(61);
  await settle();
  assert.equal(await reads(), first, "起動のあと最初に戻ったときも、変わっていなければ読み直さない");
  await awayFor(61);
  await settle();
  assert.equal(await reads(), first, "何も変わっていないので、読み直さない");
  assert.equal(await shownBeds(), `${ID.bed1},${ID.bed2}`);
  assert.deepEqual(page.errors, []);
});

test("前に DB と比べたあとに、ほかの端末で変えたら、戻ったときに読み込む", options, async () => {
  await openStrip(2);
  await awayFor(61);
  await settle();
  await addBedElsewhere(3);
  await awayFor(61);
  await waitBeds(`${ID.bed1},${ID.bed2},${ID.bed3}`);
  assert.equal(await status(), "ほかの画面での変更を読み込みました");
  assert.deepEqual(page.errors, []);
});

test("この画面で書き込んだあとは、戻ったときに読み直して DB と比べる。同じなら何も変えない", local, async () => {
  await openStrip(3);
  await awayFor(61);
  await settle();
  const before = await reads();
  await deleteBed(ID.bed3, `${ID.bed1},${ID.bed2}`);
  await page.waitFor(`document.getElementById("saveStatus").textContent === "保存しました"`, "保存の完了");
  await awayFor(61);
  await page.waitFor(`Number(localStorage.getItem("field_plan_local_reads") || 0) === ${before + 1}`, "読み直す");
  await settle();
  assert.equal(await shownBeds(), `${ID.bed1},${ID.bed2}`);
  assert.equal(await undoDisabled(), false, "DB と同じなので、元に戻すの履歴は残る");
  assert.deepEqual(page.errors, []);
});

test("書き込みに失敗したあとは、DB が変わっていなくても、戻ったときに読み直して画面を DB にそろえる", local, async () => {
  await openStrip(3);
  await awayFor(61);
  await settle();
  await page.run(`localStorage.setItem("field_plan_local_test", JSON.stringify({ fail: true }))`);
  // 畝を消す（deleteBed は知らせの窓が閉じるのを待つので、ここでは使わない）
  await page.click(`.strip-bed[data-bed="${ID.bed3}"]`);
  await page.waitFor(`document.querySelector('.strip-bed[data-bed="${ID.bed3}"]').classList.contains("is-selected")`, "bed3 を選ぶ");
  await page.click("#stripDeleteBtn");
  await page.click(CONFIRM);
  await waitBeds(`${ID.bed1},${ID.bed2}`);
  await page.waitFor(`document.querySelector("dialog.notice[open] .notice-text")?.textContent.includes("保存できませんでした")`, "保存の失敗の知らせ");
  await page.run(`localStorage.removeItem("field_plan_local_test")`);
  await page.click('dialog.notice[open] [data-action="close"]');
  await page.waitFor(`!document.querySelector("dialog[open]")`, "窓が閉じる");
  // DB には bed3 が残っている。画面は消したまま
  assert.equal(await shownBeds(), `${ID.bed1},${ID.bed2}`);
  await awayFor(61);
  await waitBeds(`${ID.bed1},${ID.bed2},${ID.bed3}`);
  assert.deepEqual(page.errors, []);
});

test("戻ってきたとき: ニュースの読み直しと、戻ってきたことの知らせは、60 秒以上隠れていたときだけ", local, async () => {
  await openStrip(2);
  await page.run(`window.returnedCount = 0; document.addEventListener("app-returned", () => (window.returnedCount += 1))`);
  const news = () => page.run('Number(localStorage.getItem("field_plan_local_reads_news") || 0)');
  const first = await news();
  await awayFor(30);
  await settle();
  assert.equal(await news(), first, "短く行き来しただけでは、ニュースを読まない");
  assert.equal(await page.run("window.returnedCount"), 0);
  await awayFor(61);
  await page.waitFor(`Number(localStorage.getItem("field_plan_local_reads_news") || 0) === ${first + 1}`, "60 秒以上隠れていたら、ニュースを読み直す");
  assert.equal(await page.run("window.returnedCount"), 1, "戻ってきたことを知らせる（アプリの更新の確かめは、これを受けて行う）");
  assert.deepEqual(page.errors, []);
});
