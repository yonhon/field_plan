// 操作を乱数で選ぶテスト（tests/random/）の共通の部品。日程の画面の畝の図を操作し、保存を待ち、元に戻すの履歴を確かめる。
// テストのファイルではない（直接は流さない）。使い方は docs/development.md の「操作を乱数で選んで流す」
import { ID, idName } from "../e2e/browser.mjs";
import { CONFIRM } from "../e2e/strip-tools.mjs";

// --seed 1 --steps 40 --verbose を { seed: "1", steps: "40", verbose: undefined } にする
export function parseArgs(argv) {
  return Object.fromEntries(
    argv
      .join(" ")
      .split("--")
      .filter(Boolean)
      .map((part) => part.trim().split(/\s+/))
  );
}

// 種から決まる乱数（mulberry32）と、それで選ぶ部品
export function randomTools(seedValue) {
  let a = seedValue >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (list) => list[Math.floor(next() * list.length)];
  // 重みを付けて選ぶ。choices は [値, 重み] の並び
  const pickWeighted = (choices) => {
    let roll = next() * choices.reduce((sum, [, weight]) => sum + weight, 0);
    return choices.find(([, weight]) => (roll -= weight) < 0)[0];
  };
  return { next, pick, pickWeighted };
}

// テストの ID は名前（bed1）、画面が作った行は uuid の頭 4 文字（新3f2a）で出す
export const short = (id) => (idName(id) === id ? `新${id.slice(0, 4)}` : idName(id));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// アプリの不具合の候補。テストの道具の失敗（ほかの Error）と分けて出す
export class Finding extends Error {}
export const fail = (message) => {
  throw new Finding(message);
};

// 比べるための形。行を ID の順に並べ、列の名前の順で文字にする（ローカルの保存は、行も列も並びが変わる）
const canonical = (value) =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
      : value;
const COMPARED = ["beds", "plantings", "works"];
export async function snapshot(page) {
  const data = await page.saved();
  return JSON.stringify(Object.fromEntries(COMPARED.map((table) => [table, canonical([...(data[table] || [])].sort((a, b) => (a.id < b.id ? -1 : 1)))])));
}
// 二つの写しの違いを、表と行の ID で短く言う
export function difference(expected, actual) {
  const a = JSON.parse(expected);
  const b = JSON.parse(actual);
  const lines = [];
  for (const table of COMPARED) {
    const left = new Map(a[table].map((row) => [row.id, JSON.stringify(row)]));
    const right = new Map(b[table].map((row) => [row.id, JSON.stringify(row)]));
    for (const id of new Set([...left.keys(), ...right.keys()])) {
      if (!left.has(id)) {
        lines.push(`${table} ${short(id)}: 余分にある`);
      } else if (!right.has(id)) {
        lines.push(`${table} ${short(id)}: ない`);
      } else if (left.get(id) !== right.get(id)) {
        const l = JSON.parse(left.get(id));
        const r = JSON.parse(right.get(id));
        const keys = Object.keys({ ...l, ...r }).filter((key) => JSON.stringify(l[key]) !== JSON.stringify(r[key]));
        lines.push(`${table} ${short(id)}: ${keys.map((key) => `${key} ${JSON.stringify(l[key])} → ${JSON.stringify(r[key])}`).join(", ")}`);
      }
    }
  }
  return lines.join("\n") || "（違いなし）";
}

// 画面の今の様子
export const screen = (page) =>
  page.run(`(() => {
    const dialog = document.querySelector("dialog.notice[open]");
    return {
      status: document.getElementById("saveStatus").textContent,
      dialog: dialog ? { text: dialog.textContent.replace(/\\s+/g, " ").slice(0, 160), confirm: Boolean(dialog.querySelector('[data-action="delete"]')) } : null,
      logDialog: Boolean(document.querySelector("dialog.log-dialog[open]")),
      beds: [...document.querySelectorAll("#strip .strip-bed")].map((box) => box.dataset.bed),
      widths: [...document.querySelectorAll("[data-dim^='width:']")].map((dim) => dim.dataset.dim),
      undo: !document.getElementById("undoBtn").disabled,
      redo: !document.getElementById("redoBtn").disabled,
      date: document.querySelector("#blockHead .view-date-input")?.value || "",
    };
  })()`);

