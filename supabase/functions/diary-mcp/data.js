// 記録（日記の節と LINE のメッセージ）を DB から読む。件数が少ない（年に千件ほど）ので全件を読み、短時間だけ覚えておく。
const CACHE_MS = 60_000;

export function createDataSource({ query, now = () => Date.now() }) {
  let cache = null;
  return {
    async getRecords() {
      if (cache && now() - cache.at < CACHE_MS) {
        return cache.rows;
      }
      const rows = [...(await query())];
      cache = { at: now(), rows };
      return rows;
    },
  };
}

// 日記の節の対象（作付か区画の ID）に、ID から引いた今の名前と圃場を付ける。作付には、その区画の ID も付ける
// （区画の ID で探したとき、区画の中の作付を指す節も合うように）。畝の番号は位置で振り直されるので、付けたときの名前（label）は
// 今の畝を指さないことがある。places は ID → { kind, field, name, block_id }。プランから消えた対象は、付けたときの名前のまま
export function withTargets(rows, places) {
  return rows.map((row) => {
    const targets = row.labels?.targets;
    if (!targets?.length) {
      return row;
    }
    const current = targets.map((target) => ({ ...target, name: target.label, ...places.get(target.id) }));
    return { ...row, labels: { ...row.labels, targets: current } };
  });
}
