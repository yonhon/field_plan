月に 1 度の、Jev（detour-test の `scenario` と `chaos`）の確かめです（docs/development.md の「月に 1 度の Jev の確かめ」）。変更ごとには Jev を流さないので、ここで腰を据えて流します。キーは流すときだけ渡し、作り物のデータの画面だけを送ります（全体の CLAUDE.md）。

試しの「今日」を固定します（一度だけ。済んだら、この節を `.github/jev-check.md` から消す）。日程の画面が描く範囲の終わりは今日に合わせて動くので、日がたつと目盛りが増え、始めの画面が記録と違うとみなされて、基準の `replay` で g4s が始まらない（2026-12-25、`docs/jev-runs.md`）。始めの画面が変わり、基準の取り直しが要るので、全目的を流す前にここで行う。

- [ ] `tests/detour/app.mjs` の `fresh` で、ページを開く前に、ブラウザーの日付を決まった日にする（Playwright の `clock`。まだ試していない）。時刻は止めずに進める（保存の時刻や作業時間の計測に使うため）。読み直しても同じ日のままかを見る
- [ ] `verify goals`、`verify faults`、通しテスト（fuzz を含む）が通る
- [ ] 全目的を流して基準を取り直したあと、PC の日付によらず `replay` の始めの画面が合うかを、別の日にもう一度流して確かめる
- [ ] 決めた日と理由を `docs/decisions.md` の「テスト」に書き、この節を消す

目的を足します。

- [ ] 前の回の Issue のあとの `app/updates.json` の行を見て、新しい機能や直した画面のうち、まだ目的が通らないものを選ぶ
- [ ] 目的を 1〜3 個、`tests/detour/goals.mjs` に足す。目的の文は利用者が頼む言い方で書き、ボタンの名前や場所は書かない（`docs/ui-brushup.md` の「0. 前提をそろえる」）
- [ ] `npx --prefix tests/detour detour verify goals --app tests/detour/app.mjs --jobs 4` が通る

全目的を流します（合わせて 10 分前後、0.4 ドル前後）。

- [ ] `TYPESAFE_API_KEY="$(cat ~/.config/typesafe/api-key)" npx --prefix tests/detour detour scenario --app tests/detour/app.mjs --runs 3 --jobs 4`
- [ ] 同じコマンドに `--no-look-around` を付けて流す
- [ ] `TYPESAFE_API_KEY="$(cat ~/.config/typesafe/api-key)" npx --prefix tests/detour detour chaos --app tests/detour/app.mjs --runs 3 --jobs 4`

届かなかった回を分けます（`docs/ui-brushup.md` の「3. 原因を切り分ける」）。

- [ ] 届かなかった回を 1 つずつ、道具の誤り、アプリの決まりどおり、Jev の読み取りの限り、アプリのバグ、画面の作りの問題に分け、この Issue に書く
- [ ] アプリのバグと、壊れ（`app-error` など）は、Issue を探すか作る
- [ ] 画面の作りの問題は、直すかを本人と決める（直すなら `docs/ui-brushup.md` の「4. 直し方を決める（本人と）」から）

残します。

- [ ] 3 つの結果を `docs/jev-runs.md` の「基準」に足し、前の基準と比べる。基準のあとの「記録」の表の行も読み、そのあとの直しで変わった目的は、その行と比べる（基準とだけ比べると、上がった・下がった理由が分からない）。`docs/jev-runs.md` の初めの決まりにある基準の記録の名前を、この回のものに替える
- [ ] 記録をコミットし、この Issue を閉じる
