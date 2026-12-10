// 作付の中身の粗い見本（tests/random/planting-goal.mjs が使う）。畝ごとの作付を、定植日の順に、品目の名前と定植・播種の日と
// 作業の種類の並び（と、定植・播種の日から数えた各作業の始まる日）で持ち、目的の配置を作り、目的へ近づく操作を決め、結果を見込む。
// 作業の種類の並びは、アプリのひな形を読み込まず、ここに仕様として書く（アプリのひな形が誤ったとき、一緒に誤らないため）。
// テストのファイルではない（直接は流さない）。使い方は docs/development.md の「操作を乱数で選んで流す」
import { ID } from "../e2e/browser.mjs";
import { fail } from "./tools.mjs";

// 試しの品目。マルチを張るかどうかでひな形が違う。定植から収穫開始までと、収穫の日数は短めにして、1 作を 3 か月ほどに収める
export const CROPS = [
  { id: ID.c1, name: "試験菜", mulch: false, bed_width_cm: 100, aisle_width_cm: 60, grow_days: 50, harvest_days: 14 },
  { id: ID.c2, name: "別の菜", mulch: true, bed_width_cm: 100, aisle_width_cm: 60, grow_days: 50, harvest_days: 14 },
];
// 品目ごとの作業の並び（docs/manual の工程の計画のひな形。マルチありは畝立て・マルチ張り・定植・収穫・残渣処理）
const TYPES = { mulch: ["ridge", "mulch", "plant", "harvest", "residue"], bare: ["ridge", "plant", "harvest", "residue"] };
export const typesOf = (cropName) => {
  const crop = CROPS.find((item) => item.name === cropName);
  return crop ? TYPES[crop.mulch ? "mulch" : "bare"] : null;
};
// 1 作目と 2 作目の定植日の窓。前の作付が続いているうちに次を足すと、取りやめの確かめが出るので、窓を離す
export const WINDOWS = ["2027-03-01", "2027-08-01"];

export const addDays = (iso, days) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

// 目的。畝ごとに、作付 0〜2 つを { crop（品目の名前）, plant（定植日） } で、時期の順に
export const newTarget = ({ next, pick }, beds) =>
  Object.fromEntries(
    beds.map((bed) => [bed, Array.from({ length: Math.floor(next() * 3) }, (_, i) => ({ crop: pick(CROPS).name, plant: addDays(WINDOWS[i], Math.floor(next() * 28)) }))])
  );

export const describe = (model) =>
  Object.values(model)
    .map((list) => (list.length ? list.map((item) => `${item.crop.slice(0, 2)}${item.plant.slice(5)}${item.types && item.types.join() !== typesOf(item.crop)?.join() ? "(作業違い)" : ""}`).join("→") : "なし"))
    .join(" / ");

// DB の作付を、畝ごとに定植日の順に読む。作業は、取りやめていない工程の作業（管理作業は入れない試しなので、すべて）
export function plantingLayout(data, beds) {
  const result = Object.fromEntries(beds.map((bed) => [bed, []]));
  for (const planting of data.plantings || []) {
    if (!(planting.bed_id in result)) {
      continue;
    }
    const works = (data.works || []).filter((work) => work.planting_id === planting.id && !work.cancelled_on).sort((a, b) => a.seq - b.seq);
    const plant = works.find((work) => work.work_type === "plant")?.plan_start || null;
    result[planting.bed_id].push({
      id: planting.id,
      // アプリの作付の番号（工程の計画の窓の「作付 n」）。作付を消しても、残りの番号は詰めない
      seq: planting.seq,
      crop: planting.crop_name,
      plant,
      types: works.map((work) => work.work_type),
      // 定植・播種の日から数えた、各作業の始まる日。並べ直しても変わらないはず
      offsets: plant ? works.map((work) => daysBetween(plant, work.plan_start)) : [],
    });
  }
  for (const list of Object.values(result)) {
    list.sort((a, b) => String(a.plant).localeCompare(String(b.plant)));
  }
  return result;
}

const fits = (have, want) => have.crop === want.crop && have.types.join() === typesOf(want.crop)?.join();

// 目的へ近づく操作。畝ごとに、時期の早い作付から突き合わせる。目的の配置なら null。
// 品目が違う作付は、品目を選び直して書き添えの「作業を作り直す」を押す（定植日はそのまま。docs/decisions.md の「作付」）。
// 品目は合っていて作業の並びが違う作付（品目だけ選び直して保存した）は、作り直すボタンが出ないので、削除して足し直す。
// 後に始まる作付があると、それより前には足せないので、違う作付より後ろの作付を、後ろから先に削除する
export function toward(model, target) {
  for (const [bed, wants] of Object.entries(target)) {
    const haves = model[bed];
    for (const [i, want] of wants.entries()) {
      const have = haves[i];
      if (!have) {
        return { type: "process-add", bed, crop: CROPS.find((crop) => crop.name === want.crop).id, date: want.plant };
      }
      if (have.crop !== want.crop) {
        return { type: "process-rebuild", bed, planting: have.id, crop: CROPS.find((crop) => crop.name === want.crop).id };
      }
      if (!fits(have, want)) {
        return { type: "process-delete", bed, planting: haves.at(-1).id };
      }
      if (have.plant !== want.plant) {
        return { type: "process-arrange", bed, planting: have.id, date: want.plant };
      }
    }
    if (haves.length > wants.length) {
      return { type: "process-delete", bed, planting: haves.at(-1).id };
    }
  }
  return null;
}

