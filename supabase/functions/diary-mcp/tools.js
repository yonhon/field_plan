// 扱う記録は 2 種類。source が「日記」なら本人の日記の節、「LINE」なら学校の LINE グループのメッセージ。
class ToolInputError extends Error {}

// タグの種類（docs/diary-tags.md）。日記の節は labels に持つ。Claude Code が本文の意味と写真の中身から付けた推定で、
// tag_source が manual の節だけは本人が直したもの。LINE のメッセージは、作物と作業だけ（語で付けたもの）。
// [labels のキー, 道具の引数の名前, 日本語の名前]
const KINDS = [
  ["crops", "crop", "作物"],
  ["work", "work", "作業の種類"],
  ["place", "place", "場所"],
  ["issues", "issue", "症状・病害虫"],
  ["stage", "stage", "生育段階"],
  ["topic", "topic", "話題"],
];
// 写真のタグ。use（使い道）は 1 つ、ほかは並び
const PHOTO_KINDS = [
  ["crops", "crop", "作物"],
  ["issues", "issue", "症状・病害虫"],
  ["stage", "stage", "生育段階"],
  ["subject", "subject", "写っているもの"],
];
const TAG_STATUS = { manual: "本人が直した", claude: "推定" };

// 記録のタグ。日記の節は labels から、LINE は crops と work から。対象（targets）は targetsOf
export function tagsOf(r, kind) {
  if (r.labels && Object.keys(r.labels).length) {
    return r.labels[kind] || [];
  }
  return (kind === "crops" ? r.crops : kind === "work" ? r.work : null) || [];
}

// 日記の節の対象（field_plan の作付か区画）。id で field-mcp とやりとりし、name（今の名前）と field（圃場）は人に見せるため。
// 名前は、data.js の withTargets が ID から引いた今の名前（プランから消えたものは、付けたときの名前）
export const targetsOf = (r) =>
  (r.labels?.targets || []).map((t) => ({ id: t.id, kind: t.kind, ...(t.field ? { field: t.field } : {}), name: t.name ?? t.label, block_id: t.block_id }));
const targetView = ({ block_id, ...rest }) => rest;

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const SOURCES = ["日記", "LINE"];
const DEFAULT_PHOTOS = 4;
const MAX_PHOTOS = 6;
const LINK_SECONDS = 3600;
const FISCAL_START_MONTH = 4;
// 文字だけでなく画像も返す道具が、結果をそのまま渡すための目印
const RAW_CONTENT = Symbol("rawContent");

// 写真の置き場での場所。置き場は年度（4 月〜翌年 3 月）ごとのフォルダーに分かれていて、写真は 1 種類だけ
// （短辺 1080 ピクセルの JPEG。field_plan の日記の画面が上げる）。年度は写真の名前の日付（<日付>_<番号>.jpg）で決まる
export function photoPath(date, image) {
  const name = image.split("/").pop();
  const day = /^\d{4}-\d{2}-\d{2}/.exec(name)?.[0] ?? date;
  const [year, month] = day.split("-").map(Number);
  const fiscalYear = month >= FISCAL_START_MONTH ? year : year - 1;
  return `${fiscalYear}/photos/${name}`;
}

function intArg(value, { def, min, max, name }) {
  if (value == null) {
    return def;
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ToolInputError(`${name} は ${min}〜${max} の整数で指定してください。`);
  }
  return n;
}

function dateArg(value, name) {
  if (value == null || value === "") {
    return null;
  }
  if (typeof value !== "string" || !YMD.test(value)) {
    throw new ToolInputError(`${name} は YYYY-MM-DD の形式で指定してください。`);
  }
  return value;
}

function sourceArg(value) {
  if (value == null || value === "") {
    return null;
  }
  const hit = SOURCES.find((s) => normalize(s) === normalize(value));
  if (!hit) {
    throw new ToolInputError(`source は ${SOURCES.join(" か ")} で指定してください。`);
  }
  return hit;
}

