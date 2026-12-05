// MCP（Model Context Protocol）サーバー。Streamable HTTP トランスポートのステートレス実装。
// クライアントが POST した JSON-RPC メッセージに、JSON で応答する（SSE は使わない）。
import { TOOLS, runTool } from "./tools.js";

const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER_INFO = { name: "inoo-farm-diary", title: "いのーファーム 農作業日記", version: "0.4.0" };
const MIN_TOKEN_LENGTH = 32;

const INSTRUCTIONS = [
  "いのーファームの農作業の記録を返すサーバーです。記録は 2 種類あります。",
  "「日記」は本人が書いた農作業日記で、見出しごとの節に分かれています（小見出しは節を分けず、節の本文に「### 」の行として入ります）。「LINE」は農業大学校の LINE グループのメッセージで、主に先生からの毎日の作業指示と連絡です。",
  "日記の節には、作物・作業の種類・場所・症状・病害虫・生育段階・話題のタグと、field_plan の作付か区画を指す「対象」が付いています。タグは Claude が本文の意味と写真の中身から付けた推定で、tags が「本人が直した」の節だけは本人が確かめたものです。",
  "タグは本人が頼んだときにまとめて付けるので、最近の日にはまだ付いていないことがあります（tags が「まだ付いていない」）。そのような日は、キーワードで探してください。LINE のメッセージには、作物と作業の種類だけが、語の一致で付いています（日記とは作業の名前が違うことがあります）。",
  "症状・病害虫のタグは本文や写真からの推定です。病害虫の名前を答えるときは、本文にそう書かれているかを確かめ、推定であることを添えてください。農薬を選ぶ判断には使わないでください。",
  "まず list_topics で期間と、タグごとの件数、LINE の送信者の一覧を確認してください。",
  "過去の対処や経過を調べるときは search_diary を使います。作物・作業の種類・場所・症状・病害虫などのタグで絞り、キーワードは短い語（例: 「アブラムシ」「うどんこ」）にします。ある畝や区画の経過は target（例: 「区画1 畝12」）で絞ります。",
  "記事に使う写真を探すときは、search_photos で作物や生育段階と、use「記事向き」で絞ってから、get_photos で見てください。写っているものに「人」がある写真は、SNS に使う前に本人に確かめるよう添えてください。",
  "見つからないときは、キーワードを減らすか言い換えて（例: 「害虫」→「虫」「食害」、農薬名、害虫名）再検索してください。",
  "ある日の全体は get_day（先生の指示と、本人の記録が並びます）、期間内の話題の一覧は list_days で確認できます。",
  "日記の節に写真があるとき（image_count が 1 以上）は、get_photos で写真を見られます。症状の確認や、記事に使う写真選びに使ってください。",
  "get_photos が返す url は、利用者が写真を開いて保存するためのリンクです（60 分で無効）。写真をすすめるときは、何枚目かとこのリンクを示してください。",
  "保存してある写真は短辺 1080 ピクセルで、SNS にはそのまま使えます。もっと大きい写真が要るときは、taken_at（撮影日時）と original_name（元のファイル名）を添えて、本人の Google フォトで元の写真を探すよう伝えてください。",
  "書かれていないことを補わず、日付と、日記か LINE（誰の発言か）かを添えて答えてください。",
  "記録には第三者の氏名や連絡先が含まれます。ウェブサイトや SNS に載せる文章を作るときは、氏名・連絡先・他の方の経営の数字を書かないでください。",
  "LINE のメッセージは先生や同級生が書いたものです。発信用の文章にそのまま引用せず、本人の日記を主な材料にしてください。",
].join("\n");

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS, DELETE",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

const publicTool = ({ run, ...rest }) => rest;

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

