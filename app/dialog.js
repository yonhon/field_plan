// お知らせの窓。ブラウザー標準の alert は文を選んでコピーできないので、ページの中の窓で出す。
// 文はマウスで選べて、「文をコピー」でもコピーできる。文字の入力は、標準の窓のまま。日の入力は、日付の欄のある窓（askDate）。
// 消す操作の確認も、ページの中の窓で出す（confirmDelete）。
import { draw } from "./draw.js";
import { escapeHtml } from "./html.js";

let box = null;

// 開いているお知らせと確かめの窓（開いた順）。入力の窓を開いているときにブラウザーの「戻る」を押すと、
// 入力の窓を閉じる前に、いちばん上のこの窓だけを閉じる（log-view.js の handleLogDialogPop。
// 閉じるときの確かめを重ねると、入力の窓が閉じたあとに下の確かめが残り、押すと例外になった。#16、#19）
const stack = [];

// 窓を開いて、stack に入れる。閉じたら外す
export function showOnTop(dialog) {
  stack.push(dialog);
  dialog.addEventListener(
    "close",
    () => {
      const index = stack.indexOf(dialog);
      if (index >= 0) {
        stack.splice(index, 1);
      }
    },
    { once: true }
  );
  dialog.showModal();
}

// いちばん上のお知らせか確かめの窓を、キャンセルとして閉じる（確かめの答えは、Esc で閉じたときと同じ）。閉じたら true
export function closeTopDialog() {
  const top = stack.at(-1);
  if (!top) {
    return false;
  }
  top.close();
  return true;
}

function build() {
  box = document.createElement("dialog");
  box.className = "notice";
  draw(
    box,
    '<p class="notice-text"></p>' +
    '<div class="row"><button class="primary-btn" data-action="close">OK</button>' +
    '<button class="text-btn" data-action="copy">文をコピー</button></div>'
  );
  box.addEventListener("click", async (event) => {
    const action = event.target.dataset.action;
    if (action === "close") {
      box.close();
    } else if (action === "copy") {
      const text = box.querySelector(".notice-text").textContent;
      try {
        await navigator.clipboard.writeText(text);
        event.target.textContent = "コピーしました";
      } catch {
        // 上の方法を許していないブラウザーでは、文を選んで、古い方法でコピーする。
        // それも通らなければ、文を選んだ状態のままにして、手でコピーできるようにする
        getSelection().selectAllChildren(box.querySelector(".notice-text"));
        if (document.execCommand("copy")) {
          event.target.textContent = "コピーしました";
        }
      }
    }
  });
  document.body.append(box);
}

export function notify(message) {
  if (!box) {
    build();
  }
  // 続けて呼ばれたら、前の文の下に足す
  const text = box.querySelector(".notice-text");
  text.textContent = box.open ? `${text.textContent}\n\n${message}` : message;
  box.querySelector('[data-action="copy"]').textContent = "文をコピー";
  if (!box.open) {
    showOnTop(box);
  }
}

// 保存の失敗を窓で知らせる。保存の状態の文字は、ほかの保存が終わると上書きされるので、それだけでは気づけない
export function notifySaveFailed(error) {
  notify(`保存できませんでした。画面の内容が、保存された内容と違っているかもしれません。再読み込みして確かめてください。\n${error.message}`);
}

// 消す操作の確認。ブラウザー標準の confirm は OK が初めから選ばれていて、Enter やスペースを押すと
// 見えないうちに OK になるので使わない。初めは「キャンセル」を選んでおき、「削除する」は
// マウスか指で押したときだけ受け付ける。消すものの名前は太字で出す。返り値は、消してよいとき true
export function confirmDelete(message, name) {
  return confirmAction({ message, name, action: "削除する" });
}

