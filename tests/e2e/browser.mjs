// 通しテストの土台。app/ を配り、Chrome を画面なしで動かして、Chrome DevTools Protocol で操作する。
// ふだんはローカルの保存（?local=1&strict=1）で動かす。環境変数 FIELD_PLAN_E2E_DB=local-supabase のときは、
// 手元の Supabase（本物の DB）につなぎ、試しのユーザーでログインして動かす（tests/e2e/db.mjs）。
// 依存を増やさないため、Node の標準の部品だけで書く
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { DB_MODE, USER, localSupabase, prepare, saved as savedInDb, seed } from "./db.mjs";

export { DB_MODE };
// 本物の DB では流せないテストに付ける（ローカルの保存の試験の設定で、保存を遅らせたり失敗させたりするテストなど）。
// test(name, { skip: LOCAL_ONLY }, ...) のように使う
export const LOCAL_ONLY = DB_MODE ? "ローカルの保存でだけ流すテスト" : false;

// テストのデータの ID。本物の DB の ID の列は uuid なので、"w2" のような短い名前から決まる uuid にする
// （"w2" → 00000000-0000-4000-8000-000000007732）。ローカルの保存でも同じ値で動く。
// ID.w2、ID["l1-t"] のように書く。名前は 15 バイトまで。名前に戻すときは idName
export function uid(name) {
  const hex = Buffer.from(name, "utf8").toString("hex");
  if (hex.length > 30) {
    throw new Error(`テストの ID の名前は 15 バイトまで: ${name}`);
  }
  const h = hex.padStart(30, "0");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(12, 15)}-8${h.slice(15, 18)}-${h.slice(18)}`;
}
export const ID = new Proxy({}, { get: (_, name) => uid(String(name)) });
// uid で作った ID を名前に戻す。ほかの ID（画面が作った行）は、そのまま返す
export function idName(id) {
  const match = /^([0-9a-f]{8})-([0-9a-f]{4})-4([0-9a-f]{3})-8([0-9a-f]{3})-([0-9a-f]{12})$/.exec(id || "");
  if (!match) {
    return id;
  }
  const bytes = Buffer.from(match.slice(1).join("").replace(/^(00)+/, ""), "hex");
  const name = bytes.toString("utf8");
  // 画面が作った uuid は、文字にならないか、文字にしても元に戻らない
  return bytes.length && Buffer.from(name, "utf8").equals(bytes) && uid(name) === id ? name : id;
}

const APP = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "app");
const LOCAL_KEY = "field_plan_local";
const WAIT_MS = 5000;
const SEND_MS = 20000;
const POLL_MS = 25;
const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function findChrome() {
  return [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].find((path) => path && existsSync(path));
}

// 本物の DB のときに配る config.js。手元の Supabase を指し、Google フォトのボタンは出さない（app/config.js は変えない）
function localConfig() {
  const { url, anonKey } = localSupabase();
  return readFileSync(join(APP, "config.js"), "utf8")
    .replace(/supabaseUrl: "[^"]*"/, `supabaseUrl: ${JSON.stringify(url)}`)
    .replace(/supabaseAnonKey: "[^"]*"/, `supabaseAnonKey: ${JSON.stringify(anonKey)}`)
    .replace(/googleClientId: "[^"]*"/, 'googleClientId: ""');
}

// 本物の DB のときに配る clock.js。アプリは ?local=1 のときだけ時間を進める仕組み（window.fieldClock）を出すので、
// テストのサーバーが配るものだけ、いつも出すようにする（page.advance が使えるように。app/clock.js は変えない）
function testClock() {
  const source = readFileSync(join(APP, "clock.js"), "utf8");
  const condition = 'new URLSearchParams(location.search).get("local") === "1"';
  if (!source.includes(condition)) {
    throw new Error("app/clock.js の window.fieldClock を出す条件が変わりました。tests/e2e/browser.mjs の testClock を直してください");
  }
  return source.replace(condition, "true");
}

function serveApp() {
  const config = DB_MODE ? localConfig() : null;
  const clock = DB_MODE ? testClock() : null;
  const server = createServer((request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, "http://localhost").pathname)).replace(/^[\\/]+/, "") || "index.html";
    try {
      // 本物の DB のときは、Service Worker を入れない（テストのたびに配る中身を読み直すよう）。sw.js を返さなければ、登録が失敗する。
      // ブラウザーの Network.setBlockedURLs では止まらない（Service Worker の登録の読み込みは、画面のタブの外で行われる）
      if (DB_MODE && path === "sw.js") {
        throw new Error("本物の DB のときは Service Worker を入れない");
      }
      const body = config && path === "config.js" ? config : clock && path === "clock.js" ? clock : readFileSync(join(APP, path));
      response.writeHead(200, { "content-type": TYPES[extname(path)] || "application/octet-stream", "cache-control": "no-store" });
      response.end(body);
    } catch {
      response.writeHead(404);
      response.end();
    }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

// Chrome が書くファイルから、DevTools の口を読む
async function devtoolsPort(profile) {
  const file = join(profile, "DevToolsActivePort");
  for (let i = 0; i < WAIT_MS / POLL_MS; i += 1) {
    if (existsSync(file)) {
      // Chrome が書いている途中は、Windows では開けない（EBUSY）。少し待って読み直す
      let port = "";
      try {
        port = readFileSync(file, "utf8").split("\n")[0].trim();
      } catch (error) {
        if (error.code !== "EBUSY" && error.code !== "EPERM") {
          throw error;
        }
      }
      if (port) {
        return port;
      }
    }
    await sleep(POLL_MS);
  }
  throw new Error("Chrome が起動しませんでした");
}

function connect(url) {
  const socket = new WebSocket(url);
  const waiting = new Map();
  const errors = [];
  let nextId = 1;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (waiting.has(message.id)) {
      waiting.get(message.id)(message);
      waiting.delete(message.id);
    } else if (message.method === "Page.javascriptDialogOpening") {
      // 保存中に閉じるときの確認。次のテストへ進めるよう、閉じる
      send("Page.handleJavaScriptDialog", { accept: true });
    } else if (message.method === "Runtime.exceptionThrown") {
      const { exception, text } = message.params.exceptionDetails;
      errors.push(exception?.description?.split("\n")[0] || text);
    }
  };
  // 返事を待つのは SEND_MS まで。返事が来ないと、テストがいつまでも止まったままになる
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error(`${method}: ${SEND_MS / 1000} 秒待っても、Chrome から返事がありませんでした`));
      }, SEND_MS);
      waiting.set(id, (message) => {
        clearTimeout(timer);
        message.error ? reject(new Error(`${method}: ${message.error.message}`)) : resolve(message.result);
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Chrome につながりませんでした")), WAIT_MS);
    socket.onopen = () => {
      clearTimeout(timer);
      resolve({ send, errors, close: () => socket.close() });
    };
    socket.onerror = () => {
      clearTimeout(timer);
      reject(new Error("Chrome につながりませんでした"));
    };
  });
}

// 開いた Chrome の、操作する画面（page）の一覧を取る。起動の直後は、画面がまだ一覧にないことがある
async function pageTarget(port) {
  for (let i = 0; i < WAIT_MS / POLL_MS; i += 1) {
    const targets = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(WAIT_MS) }).then((response) => response.json());
    const found = targets.find((target) => target.type === "page");
    if (found) {
      return found;
    }
    await sleep(POLL_MS);
  }
  throw new Error("Chrome の画面が見つかりませんでした");
}

// テストのデータの ID の列（id と …_id）にある、uuid でない値を uid で uuid にする（入れ子の実績の対象なども）。
// ID.w2 と書いても、"w2" や `pl${n}` と書いても、同じ uuid になる
const ID_KEY = /^(id|.+_id)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function withUuids(value, key = "") {
  if (Array.isArray(value)) {
    return value.map((item) => withUuids(item, key));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, withUuids(item, name)]));
  }
  return typeof value === "string" && ID_KEY.test(key) && !UUID.test(value) ? uid(value) : value;
}

// Chrome を開き、テストで使う操作を返す。終わったら close を呼ぶ。
// uuidIds を true にすると、loadApp がテストのデータの ID を uuid にする（withUuids）。本物の DB でも流すファイルで使う。
// 起動に失敗したら（Windows で、まれに起動の途中で止まる）、1 回だけ開き直す
export async function openBrowser(options = {}) {
  try {
    return await launch(options);
  } catch (error) {
    console.error(`Chrome の起動に失敗したので、開き直します: ${error.message}`);
    return launch(options);
  }
}

async function launch({ uuidIds = false } = {}) {
  if (DB_MODE) {
    prepare();
  }
  const server = await serveApp();
  const profile = mkdtempSync(join(tmpdir(), "field-plan-e2e-"));
  // --disable-ipc-flooding-protection: Chrome は、履歴の操作（pushState など）を 10 秒に 200 回ほど呼ぶと、それより先を黙って止める。
  // 操作を乱数で選ぶテスト（2026-12 に detour-test に置き換えた）は 1 手ごとに作付の詳細やタブを何度も開くので、この上限に達し、入力の窓の履歴がずれて、画面の切り替えが
  // 1 回読み飛ばされた（2026-12-10）。人の操作では達しないので、テストでは外す
  const chrome = spawn(
    findChrome(),
    ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--window-size=1500,1100", "--disable-ipc-flooding-protection", "about:blank"],
    { stdio: "ignore" }
  );
  // つなぐ前に失敗したら、Chrome とサーバーを止める。残ると、テストのプロセスが終わらない
  let page;
  try {
    const port = await devtoolsPort(profile);
    page = await connect((await pageTarget(port)).webSocketDebuggerUrl);
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    // 外のサーバーが遅いと、フォントの読み込みが待たされて起動が遅れる。テストには要らないので読まない。
    // supabase-js（app/vendor/）も、?local=1 では使わないので読まない（読むと、画面を開くたびに 0.1 秒ほど延びる）。
    // 本物の DB のときは supabase-js を読む。Service Worker は、テストのサーバーが sw.js を返さないことで入れない（serveApp）
    await page.send("Network.enable");
    const fonts = ["*fonts.googleapis.com*", "*fonts.gstatic.com*"];
    await page.send("Network.setBlockedURLs", { urls: DB_MODE ? fonts : ["*/vendor/*", ...fonts] });
  } catch (error) {
    page?.close();
    chrome.kill();
    server.close();
    throw error;
  }

  const run = async (expression) => {
    const { result, exceptionDetails } = await page.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    }
    return result.value;
  };

  const waitFor = async (expression, label = expression) => {
    for (let i = 0; i < WAIT_MS / POLL_MS; i += 1) {
      if (await run(expression)) {
        return;
      }
      await sleep(POLL_MS);
    }
    const screen = await run(`JSON.stringify({
      url: location.pathname + location.search + location.hash,
      tab: document.querySelector(".tab-btn.is-active")?.dataset.view,
      status: document.getElementById("saveStatus")?.textContent,
      dialog: document.querySelector("dialog[open]")?.textContent.slice(0, 100),
      strip: document.getElementById("strip")?.innerHTML.length,
    })`);
    throw new Error(`待っても変わりませんでした: ${label}\n${screen}\n例外: ${page.errors.join(" / ") || "なし"}`);
  };

  // 本物のマウスの操作で押す（確認の窓は、スクリプトの click を受け付けない）
  const click = async (selector) => {
    const target = JSON.stringify(selector);
    await waitFor(`Boolean(document.querySelector(${target}))`, selector);
    await run(`document.querySelector(${target}).scrollIntoView({ block: "center" })`);
    // 測ってから押すまでに配置が変わると、別の要素を押してしまう。次の描画でも同じ位置で、その要素が押せることを確かめる。
    // 送ったあとに配置が直って、画面の外へ押し出されることがある（履歴の画面は、画面の外の日の高さを見積もりで置き、
    // 画面に入ると本当の高さに直す）。押せないあいだは、人がするのと同じく、そのたびに画面の真ん中へ送り直す
    await waitFor(
      `new Promise((resolve) => {
        const element = document.querySelector(${target});
        const box = element?.getBoundingClientRect();
        requestAnimationFrame(() => {
          const now = element?.getBoundingClientRect();
          const same = box && now && box.x === now.x && box.y === now.y && now.width > 0;
          const clickable = Boolean(same && element.contains(document.elementFromPoint(now.x + now.width / 2, now.y + now.height / 2)));
          if (!clickable) {
            element?.scrollIntoView({ block: "center" });
          }
          resolve(clickable);
        });
      })`,
      `${selector} を押せる`
    );
    const point = await run(`(() => {
      const box = document.querySelector(${target}).getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await page.send("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
    }
  };

  // 要素を、右へ dx ピクセル、本物のマウスの操作でドラッグする。held を渡すと、離す前（押したまま止まっているあいだ）に呼ぶ
  const drag = async (selector, dx, held = null) => {
    const target = JSON.stringify(selector);
    await waitFor(`Boolean(document.querySelector(${target}))`, selector);
    const point = await run(`(() => {
      const element = document.querySelector(${target});
      element.scrollIntoView({ block: "center" });
      const box = element.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`);
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", buttons: 1, clickCount: 1 });
    for (let step = 1; step <= 5; step += 1) {
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x + (dx * step) / 5, y: point.y, button: "left", buttons: 1 });
    }
    await held?.();
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x + dx, y: point.y, button: "left", clickCount: 1 });
  };

  // 圃場図の上の点（圃場の座標。m。x は東、y は北）を、本物のマウスの操作でクリックする
  const clickMap = async (world) => {
    const point = await run(`(() => {
      const map = document.getElementById("map");
      // 図が画面の外にあれば、図まで送る（人が押すときと同じ）
      map.closest(".map-frame").scrollIntoView({ block: "nearest" });
      const p = new DOMPoint(${world[0]}, ${-world[1]}).matrixTransform(map.getScreenCTM());
      return { x: p.x, y: p.y };
    })()`);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await page.send("Input.dispatchMouseEvent", { type, ...point, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
    }
  };

  // 圃場図の上の点（圃場の座標）から、右へ dx ピクセル、本物のマウスの操作でなぞる
  const dragMap = async (world, dx) => {
    const point = await run(`(() => {
      const map = document.getElementById("map");
      // 図が画面の外にあれば、図まで送る（人が押すときと同じ）
      map.closest(".map-frame").scrollIntoView({ block: "nearest" });
      const p = new DOMPoint(${world[0]}, ${-world[1]}).matrixTransform(map.getScreenCTM());
      return { x: p.x, y: p.y };
    })()`);
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", buttons: 1, clickCount: 1 });
    for (let step = 1; step <= 5; step += 1) {
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x + (dx * step) / 5, y: point.y, button: "left", buttons: 1 });
    }
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x + dx, y: point.y, button: "left", clickCount: 1 });
  };

  // アプリの決まった時間（app/clock.js で置いた処理。自動保存の 600 ms、お知らせの 2 秒など）を ms ぶん進める。
  // そのうちに来る処理を時間を待たずに今動かし、処理が返した Promise（保存の送信など）が終わるまで待つ
  const advance = (ms) => run(`window.fieldClock.advance(${ms})`);

  // 画面の幅を変える（スマホの幅を試す）。width を省くと元の大きさに戻す
  const viewport = (width, height = 844) =>
    width
      ? page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false })
      : page.send("Emulation.clearDeviceMetricsOverride");

  // キーを押して離す（Tab など）。文字を入れるときは type を使う
  const press = async (key, code = key, keyCode = { Tab: 9, Enter: 13 }[key]) => {
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: keyCode });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode });
  };
  // カーソルのある欄に、文字を打ち込む
  const type = (text) => page.send("Input.insertText", { text });

  const setValue = (selector, value) =>
    run(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      element.value = ${JSON.stringify(value)};
      element.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);

  // data は DB の中身。stored は、ほかにブラウザーが覚えている値（{ キー: 文字列 }。開いていた圃場など）。
  // until に "fatalError" を渡すと、画面ではなく、起動を止めた知らせが出るまで待つ
  const loadApp = async (given, stored = {}, until = "app") => {
    const data = uuidIds ? withUuids(given) : given;
    const origin = `http://127.0.0.1:${server.address().port}`;
    // 前のテストの画面に残った保存が、入れるデータを上書きしないよう、先にアプリではない画面へ移る
    // 前のテストが窓を閉じた直後だと、アプリが履歴を 1 つ戻している途中で、移るのが取り消される（net::ERR_ABORTED）。
    // そのときは、戻り終わる（窓の履歴の印が消える）のを待ってから、もう一度移る（2026-12-11。log-dialog.test.mjs を単独で流すと落ちていた）
    for (let attempt = 1; ; attempt += 1) {
      const result = await page.send("Page.navigate", { url: `${origin}/config.js` });
      if (!result.errorText || attempt === 3) {
        break;
      }
      await waitFor(`history.state?.fieldPlanDialog !== true || Boolean(document.querySelector("dialog[open]"))`, "窓を閉じた履歴の戻り");
    }
    await waitFor(`location.pathname === "/config.js" && document.readyState === "complete"`, "アプリから離れる");
    if (DB_MODE) {
      // 本物の DB: DB の中身を入れ替えてから開き、試しのユーザーでログインする
      seed(data);
      await run(`localStorage.clear(); Object.entries(${JSON.stringify(stored)}).forEach(([key, value]) => localStorage.setItem(key, value))`);
      await page.send("Page.navigate", { url: `${origin}/index.html` });
      await waitFor(`document.getElementById("loginView")?.hidden === false`, "ログインの窓");
      await setValue("#loginEmail", USER.email);
      await setValue("#loginPassword", USER.password);
      await run(`document.getElementById("loginForm").requestSubmit()`);
    } else {
      const items = { ...stored, [LOCAL_KEY]: JSON.stringify(data) };
      await run(`localStorage.clear(); Object.entries(${JSON.stringify(items)}).forEach(([key, value]) => localStorage.setItem(key, value))`);
      await page.send("Page.navigate", { url: `${origin}/index.html?local=1&strict=1` });
    }
    if (until === "fatalError") {
      await waitFor(`document.getElementById("fatalError")?.hidden === false`, "起動を止めた知らせ");
      page.errors.length = 0;
      return;
    }
    await waitFor(`document.getElementById("viewTabs")?.hidden === false`, "アプリの起動");
    // 起動の途中で styles.css を読み直すので、読み終わるのを待つ（読むあいだは配置が変わる）
    await waitFor(`Boolean(document.querySelector('link[href^="./styles.css"]')?.sheet)`, "見た目の読み込み");
    page.errors.length = 0;
  };

  const close = async () => {
    await page.send("Browser.close").catch(() => {});
    page.close();
    // Chrome が終わるまで待ってから、一時のフォルダーを消す（Windows では、終わる前はファイルをつかんでいて消せない）
    const exited = chrome.exitCode !== null ? Promise.resolve() : new Promise((resolve) => chrome.once("exit", resolve));
    chrome.kill();
    await new Promise((resolve) => server.close(resolve));
    // 待つのは 5 秒まで。Chrome が先に終わったら、タイマーを止める（残ると、テストのプロセスが終わるのを 5 秒止める）
    let timer;
    await Promise.race([exited, new Promise((resolve) => (timer = setTimeout(resolve, 5000)))]);
    clearTimeout(timer);
    // Chrome の子のプロセスが、終わったあともしばらくファイルをつかんでいることがある。消せなければ残す（OS の一時フォルダーの中）
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
    } catch (error) {
      if (error.code !== "EPERM" && error.code !== "EBUSY") {
        throw error;
      }
    }
  };

  // 保存された中身。ローカルの保存ならブラウザーの保存、本物の DB なら DB から読む（同じ形）
  const saved = async () => (DB_MODE ? savedInDb() : run(`JSON.parse(localStorage.getItem(${JSON.stringify(LOCAL_KEY)}))`));

  // 保存された中身が check を満たすまで待つ。ローカルの保存でも本物の DB でも使える
  // 待つのは時間で区切る（本物の DB は 1 回読むのに 0.1 秒ほどかかり、回数で区切ると長く待つ）
  const waitSaved = async (check, label) => {
    const deadline = Date.now() + WAIT_MS;
    while (Date.now() < deadline) {
      if (check(await saved())) {
        return;
      }
      await sleep(POLL_MS);
    }
    throw new Error(`待っても保存されませんでした: ${label}\n例外: ${page.errors.join(" / ") || "なし"}`);
  };

  // 画面を開く。台帳と変更の履歴は、上のタブではなく、ロゴのメニューから開く
  const openView = async (view) => {
    if (view === "master" || view === "journal") {
      await click("#brandMenu");
      await click(`#userMenu [data-action="${view}"]`);
    } else {
      await click(`.tab-btn[data-view="${view}"]`);
    }
  };

  return {
    run,
    waitFor,
    click,
    openView,
    advance,
    clickMap,
    dragMap,
    viewport,
    drag,
    press,
    type,
    setValue,
    loadApp,
    close,
    errors: page.errors,
    // DevTools の命令をそのまま送る（ホイールやタッチなど、ほかの道具にない入力）
    send: (method, params) => page.send(method, params),
    saved,
    waitSaved,
  };
}
