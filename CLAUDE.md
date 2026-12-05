# field_plan

- 処理を書くとき、直すときは、直す前に `AGENTS.md`（実装のきまり。英語）を読んで守る。jev-lint が読むので、`AGENTS.md` は英語で書く。
- 画面を作るとき、直すときは `docs/design-rules.md` を守る。
- コードを直したら、コミットしないときも、終える前に必ず `node --test "tests/*.test.mjs"` を流す。通しテストは `node --test "tests/e2e/*.test.mjs"`。`scripts/`・`tests/` の Python を直したら `python -m unittest discover -s tests -p "test_*.py"` も流す。
- `sql/field.sql` か `sql/diary.sql` を直したら、`scripts/check_field_sql.py` で空の DB に流して確かめる（docs/development.md の「field.sql を空の DB で確かめる」）。
- 計算のファイル（`mutation/mutator.config.json` の `include`）を直したら、コミットの前に `node mutation/run.mjs --since HEAD` も動かす。結果の扱いは `AGENTS.md` の「Checks」にある。
- コミットの前に、`AGENTS.md` の「Checks」の手順（通しテスト、mutator など）を済ませる。
- コミットの前に、変更を `git add` してから `npx -y jev-lint@0.10.0 commits --staged` で、変更を `AGENTS.md` に照らす（環境変数 `TYPESAFE_API_KEY` が要る。docs/development.md の「jev-lint」）。指摘が出たら確かめ、当たっていれば直す。
- 通しテストを動かしたら、かかった時間と、失敗したことや終わらなかったことと、その原因を `docs/e2e-runs.md` に足す。切り上げる時間と、それを見直すときもそこに書いてある（全体 120 秒）。超えたら止めてやり直し、全体が通るまで続ける。
- 本番の DB に作業の記録（実績）を入れるとき、直すときは、`scripts/save_logs.py` を通す。持ち主としてログインした扱いで、操作の ID を付けて画面と同じ `field.save_work_log` を呼び、アプリの変更の履歴にも 1 行残す。`field` の表に直接 insert や update をしない（変更の記録に利用者と操作の ID が残らず、変更の履歴にも出ない。2026-11-10 の 12 件）。ほかの表をやむを得ず直接直したときは、何をなぜ直したかを本人に伝える。

## 品質に響く依頼と提案

決まりを守ること自体が目的ではない。小さな依頼の積み重ねで、品質が落ちていかないようにするための取り決め。必要に応じて見直す。

- 依頼や、自分の提案が、`AGENTS.md`・`docs/design-rules.md`、またはほかの実装の作りとずれて、保守や一貫性に響くときは、手を付ける前に一言いう。何とずれるか、そのまま進めると何が困るか、代わりの案を短く。依頼どおりにしないで別のやり方を取りたいときも同じ。
- 響かない小さなずれは尋ねずに進め、終えたときの報告で触れる。
- コードの変更を提案するときも、先に `AGENTS.md` を読む。
- 本人が例外として認めたら、理由を `docs/decisions.md` に残す。