export async function openSchedule(page) {
  if (!(await page.run(`document.querySelector('.tab-btn[data-view="schedule"]').classList.contains("is-active")`))) {
    await page.click('.tab-btn[data-view="schedule"]');
  }
  await page.waitFor(`Boolean(document.getElementById("strip"))`, "畝の図");
}

// 「元に戻すものがありませんでした」も失敗とみなす（ボタンが押せたのに、戻すものがない。2026-12-09 の空振り）
const FAILED = /できません|せませんでした|失敗|読み直し|ものがありませんでした/;
// 区画に入りきらない畝を足したときの知らせ（app.js の addBedsToBlock）。閉じて続ける。「入りません」なら何も保存しない
const ROOM = /入ったのは|入りません|はみ出しています/;

// 操作のあとの保存が終わるまで、アプリの時間を進める。消すことを確かめる窓が出たら、消す（元に戻すで出る）。
// 操作の前に保存の状態の文字を空にしておき（perform）、アプリが新しい文字を出して「…」で終わらなくなるまで待つ
// （空のままでは、保存がまだ始まっていない。確かめる窓の答えを待つあいだは、保存が始まらない）。
// 返すのは、画面の様子と、閉じた区画の知らせ（notice）
export async function settle(page, log, expectStatus = true) {
  let notice = "";
  for (let i = 0; i < 60; i += 1) {
    await page.advance(700);
    const now = await screen(page);
    if (now.dialog && ROOM.test(now.dialog.text)) {
      notice = now.dialog.text.replace(/OK文をコピー$/, "");
      log.push(`    （知らせ: ${notice} → 閉じる）`);
      expectStatus &&= !notice.includes("入りません");
      await page.click('dialog.notice[open] [data-action="close"]');
      await page.waitFor(`!document.querySelector("dialog.notice[open]")`, "窓が閉じる");
      continue;
    }
    if (now.dialog) {
      if (!now.dialog.confirm) {
        fail(`思わない窓が出た: ${now.dialog.text}`);
      }
      log.push(`    （確かめる窓: ${now.dialog.text.slice(0, 60)} → 消す）`);
      await page.click(CONFIRM);
      await page.waitFor(`!document.querySelector("dialog.notice[open]")`, "窓が閉じる");
      continue;
    }
    if (FAILED.test(now.status)) {
      fail(`失敗の知らせ: ${now.status}`);
    }
    if ((now.status || !expectStatus) && !now.status.endsWith("…")) {
      // 作付の窓の操作を元に戻すと、その窓を開いて戻す（app/history.js）。戻したあとは閉じる
      if (now.logDialog) {
        log.push("    （開いた作付の窓 → 閉じる）");
        await page.click('dialog.log-dialog[open] [data-act="close"]');
        await page.waitFor(`!document.querySelector("dialog.log-dialog[open]")`, "作付の窓が閉じる");
      }
      return { now: await screen(page), notice };
    }
    await sleep(50);
  }
  fail(`保存が終わらない: ${(await screen(page)).status}`);
}