// 表記ゆれを吸収する。全角・半角をそろえ、カタカナをひらがなにし、小文字にする
export function normalize(text) {
  return String(text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

const haystack = (r) => normalize([r.day_title, ...r.path, r.body].join("\n"));

// 一覧にある名前に照合する。完全一致 → 表記ゆれの一致 → 部分一致の順
function resolveName(names, query, label) {
  if (query == null || query === "") {
    return null;
  }
  const q = normalize(query);
  const hit =
    names.find((n) => n === query) ||
    names.find((n) => normalize(n) === q) ||
    names.find((n) => normalize(n).includes(q) || q.includes(normalize(n)));
  if (!hit) {
    throw new ToolInputError(`${label}「${query}」は記録にありません。指定できるのは: ${names.join("、") || "（なし）"}`);
  }
  return hit;
}

const resolveTag = (records, kind, query, label) => resolveName([...new Set(records.flatMap((r) => tagsOf(r, kind)))], query, label);

// 対象（作付か区画）の ID で探す。区画の ID なら、その区画の中の作付を指す節も合う（アプリの日記の絞り込みと同じ）
function targetArg(args) {
  if (args.target != null && args.target !== "") {
    throw new ToolInputError(
      "対象は名前では探せません（畝の番号は振り直されることがあり、ほかの圃場にも同じ名前があります）。field-mcp の get_plan などで作付か区画の id を確かめ、target_id に渡してください。list_topics の targets にも、日記の対象の id と今の名前があります。",
    );
  }
  return args.target_id == null || args.target_id === "" ? null : String(args.target_id);
}

function inRange(records, args) {
  const from = dateArg(args.date_from, "date_from");
  const to = dateArg(args.date_to, "date_to");
  return records.filter((r) => (!from || r.date >= from) && (!to || r.date <= to));
}

// 新しい順（同じ日の中では時刻の遅い順）
const newestFirst = (a, b) => (`${a.date} ${a.time} ${a.id}` < `${b.date} ${b.time} ${b.id}` ? 1 : -1);
const oldestFirst = (a, b) => -newestFirst(a, b);

function view(r) {
  if (r.source === "LINE") {
    return {
      id: r.id,
      source: r.source,
      group: r.group_name,
      date: r.date,
      time: r.time,
      // 「明日の作業について」のように、送信日と別の日の話のときだけ付ける
      about_date: r.target_date !== r.date ? r.target_date : undefined,
      sender: r.sender,
      crops: r.crops,
      work: r.work,
      body: r.body,
    };
  }
  return {
    id: r.id,
    source: r.source,
    date: r.date,
    day_title: r.day_title || undefined,
    heading: r.path.join(" > ") || undefined,
    crops: tagsOf(r, "crops"),
    work: tagsOf(r, "work"),
    place: listOrUndefined(tagsOf(r, "place")),
    issues: listOrUndefined(tagsOf(r, "issues")),
    stage: listOrUndefined(tagsOf(r, "stage")),
    topic: listOrUndefined(tagsOf(r, "topic")),
    targets: listOrUndefined(targetsOf(r).map(targetView)),
    tags: TAG_STATUS[r.tag_source] ?? "まだ付いていない",
    body: r.body,
    image_count: r.images.length,
    // 写真の見方を結果の中でも知らせる（道具の一覧を全部は読み込まないクライアントがあるため）
    photos: r.images.length ? `get_photos に id「${r.id}」を渡すと、この節の写真を見られます` : undefined,
  };
}

const listOrUndefined = (list) => (list.length ? list : undefined);

function countTargets(records) {
  const map = new Map();
  for (const r of records) {
    for (const target of targetsOf(r)) {
      const e = map.get(target.id) || { ...targetView(target), records: 0, first_date: r.date, last_date: r.date };
      e.records += 1;
      if (r.date < e.first_date) e.first_date = r.date;
      if (r.date > e.last_date) e.last_date = r.date;
      map.set(target.id, e);
    }
  }
  return [...map.values()].sort((a, b) => b.records - a.records);
}

function countBy(records, names) {
  const map = new Map();
  for (const r of records) {
    for (const name of names(r)) {
      const e = map.get(name) || { name, records: 0, first_date: r.date, last_date: r.date };
      e.records += 1;
      if (r.date < e.first_date) e.first_date = r.date;
      if (r.date > e.last_date) e.last_date = r.date;
      map.set(name, e);
    }
  }
  return [...map.values()].sort((a, b) => b.records - a.records);
}

// 日記の写真を 1 枚 1 行にする。date は日記の日付。tags は写真のタグ（まだ付いていなければ {}）
function photoRows(records) {
  return records
    .filter((r) => r.source === "日記")
    .flatMap((r) =>
      r.images.map((image, i) => {
        const name = image.split("/").pop();
        const meta = r.photo_meta?.[name] || {};
        return { record: r, number: i + 1, name, date: r.date, tags: meta.tags || {}, meta };
      }),
    );
}

const RANGE_PROPS = {
  date_from: { type: "string", description: "この日以降（YYYY-MM-DD）。省略時は最初から" },
  date_to: { type: "string", description: "この日以前（YYYY-MM-DD）。省略時は最後まで" },
};

export const TOOLS = [
  {
    name: "list_topics",
    title: "記録の概要",
    description:
      "日記と LINE それぞれの期間と件数、タグ（作物・作業の種類・場所・症状・病害虫・生育段階・話題・対象）ごとの件数、写真のタグごとの枚数、LINE のグループと送信者を返します。検索の前に、指定できる名前を確認するのに使います。",
    inputSchema: { type: "object", properties: {} },
    run(records) {
      const line = records.filter((r) => r.source === "LINE");
      const diary = records.filter((r) => r.source === "日記");
      const photos = photoRows(records);
      const photoCount = (kind) =>
        countBy(photos, (p) => (kind === "use" ? [p.tags.use].filter(Boolean) : p.tags[kind] || [])).map(({ name, records: n }) => ({ name, photos: n }));
      return {
        sources: countBy(records, (r) => [r.source]),
        ...Object.fromEntries(KINDS.map(([kind]) => [kind, countBy(records, (r) => tagsOf(r, kind))])),
        // 対象は ID ごとに数える（同じ名前でも、圃場や時期が違えば別の作付）
        targets: countTargets(diary),
        diary_tags: countBy(diary, (r) => [TAG_STATUS[r.tag_source] ?? "まだ付いていない"]),
        photo_tags: Object.fromEntries([...PHOTO_KINDS.map(([kind]) => kind), "use"].map((kind) => [kind, photoCount(kind)])),
        line_groups: countBy(line, (r) => [r.group_name]),
        line_senders: countBy(line, (r) => [r.sender]).map(({ name, records: n }) => ({ name, records: n })),
      };
    },
  },
  {
    name: "search_diary",
    title: "記録を検索",
    description:
      "条件に合う記録（日記の節と LINE のメッセージ）を新しい順に返します。query は空白区切りのキーワードで、すべてを含む記録だけが対象です（ひらがな・カタカナ、全角・半角の違いは無視）。crop・work・place・issue・stage・topic は list_topics にある名前で、target_id は作付か区画の ID（field-mcp が返す planting_id か block_id）で絞り込みます。区画の ID なら、その区画の作付を対象にした節も入ります。作物と作業のほかのタグは日記の節にだけあります。条件はどれも省略できます。image_count が 1 以上の節の写真は、get_photos で見られます。",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "キーワード（空白区切り）。例: 「アブラムシ」「台風 ネット」" },
        crop: { type: "string", description: "作物名。例: 「ジャガイモ」" },
        work: { type: "string", description: "作業の種類。例: 「防除」" },
        place: { type: "string", description: "場所。例: 「ハウスA」「露地A」" },
        issue: { type: "string", description: "症状・病害虫。例: 「カメムシ」「萎れ・立枯れ」" },
        stage: { type: "string", description: "生育段階。例: 「発芽」「収穫期」" },
        topic: { type: "string", description: "話題。例: 「講義・研修」「販売・出荷先」" },
        target_id: { type: "string", description: "対象の作付か区画の ID。field-mcp の get_plan などが返す planting_id か block_id、または list_topics の targets の id" },
        source: { type: "string", enum: SOURCES, description: "「日記」か「LINE」のどちらかだけを探すとき" },
        sender: { type: "string", description: "LINE の送信者（名前の一部でよい）。指定すると LINE だけが対象になる" },
        ...RANGE_PROPS,
        limit: { type: "integer", description: "返す記録の数の上限（1〜50、既定 20）" },
      },
    },
    run(records, args) {
      const limit = intArg(args.limit, { def: 20, min: 1, max: 50, name: "limit" });
      const picked = KINDS.map(([kind, arg, label]) => [kind, arg, resolveTag(records, kind, args[arg], label)]).filter(([, , name]) => name);
      const targetId = targetArg(args);
      const sender = normalize(args.sender).trim();
      const source = sender ? "LINE" : sourceArg(args.source);
      const terms = normalize(args.query).split(/\s+/).filter(Boolean);
      const hits = inRange(records, args)
        .filter((r) => !source || r.source === source)
        .filter((r) => !sender || normalize(r.sender).includes(sender))
        .filter((r) => picked.every(([kind, , name]) => tagsOf(r, kind).includes(name)))
        .filter((r) => !targetId || targetsOf(r).some((t) => t.id === targetId || t.block_id === targetId))
        .filter((r) => {
          const text = haystack(r);
          return terms.every((t) => text.includes(t));
        })
        .sort(newestFirst);
      return {
        conditions: {
          query: terms.join(" ") || undefined,
          ...Object.fromEntries(picked.map(([, arg, name]) => [arg, name])),
          target_id: targetId ?? undefined,
          source: source ?? undefined,
          sender: sender || undefined,
        },
        total: hits.length,
        returned: Math.min(hits.length, limit),
        by_source: Object.fromEntries(SOURCES.map((s) => [s, hits.filter((r) => r.source === s).length])),
        records: hits.slice(0, limit).map(view),
      };
    },
  },
  {
    name: "get_day",
    title: "1 日分の記録",
    description:
      "指定した日の日記の節と、LINE のメッセージを返します。LINE は、その日に送られたものに加えて、前日までに送られたその日の作業の指示（about_date がその日のもの）も含みます。image_count が 1 以上の節の写真は、get_photos で見られます。",
    inputSchema: {
      type: "object",
      properties: { date: { type: "string", description: "日付（YYYY-MM-DD）" } },
      required: ["date"],
    },
    run(records, args) {
      const date = dateArg(args.date, "date");
      if (!date) {
        throw new ToolInputError("date を指定してください。");
      }
      const diary = records.filter((r) => r.source === "日記" && r.date === date).sort(oldestFirst);
      const line = records.filter((r) => r.source === "LINE" && (r.date === date || r.target_date === date)).sort(oldestFirst);
      if (!diary.length && !line.length) {
        const dates = [...new Set(records.map((r) => r.date))].sort();
        const near = [dates.filter((d) => d < date).pop(), dates.find((d) => d > date)].filter(Boolean);
        throw new ToolInputError(`${date} の記録はありません。前後で記録がある日: ${near.join("、") || "なし"}`);
      }
      return { date, diary: diary.map(view), line: line.map(view) };
    },
  },
  {
    name: "list_days",
    title: "日ごとの見出し一覧",
    description:
      "期間内の日ごとに、日記の見出し、作物、LINE のメッセージ数を返します（本文は含みません）。どんな話題があるかを見渡すのに使います。",
    inputSchema: { type: "object", properties: RANGE_PROPS },
    run(records, args) {
      const byDay = new Map();
      for (const r of inRange(records, args).sort(oldestFirst)) {
        const d = byDay.get(r.date) || { date: r.date, day_title: undefined, headings: [], crops: new Set(), image_count: 0, line_messages: 0 };
        if (r.source === "LINE") {
          d.line_messages += 1;
        } else {
          d.day_title = r.day_title || d.day_title;
          if (r.path.length) d.headings.push(r.path.join(" > "));
          d.image_count += r.images.length;
        }
        tagsOf(r, "crops").forEach((c) => d.crops.add(c));
        byDay.set(r.date, d);
      }
      return { days: [...byDay.values()].map((d) => ({ ...d, crops: [...d.crops] })) };
    },
  },
  {
    name: "search_photos",
    title: "写真を探す",
    description:
      "日記の写真を、写真のタグ（作物・症状・病害虫・生育段階・写っているもの・使い道）と期間で探し、新しい順に一覧で返します（写真そのものは返しません）。記事に使う写真を選ぶときは use に「記事向き」を指定します。見たい写真は、返された id と number を get_photos の id と start に渡して見ます。写真のタグは Claude が写真から付けた推定です。",
    inputSchema: {
      type: "object",
      properties: {
        crop: { type: "string", description: "作物名。例: 「トマト」" },
        issue: { type: "string", description: "症状・病害虫。例: 「カメムシ」" },
        stage: { type: "string", description: "生育段階。例: 「発芽」" },
        subject: { type: "string", description: "写っているもの。例: 「収穫物」「全景」" },
        use: { type: "string", description: "使い道。「記事向き」か「記録向き」" },
        ...RANGE_PROPS,
        limit: { type: "integer", description: "返す写真の数の上限（1〜50、既定 20）" },
      },
    },
    run(records, args) {
      const limit = intArg(args.limit, { def: 20, min: 1, max: 50, name: "limit" });
      const rows = photoRows(inRange(records, args));
      const all = photoRows(records);
      const picked = PHOTO_KINDS.map(([kind, arg, label]) => [
        kind,
        arg,
        resolveName([...new Set(all.flatMap((p) => p.tags[kind] || []))], args[arg], label),
      ]).filter(([, , name]) => name);
      const use = resolveName([...new Set(all.map((p) => p.tags.use).filter(Boolean))], args.use, "使い道");
      const hits = rows
        .filter((p) => picked.every(([kind, , name]) => (p.tags[kind] || []).includes(name)))
        .filter((p) => !use || p.tags.use === use)
        .sort((a, b) => (`${a.date} ${a.name}` < `${b.date} ${b.name}` ? 1 : -1));
      return {
        conditions: { ...Object.fromEntries(picked.map(([, arg, name]) => [arg, name])), use: use ?? undefined },
        total: hits.length,
        returned: Math.min(hits.length, limit),
        photos: hits.slice(0, limit).map((p) => ({
          id: p.record.id,
          number: p.number,
          name: p.name,
          date: p.date,
          heading: p.record.path.join(" > ") || undefined,
          ...p.tags,
          taken_at: p.meta.taken_at || undefined,
        })),
      };
    },
  },
  {
    name: "get_photos",
    title: "日記の写真",
    description:
      "日記の節に付いている写真を返します。写真そのもの（短辺 1080 ピクセル）と、その写真を開いて保存するための期限つきリンク、撮影日時と元のファイル名（分かるもの）が入ります。id は search_diary や get_day が返す日記の節の id で、image_count が 1 以上のものを指定します。1 回に返すのは count 枚までなので、続きは start を進めて呼びます。",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "日記の節の id。例: 「2026-07-14-02」" },
        start: { type: "integer", description: "何枚目から返すか（1 から。既定 1）" },
        count: { type: "integer", description: `返す枚数（1〜${MAX_PHOTOS}、既定 ${DEFAULT_PHOTOS}）` },
      },
      required: ["id"],
    },
    async run(records, args, { photos }) {
      const record = records.find((r) => r.id === args.id);
      if (!record) {
        throw new ToolInputError(`id「${args.id ?? ""}」の記録はありません。search_diary か get_day が返す id を指定してください。`);
      }
      if (record.source !== "日記" || !record.images.length) {
        throw new ToolInputError("この記録に写真はありません。写真があるのは、image_count が 1 以上の日記の節です。");
      }
      const total = record.images.length;
      const start = intArg(args.start, { def: 1, min: 1, max: total, name: "start" });
      const count = intArg(args.count, { def: DEFAULT_PHOTOS, min: 1, max: MAX_PHOTOS, name: "count" });
      const picked = record.images.slice(start - 1, start - 1 + count);
      const loaded = await Promise.all(
        picked.map(async (image, i) => {
          const path = photoPath(record.date, image);
          const name = image.split("/").pop();
          const [data, url] = await Promise.all([photos.download(path), photos.signUrl(path, LINK_SECONDS)]);
          const meta = record.photo_meta?.[name] || {};
          return {
            number: start + i,
            name,
            url,
            taken_at: meta.taken_at || undefined,
            original_name: meta.original_name || undefined,
            tags: meta.tags && Object.keys(meta.tags).length ? meta.tags : undefined,
            data,
          };
        }),
      );
      const summary = {
        id: record.id,
        date: record.date,
        heading: record.path.join(" > ") || undefined,
        total,
        showing: `${start}〜${start + picked.length - 1} 枚目`,
        link_expires_minutes: LINK_SECONDS / 60,
        photos: loaded.map(({ data: _, ...rest }) => rest),
      };
      return {
        [RAW_CONTENT]: [
          { type: "text", text: JSON.stringify(summary) },
          ...loaded.map((p) => ({ type: "image", data: p.data, mimeType: "image/jpeg" })),
        ],
      };
    },
  },
];

const text = (value, isError = false) => ({
  content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }],
  ...(isError ? { isError: true } : {}),
});

// 道具を実行して MCP の結果を返す。道具の名前が違うときは null
// services.photos: 写真の置き場（photos.js）。写真を返す道具だけが使う
export async function runTool(name, args, getRecords, services = {}) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) {
    return null;
  }
  try {
    const records = await getRecords();
    const out = await tool.run(records, args && typeof args === "object" ? args : {}, services);
    return out[RAW_CONTENT] ? { content: out[RAW_CONTENT] } : text(out);
  } catch (e) {
    if (e instanceof ToolInputError) {
      return text(e.message, true);
    }
    console.error(e);
    return text("記録の読み込みに失敗しました。しばらくしてからもう一度試してください。", true);
  }
}
