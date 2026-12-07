// 農作業日記と LINE の MCP サーバー。受け付け、合言葉、呼び出しの記録は共通（../_shared/mcp-server.js）で、
// ここには、サーバーの名前、Claude への説明、道具の渡し方だけを置く。
import { createMcpServer } from "../_shared/mcp-server.js";
import { TOOLS, runTool } from "./tools.js";

const SERVER_INFO = { name: "inoo-farm-diary", title: "いのーファーム 農作業日記", version: "0.6.0" };

const INSTRUCTIONS = [
  "いのーファームの農作業の記録を返すサーバーです。記録は 2 種類あります。",
  "「日記」は本人が書いた農作業日記で、見出しごとの節に分かれています（小見出しは節を分けず、節の本文に「### 」の行として入ります）。「LINE」は農業大学校の LINE グループのメッセージで、主に先生からの毎日の作業指示と連絡です。",
  "日記の節には、作物・作業の種類・場所・症状・病害虫・生育段階・話題のタグと、field_plan の作付か区画を指す「対象」が付いています。タグは Claude が本文の意味と写真の中身から付けた推定で、tags が「本人が直した」の節だけは本人が確かめたものです。",
  "タグは本人が頼んだときにまとめて付けるので、最近の日にはまだ付いていないことがあります（tags が「まだ付いていない」）。そのような日は、キーワードで探してください。LINE のメッセージには、作物と作業の種類だけが、語の一致で付いています（日記とは作業の名前が違うことがあります）。",
  "症状・病害虫のタグは本文や写真からの推定です。病害虫の名前を答えるときは、本文にそう書かれているかを確かめ、推定であることを添えてください。農薬を選ぶ判断には使わないでください。",
  "まず list_topics で期間と、タグごとの件数、LINE の送信者の一覧を確認してください。",
  "過去の対処や経過を調べるときは search_diary を使います。作物・作業の種類・場所・症状・病害虫などのタグで絞り、キーワードは短い語（例: 「アブラムシ」「うどんこ」）にします。ある畝や区画の経過は target_id で絞ります。",
  "作付と区画は、field-mcp（いのーファーム 圃場計画）と ID でやりとりします。field-mcp の get_plan などが返す planting_id か block_id を search_diary の target_id に渡し、日記の節の targets の id は、そのまま field-mcp の作付・区画として照らしてください。名前（「区画2 畝15 キャベツ」）では照らさないでください。畝の番号は位置で振り直されることがあり、別の圃場にも同じ名前の区画があります。targets の name は今の名前で、field は圃場です。",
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

// getRecords: 記録（日記の節と LINE のメッセージ）を読む関数（data.js）
// token、logAccess: ../_shared/mcp-server.js の createMcpServer と同じ
// photos: 写真の置き場（photos.js）
export function createMcpHandler({ getRecords, token, logAccess = null, photos = null }) {
  const services = { photos };
  return createMcpServer({
    serverInfo: SERVER_INFO,
    instructions: INSTRUCTIONS,
    tools: TOOLS.map(({ run, ...rest }) => rest),
    callTool: (name, args) => runTool(name, args, getRecords, services),
    token,
    logAccess,
  });
}
