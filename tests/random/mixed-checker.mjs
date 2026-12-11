// 工程の計画と実績を混ぜる版（mixed-goal.mjs）と、その比べ（mixed-compare.mjs）が使う、1 手を行って確かめる部品（tools.mjs の
// 「失敗した並びを縮める」の checker）。確かめることは mixed-goal.mjs の頭に書いてある。
// テストのファイルではない（直接は流さない）。使い方は docs/development.md の「操作を乱数で選んで流す」
import { BEDS, PRODUCT, compareRecords, describe, expect, harvestState, layout, mixedSeed, selectable, sprayCount } from "./mixed-model.mjs";
import { CROPS, compare as comparePlantings } from "./planting-model.mjs";
import { checkBeds, fail, openSchedule, perform, readDetail, screen, settle, snapshot, undoModel } from "./tools.mjs";

export const RESELECT = ["process-crop", "process-cancel", "process-rebuild"];
const windowOf = (iso) => (iso >= "2026-08-01" ? 1 : 0);
export const plantingsOf = (model) => BEDS.flatMap((bed) => model.plantings[bed].map((item) => ({ bed, item })));

// 作付の ID を、畝の位置と何作目かに。記録の ID を、見本の並びの何件目かに（縮めるときの記録の形）
function plantingAt(model, id) {
  for (const [k, bed] of BEDS.entries()) {
    const j = model.plantings[bed].findIndex((item) => item.id === id);
    if (j >= 0) {
      return [k, j];
    }
  }
  return null;
}
const plantingFrom = (model, at) => (at ? model.plantings[BEDS[at[0]]]?.[at[1]] ?? null : null);

