// MCP（Model Context Protocol）サーバーの共通部分。field-mcp と diary-mcp が使う。
// Streamable HTTP トランスポートのステートレス実装で、クライアントが POST した JSON-RPC メッセージに JSON で応答する（SSE は使わない）。
// 接続先 URL の末尾の合言葉を確かめ、呼び出しを記録する。サーバーごとに違うのは、名前、Claude への説明、道具だけ。

const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const MIN_TOKEN_LENGTH = 32;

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

async function handleMessage(msg, server) {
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
        result: { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: server.serverInfo, instructions: server.instructions },
      };
    }
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return { jsonrpc: "2.0", id, result: { tools: server.tools } };
    case "tools/call": {
      const result = await server.callTool(params.name, params.arguments);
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

// serverInfo: { name, title, version }。instructions: Claude への説明の文
// tools: tools/list で返す道具の一覧（name、description、inputSchema など。動かす関数は含めない）
// callTool(name, args): 道具を動かした結果。知らない道具なら null
// token: 接続先 URL の末尾に付ける合言葉。一致しない呼び出しには、関数がないのと同じ 404 を返す
// logAccess: 呼び出しの記録（省略可）。合言葉が違う呼び出しも記録する
export function createMcpServer({ serverInfo, instructions, tools, callTool, token, logAccess = null }) {
  const server = { serverInfo, instructions, tools, callTool };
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
      return json({ name: serverInfo.name, title: serverInfo.title, transport: "streamable-http" });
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
    const responses = (await Promise.all(messages.map((m) => handleMessage(m, server)))).filter(Boolean);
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
