月に 1 度の、Jev（detour-test の `scenario` と `chaos`）の確かめです（docs/development.md の「月に 1 度の Jev の確かめ」）。変更ごとには Jev を流さないので、ここで腰を据えて流します。キーは流すときだけ渡し、作り物のデータの画面だけを送ります（全体の CLAUDE.md）。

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
