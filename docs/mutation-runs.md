# Mutation testing の記録

計算のテストが計算の誤りに気づくかを確かめる Mutation testing（mizchi/mutator。docs/development.md の「Mutation testing」）の結果を残します。
次のときに足します。前の記録と比べ、大きく変わったら理由を調べます。

- mutator の版を上げたとき（`mutation/package.json`）。上げる前と同じ形で全体を回し、点数が大きく変わらないかを確かめる。変わったら、下の「StrykerJS との検算」でも確かめ、mutator の不具合らしければ版を戻す。
- 1 月と 7 月の定期の確かめ（`.github/perf-check.md`）。

表は `node mutation/run.mjs`（全体）のあとに `node mutation/summary.mjs` で出します。点数は、気づいた変異（Killed、Timeout）の割合で、気づかない変異は Survived（テストは通るが気づかない）と NoCoverage（どのテストも通らない）です。`app/pesticide.js` は、テストのない画面の部分の NoCoverage で点数が下がるので、点数ではなく、計算の関数（289 行目から 547 行目あたり）の Survived を見ます。

## 全体の結果

### 2026-11-19、mutator 0.4.5、Vitest 5.1.1、Windows 11、Node 24.16.0、単体テスト 234 件

全体で 7 分 23 秒（変異 6,984 件）。

| ファイル | 点数 | 変異 | Killed | Timeout | Survived | NoCoverage |
|---|---|---|---|---|---|---|
| app/crops.js | 76.5% | 213 | 163 | 0 | 38 | 12 |
| app/diary.js | 70.7% | 1028 | 677 | 50 | 241 | 60 |
| app/geometry.js | 91.4% | 699 | 632 | 7 | 55 | 5 |
| app/logs.js | 82.2% | 1507 | 1225 | 14 | 224 | 44 |
| app/pesticide.js | 42.4% | 964 | 409 | 0 | 26 | 529 |
| app/rac.js | 37.5% | 1137 | 422 | 1 | 688 | 23 |
| app/schedule.js | 77.3% | 736 | 569 | 0 | 161 | 6 |
| app/upload.js | 75.5% | 53 | 40 | 0 | 12 | 1 |
| app/weather.js | 65.8% | 647 | 426 | 0 | 170 | 51 |

rac.js の Survived の多くは、アイコンの色の値（文字列）。

### 2026-11-21、mutator 0.5.0（0.4.5 から上げた）、Vitest 5.1.1、Windows 11、Node 24.16.0、単体テスト 257 件

上げる前に、同じコードで 0.4.5 の全体も回して比べた。全体で 7 分 22 秒（変異 7,189 件）。上げたあとの最初の 1 回は、前回の結果（`.mutator/`）を作り直すので、すべて回し直す。

| ファイル | 点数 | 変異 | Killed | Timeout | Survived | NoCoverage |
|---|---|---|---|---|---|---|
| app/crops.js | 76.5% | 213 | 163 | 0 | 38 | 12 |
| app/diary.js | 70.7% | 1028 | 677 | 50 | 241 | 60 |
| app/geometry.js | 91.4% | 699 | 632 | 7 | 55 | 5 |
| app/logs.js | 86.6% | 1507 | 1261 | 14 | 172 | 26 |
| app/pesticide.js | 43.7% | 964 | 418 | 0 | 13 | 525 |
| app/rac.js | 37.6% | 1137 | 422 | 1 | 686 | 23 |
| app/schedule.js | 77.3% | 736 | 569 | 0 | 161 | 6 |
| app/upload.js | 75.5% | 53 | 40 | 0 | 12 | 1 |
| app/weather.js | 65.8% | 647 | 426 | 0 | 170 | 51 |
| app/work-time.js | 100.0% | 205 | 204 | 0 | 0 | 0 |

0.4.5 との違い:

- 7,189 件のうち 7,183 件が同じ結果。違ったのは rac.js のアイコンの絵を描く所（117〜136 行）の 6 件で、Survived と RuntimeError が入れ替わった。この 6 件だけを 0.5.0 で回し直すと 6 件とも Survived で、同じ版でも実行のたびに揺れる。版の違いではない。critical の関数ではない。
- 記録した等価な変異（`mutator.accepted.json` の 43 件）は、そのまま使えた。critical の関数は 941 件に気づき、気づかない 0 件、記録 42 件で、変わらない。
- `--reporter agent`（Claude 向けの JSON）に、テストの出力が混ざらなくなった（mizchi/mutator#39）。
- ファイルを指定して回すと、指定しなかったファイルの記録が、`acceptance.stale`（もうない変異）として挙がる。記録のある logs.js、pesticide.js、work-time.js を含めて回すと 0 件。`--since` で回したときも 0 件（回さない変異も Pending として結果に入る）。0.4.5 でも同じで、前の版から続く動き（mutator の `applyAcceptance` は、その回の結果にない記録を stale とする）。stale を見て記録を消すのは、全体か `--since` で回したときだけにする。

ほぼ同じ結果なので、StrykerJS での検算はしなかった。

### 2026-11-22、mutator 0.5.3（0.5.0 から上げた）、Vitest 5.1.1、Windows 11、Node 24.16.0、単体テスト 260 件

上げる前に、同じコードで 0.5.0 の全体も回して比べた。上げたあとは、前回の結果（`.mutator/`）をそのまま使えた（7,194 件すべて reused。変異の key が 1 件も変わっていない）。確かめのため、前回の結果を使わずにもう一度全体を回した。7 分 21 秒（変異 7,194 件）。

| ファイル | 点数 | 変異 | Killed | Timeout | Survived | NoCoverage |
|---|---|---|---|---|---|---|
| app/crops.js | 76.5% | 213 | 163 | 0 | 38 | 12 |
| app/diary.js | 70.7% | 1028 | 677 | 50 | 241 | 60 |
| app/geometry.js | 91.4% | 699 | 632 | 7 | 55 | 5 |
| app/logs.js | 86.6% | 1507 | 1261 | 14 | 172 | 26 |
| app/pesticide.js | 43.7% | 964 | 418 | 0 | 13 | 525 |
| app/rac.js | 37.5% | 1137 | 422 | 1 | 688 | 23 |
| app/schedule.js | 77.3% | 736 | 569 | 0 | 161 | 6 |
| app/upload.js | 75.5% | 53 | 40 | 0 | 12 | 1 |
| app/weather.js | 65.8% | 647 | 426 | 0 | 170 | 51 |
| app/work-time.js | 98.1% | 210 | 205 | 0 | 4 | 0 |

0.5.0 との違い:

- 7,194 件のうち 7,188 件が同じ結果。違ったのは、前回と同じ rac.js のアイコンの 6 件（実行のたびに Survived と RuntimeError が入れ替わる）。
- 記録した等価な変異 43 件は、そのまま使えた。0.5.3 で key が変わるのは、演算子を入れ替える変異のうちコメントがからむものだけで、field_plan の記録には当たらなかった。critical の関数は 941 件に気づき、気づかない 0 件、記録 42 件で、変わらない。
- mizchi/mutator#48 は 0.5.2 で直った。pesticide.js だけを回しても、`acceptance.stale` は 0 件で、「no longer exists」も出ない。
- work-time.js の Survived 4 件は、版と関係なく、0.5.0 の 2026-11-21 の記録のあとに入ったコードの変更による（0.5.0 でも同じ 4 件）。

ほぼ同じ結果なので、StrykerJS での検算はしなかった。

### 2026-12-04、mutator 0.5.7（0.5.3 から上げた）、Vitest 5.1.1、Windows 11、Node 24.16.0

上げる前に、同じコードで 0.5.3 の全体も回して比べた（8 分 41 秒、変異 7,861 件）。0.5.4 で既定の変異の組が変わったので、上げたあとの最初の 1 回は、前回の結果（`.mutator/`）を使わずにすべて回し直す。0.5.7 の全体も 8 分 41 秒（変異 7,927 件）。下の表は、critical の関数の 2 件（下の「0.5.3 との違い」）を片付けたあとのもの。

| ファイル | 点数 | 変異 | Killed | Timeout | Survived | NoCoverage |
|---|---|---|---|---|---|---|
| app/crops.js | 76.5% | 213 | 163 | 0 | 38 | 12 |
| app/diary.js | 70.0% | 1044 | 681 | 50 | 253 | 60 |
| app/geometry.js | 91.4% | 699 | 632 | 7 | 55 | 5 |
| app/logs.js | 89.4% | 1698 | 1466 | 14 | 150 | 25 |
| app/pesticide.js | 43.4% | 982 | 423 | 0 | 13 | 538 |
| app/rac.js | 37.4% | 1139 | 424 | 1 | 690 | 23 |
| app/revenue.js | 100.0% | 434 | 426 | 3 | 0 | 0 |
| app/schedule.js | 81.5% | 788 | 642 | 0 | 140 | 6 |
| app/upload.js | 75.5% | 53 | 40 | 0 | 12 | 1 |
| app/weather.js | 65.5% | 664 | 435 | 0 | 173 | 56 |
| app/work-time.js | 100.0% | 213 | 212 | 0 | 0 | 0 |

