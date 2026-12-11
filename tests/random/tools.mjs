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
const COMPARED = ["beds", "plantings", "works", "workLogs"];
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

// 日程の画面（畝の図のある画面）を開く。作付の詳細も日程のタブの中なので、タブではなく、畝の図が見えているかで見る
export async function openSchedule(page) {
  const visible = `Boolean(document.getElementById("strip")?.checkVisibility())`;
  if (!(await page.run(visible))) {
    await page.click('.tab-btn[data-view="schedule"]');
  }
  // 日程のタブは、最後に開いていた作付の詳細に戻ることがある。そのときは、区画の日程の URL に移る
  if (!(await page.run(visible)) && (await page.run(`location.hash.startsWith("#detail/")`))) {
    await page.run(`location.hash = "#schedule/block/${ID.b1}"`);
  }
  await page.waitFor(visible, "畝の図");
}

// 「元に戻すものがありませんでした」も失敗とみなす（ボタンが押せたのに、戻すものがない。2026-12-09 の空振り）
const FAILED = /できません|せませんでした|失敗|読み直し|ものがありませんでした/;
// 区画に入りきらない畝を足したときの知らせ（app.js の addBedsToBlock）。閉じて続ける。「入りません」なら何も保存しない
const ROOM = /入ったのは|入りません|はみ出しています/;