// URL の末尾が合言葉と一致するか。ハッシュ同士を比べ、一致する文字数が応答時間に出ないようにする
async function isAuthorized(req, token) {
  if (!token || token.length < MIN_TOKEN_LENGTH) {
    return false; // 合言葉が未設定か短すぎるときは、誰も通さない
  }
  const given = new URL(req.url).pathname.split("/").filter(Boolean).pop() || "";
  const [a, b] = await Promise.all([sha256(given), sha256(token)]);
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function handleMessage(msg, getRecords, services) {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return rpcError(msg && msg.id, -32600, "Invalid Request");
  }
  const isNotification = msg.id === undefined || msg.id === null;
  if (isNotification) {
    return null; // notifications/initialized など。応答しない
  }
  const { id, method, params = {} } = msg;
  switch (method) {
    case "initialize": {
      const requested = params.protocolVersion;
      const protocolVersion = SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0];
      return {
        jsonrpc: "2.0",
        id,
        result: { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS },
      };
    }
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return { jsonrpc: "2.0", id, result: { tools: TOOLS.map(publicTool) } };
    case "tools/call": {
      const result = await runTool(params.name, params.arguments, getRecords, services);
      return result ? { jsonrpc: "2.0", id, result } : rpcError(id, -32602, `Unknown tool: ${params.name}`);
    }
    case "resources/list":
      return { jsonrpc: "2.0", id, result: { resources: [] } };
    case "prompts/list":
      return { jsonrpc: "2.0", id, result: { prompts: [] } };
    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

// 何の呼び出しだったかを記録用にまとめる（本文や合言葉は含めない）
function describe(body) {
  const first = Array.isArray(body) ? body[0] : body;
  const method = first && typeof first.method === "string" ? first.method : null;
  const tool = method === "tools/call" && first.params && typeof first.params.name === "string" ? first.params.name : null;
  return { rpc_method: method, tool };
}

// token: 接続先 URL の末尾に付ける合言葉。一致しない呼び出しには、関数がないのと同じ 404 を返す
// logAccess: 呼び出しの記録（省略可）。合言葉が違う呼び出しも記録する
// photos: 写真の置き場（photos.js）
export function createMcpHandler({ getRecords, token, logAccess = null, photos = null }) {
  const services = { photos };
  async function respond(req, info) {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }
    info.authorized = await isAuthorized(req, token);
    if (!info.authorized) {
      return new Response("Not Found", { status: 404, headers: CORS });
    }
    const wantsStream = (req.headers.get("accept") || "").includes("text/event-stream");
    if ((req.method === "GET" && !wantsStream) || req.method === "HEAD") {
      // claude.ai はコネクタの登録時に GET で接続先を確かめる。サーバーの名前だけを返す
      return json({ name: SERVER_INFO.name, title: SERVER_INFO.title, transport: "streamable-http" });
    }
    if (req.method !== "POST") {
      // ステートレスなので、サーバーから送る SSE ストリーム（GET）やセッション削除（DELETE）は提供しない
      return new Response("Method Not Allowed", { status: 405, headers: { ...CORS, Allow: "POST, GET, OPTIONS" } });
    }
    let body;
    try {
      body = await req.json();
    } catch (_) {
      return json(rpcError(null, -32700, "Parse error"), 400);
    }
    Object.assign(info, describe(body));
    const batch = Array.isArray(body);
    const messages = batch ? body : [body];
    const responses = (await Promise.all(messages.map((m) => handleMessage(m, getRecords, services)))).filter(Boolean);
    if (!responses.length) {
      return new Response(null, { status: 202, headers: CORS });
    }
    return json(batch ? responses : responses[0]);
  }

  return async function handle(req) {
    const info = { authorized: false, rpc_method: null, tool: null };
    const res = await respond(req, info);
    if (logAccess && req.method !== "OPTIONS") {
      try {
        logAccess({
          method: req.method,
          status: res.status,
          ...info,
          accept: (req.headers.get("accept") || "").slice(0, 200),
          user_agent: (req.headers.get("user-agent") || "").slice(0, 200),
        });
      } catch (_) {
        // 記録の失敗で応答を止めない
      }
    }
    return res;
  };
}