export const reached = (model, target) => toward(model, target) === null;

// 操作の結果の見込み。返すのは、畝ごとの作付の見込み。作業の日の細かい並び（ひな形の日数）は写さず、
// 足した作付は品目・定植日・作業の並びだけ、並べ直した作付は、定植日と、定植までの作業の定植日から数えた日が変わらないことを見る
// （offsets の null は見ない）
export function expect(model, action) {
  const crop = CROPS.find((item) => item.id === action.crop);
  const next = structuredClone(model);
  const list = next[action.bed];
  if (action.type === "process-add") {
    list.push({ id: null, crop: crop.name, plant: action.date, types: typesOf(crop.name), offsets: null });
  } else if (action.type === "process-delete") {
    next[action.bed] = list.filter((item) => item.id !== action.planting);
  } else if (action.type === "process-arrange") {
    const item = list.find((planting) => planting.id === action.planting);
    item.plant = action.date;
    // 定植までの作業は、定植日から数えた日が変わらない。定植のあとの作業は、定植から並べ直すので見ない（実績のある収穫は
    // 並べ直しても動かず、実績を消してから並べ直すと定植から組み直されるので、前の日の並びが続くとは限らない。mixed-model.mjs）。
    // 作業が工程の順（畝立てから残渣処理）に並んでいないとき（実績のある収穫を残して作り直すと、収穫が前に来ることがある）は、
    // 定植の前後で組み直すので、どれも見ない
    const steps = item.types.map((type) => TYPES.mulch.indexOf(type));
    const plantAt = item.types.indexOf("plant");
    item.offsets = steps.some((step, i) => i > 0 && step < steps[i - 1]) ? null : item.offsets?.map((offset, i) => (i <= plantAt ? offset : null)) ?? null;
  } else if (action.type === "process-rebuild") {
    // 品目のひな形で作り直す。定植日はそのまま。作業の日の細かい並びは見ない
    Object.assign(list.find((item) => item.id === action.planting), { crop: crop.name, types: typesOf(crop.name), offsets: null });
  } else if (action.type === "process-crop") {
    // 名前だけ替わる。作業（並びと日）はそのまま
    list.find((item) => item.id === action.planting).crop = crop.name;
  } else if (action.type === "process-cancel") {
    return next;
  } else {
    return null;
  }
  for (const items of Object.values(next)) {
    items.sort((a, b) => String(a.plant).localeCompare(String(b.plant)));
  }
  return next;
}

export function compare(expected, actual, label) {
  const problems = [];
  for (const [bed, wants] of Object.entries(expected)) {
    const haves = actual[bed];
    if (haves.length !== wants.length) {
      problems.push(`畝 ${bed.slice(-4)}: 作付が ${wants.length} つのはずが ${haves.length} つ`);
      continue;
    }
    wants.forEach((want, i) => {
      const have = haves[i];
      // anyOrder は、作業の並びを見ず、種類がそろっているかだけを見る（mixed-model.mjs。実績のある作業を残して作り直すと、
      // 並びは日付の順になり、実績の日しだいで変わる）
      const typesText = (types) => (want.anyOrder ? [...types].sort() : types).join();
      if (have.crop !== want.crop || have.plant !== want.plant || typesText(have.types) !== typesText(want.types)) {
        problems.push(`畝 ${bed.slice(-4)} の ${i + 1} 作目: 見込み ${want.crop} ${want.plant} [${want.types}]、DB ${have.crop} ${have.plant} [${have.types}]`);
      } else if (want.offsets && (have.offsets.length !== want.offsets.length || want.offsets.some((offset, k) => offset !== null && offset !== have.offsets[k]))) {
        problems.push(`畝 ${bed.slice(-4)} の ${i + 1} 作目: 定植日から数えた作業の日が変わった（${want.offsets} → ${have.offsets}）`);
      } else if (want.id && have.id !== want.id) {
        problems.push(`畝 ${bed.slice(-4)} の ${i + 1} 作目: 作付の ID が変わった`);
      }
    });
  }
  if (problems.length) {
    fail(`${label}の結果が見込みと違う\n  ${problems.join("\n  ")}`);
  }
}