export function mixedChecker({ verbose = false } = {}) {
  return {
  async start(page, log) {
    await page.loadApp(mixedSeed());
    await openSchedule(page);
    const { now } = await settle(page, log, false);
    return { now, model: layout(await page.saved()), history: undoModel(), count: 0 };
  },
  async step(page, state, action, log, prefix = "") {
    const { model } = state;
    const before = await snapshot(page);
    const { label, expectStatus, note, nth, seen: drawn } = await perform(page, action);
    log.push(`${state.count + 1}. ${prefix}${label}`);
    if (note) {
      log.push(`    （窓の文: ${note}）`);
    }
    if (RESELECT.includes(action.type)) {
      const old = model.plantings[action.bed].find((item) => item.id === action.planting).crop;
      if (!note.includes(`作業は前の品目「${old}」のままです`)) {
        fail(`品目を選び直したのに、作業は前の品目のままと書き添えていない（書き添え: 「${note}」）`);
      }
    }
    // 作付を消すときの確かめ。記録はどれも作付 1 つが対象なので、外す記録はすべて記録ごと消える
    if (action.type === "process-delete") {
      const count = model.records.filter((item) => item.on === action.planting).length;
      const want = count ? `作業の記録 ${count} 件から、この作付を外します。そのうち、ほかに対象のない記録 ${count} 件は、記録ごと消えます。` : "";
      if (count ? !note.startsWith(want) : note) {
        fail(`作付を消すときの確かめが見本と違う（窓: 「${note || "出ない"}」、見込み: 「${want || "出ない"}」）`);
      }
    }
    if (nth !== null && nth !== undefined) {
      const on = action.on ? action.on[0] : model.records.find((item) => item.id === action.log).on;
      const want = sprayCount(model.records, on, action.log ?? null) + 1;
      if (nth !== want) {
        fail(`防除の窓の「本剤 ${nth} 回目」が、見本の ${want} 回目と違う（${label}）`);
      }
    }
    const { now, seen: closed } = await settle(page, log, expectStatus);
    const after = await snapshot(page);
    const data = await page.saved();
    const actual = layout(data);
    if (verbose) {
      log.push(`   ${describe(model)} → ${describe(actual)}、知らせ「${now.status}」`);
    }
    if (action.type === "process-cancel" && before !== after) {
      fail("キャンセルしたのに DB が変わった");
    }
    const expected = expect(model, action);
    if (expected) {
      comparePlantings(expected.plantings, actual.plantings, label);
      compareRecords(expected.records, actual.records, label);
    }
    // 操作の前と後の見本も残す（mixed-compare.mjs が、元に戻す・やり直すのあとの状態を見込むのに使う）
    state.history.check(action, label, before, after, now, { models: { before: model, after: actual } });
    // 作付ごとに、作付の詳細の使用回数と収穫の計画の行を、DB と比べる
    for (const { bed, item } of plantingsOf(actual)) {
      const harvest = data.works.find((work) => work.planting_id === item.id && work.work_type === "harvest" && !work.cancelled_on);
      const shown = await readDetail(page, item.id, PRODUCT, harvest?.id ?? "なし");
      if (shown.usage !== sprayCount(actual.records, item.id)) {
        fail(`作付の詳細の使用回数が DB と違う（${bed.slice(-4)} の作付 ${item.id.slice(0, 4)}: 画面 ${shown.usage} 回、DB の防除の記録 ${sprayCount(actual.records, item.id)} 件）`);
      }
      const plan = harvestState(actual.records, item.id);
      if (harvest && (shown.links !== plan.links || shown.going !== (plan.links > 0 && !plan.done))) {
        fail(`作付の詳細の収穫の計画の行が DB と違う（作付 ${item.id.slice(0, 4)}: 画面 実績 ${shown.links} 件${shown.going ? "・作業中" : ""}、DB ${plan.links} 件${plan.done ? "・完了" : ""}）`);
      }
    }
    // 日程の画面に戻り、画面と DB の畝を比べる
    await openSchedule(page);
    await checkBeds(page, await screen(page));
    if (page.errors.length) {
      fail(`例外: ${page.errors.join(" / ")}`);
    }
    // note は、この手で窓に出た文（品目を選び直したときの書き添え、作付を消すときの確かめ、アプリの断り。実績の操作では、保存の前に
    // 対象の欄に出た書き添えと、保存するときの確かめ。2026-12-11 から）。出なければ null。
    // mixed-compare.mjs が、次の問いで Jev に渡す（ログの行を探して拾わない）。seen は、この手で画面に出た文すべて（実績の窓の
    // 書き添え、閉じた知らせを含む。mixed-compare.mjs が数える。Jev には渡さない）
    const shown = drawn ? drawn.join(" ") : note;
    return { ...state, now, model: actual, count: state.count + 1, note: shown || null, seen: [...(drawn ?? (note ? [note] : [])), ...closed] };
  },
  record(state, action) {
    const { model } = state;
    const recorded = { ...action };
    if (action.planting) {
      delete recorded.planting;
      recorded.plantingAt = plantingAt(model, action.planting);
    }
    if (action.on) {
      recorded.on = action.on.map((id) => plantingAt(model, id));
    }
    if (action.log) {
      delete recorded.log;
      recorded.logAt = model.records.findIndex((item) => item.id === action.log);
    }
    return recorded;
  },
  // 今はできない操作は飛ばす。アプリが断る作付の追加（後に始まる作付より前、前の作付が続いているうち）と、今と同じ品目を選ぶ操作も
  resolve(state, recorded) {
    const { now, model } = state;
    if ((recorded.type === "undo" && !now.undo) || (recorded.type === "redo" && !now.redo)) {
      return null;
    }
    const action = { ...recorded };
    if ("plantingAt" in recorded) {
      const item = plantingFrom(model, recorded.plantingAt);
      if (!item || (RESELECT.includes(recorded.type) && CROPS.find((crop) => crop.id === recorded.crop)?.name === item.crop)) {
        return null;
      }
      delete action.plantingAt;
      action.planting = item.id;
    }
    if (recorded.on) {
      const items = recorded.on.map((at) => plantingFrom(model, at));
      if (items.some((item) => !item)) {
        return null;
      }
      action.on = items.map((item) => item.id);
    }
    if ("logAt" in recorded) {
      const item = model.records[recorded.logAt];
      if (!item) {
        return null;
      }
      delete action.logAt;
      action.log = item.id;
    }
    if (recorded.type === "process-add" && !model.plantings[recorded.bed].every((item) => item.plant < recorded.date && windowOf(item.plant) < windowOf(recorded.date))) {
      return null;
    }
    if (recorded.type === "log-add" && !selectable(model, action.on[0], recorded.date, recorded.kind)) {
      return null;
    }
    return action;
  },
  // 単純な形: 1 作目・1 件目を指す、計画につながない、除草にする
  simpler(recorded) {
    const list = [];
    if (recorded.plantingAt && recorded.plantingAt[1] > 0) {
      list.push({ ...recorded, plantingAt: [recorded.plantingAt[0], 0] });
    }
    if ("logAt" in recorded && recorded.logAt > 0) {
      list.push({ ...recorded, logAt: 0 });
    }
    if (recorded.link) {
      list.push({ ...recorded, link: false, finishes: false });
    }
    return list;
  },
};
}
