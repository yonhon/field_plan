// field_plan の画面で Jev の比べ（compare-core.mjs の runCompare）を流すための土台。ブラウザーの立ち上げ、保存先の文、種から決まる乱数、
// 見つかった誤り（tools.mjs の Finding）と道具の誤りの見分け。strip-compare.mjs、planting-compare.mjs、mixed-compare.mjs が host として渡す
import { DB_MODE, findChrome, openBrowser } from "../e2e/browser.mjs";
import { Finding, randomTools } from "./tools.mjs";

export const host = {
  ready: () => (findChrome() ? null : "Chrome が見つかりません"),
  open: () => openBrowser({ uuidIds: true }),
  store: DB_MODE ? "本物の DB（手元の Supabase）" : "ローカルの保存（strict）",
  random: randomTools,
  isFinding: (error) => error instanceof Finding,
};
