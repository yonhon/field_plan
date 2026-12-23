// detour-test（UI の試しの道具）に渡す、field_plan のアプリの部品（detour-test の src/app.mjs の決まり）。app/ を、ここで小さなサーバーで配り、
// ローカルの保存（?local=1&strict=1。データはブラウザーの localStorage の field_plan_local）で開く。DB にはつながない。
// strict は、保存の遅れと、DB の外部キー（親の行より先に子の行を書けない）をまねる。
// 環境変数 DETOUR_FIELD_PLAN_DB=local-supabase のときは、field_plan の手元の Supabase につなぎ、試しのユーザーでログインして
// 開く（store.mjs。返事の時期の確かめは、Supabase の API への問い合わせを止める。apiOrigins）。
// 始めのデータは、作り物（seed.mjs。圃場 1、畝 2 本、作付 2、農薬 1 剤）。
// 画面の外への通信は、どれも止める（本番の Supabase、天気、フォントなど）。手元の Supabase のときは、その API だけ通す。
// 流し方は docs/development.md の「detour-test で流す」
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { watchPage } from "detour-test";
import { FAULTS, faultedSource, faultsReady } from "./faults.mjs";
import { GOALS } from "./goals.mjs";
import { seed } from "./seed.mjs";
import { DB, FIELD_PLAN, LOCAL_KEY, db, localSupabase, read } from "./store.mjs";

const APP = join(FIELD_PLAN, "app");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