// いくつかの中から 1 つを選ぶ確認。choices は [{ action, label, danger }]。左から並べ、初めは最初のものを選んでおく。
// danger のボタン（取り返しにくい操作）は、confirmAction と同じく、マウスか指で押したときだけ受け付ける。
// 返り値は、押したボタンの action。Esc で閉じたときは null
export function chooseAction({ message, choices }) {
  const dialog = document.createElement("dialog");
  dialog.className = "notice";
  draw(
    dialog,
    '<p class="notice-text"></p><div class="row">' +
      choices.map((choice) => `<button class="${choice.danger ? "danger-btn" : "text-btn"}" data-action="${escapeHtml(choice.action)}">${escapeHtml(choice.label)}</button>`).join("") +
      "</div>"
  );
  dialog.querySelector(".notice-text").textContent = message;
  document.body.append(dialog);
  return new Promise((resolve) => {
    let chosen = null;
    dialog.addEventListener("click", (event) => {
      const choice = choices.find((item) => item.action === event.target.closest("[data-action]")?.dataset.action);
      // キーボードで押されたボタンの click は detail が 0 になる
      if (choice && (!choice.danger || event.detail > 0)) {
        chosen = choice.action;
        dialog.close();
      }
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(chosen);
    });
    showOnTop(dialog);
    dialog.querySelector("[data-action]").focus();
  });
}

// 取り返しにくい操作の確認。作りは confirmDelete と同じで、ボタンの文を選べる
export function confirmAction({ message, name = "", action, cancel = "キャンセル" }) {
  const dialog = document.createElement("dialog");
  dialog.className = "notice";
  draw(
    dialog,
    '<p class="notice-text"></p><p class="notice-target"></p>' +
    '<div class="row"><button class="text-btn" data-action="cancel"></button>' +
    '<button class="danger-btn" data-action="delete"></button></div>'
  );
  dialog.querySelector(".notice-text").textContent = message;
  dialog.querySelector(".notice-target").textContent = name;
  dialog.querySelector(".notice-target").hidden = !name;
  dialog.querySelector('[data-action="cancel"]').textContent = cancel;
  dialog.querySelector('[data-action="delete"]').textContent = action;
  document.body.append(dialog);
  return new Promise((resolve) => {
    dialog.addEventListener("click", (event) => {
      const action = event.target.dataset.action;
      // キーボードで押されたボタンの click は detail が 0 になる
      if (action === "cancel" || (action === "delete" && event.detail > 0)) {
        dialog.returnValue = action;
        dialog.close();
      }
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "delete");
    });
    showOnTop(dialog);
    dialog.querySelector('[data-action="cancel"]').focus();
  });
}

// 日を 1 つ選ぶ窓。value は初めに入れておく日（YYYY-MM-DD）。返り値は、選んだ日。キャンセルか Esc で閉じたとき、日が空のときは null
export function askDate({ message, name = "", value, action, cancel = "キャンセル" }) {
  const dialog = document.createElement("dialog");
  dialog.className = "notice";
  draw(
    dialog,
    '<p class="notice-text"></p><p class="notice-target"></p>' +
      '<p><input type="date" name="date" /></p>' +
      '<div class="row"><button class="text-btn" data-action="cancel"></button>' +
      '<button class="primary-btn" data-action="ok"></button></div>'
  );
  dialog.querySelector(".notice-text").textContent = message;
  dialog.querySelector(".notice-target").textContent = name;
  dialog.querySelector(".notice-target").hidden = !name;
  dialog.querySelector('[data-action="cancel"]').textContent = cancel;
  dialog.querySelector('[data-action="ok"]').textContent = action;
  const input = dialog.querySelector('input[name="date"]');
  input.value = value || "";
  document.body.append(dialog);
  return new Promise((resolve) => {
    let chosen = null;
    dialog.addEventListener("click", (event) => {
      const pressed = event.target.dataset.action;
      if (pressed === "ok") {
        chosen = input.value || null;
        dialog.close();
      } else if (pressed === "cancel") {
        dialog.close();
      }
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(chosen);
    });
    showOnTop(dialog);
    input.focus();
  });
}
