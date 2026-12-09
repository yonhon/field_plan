// 畝の図の粗い見本（tests/random/ の strip-goal.mjs と strip-compare.mjs が使う）。畝を、左端と幅の cm と作付のあり・なしで持ち、
// 目的の配置を作り、目的へ近づく操作を決め、操作の結果を見込み、DB と比べる。アプリの計算（区画に入るか、位置の求め方）は写さない。
// テストのファイルではない（直接は流さない）。使い方は docs/development.md の「操作を乱数で選んで流す」
import { ID } from "../e2e/browser.mjs";
import { fail } from "./tools.mjs";

export const WIDTHS = [60, 80, 100, 120];
export const AISLE = 60; // 足す畝の左の隙間（cm）。どの操作も、同じ隙間で足す
// 見本の cm は、DB の m の小数を丸めたもの。丸めの違いは 1 cm まで許す
const NEAR = 1;

// 目的の配置。畝 3〜5 本、左から順に { width, crop }。next と pick は randomTools のもの
export const newTarget = ({ next, pick }) => Array.from({ length: 3 + Math.floor(next() * 3) }, () => ({ width: pick(WIDTHS), crop: next() < 0.5 }));

export const describe = (beds) => beds.map((bed) => `${bed.width}${bed.crop ? "菜" : ""}`).join(" ") || "（なし）";

// DB の、表示日にある畝を左から並べる。試しの区画では畝は南北に長いので、左右は x（m）
export function layout(data, date) {
  return (data.beds || [])
    .filter((bed) => bed.plan_id === ID.p1 && !bed.removed_on && (!bed.start_date || bed.start_date <= date))
    .map((bed) => {
      const xs = bed.shape.map((point) => point[0]);
      return {
        id: bed.id,
        left: Math.round(Math.min(...xs) * 100),
        width: Math.round((Math.max(...xs) - Math.min(...xs)) * 100),
        crop: (data.plantings || []).some((planting) => planting.bed_id === bed.id),
      };
    })
    .sort((a, b) => a.left - b.left);
}

// 目的へ近づく操作（決まりで選ぶ）。左から見て、最初に目的と違う畝を直す。目的の配置なら null
export function toward(beds, target) {
  for (const [i, want] of target.entries()) {
    const bed = beds[i];
    if (!bed) {
      return { type: "add", crop: want.crop, width: want.width, aisle: AISLE, count: 1 };
    }
    if (bed.crop && !want.crop) {
      // 作付を外す操作は図にないので、畝ごと消す。最後の 1 本は消さず、先に右へ足す（畝がなくなると、次の畝の向きが変わる）
      return beds.length > 1 ? { type: "delete", bed: bed.id } : { type: "add", crop: want.crop, width: want.width, aisle: AISLE, count: 1 };
    }
    if (!bed.crop && want.crop) {
      return { type: "plant", bed: bed.id };
    }
    if (bed.width !== want.width) {
      return { type: "widen", key: `width:${i}`, cm: want.width };
    }
  }
  return beds.length > target.length ? { type: "delete", bed: beds.at(-1).id } : null;
}

export const reached = (beds, target) => toward(beds, target) === null;

// 目的との違いの大きさ。左から順に突き合わせ、畝が片方にしかなければ 2、幅と作付がそれぞれ違えば 1 ずつ
export function distance(beds, target) {
  let total = 0;
  for (let i = 0; i < Math.max(beds.length, target.length); i += 1) {
    const bed = beds[i];
    const want = target[i];
    total += !bed || !want ? 2 : (bed.width !== want.width) + (bed.crop !== want.crop);
  }
  return total;
}

// 操作の結果の見込み。元に戻す・やり直す・読み直すは、写しで確かめるので見込まない（null）
export function expect(beds, action, notice = "") {
  if (action.type === "add") {
    // 右端の畝の右から、隙間をあけて並ぶ。区画に入りきらなければ、入った本数だけ
    const fitted = /入りません/.test(notice) ? 0 : Number(/入ったのは (\d+) 本/.exec(notice)?.[1] ?? action.count);
    const added = [];
    let right = Math.max(...beds.map((bed) => bed.left + bed.width));
    for (let k = 0; k < fitted; k += 1) {
      added.push({ left: right + action.aisle, width: action.width, crop: action.crop });
      right += action.aisle + action.width;
    }
    return [...beds, ...added];
  }
  if (action.type === "delete") {
    return beds.filter((bed) => bed.id !== action.bed);
  }
  if (action.type === "plant") {
    return beds.map((bed) => (bed.id === action.bed ? { ...bed, crop: true } : bed));
  }
  if (action.type === "widen") {
    // その畝の幅が変わり、右の畝は隙間を保ったまま同じだけずれる
    const index = Number(action.key.split(":")[1]);
    const delta = action.cm - beds[index].width;
    return beds.map((bed, i) => (i === index ? { ...bed, width: action.cm } : i > index ? { ...bed, left: bed.left + delta } : bed));
  }
  return null;
}

export function compare(expected, actual, label) {
  const same =
    expected.length === actual.length &&
    expected.every((want, i) => Math.abs(want.left - actual[i].left) <= NEAR && Math.abs(want.width - actual[i].width) <= NEAR && want.crop === actual[i].crop);
  if (!same) {
    const show = (beds) => beds.map((bed) => `${bed.left}+${bed.width}${bed.crop ? "菜" : ""}`).join(" ");
    fail(`${label}の結果が見込みと違う（左端+幅 cm、菜は作付あり）\n  見込み: ${show(expected)}\n  DB:     ${show(actual)}`);
  }
}