// app/ を配る。Service Worker（sw.js）は返さない（入ると、回ごとに前の回の中身を配ることがある）。
// 同時に開く回（detour-test の --jobs）が、立ち上がる前のサーバーを読まないように、立ち上がるのを待つ約束を使い回す
let serving = null;
function origin() {
  serving ??= new Promise((resolve, reject) => {
    const server = createServer((request, response) => {
      const path = normalize(decodeURIComponent(new URL(request.url, "http://localhost").pathname)).replace(/^[\\/]+/, "") || "index.html";
      try {
        if (path === "sw.js" || path.startsWith("..")) {
          throw new Error("配らない");
        }
        const body = DB && path === "config.js" ? localConfig() : readFileSync(join(APP, path));
        response.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "cache-control": "no-store" });
        response.end(body);
      } catch {
        response.writeHead(404);
        response.end();
      }
    });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`));
    // 回し終えたら、node が終われるように
    server.unref();
  });
  return serving;
}

// 手元の Supabase のときに配る config.js。手元の Supabase を指し、Google フォトのボタンは出さない（field_plan の通しテストと同じ）
function localConfig() {
  const { url, anonKey } = localSupabase();
  return readFileSync(join(APP, "config.js"), "utf8")
    .replace(/supabaseUrl: "[^"]*"/, `supabaseUrl: ${JSON.stringify(url)}`)
    .replace(/supabaseAnonKey: "[^"]*"/, `supabaseAnonKey: ${JSON.stringify(anonKey)}`)
    .replace(/googleClientId: "[^"]*"/, 'googleClientId: ""');
}

export const apiOrigins = () => (DB ? [localSupabase().url] : []);

// 上の帯（タブ）が出るまで待つ。起動の途中で styles.css を読み直すので、読み終わるのも待つ
export async function ready(page, { timeout = 30000, soft = false } = {}) {
  try {
    await page.locator("#viewTabs:not([hidden])").waitFor({ timeout });
    await page.waitForFunction(() => Boolean(document.querySelector('link[href^="./styles.css"]')?.sheet), null, { timeout });
  } catch (error) {
    if (!soft) {
      throw error;
    }
  }
}

// データの写し。保存した中身のうち、表（行の並び）だけ
// 足すだけの履歴の表（操作の記録 audit と、変更の履歴 changes）は写しに入れない。元に戻すも 1 つの操作として履歴に足すので、
// 入れると、元に戻すの確かめがいつも「前と違う」になる（2026-12-13、explore で undo-wrong・redo-wrong が 10 件）
const HISTORY = new Set(["audit", "changes"]);

export async function snapshot(page) {
  try {
    const data = await read(page);
    return data ? Object.fromEntries(Object.entries(data).filter(([key, rows]) => Array.isArray(rows) && !HISTORY.has(key))) : null;
  } catch {
    return null;
  }
}

// 保存したデータの全体（localStorage の文字のまま）。手元の Supabase の版は持たない（DB の表を戻す手順がない）
export async function dump(page) {
  return page.evaluate((key) => localStorage.getItem(key), LOCAL_KEY);
}

// 新しい文脈で、作り物のデータ（data があれば、dump が返したデータ）を入れてから開く。init は、ページを開くたびにアプリの前に
// 流すスクリプト。fault を渡すと、その壊れを仕込んだファイルを配る（faults.mjs）
export async function fresh(browser, { init, data, fault } = {}) {
  const base = await origin();
  const allowed = [base, ...apiOrigins()];
  if (DB) {
    // 試しのユーザーを作り（何度呼んでもよい）、field と diary の表を入れ替える
    db.prepare();
    db.seed(seed());
  }
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: "ja-JP", timezoneId: "Asia/Tokyo", serviceWorkers: "block" });
  // 手元の Supabase は Edge Function（天気の field-weather など）を動かしていないので、天気やフォントと同じく外への通信として
  // 止める（止めないと 503 を返し、壊れの指摘になる。2026-12-13、explore で 55 件）
  const local = (url) => allowed.includes(url.origin) && !url.pathname.startsWith("/functions/");
  await context.route("**/*", (route) => (local(new URL(route.request().url())) ? route.fallback() : route.abort()));
  if (fault) {
    const faulted = faultedSource(fault);
    if (!faulted) {
      throw new Error(`壊れ ${fault} を仕込めません（faults.mjs の find が field_plan の app/ にない）`);
    }
    // あとに足した経路が先に効く
    await context.route(`${base}/${faulted.file}`, (route) =>
      route.fulfill({ status: 200, contentType: TYPES[".js"], headers: { "cache-control": "no-store" }, body: faulted.text }),
    );
  }
  if (init) {
    await context.addInitScript(init);
  }
  const page = await context.newPage();
  const watcher = watchPage(page);
  // 同じ出どころのアプリではない画面で、データを入れてから開く
  await page.goto(`${base}/config.js`, { waitUntil: "load" });
  if (DB) {
    await page.evaluate(() => localStorage.clear());
    await page.goto(`${base}/index.html`, { waitUntil: "load" });
    await page.locator("#loginView:not([hidden])").waitFor();
    await page.locator("#loginEmail").fill(db.USER.email);
    await page.locator("#loginPassword").fill(db.USER.password);
    await page.locator("#loginForm").evaluate((form) => form.requestSubmit());
  } else {
    await page.evaluate(([key, value]) => {
      localStorage.clear();
      localStorage.setItem(key, value);
    }, [LOCAL_KEY, data ?? JSON.stringify(seed())]);
    await page.goto(`${base}/index.html?local=1&strict=1`, { waitUntil: "load" });
  }
  await ready(page);
  return { context, page, watcher };
}

// アプリの版。最後のコミットに、app/ のコミットしていない変更（差分と、まだ git にないファイル）のハッシュを足す。detour-test は
// 回ごとにこれを読み直し、流している間に app/ を直すと知らせる（detour-test の README.ja.md の「アプリの部品」）
export function version() {
  const git = (...args) => execFileSync("git", ["-C", FIELD_PLAN, ...args], { encoding: "utf8" });
  const rev = git("log", "-1", "--format=%h %cs").trim();
  const hash = createHash("sha256").update(git("diff", "HEAD", "--", "app"));
  const untracked = git("ls-files", "--others", "--exclude-standard", "-z", "--", "app").split("\0").filter(Boolean);
  for (const file of untracked) {
    hash.update(file).update(readFileSync(join(FIELD_PLAN, file)));
  }
  const dirty = git("status", "--porcelain", "--", "app") ? ` +${hash.digest("hex").slice(0, 8)}` : "";
  return `${rev}${dirty}${DB ? "（手元の Supabase）" : ""}`;
}

export default {
  name: "field_plan",
  description: "A farm planning app in Japanese: fields, blocks, beds, crop schedules and work records. You only know what the screen shows.",
  goals: GOALS,
  fresh,
  ready,
  snapshot,
  undo: { undo: "Control+z", redo: "Control+y" },
  version,
  // fresh が開くたびに作り物のデータを入れ直す（ブラウザーの保存は localStorage に、手元の Supabase は db.seed で表を入れ替える）
  resets: true,
  // アプリが拾って画面で知らせる、書く操作の失敗（保存・入力・削除・消す・戻す・動かす・直す、など。app/ の notify、setStatus、
  // 窓の中の showError の文）。読み込みの失敗（予報を読めませんでした、など）は入れない。試しでは外への通信を止めているので、
  // アプリの外の都合で出る。知らせの文頭（行の役割の名前のあと、20 字以内に句点やかぎ括弧をはさまずに）にあるときだけ。
  // 「変更の履歴」の更新の一覧は、直した不具合の文を「保存に失敗しました: …」のように引くので、文の途中を拾うと誤る（2026-12-16）
  failureText: /^[a-z]+: "?[^。「」"]{0,20}?(?:(?:保存|入力|削除|取りやめに)できませんでした|保存に失敗しました|(?:消|戻|動か|直|並べ直)せませんでした)/,
  faults: FAULTS,
  faultsReady,
  ...(DB ? { apiOrigins } : { dump }),
};