0.5.3 との違い:

- 両方にある 7,704 件のうち 7,700 件が同じ結果。違ったのは、rac.js のアイコンの 1 件（RuntimeError → Survived。前回までと同じ揺れ）、geometry.js の 1 件（RuntimeError → Timeout）、revenue.js の 2 件（Killed → Timeout）で、どれも気づいたかどうかは変わらない。
- 0.5.4 から、2 つの変異が既定で入った。`await` を外す（MissingAwait、14 件。12 件はテストのない読み込みの所で NoCoverage）と、正規表現のフラグを外す（RegexFlag、26 件。16 件が Survived。多くは diary.js の Markdown の書き換えの `/g` で、テストの文に同じ書き方が 1 つしかない）。ほかに padStart と padEnd の入れ替えなど。critical の関数でない所の Survived は、ふだんどおり、直すときにテストを足す。
- critical の関数（`parseUsage`）で 2 件が気づかなかった（終了コード 2）。`.replace(/\s/g, "")` の `g` を外す変異は、空白が 2 か所以上ある「4 ~ 6 kg / 10a」のテストを足して Kill した。`.replace(/リットル/g, "L")` の `g` を外す変異は、使用量の形が単位を 1 つしか持てず、リットルが 2 つある文はどちらでも null になるので、等価として記録した。critical の関数は 945 件に気づき、気づかない 0 件、記録 43 件。
- 記録した等価な変異（`mutator.accepted.json`）は、そのまま使えた。
- `mutation/run.mjs` で、0.5.4 で入った `skipped`（飛ばした変異の一覧）をそのまま渡し、値を取るオプション（`--exclude-mutator`、`--enable-mutator` など）の値をファイル名と取り違えないようにした。

ほぼ同じ結果なので、StrykerJS での検算はしなかった。

## StrykerJS との検算

mutator の結果が正しいかを、仕組みの違う StrykerJS（`node scripts/mutation.mjs`）と比べて確かめます。両方を同じファイルで回し、`node mutation/summary.mjs --compare` で、どちらかだけで「気づかない」になった行を出します。差が数行なら、どちらも正しく動いています。大きくずれたら、どちらかの不具合を疑います（mutator 0.3.0 では、前の実行の計装していないモジュールを使い回して、テストがあるのに NoCoverage になる不具合があった。mizchi/mutator#22）。

### 2026-11-19、mutator 0.4.5 と StrykerJS 10.1.1

| ファイル | 時間（mutator / Stryker） | 気づかない（mutator / Stryker） | mutator だけで気づかない行 | Stryker だけで気づかない行 |
|---|---|---|---|---|
| app/geometry.js | 37 秒 / 190 秒 | 60 / 59 | 153 | なし |
| app/schedule.js | 96 秒 / 169 秒 | 167 / 167 | なし | なし |
| app/logs.js | 87 秒 / 298 秒 | 268 / 264 | 591 | なし |

## critical の関数

農薬の使用回数、使用基準、量、指摘にかかわる関数（`app/logs.js` の 14、`app/pesticide.js` の 11）に `// mutator-critical` を付けている（docs/development.md の「Mutation testing」）。

| 日 | mutator | 気づいた | 気づかない | 記録した等価な変異 | メモ |
|---|---|---|---|---|---|
| 2026-11-19 | 0.4.5 | 941 | 0 | 42 | 付けたときは 87 件が気づかなかった。テストを 8 件足して 45 件を Kill し、残りの 42 件は等価として `mutator.accepted.json` に理由を付けて記録した。今のコードの誤りは見つからなかった |
| 2026-12-04 | 0.5.7 | 945 | 0 | 43 | 0.5.7 で正規表現のフラグを外す変異が入り、`parseUsage` で 2 件が気づかなかった。テストを 1 つ足して 1 件を Kill し、1 件は等価として記録した |
