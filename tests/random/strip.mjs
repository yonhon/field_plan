// 日程の画面の畝の図で、操作を乱数で選んで続け、操作のたびに性質を確かめる（操作をでたらめに並べるテスト。試し）。
// 普段の通しテストには入れない。実行: node tests/random/strip.mjs [--seed 数] [--steps 数]
// 本物の DB で流すときは、通しテストと同じく FIELD_PLAN_E2E_DB=local-supabase を付ける（手元の Supabase を立てておく）。
// 落ちたら、種と操作の並びを出す。同じ種で流すと、同じ操作を同じ順に選ぶ
import { DB_MODE, ID, findChrome, idName, openBrowser } from "../e2e/browser.mjs";
import { CONFIRM, seed } from "../e2e/strip-tools.mjs";

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(" ")
    .split("--")
    .filter(Boolean)
    .map((part) => part.trim().split(/\s+/))
);
const SEED = Number(args.seed ?? Date.now() % 1000000);
const STEPS = Number(args.steps ?? 30);
const VERBOSE = "verbose" in args;

// 種から決まる乱数（mulberry32）。0 以上 1 未満
function random(seedValue) {
  let a = seedValue >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const next = random(SEED);
const pick = (list) => list[Math.floor(next() * list.length)];
// 重みを付けて選ぶ。choices は [値, 重み] の並び
const pickWeighted = (choices) => {
  let roll = next() * choices.reduce((sum, [, weight]) => sum + weight, 0);
  return choices.find(([, weight]) => (roll -= weight) < 0)[0];
};
// テストの ID は名前（bed1）、画面が作った行は uuid の頭 4 文字（新3f2a）で出す
const short = (id) => (idName(id) === id ? `新${id.slice(0, 4)}` : idName(id));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = [];

class Finding extends Error {}
const fail = (message) => {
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
async function snapshot(page) {
  const data = await page.saved();
  return JSON.stringify(Object.fromEntries(COMPARED.map((table) => [table, canonical([...(data[table] || [])].sort((a, b) => (a.id < b.id ? -1 : 1)))])));
}
// 二つの写しの違いを、表と行の ID で短く言う
function difference(expected, actual) {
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
const screen = (page) =>
  page.run(`(() => {
    const dialog = document.querySelector("dialog.notice[open]");
    return {
      status: document.getElementById("saveStatus").textContent,
      dialog: dialog ? { text: dialog.textContent.replace(/\\s+/g, " ").slice(0, 160), confirm: Boolean(dialog.querySelector('[data-action="delete"]')) } : null,
      beds: [...document.querySelectorAll("#strip .strip-bed")].map((box) => box.dataset.bed),
      widths: [...document.querySelectorAll("[data-dim^='width:']")].map((dim) => dim.dataset.dim),
      undo: !document.getElementById("undoBtn").disabled,
      redo: !document.getElementById("redoBtn").disabled,
      date: document.querySelector("#blockHead .view-date-input")?.value || "",
    };
  })()`);

// 「元に戻すものがありませんでした」も失敗とみなす（ボタンが押せたのに、戻すものがない。2026-12-09 の空振り）
const FAILED = /できません|せませんでした|失敗|読み直し|ものがありませんでした/;
// 区画に入りきらない畝を足したときの知らせ（app.js の addBedsToBlock）。閉じて続ける。「入りません」なら何も保存しない
const ROOM = /入ったのは|入りません|はみ出しています/;
// 操作のあとの保存が終わるまで、アプリの時間を進める。消すことを確かめる窓が出たら、消す（元に戻すで出る）。
// 操作の前に保存の状態の文字を空にしておき、アプリが新しい文字を出して「…」で終わらなくなるまで待つ
// （空のままでは、保存がまだ始まっていない。確かめる窓の答えを待つあいだは、保存が始まらない）
async function settle(page, expectStatus = true) {
  for (let i = 0; i < 60; i += 1) {
    await page.advance(700);
    const now = await screen(page);
    if (now.dialog && ROOM.test(now.dialog.text)) {
      log.push(`    （知らせ: ${now.dialog.text.replace(/OK文をコピー$/, "")} → 閉じる）`);
      expectStatus &&= !now.dialog.text.includes("入りません");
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
      return now;
    }
    await sleep(50);
  }
  fail(`保存が終わらない: ${(await screen(page)).status}`);
}

// 性質 1: 画面に出ている畝 ＝ DB の、表示日にある畝。
// 並びは比べない（幅を広げて畝が重なると、画面は重なった畝を同じ列にまとめ、列の中は前後の順に並べる。app/strip-view.js の measure）
async function checkBeds(page, now) {
  const data = await page.saved();
  const shown = (data.beds || [])
    .filter((bed) => bed.plan_id === ID.p1 && !bed.removed_on && (!bed.start_date || bed.start_date <= now.date))
    .map((bed) => bed.id)
    .sort();
  if (JSON.stringify(shown) !== JSON.stringify([...now.beds].sort())) {
    fail(`画面の畝と DB の畝が違う\n  画面: ${now.beds.map(short).join(", ")}\n  DB:   ${shown.map(short).join(", ")}`);
  }
}

async function openSchedule(page) {
  if (!(await page.run(`document.querySelector('.tab-btn[data-view="schedule"]').classList.contains("is-active")`))) {
    await page.click('.tab-btn[data-view="schedule"]');
  }
  await page.waitFor(`Boolean(document.getElementById("strip"))`, "畝の図");
}

async function main() {
  if (!findChrome()) {
    console.error("Chrome が見つかりません");
    process.exit(2);
  }
  console.log(`種 ${SEED}、${STEPS} 回、${DB_MODE ? "本物の DB（手元の Supabase）" : "ローカルの保存（strict）"}`);
  const page = await openBrowser({ uuidIds: true });
  const started = Date.now();
  // 元に戻すの見本。操作ごとに、前と後の DB の写し
  const undoStack = [];
  const redoStack = [];
  try {
    await page.loadApp(seed(3));
    await openSchedule(page);
    let now = await settle(page, false);
    await checkBeds(page, now);

    for (let step = 1; step <= STEPS; step += 1) {
      // 読み直すと元に戻すの履歴が消えるので、少なめにする
      const choices = [["add", 3], ["reload", 1]];
      if (now.beds.length) {
        choices.push(["delete", 2], ["widen", 3]);
      }
      if (now.undo) {
        choices.push(["undo", 3]);
      }
      if (now.redo) {
        choices.push(["redo", 2]);
      }
      const action = pickWeighted(choices);
      const before = await snapshot(page);
      let label = action;
      let expectStatus = true;
      await page.run(`document.getElementById("saveStatus").textContent = ""`);
      if (action === "add") {
        const crop = pick(["", ID.c1]);
        const count = pick([1, 1, 2]);
        label = `畝を ${count} 本足す（${crop ? "品目あり" : "品目なし"}）`;
        await page.setValue("#stripCrop", crop);
        await page.setValue("#stripCount", String(count));
        await page.click("#stripAddBtn");
      } else if (action === "delete") {
        const bed = pick(now.beds);
        label = `畝 ${short(bed)} を消す`;
        // 畝の図は横に長くなると、端の畝が左の区画の作業の欄の下や、画面の外に入る。人がするのと同じく、横にも真ん中へ送ってから押す
        await page.run(`document.querySelector('.strip-bed[data-bed="${bed}"]').scrollIntoView({ block: "center", inline: "center" })`);
        await page.click(`.strip-bed[data-bed="${bed}"]`);
        await page.waitFor(`document.querySelector('.strip-bed[data-bed="${bed}"]')?.classList.contains("is-selected")`, "畝を選ぶ");
        await page.click("#stripDeleteBtn");
        await page.click(CONFIRM);
        await page.waitFor(`!document.querySelector("dialog.notice[open]")`, "窓が閉じる");
      } else if (action === "widen") {
        const key = pick(now.widths);
        const cm = pick([60, 80, 100, 120, 150]);
        label = `幅 ${key} を ${cm}cm にする`;
        // 今と同じ幅なら、アプリは何もしない（保存の知らせも出ない）
        expectStatus = (await page.run(`document.querySelector('[data-dim="${key}"]').textContent`)) !== `${cm}cm`;
        await page.run(`document.querySelector('[data-dim="${key}"]').scrollIntoView({ block: "center", inline: "center" })`);
        await page.run(`window.prompt = () => "${cm}"`);
        await page.click(`[data-dim="${key}"]`);
      } else if (action === "undo") {
        label = "元に戻す";
        await page.click("#undoBtn");
      } else if (action === "redo") {
        label = "やり直す";
        await page.click("#redoBtn");
      } else if (action === "reload") {
        label = "読み直す";
        expectStatus = false;
        await page.run("location.reload()");
        await page.waitFor(`document.getElementById("viewTabs")?.hidden === false`, "アプリの起動");
        await openSchedule(page);
      }
      log.push(`${step}. ${label}`);
      now = await settle(page, expectStatus);
      await openSchedule(page);
      now = await screen(page);
      const after = await snapshot(page);
      if (VERBOSE) {
        const beds = (shot) => JSON.parse(shot).beds.map((bed) => short(bed.id)).join(",");
        log.push(`   DB の畝 ${beds(before)} → ${beds(after)}、知らせ「${now.status}」`);
      }

      // 性質 2: 元に戻すと前の写しに、やり直すと後の写しに戻る
      if (action === "undo") {
        const entry = undoStack.pop();
        if (entry && after !== entry.before) {
          fail(`元に戻しても、操作の前と違う（${entry.label}）\n${difference(entry.before, after)}`);
        }
        if (entry) {
          redoStack.push(entry);
        }
      } else if (action === "redo") {
        const entry = redoStack.pop();
        if (entry && after !== entry.after) {
          fail(`やり直しても、操作の後と違う（${entry.label}）\n${difference(entry.after, after)}`);
        }
        if (entry) {
          undoStack.push(entry);
        }
      } else if (action === "reload") {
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
      } else if (before !== after) {
        undoStack.push({ label, before, after });
        redoStack.length = 0;
      }
      await checkBeds(page, now);
      // 性質 3: 例外が出ていない
      if (page.errors.length) {
        fail(`例外: ${page.errors.join(" / ")}`);
      }
    }
    console.log(log.join("\n"));
    console.log(`通りました（${((Date.now() - started) / 1000).toFixed(1)} 秒）`);
  } catch (error) {
    console.log(log.join("\n"));
    console.log(`\n${error instanceof Finding ? "見つかった" : "テストの道具で失敗"}: ${error.message}`);
    console.log(`同じ並びで流す: node tests/random/strip.mjs --seed ${SEED} --steps ${STEPS}`);
    process.exitCode = 1;
  } finally {
    await page.close();
  }
}

await main();