// 操作のあとの保存が終わるまで、アプリの時間を進める。消すことを確かめる窓が出たら、消す（元に戻すで出る）。
// 操作の前に保存の状態の文字を空にしておき（perform）、アプリが新しい文字を出して「…」で終わらなくなるまで待つ
// （空のままでは、保存がまだ始まっていない。確かめる窓の答えを待つあいだは、保存が始まらない）。
// expectStatus が正規表現なら、保存の状態の文がそれに合うまで待つ（元に戻すは、操作をした画面へ移る前に、まだ送っていない保存を
// 送って「保存しました」を出す。その文で止まると、戻し終える前に次へ進む）。
// 返すのは、画面の様子と、閉じた区画の知らせ（notice）と、閉じた知らせ・確かめの窓の文すべて（seen。Jev の比べが数える）
export async function settle(page, log, expectStatus = true) {
  let notice = "";
  const seen = [];
  for (let i = 0; i < 60; i += 1) {
    await page.advance(700);
    const now = await screen(page);
    if (now.dialog && ROOM.test(now.dialog.text)) {
      notice = now.dialog.text.replace(/OK文をコピー$/, "");
      seen.push(notice);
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
      seen.push(now.dialog.text);
      log.push(`    （確かめる窓: ${now.dialog.text.slice(0, 60)} → 消す）`);
      await page.click(CONFIRM);
      await page.waitFor(`!document.querySelector("dialog.notice[open]")`, "窓が閉じる");
      continue;
    }
    if (FAILED.test(now.status)) {
      fail(`失敗の知らせ: ${now.status}`);
    }
    const awaited = !(expectStatus instanceof RegExp) || expectStatus.test(now.status);
    if ((now.status || !expectStatus) && !now.status.endsWith("…") && awaited) {
      // 作付の窓の操作を元に戻すと、その窓を開いて戻す（app/history.js）。戻したあとは閉じる
      if (now.logDialog) {
        log.push("    （開いた作付の窓 → 閉じる）");
        await page.click('dialog.log-dialog[open] [data-act="close"]');
        // 窓を閉じると、アプリは開いたときに積んだ履歴を history.back() で戻し、その戻りの popstate を 1 回読み飛ばす。
        // 戻りの前に次の操作で URL のハッシュを替えると、その切り替えが読み飛ばされるので、戻りが済むまで待つ
        await page.waitFor(`!document.querySelector("dialog.log-dialog[open]") && history.state?.fieldPlanDialog !== true`, "作付の窓が閉じ、積んだ履歴が戻る");
      }
      return { now: await screen(page), notice, seen };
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
  if (action.type.startsWith("log-")) {
    return recordAction(page, action);
  }
  if (action.type === "undo") {
    await page.click("#undoBtn");
    return { label: "元に戻す", expectStatus: /元に戻し|元に戻すもの|元に戻すのを|せませんでした/ };
  }
  if (action.type === "redo") {
    await page.click("#redoBtn");
    return { label: "やり直す", expectStatus: /やり直し|やり直すもの|やり直すのを|せませんでした/ };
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

// 保存（や削除）を押したあと、窓が閉じ、積んだ履歴が取り消されるのを待つ。窓が開いたままで、窓に断りの文（#logError）か
// 知らせの窓が出ていれば、アプリが保存を断ったとして「見つかった」にする（文を添える）。前は待ちきれないと道具の誤りとして出していて、
// 実績を直す窓が対象を外して保存を断る不具合を、道具の不安定さと取り違えた（2026-12-10）。断りの文がなければ、待ちの問題として道具の誤りのまま
async function closedAfter(page, label) {
  try {
    await page.waitFor(`!document.querySelector("${DIALOG}") && history.state?.fieldPlanDialog !== true`, label);
  } catch (error) {
    const said = await page.run(
      `[document.querySelector('${DIALOG} #logError')?.textContent, ...[...document.querySelectorAll("dialog.notice[open] .notice-text")].map((el) => el.textContent)].map((text) => (text || "").trim()).filter(Boolean).join(" / ")`
    );
    if (said && (await page.run(`Boolean(document.querySelector("${DIALOG}"))`))) {
      fail(`保存しても窓が閉じない（${label}。窓の文: ${said}）`);
    }
    throw error;
  }
}
// action.continued が真なら、窓はもう開いていて、品目も選んである（process-select のあと。mixed-compare.mjs の --split-crop）
async function processAction(page, action) {
  const owner = `[data-owner="planting:${action.planting}"]`;
  if (!action.continued) {
    // 区画の頭の「入力」から開く（混ぜた版では、直前に今日のタブや作付の詳細にいることがある）
    await openSchedule(page);
    await page.click('#blockHead [data-act="record"]');
    await page.waitFor(`Boolean(document.querySelector('${DIALOG} [data-pe="target"]'))`, "工程の計画の窓");
    await page.setValue(`${DIALOG} [data-pe="target"]`, `bed:${action.bed}`);
    await page.waitFor(`Boolean(document.querySelector('${DIALOG} [data-pe="add-crop"]'))`, "畝の工程の計画");
  }
  if (action.type === "process-select") {
    // 品目を選ぶだけで、窓は開いたまま（保存も、キャンセルもしない）
    await page.setValue(`${DIALOG} [data-pe="crop"]${owner}`, action.crop);
    await page.waitFor(`document.querySelector('${DIALOG} [data-pe="crop"]${owner}').value === ${JSON.stringify(action.crop)}`, "品目を選ぶ");
    const note = await page.run(`document.querySelector('${DIALOG} .pe-planting${owner} .pe-notes')?.textContent || ""`);
    return { label: `畝 ${short(action.bed)} の作付 ${short(action.planting)} の品目を ${short(action.crop)} に選ぶ（窓は開いたまま）`, expectStatus: false, note };
  }
  let label = "";
  if (action.type === "process-add") {
    // 品目を選ぶと日がその品目の初期値に戻るので、品目、基準、日の順に入れる
    await page.setValue(`${DIALOG} [data-pe="add-crop"]`, action.crop);
    await page.setValue(`${DIALOG} [data-pe="add-mode"]`, "plant");
    await page.setValue(`${DIALOG} [data-pe="add-date"]`, action.date);
    await page.click(`${DIALOG} [data-pe-act="add-planting"]`);
    label = `畝 ${short(action.bed)} に作付を足す（${short(action.crop)}、定植 ${action.date}）`;
    if (action.refused) {
      // アプリが断る追加（後に始まる作付がある、前の作付に後の記録がある）。断りの文を note で返し、OK で閉じてから、窓も閉じる（DB は変わらない）
      await page.waitFor(`Boolean(document.querySelector("dialog.notice[open] .notice-text")?.textContent)`, "断りの知らせ");
      const note = await page.run(`document.querySelector("dialog.notice[open] .notice-text").textContent`);
      await page.click('dialog.notice[open] [data-action="close"]');
      await page.waitFor(`!document.querySelector("dialog.notice[open]")`, "知らせを閉じる");
      await page.click(`${DIALOG} .log-foot [data-act="close"]`);
      await page.advance(300);
      if (await page.run(`Boolean(document.querySelector('dialog.notice[open] [data-action="delete"]'))`)) {
        await page.click('dialog.notice[open] [data-action="delete"]');
      }
      await page.waitFor(`!document.querySelector("${DIALOG}") && history.state?.fieldPlanDialog !== true`, "窓を閉じる");
      return { label: `${label}（アプリが断った）`, expectStatus: false, note };
    }
    // 前の作付に、この作付が畝に入る日より後の管理作業（や工程作業の計画）があると、確かめの窓が出る（版 5。process-editor.js の
    // settlePrevious）。進めて、文を note で返す
    await page.advance(100);
    if (await page.run(`Boolean(document.querySelector('dialog.notice[open] [data-action="delete"]'))`)) {
      const note = await page.run(`document.querySelector("dialog.notice[open] .notice-text").textContent`);
      await page.click('dialog.notice[open] [data-action="delete"]');
      await page.waitFor(`!document.querySelector("dialog.notice[open]")`, "確かめの窓を閉じる");
      await page.click(`${DIALOG} [data-act="save"]`);
      await closedAfter(page, "保存して閉じる");
      return { label, expectStatus: true, note };
    }
  } else if (action.type === "process-delete") {
    // 作業の記録のある作付なら、記録から外すことを確かめる窓が出る。その文を note で返し、「作付を削除」を押す
    await page.click(`${DIALOG} [data-pe-act="delete-planting"]${owner}`);
    await page.waitFor(`Boolean(document.querySelector("dialog.notice[open]")) || !document.querySelector('${DIALOG} .pe-planting${owner}')`, "作付が消えるか、確かめの窓");
    let note = "";
    if (await page.run(`Boolean(document.querySelector("dialog.notice[open]"))`)) {
      note = await page.run(`document.querySelector("dialog.notice[open] .notice-text").textContent`);
      await page.click('dialog.notice[open] [data-action="delete"]');
      await page.waitFor(`!document.querySelector("dialog.notice[open]") && !document.querySelector('${DIALOG} .pe-planting${owner}')`, "作付が消える");
    }
    await page.click(`${DIALOG} [data-act="save"]`);
    await closedAfter(page, "保存して閉じる");
    return { label: `畝 ${short(action.bed)} の作付 ${short(action.planting)} を削除する`, expectStatus: true, note };
  } else if (action.type === "process-arrange") {
    // 人と同じく、欄を開いてから、基準が違うときだけ選ぶ（選ぶと窓を描き直す。前は欄が閉じた。2026-12-09 に見つけて直した）
    await page.click(`${DIALOG} .pe-planting${owner} details.pe-tools > summary`);
    if ((await page.run(`document.querySelector('${DIALOG} [data-pe="arrange-mode"]${owner}').value`)) !== "plant") {
      await page.setValue(`${DIALOG} [data-pe="arrange-mode"]${owner}`, "plant");
    }
    await page.setValue(`${DIALOG} [data-pe="arrange-date"]${owner}`, action.date);
    await page.click(`${DIALOG} [data-pe-act="arrange"]${owner}`);
    label = `畝 ${short(action.bed)} の作付 ${short(action.planting)} を、定植 ${action.date} で並べ直す`;
    // 前へ動かして前の作付と重なるときは、取りやめの確かめか、断りの知らせが出る（版 5。process-editor.js の settlePrevious）。
    // 確かめは進め、断りは閉じる。どちらも文を note で返す
    await page.advance(100);
    if (await page.run(`Boolean(document.querySelector("dialog.notice[open]"))`)) {
      const note = await page.run(`document.querySelector("dialog.notice[open] .notice-text").textContent`);
      const confirm = await page.run(`Boolean(document.querySelector('dialog.notice[open] [data-action="delete"]'))`);
      await page.click(`dialog.notice[open] [data-action="${confirm ? "delete" : "close"}"]`);
      await page.waitFor(`!document.querySelector("dialog.notice[open]")`, "知らせを閉じる");
      await page.click(`${DIALOG} [data-act="save"]`);
      await closedAfter(page, "保存して閉じる");
      return { label: confirm ? label : `${label}（アプリが断った）`, expectStatus: confirm, note };
    }
  } else if (action.type === "process-crop" || action.type === "process-cancel" || action.type === "process-rebuild") {
    if (!action.continued) {
      await page.setValue(`${DIALOG} [data-pe="crop"]${owner}`, action.crop);
    }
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
      await page.waitFor(`!document.querySelector("${DIALOG}") && history.state?.fieldPlanDialog !== true`, "捨てて閉じる");
      return { label: `${label}が、キャンセルで捨てる`, expectStatus: false, note };
    }
    await page.click(`${DIALOG} [data-act="save"]`);
    await closedAfter(page, "保存して閉じる");
    return { label, expectStatus: true, note };
  } else {
    throw new Error(`知らない操作: ${action.type}`);
  }
  await page.click(`${DIALOG} [data-act="save"]`);
  await closedAfter(page, "保存して閉じる");
  return { label, expectStatus: true };
}

// 元に戻すの見本。操作ごとに、前と後の DB の写し（と、使う側が持たせたいもの extra）を積み、
// 元に戻すと前の写しに、やり直すと後の写しに、DB がまったく同じに戻ることを確かめる
export function undoModel() {
  const undoStack = [];
  const redoStack = [];
  return {
    // 次に元に戻す・やり直す操作の entry（Jev の比べが、元に戻す・やり直すのあとの状態を見込むのに使う。compare-core.mjs の predict）
    peek: () => ({ undo: undoStack.at(-1) ?? null, redo: redoStack.at(-1) ?? null }),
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
    result[bed] = await readOpenDialog(page);
  }
  await page.click(`${DIALOG} .log-foot [data-act="close"]`);
  await page.waitFor(`!document.querySelector("${DIALOG}") && history.state?.fieldPlanDialog !== true`, "閉じて、積んだ履歴が取り消される");
  return result;
}

// 開いている入力の窓に見えている文字（readProcessDialog と同じ読み方）
export function readOpenDialog(page) {
  return page.run(`(() => {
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

// ---- 失敗した並びを縮める（--shrink） ----
// 版ごとに「checker」を作って渡す。checker は次の 4 つを持つ。
//   start(page, log) → state: 最初のデータを読み込み、確かめを始める（元に戻すの見本などを state に持つ）
//   step(page, state, action, log) → state: 操作を 1 つ行って確かめる。おかしければ fail で Finding を投げる
//   record(state, action) → 記録する形: 画面が作った行の ID を、位置（左から何本目、何作目）に置き換える。
//     途中を外して流し直すと、画面が作る ID が替わるため
//   resolve(state, recorded) → action か null: 位置を今の ID に戻す。今はできない操作（消えた畝、戻すもののない元に戻す）は null
//   simpler(recorded) → 記録する形の並び（なくてもよい）: 同じ操作の、より単純な形（1 本目の畝を指す、1 本だけ足す、など）。
//     外せない操作も、単純にすると前の操作が要らなくなることがある
// 縮めるときは、記録した並びの一部を外して最初から流し直し、同じ失敗が出れば外したままにする（delta debugging の簡単な形）

// 失敗の種類。見込みとの違いの中身や ID は、縮めると変わるので比べない。届かない（目的のある版）は、縮めない
const KINDS = ["結果が見込みと違う", "元に戻しても、操作の前と違う", "やり直しても、操作の後と違う", "読み直しただけで DB が変わった", "画面の畝と DB の畝が違う", "書き添えていない", "回目と違う", "使用回数が DB と違う", "収穫の計画の行が DB と違う", "作付を消すときの確かめが見本と違う", "キャンセルしたのに DB が変わった", "例外", "失敗の知らせ", "保存が終わらない", "思わない窓が出た", "保存しても窓が閉じない"];
export function findingKind(error, action) {
  if (!(error instanceof Finding)) {
    return null;
  }
  const kind = KINDS.find((text) => error.message.includes(text));
  return kind ? `${kind}（${action?.type ?? "?"}）` : null;
}

// 記録した並びを、最初から流す。返すのは、失敗したら { at, kind, error }、通れば null。
// テストの道具の失敗（Finding でない例外）は、そのまま投げる
export async function replayActions(page, checker, list, log = []) {
  // 前の流しの最後で窓を閉じたとき、積んだ履歴の取り消しを待つ（待たずに読み込むと、取り消しが読み込みを止める）
  await page.waitFor(`Boolean(document.querySelector("dialog.log-dialog[open]")) || history.state?.fieldPlanDialog !== true`, "積んだ履歴が取り消される");
  let state = await checker.start(page, log);
  for (const [at, recorded] of list.entries()) {
    const action = checker.resolve(state, recorded);
    if (!action) {
      log.push(`${at + 1}. （今はできないので飛ばす: ${JSON.stringify(recorded)}）`);
      continue;
    }
    try {
      state = await checker.step(page, state, action, log);
    } catch (error) {
      const kind = findingKind(error, action);
      if (!kind) {
        throw error;
      }
      return { at, kind, error };
    }
  }
  return null;
}

// 失敗した並び trail を、同じ種類の失敗が出るいちばん短い並びに縮める。操作を外す段と、操作を単純にする段を、
// どちらも変わらなくなるまで繰り返す。返すのは { list, error, runs }
export async function shrinkTrail(page, checker, trail, kind, { limit = 150, progress = () => {} } = {}) {
  let list = trail;
  let error = null;
  let runs = 0;
  // 同じ種類の失敗が出れば、その操作までに切り詰めて返す
  const same = async (candidate) => {
    runs += 1;
    let result;
    try {
      result = await replayActions(page, checker, candidate);
    } catch {
      return null; // テストの道具の失敗（待ちの切れなど）は、同じ失敗とみなさない
    }
    return result?.kind === kind ? { list: candidate.slice(0, result.at + 1), error: result.error } : null;
  };
  const first = await same(list);
  if (!first) {
    return { list, error: null, runs };
  }
  ({ list, error } = first);
  for (let changed = true; changed && runs < limit; ) {
    changed = false;
    // 外す段。半分、4 分の 1… と外し、最後は 1 手ずつ
    let parts = 2;
    while (list.length >= 2 && runs < limit) {
      const size = Math.ceil(list.length / parts);
      let found = null;
      for (let start = 0; start < list.length && runs < limit; start += size) {
        found = await same([...list.slice(0, start), ...list.slice(start + size)]);
        if (found) {
          break;
        }
      }
      if (found) {
        ({ list, error } = found);
        parts = Math.max(parts - 1, 2);
        changed = true;
        progress(list.length, runs);
      } else if (parts >= list.length) {
        break;
      } else {
        parts = Math.min(parts * 2, list.length);
      }
    }
    // 単純にする段。1 手ずつ、単純な形に置き換えて流し直す。後ろに同じ指し方の操作（同じ畝の幅をもう一度直すなど）があれば、
    // それも同じに替える（片方だけ替えると、別の畝を直すことになり、失敗が消える）
    for (let i = 0; i < list.length && runs < limit; i += 1) {
      for (const variant of checker.simpler?.(list[i]) ?? []) {
        const keys = Object.keys(variant).filter((key) => variant[key] !== list[i][key]);
        const alike = (item) => item.type === list[i].type && keys.every((key) => item[key] === list[i][key]);
        const changeAll = list.map((item, j) => (j >= i && alike(item) ? { ...item, ...Object.fromEntries(keys.map((key) => [key, variant[key]])) } : item));
        const candidates = [changeAll];
        if (list.slice(i + 1).some(alike)) {
          candidates.push([...list.slice(0, i), variant, ...list.slice(i + 1)]);
        }
        let found = null;
        for (const candidate of candidates) {
          found = runs < limit ? await same(candidate) : null;
          if (found) {
            break;
          }
        }
        if (found) {
          ({ list, error } = found);
          changed = true;
          progress(list.length, runs);
          break;
        }
      }
    }
  }
  return { list, error, runs };
}

// 縮めた並びを、人が読める操作の名前と、流し直せるファイルで出す
export async function reportShrunk(page, checker, { list, error, runs }, file) {
  const { writeFileSync } = await import("node:fs");
  writeFileSync(file, JSON.stringify(list, null, 1));
  const log = [];
  await replayActions(page, checker, list, log);
  return [`縮めた並び（${list.length} 手、流し直し ${runs} 回）:`, ...log.filter((line) => /^\d+\./.test(line)).map((line) => `  ${line}`), `失敗: ${error?.message ?? "（再現しなかった）"}`, `この並びで流す: --replay ${file}`].join("\n");
}

// ---- 作業の実績（tests/random/record-goal.mjs） ----
// 実績は、今日のタブの「最近の実績」から開いて直す。記録が多いと最近の数件しか出ないので、「すべて」にする
const LOG = "dialog.log-dialog[open]";
export async function openRecords(page) {
  if (!(await page.run(`document.querySelector('.tab-btn[data-view="today"]').classList.contains("is-active")`))) {
    await page.click('.tab-btn[data-view="today"]');
  }
  await page.click('.wt-tab[data-wtab="log"]');
  await page.waitFor(`Boolean(document.getElementById("logList")?.checkVisibility())`, "最近の実績");
  if (await page.run(`!document.getElementById("logToggle").hidden && document.getElementById("logToggle").textContent === "すべて"`)) {
    await page.click("#logToggle");
  }
}

// 入力と変更の両方の事件を出して値を入れる（日付の欄は、入れるたびに対象の一覧を描き直す）
const typeValue = (page, selector, value) =>
  page.run(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); })()`);

// 対象を選ぶ。on は作付の ID の並びか、"block"（区画で選ぶ。区画は 1 つ）
async function pickTargets(page, on) {
  if (on === "block") {
    await page.click(`${LOG} [data-act="mode"][data-mode="blocks"]`);
    await page.waitFor(`Boolean(document.querySelector('${LOG} [data-act="block"]'))`, "区画で選ぶ");
    if (!(await page.run(`document.querySelector('${LOG} [data-act="block"]').checked`))) {
      await page.click(`${LOG} [data-act="block"]`);
    }
    return;
  }
  await pickPlantings(page, on);
}

// 対象の畝のチップを、on（作付の ID の並び）と同じになるよう押す。一覧にない作付は、「畝にいない作付」を開いて探す
// （次に畝に入る作付と、畝を出た作付。管理作業のときだけ出る）
async function pickPlantings(page, on) {
  const shown = await page.run(`[...document.querySelectorAll('${LOG} [data-act="bed"]')].map((chip) => chip.dataset.id)`);
  if (on.some((id) => !shown.includes(id)) && (await page.run(`document.querySelector('${LOG} [data-act="outside"]')?.getAttribute("aria-expanded") === "false"`))) {
    await page.click(`${LOG} [data-act="outside"]`);
    await page.waitFor(`document.querySelector('${LOG} [data-act="outside"]').getAttribute("aria-expanded") === "true"`, "畝にいない作付を開く");
  }
  const chips = await page.run(`[...document.querySelectorAll('${LOG} [data-act="bed"]')].map((chip) => [chip.dataset.id, chip.classList.contains("is-on")])`);
  for (const [id, selected] of chips) {
    if (selected !== on.includes(id)) {
      await page.click(`${LOG} [data-act="bed"][data-id="${id}"]`);
      await page.waitFor(`document.querySelector('${LOG} [data-act="bed"][data-id="${id}"]').classList.contains("is-on") === ${!selected}`, "畝を選ぶ");
    }
  }
}

// 農薬の作物名の当てはめの選びが出ていれば、品目のまとまりごとに最初の作物名を選ぶ。対象の作付が「いまの作付」と
// 「畝にいない作付」のあいだで移ると、まとまりが替わり、選んだ作物名が外れる（直すときに日を替えたときなど）
async function pickFamicCrops(page) {
  for (let i = 0; i < 4; i += 1) {
    const group = await page.run(`document.querySelector('${LOG} [data-act="famic-crop"]')?.dataset.g ?? null`);
    if (group === null) {
      return;
    }
    await page.click(`${LOG} [data-act="famic-crop"][data-g="${group}"]`);
    await page.waitFor(`!document.querySelector('${LOG} [data-act="famic-crop"][data-g="${group}"]')`, "作物名を選ぶ");
  }
}

// 防除のときに窓に出る「本剤 n 回目」。作物名を選び、農薬の使用基準を読み終えるまで待つ
const sprayNth = async (page) => {
  const NTH = `/本剤 \\d+ 回目/.test(document.querySelector('${LOG} .log-body').textContent)`;
  await page.waitFor(`Boolean(document.querySelector('${LOG} [data-act="famic-crop"]')) || ${NTH}`, "作物名の選びか、本剤の何回目か");
  await pickFamicCrops(page);
  await page.waitFor(`/本剤 \\d+ 回目/.test(document.querySelector('${LOG} .log-body').textContent)`, "本剤の何回目か");
  return Number(/本剤 (\d+) 回目/.exec(await page.run(`document.querySelector('${LOG} .log-body').textContent`))[1]);
};

// 窓が閉じ、開いたときに積んだ履歴が取り消されるのを待つ。待たずに画面を移ると、取り消しが移動を戻す

// 実績の窓で「保存」を押す。前の作付の管理作業が、前の作付の作業として残るときは確かめの窓が出る（版 5。log-view.js の
// laterNote）ので、その文を返して「保存する」を押す。出なければ ""
const LATER = `document.querySelector("dialog.notice[open] .notice-text")?.textContent.includes("前の作付の作業として残ります")`;
async function saveRecord(page) {
  await page.click(`${LOG} [data-act="save"]`);
  await page.waitFor(`!document.querySelector("${DIALOG}") || ${LATER} || Boolean(document.querySelector('${DIALOG} #logError')?.textContent) || Boolean(document.querySelector("dialog.notice[open]"))`, "保存の答え");
  let later = "";
  if (await page.run(LATER)) {
    later = await page.run(`document.querySelector("dialog.notice[open] .notice-text").textContent`);
    await page.click('dialog.notice[open] [data-action="delete"]');
  }
  await closedAfter(page, "保存して閉じる");
  return later;
}

// 実績の窓の対象の欄に、いま出ている書き添え（log-view.js の startNotes。印は log-start-note）
const startNotesOf = (page) => page.run(`[...document.querySelectorAll('${LOG} .log-start-note')].map((el) => el.textContent.trim())`);

// action: log-add { kind（作業の種類）, date, on（作付の ID の並びか "block"）, link（計画の実績にする）, finishes（この日で終わり） }、
// log-edit { log, date?, on? }、log-delete { log }。防除の記録を保存するときは、窓に出た「本剤 n 回目」を nth で返す。
// 保存の前に対象の欄に出た書き添え（作付が畝に入る日が変わる、など。log-view.js の startNotes）と、保存するときの確かめの文は、
// seen で返す（Jev の比べが数える）
async function recordAction(page, action) {
  await openRecords(page);
  let nth = null;
  if (action.type === "log-add") {
    await page.click("#logAddBtn");
    await page.waitFor(`Boolean(document.querySelector('${LOG} [data-act="kind"][data-kind="actual"]'))`, "入力の窓");
    await page.click(`${LOG} [data-act="kind"][data-kind="actual"]`);
    await typeValue(page, `${LOG} [data-f="date"]`, action.date);
    // よく使う種類はボタン、ほかは「ほか…」の選びから選ぶ
    if (await page.run(`Boolean(document.querySelector('${LOG} [data-act="type"][data-code="${action.kind}"]'))`)) {
      await page.click(`${LOG} [data-act="type"][data-code="${action.kind}"]`);
    } else {
      await typeValue(page, `${LOG} [data-f="typeOther"]`, action.kind);
    }
    await pickTargets(page, action.on);
    if (action.link) {
      // 「…の計画の実績にする」の印は、既定では付いていない。付けると「この日で終わり」が付く
      for (const ids of await page.run(`[...document.querySelectorAll('${LOG} [data-act="link"]')].filter((el) => !el.checked).map((el) => el.dataset.ids)`)) {
        await page.click(`${LOG} [data-act="link"][data-ids="${ids}"]`);
        await page.waitFor(`document.querySelector('${LOG} [data-act="link"][data-ids="${ids}"]')?.checked !== false`, "計画の実績にする");
      }
      if (await page.run(`Boolean(document.querySelector('${LOG} [data-act="link"]:checked'))`)) {
        await page.waitFor(`Boolean(document.querySelector('${LOG} [data-f="finishes"]'))`, "この日で終わり");
      }
      // 計画がもう終わっていれば、つなぐ印も「この日で終わり」も出ない（終わった計画にはつなげない）
      if ((await page.run(`Boolean(document.querySelector('${LOG} [data-act="link"]:checked'))`)) && (await page.run(`document.querySelector('${LOG} [data-f="finishes"]').checked`)) !== Boolean(action.finishes)) {
        await page.click(`${LOG} [data-f="finishes"]`);
      }
    }
    if (action.kind === "spray") {
      // 名前で探して選ぶ（使い方は 1 つなので、それに決まる）
      await typeValue(page, `${LOG} [data-in="0"][data-k="name"]`, "試験");
      await page.waitFor(`Boolean(document.querySelector('${LOG} [data-results="0"] [data-act="famic-pick"]'))`, "農薬の検索の結果");
      await page.click(`${LOG} [data-results="0"] [data-act="famic-pick"]`);
      // 作物名は、前に選んだものを覚えていれば選びが出ない。出たときだけ選ぶ
      const CROP = `${LOG} [data-act="famic-crop"][data-i="0"]`;
      await page.waitFor(`Boolean(document.querySelector('${CROP}')) || /本剤 \\d+ 回目/.test(document.querySelector('${LOG} .log-body').textContent)`, "作物名の選びか、本剤の何回目か");
      if (await page.run(`Boolean(document.querySelector('${CROP}'))`)) {
        await page.click(CROP);
      }
      nth = await sprayNth(page);
    }
    const notes = await startNotesOf(page);
    const later = await saveRecord(page);
    const names = { spray: "防除", weed: "除草", harvest: "収穫" };
    const on = action.on === "block" ? "区画" : action.on.map(short).join("・");
    const link = action.link ? `、計画の実績にする${action.finishes ? "、この日で終わり" : ""}` : "";
    return { label: `${action.date} の${names[action.kind] ?? action.kind}の実績を入れる（${on}${link}）`, expectStatus: true, nth, note: later, seen: [...notes, later].filter(Boolean) };
  }
  await page.click(`#logList li[data-log="${action.log}"]`);
  await page.waitFor(`Boolean(document.querySelector('${LOG} [data-act="delete"]'))`, "実績の窓");
  if (action.type === "log-delete") {
    await page.click(`${LOG} [data-act="delete"]`);
    await page.click('dialog.notice [data-action="delete"]');
    await closedAfter(page, "削除して閉じる");
    return { label: `実績 ${short(action.log)} を消す`, expectStatus: true };
  }
  if (action.date) {
    await typeValue(page, `${LOG} [data-f="date"]`, action.date);
  }
  if (action.on) {
    await pickPlantings(page, action.on);
  }
  if (await page.run(`document.querySelector('${LOG} [data-act="type"].is-on')?.dataset.code === "spray"`)) {
    nth = await sprayNth(page);
  }
  const notes = await startNotesOf(page);
  const later = await saveRecord(page);
  const what = [action.date && `日を ${action.date}`, action.on && `対象を ${action.on.map(short).join("・")}`].filter(Boolean).join("、");
  return { label: `実績 ${short(action.log)} の${what}にする`, expectStatus: true, nth, note: later, seen: [...notes, later].filter(Boolean) };
}

// 作付の詳細を「計画と実績」の表示で開き、「農薬の使用回数」の表の本剤 name の回数（表がなければ 0）と、
// 計画の作業 workId の行の、つながった実績の件数（links）と、「作業中」の印があるか（going）を読む
export async function readDetail(page, plantingId, name, workId) {
  await page.run(`location.hash = "#detail/planting/${plantingId}"`);
  await page.waitFor(`location.hash === "#detail/planting/${plantingId}" && !document.getElementById("plantingView").hidden && /農薬の使用回数/.test(document.getElementById("plantingView").textContent)`, "作付の詳細");
  if (!(await page.run(`document.querySelector('#plantingView [data-gantt-mode="both"]').classList.contains("is-on")`))) {
    await page.click('#plantingView [data-gantt-mode="both"]');
    await page.waitFor(`document.querySelector('#plantingView [data-gantt-mode="both"]').classList.contains("is-on")`, "計画と実績の表示");
  }
  return page.run(`(() => {
    const row = [...document.querySelectorAll("#plantingView .usage-table tr.usage-product")].find((tr) => tr.cells[0].textContent.includes(${JSON.stringify(name)}));
    const plan = document.querySelector('#plantingView td[data-plan="${workId}"]')?.closest("tr");
    const actual = plan?.cells[2];
    return {
      usage: row ? Number(row.cells[1].textContent) : 0,
      links: actual ? actual.querySelectorAll("a[data-log]").length : -1,
      going: Boolean(actual?.querySelector(".log-going")),
    };
  })()`);
}