// 畝の図の部品を、人がするのと同じく、横にも真ん中へ送る（図は横に長くなると、端が左の区画の作業の欄の下や、画面の外に入る）
const center = (page, selector) => page.run(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: "center", inline: "center" })`);

// 操作を 1 つ行う。action は { type, ... }。返すのは、記録に書く名前と、保存の知らせが出るはずか
export async function perform(page, action) {
  await page.run(`document.getElementById("saveStatus").textContent = ""`);
  if (action.type === "add") {
    // 品目を選ぶと、欄の畝幅と隙間がその品目の値になる。幅と隙間を決めるときは、品目のあとに入れる
    await page.setValue("#stripCrop", action.crop ? ID.c1 : "");
    if (action.width) {
      await page.setValue("#stripWidth", String(action.width));
    }
    if (action.aisle != null) {
      await page.setValue("#stripAisle", String(action.aisle));
    }
    await page.setValue("#stripCount", String(action.count));
    await page.click("#stripAddBtn");
    return { label: `畝を ${action.count} 本足す（${action.crop ? "品目あり" : "品目なし"}${action.width ? `、${action.width}cm` : ""}）`, expectStatus: true };
  }
  if (action.type === "delete") {
    const selector = `.strip-bed[data-bed="${action.bed}"]`;
    await center(page, selector);
    await page.click(selector);
    await page.waitFor(`document.querySelector('${selector}')?.classList.contains("is-selected")`, "畝を選ぶ");
    await page.click("#stripDeleteBtn");
    await page.click(CONFIRM);
    await page.waitFor(`!document.querySelector("dialog.notice[open]")`, "窓が閉じる");
    return { label: `畝 ${short(action.bed)} を消す`, expectStatus: true };
  }
  if (action.type === "widen") {
    const selector = `[data-dim="${action.key}"]`;
    // 今と同じ幅なら、アプリは何もしない（保存の知らせも出ない）
    const expectStatus = (await page.run(`document.querySelector('${selector}').textContent`)) !== `${action.cm}cm`;
    await center(page, selector);
    await page.run(`window.prompt = () => "${action.cm}"`);
    await page.click(selector);
    return { label: `幅 ${action.key} を ${action.cm}cm にする`, expectStatus };
  }
  if (action.type === "plant") {
    // 作付のない畝の下の欄を押すと、工程の計画の窓がその畝で開く。そこで作付を足して保存する
    const selector = `.strip-column-bed[data-open="${action.bed}"]`;
    await center(page, selector);
    await page.click(selector);
    await page.waitFor(`Boolean(document.querySelector('dialog.log-dialog[open] [data-pe="add-crop"]'))`, "工程の計画の窓");
    await page.setValue('dialog.log-dialog[open] [data-pe="add-crop"]', ID.c1);
    await page.click('dialog.log-dialog[open] [data-pe-act="add-planting"]');
    await page.click('dialog.log-dialog[open] [data-act="save"]');
    await page.waitFor(`!document.querySelector("dialog.log-dialog[open]")`, "工程の計画の窓が閉じる");
    return { label: `畝 ${short(action.bed)} に作付を足す`, expectStatus: true };
  }
  if (action.type.startsWith("process-")) {
    return processAction(page, action);
  }
  if (action.type === "undo") {
    await page.click("#undoBtn");
    return { label: "元に戻す", expectStatus: true };
  }
  if (action.type === "redo") {
    await page.click("#redoBtn");
    return { label: "やり直す", expectStatus: true };
  }
  if (action.type === "reload") {
    await page.run("location.reload()");
    await page.waitFor(`document.getElementById("viewTabs")?.hidden === false`, "アプリの起動");
    await openSchedule(page);
    return { label: "読み直す", expectStatus: false };
  }
  throw new Error(`知らない操作: ${action.type}`);
}

// 入力の窓の工程の計画で、畝 1 本の作付を直す（書きかけを 1 つ直して保存する。process-cancel だけは捨てて閉じる）。
// action.bed は畝の ID、action.planting は作付の ID、action.crop は品目の ID、action.date は定植・播種の日
const DIALOG = "dialog.log-dialog[open]";
async function processAction(page, action) {
  await page.click('#blockHead [data-act="record"]');
  await page.waitFor(`Boolean(document.querySelector('${DIALOG} [data-pe="target"]'))`, "工程の計画の窓");
  await page.setValue(`${DIALOG} [data-pe="target"]`, `bed:${action.bed}`);
  await page.waitFor(`Boolean(document.querySelector('${DIALOG} [data-pe="add-crop"]'))`, "畝の工程の計画");
  const owner = `[data-owner="planting:${action.planting}"]`;
  let label = "";
  if (action.type === "process-add") {
    // 品目を選ぶと日がその品目の初期値に戻るので、品目、基準、日の順に入れる
    await page.setValue(`${DIALOG} [data-pe="add-crop"]`, action.crop);
    await page.setValue(`${DIALOG} [data-pe="add-mode"]`, "plant");
    await page.setValue(`${DIALOG} [data-pe="add-date"]`, action.date);
    await page.click(`${DIALOG} [data-pe-act="add-planting"]`);
    label = `畝 ${short(action.bed)} に作付を足す（${short(action.crop)}、定植 ${action.date}）`;
  } else if (action.type === "process-delete") {
    await page.click(`${DIALOG} [data-pe-act="delete-planting"]${owner}`);
    label = `畝 ${short(action.bed)} の作付 ${short(action.planting)} を削除する`;
  } else if (action.type === "process-arrange") {
    // 人と同じく、欄を開いてから、基準が違うときだけ選ぶ（選ぶと窓を描き直す。前は欄が閉じた。2026-12-09 に見つけて直した）
    await page.click(`${DIALOG} .pe-planting${owner} details.pe-tools > summary`);
    if ((await page.run(`document.querySelector('${DIALOG} [data-pe="arrange-mode"]${owner}').value`)) !== "plant") {
      await page.setValue(`${DIALOG} [data-pe="arrange-mode"]${owner}`, "plant");
    }
    await page.setValue(`${DIALOG} [data-pe="arrange-date"]${owner}`, action.date);
    await page.click(`${DIALOG} [data-pe-act="arrange"]${owner}`);
    label = `畝 ${short(action.bed)} の作付 ${short(action.planting)} を、定植 ${action.date} で並べ直す`;
  } else if (action.type === "process-crop" || action.type === "process-cancel" || action.type === "process-rebuild") {
    await page.setValue(`${DIALOG} [data-pe="crop"]${owner}`, action.crop);
    // 選び直したあとの、その作付の書き添え（作業は前の品目のまま、など）
    const note = await page.run(`document.querySelector('${DIALOG} .pe-planting${owner} .pe-notes')?.textContent || ""`);
    label = `畝 ${short(action.bed)} の作付 ${short(action.planting)} の品目を ${short(action.crop)} に選び直す`;
    if (action.type === "process-rebuild") {
      // 書き添えの「作業を…に合わせて作り直す」を押す。作り直すと書き添えは消える
      await page.click(`${DIALOG} .pe-planting${owner} [data-pe-act="rebuild"]`);
      await page.waitFor(`!document.querySelector('${DIALOG} .pe-planting${owner} [data-pe-act="rebuild"]')`, "作業を作り直す");
      label += "し、作業も作り直す";
    }
    if (action.type === "process-cancel") {
      // 書きかけを捨てて閉じる。DB は変わらない
      await page.click(`${DIALOG} .log-foot [data-act="close"]`);
      await page.click('dialog.notice [data-action="delete"]');
      await page.waitFor(`!document.querySelector("${DIALOG}")`, "捨てて閉じる");
      return { label: `${label}が、キャンセルで捨てる`, expectStatus: false, note };
    }
    await page.click(`${DIALOG} [data-act="save"]`);
    await page.waitFor(`!document.querySelector("${DIALOG}")`, "保存して閉じる");
    return { label, expectStatus: true, note };
  } else {
    throw new Error(`知らない操作: ${action.type}`);
  }
  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`!document.querySelector("${DIALOG}")`, "保存して閉じる");
  return { label, expectStatus: true };
}

// 元に戻すの見本。操作ごとに、前と後の DB の写し（と、使う側が持たせたいもの extra）を積み、
// 元に戻すと前の写しに、やり直すと後の写しに、DB がまったく同じに戻ることを確かめる
export function undoModel() {
  const undoStack = [];
  const redoStack = [];
  return {
    // 戻した・やり直した操作の entry を返す（見本が持っていなければ null）
    check(action, label, before, after, now, extra = null) {
      if (action.type === "undo") {
        const entry = undoStack.pop() || null;
        if (entry && after !== entry.before) {
          fail(`元に戻しても、操作の前と違う（${entry.label}）\n${difference(entry.before, after)}`);
        }
        if (entry) {
          redoStack.push(entry);
        }
        return entry;
      }
      if (action.type === "redo") {
        const entry = redoStack.pop() || null;
        if (entry && after !== entry.after) {
          fail(`やり直しても、操作の後と違う（${entry.label}）\n${difference(entry.after, after)}`);
        }
        if (entry) {
          undoStack.push(entry);
        }
        return entry;
      }
      if (action.type === "reload") {
        if (before !== after) {
          fail(`読み直しただけで DB が変わった\n${difference(before, after)}`);
        }
        // 履歴は画面の中にだけあるので、読み直すと消える
        if (!now.undo) {
          undoStack.length = 0;
        }
        if (!now.redo) {
          redoStack.length = 0;
        }
        return null;
      }
      if (before !== after) {
        undoStack.push({ label, before, after, ...extra });
        redoStack.length = 0;
      }
      return null;
    },
  };
}

// 画面に出ている畝 ＝ DB の、表示日にある畝。
// 並びは比べない（幅を広げて畝が重なると、画面は重なった畝を同じ列にまとめ、列の中は前後の順に並べる。app/strip-view.js の measure）
export async function checkBeds(page, now) {
  const data = await page.saved();
  const shown = (data.beds || [])
    .filter((bed) => bed.plan_id === ID.p1 && !bed.removed_on && (!bed.start_date || bed.start_date <= now.date))
    .map((bed) => bed.id)
    .sort();
  if (JSON.stringify(shown) !== JSON.stringify([...now.beds].sort())) {
    fail(`画面の畝と DB の畝が違う\n  画面: ${now.beds.map(short).join(", ")}\n  DB:   ${shown.map(short).join(", ")}`);
  }
}

// 入力の窓の工程の計画を開き、畝ごとに、窓に見えている文字を読む（tests/random/planting-compare.mjs の --view screen）。
// 見えない所（閉じた欄の中など）は読まない。選ぶ欄は選ばれている値を［ ▾］、入力欄は値を［ ］、ボタンは名前を〔 〕で書く。
// counts は畝ごとの作付の数（窓が描き終わったかを見る）。読んだら、何も変えずに閉じる。返すのは { 畝の ID: 文字 }
export async function readProcessDialog(page, counts) {
  const result = {};
  await page.click('#blockHead [data-act="record"]');
  await page.waitFor(`Boolean(document.querySelector('${DIALOG} [data-pe="target"]'))`, "工程の計画の窓");
  for (const [bed, count] of Object.entries(counts)) {
    await page.setValue(`${DIALOG} [data-pe="target"]`, `bed:${bed}`);
    await page.waitFor(
      `document.querySelector('${DIALOG} [data-pe="target"]').value === "bed:${bed}" && Boolean(document.querySelector('${DIALOG} [data-pe="add-crop"]')) && document.querySelectorAll("${DIALOG} .pe-planting").length === ${count}`,
      "畝の工程の計画"
    );
    result[bed] = await page.run(`(() => {
      const read = (node) => {
        if (node.nodeType === 3) return node.textContent;
        if (node.nodeType !== 1 || !node.checkVisibility()) return "";
        const tag = node.tagName;
        if (tag === "SELECT") return "［" + (node.selectedOptions[0]?.textContent.trim() || "") + " ▾］";
        if (tag === "INPUT") return node.type === "checkbox" ? (node.checked ? "☑" : "☐") : "［" + (node.value || node.placeholder || "") + "］";
        if (tag === "BUTTON") return "〔" + (node.textContent.trim() || node.getAttribute("aria-label") || "") + "〕";
        const inner = [...node.childNodes].map(read).join(" ");
        return getComputedStyle(node).display.startsWith("inline") ? inner : "\\n" + inner + "\\n";
      };
      return read(document.querySelector(${JSON.stringify(DIALOG)})).split("\\n").map((line) => line.replace(/\\s+/g, " ").trim()).filter(Boolean).join("\\n");
    })()`);
  }
  await page.click(`${DIALOG} .log-foot [data-act="close"]`);
  await page.waitFor(`!document.querySelector("${DIALOG}") && history.state?.fieldPlanDialog !== true`, "閉じて、積んだ履歴が取り消される");
  return result;
}
