// 表の行の並びを決める。見出しを押したときの並べ替えと、ある行の下に足した行をその場所に置くこと（台帳の品目と肥料の表、crops-view.js）。
// 並びは DB に持たないので、足した行の場所は画面を開いているあいだだけ覚える。

const collator = new Intl.Collator("ja", { numeric: true });
const isEmpty = (value) => value === null || value === undefined || value === "";

// 空でない 2 つの値を比べる。数は大きさ、チェックはなし→あり、文字は日本語の順（文字の中の数は大きさで）
export function compareValues(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    return a - b;
  }
  if (typeof a === "boolean" && typeof b === "boolean") {
    return Number(a) - Number(b);
  }
  return collator.compare(String(a), String(b));
}

// 同じ列の見出しを続けて押すと、昇順と降順を入れ替える。ほかの列なら、その列の昇順
export function nextSort(sort, key) {
  return sort?.key === key ? { key, dir: -sort.dir } : { key, dir: 1 };
}

// rows: 元の並び（DB から読んだ順）。sort: { key, dir }（dir は 1 が昇順、-1 が降順）か null（元の並び）。
// 空の値は、昇順でも降順でも最後に置く。同じ値どうしは元の並び。valueFor(row, key) で並べ替えに使う値を出す。
// placed: 足した順の [{ id, after }]。id の行を、並べ替えたあとで after の行のすぐ下に置く
// （同じ行の下に続けて足したときは、あとで足した行が上）。after の行がないときは、並べ替えた場所のまま
export function orderRows(rows, { sort = null, placed = [], valueFor = (row, key) => row[key] } = {}) {
  let list = rows;
  if (sort) {
    list = rows
      .map((row, index) => ({ row, index, value: valueFor(row, sort.key) }))
      .sort((a, b) => {
        const emptyA = isEmpty(a.value);
        const emptyB = isEmpty(b.value);
        if (emptyA || emptyB) {
          return emptyA === emptyB ? a.index - b.index : emptyA ? 1 : -1;
        }
        return sort.dir * compareValues(a.value, b.value) || a.index - b.index;
      })
      .map((entry) => entry.row);
  }
  list = [...list];
  for (const { id, after } of placed) {
    const from = list.findIndex((row) => row.id === id);
    if (from < 0 || id === after || !list.some((row) => row.id === after)) {
      continue;
    }
    const [row] = list.splice(from, 1);
    list.splice(list.findIndex((item) => item.id === after) + 1, 0, row);
  }
  return list;
}
