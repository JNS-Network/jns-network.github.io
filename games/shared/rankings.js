(() => {
  "use strict";
  const endpoint = "https://vjcnziwedgznkspfzoxt.supabase.co/functions/v1/game-rankings"; // Full Supabase game-rankings function URL.
  const neutronFrame = document.querySelector("iframe[data-neutron-rank-frame]");
  if (neutronFrame) {
    window.addEventListener("message", async event => {
      const data = event.data;
      const port = event.ports[0];
      if (event.source !== neutronFrame.contentWindow || event.origin !== "null" ||
          data?.type !== "jns-neutron-rankings" || !port) return;
      try {
        const url = new URL(endpoint);
        const method = data.method;
        const options = { method, signal: AbortSignal.timeout(12000) };
        if (method === "GET") {
          url.searchParams.set("game", "neutron");
          url.searchParams.set("mode", "standard");
        } else if (method === "POST" && typeof data.body === "string" && data.body.length <= 2048) {
          const { game } = JSON.parse(data.body);
          if (game !== "neutron") throw Error("Invalid game");
          options.headers = { "Content-Type": "application/json" };
          options.body = data.body;
        } else {
          throw Error("Invalid request");
        }
        const response = await fetch(url, options);
        port.postMessage({ status: response.status, body: await response.text() });
      } catch {
        port.postMessage({ status: 503, body: "" });
      } finally {
        port.close();
      }
    });
    return;
  }

  const embeddedNeutron = window.parent !== window && Boolean(document.getElementById("neutron-rank-view"));

  function rankRequest(url, options = {}) {
    if (!embeddedNeutron) return fetch(url, options);
    const { signal, body, method = "GET" } = options;
    return new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(signal.reason); return; }
      const channel = new MessageChannel();
      const abort = () => finish(() => reject(signal.reason));
      const timeout = setTimeout(() => finish(() => reject(Error("Ranking request timed out"))), 15000);
      function finish(settle) {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", abort);
        channel.port1.close();
        settle();
      }
      signal?.addEventListener("abort", abort, { once: true });
      channel.port1.onmessage = ({ data }) => {
        finish(() => resolve(new Response(data.body, { status: data.status })));
      };
      window.parent.postMessage({ type: "jns-neutron-rankings", method, body }, location.origin, [channel.port2]);
    });
  }

  const results = new Map();
  const decimal = new Intl.NumberFormat("ja-JP");
  let activeGame;
  let activeMode;
  let activeRun;
  let listRequest;

  const dialog = document.createElement("dialog");
  dialog.className = "rank-dialog";
  dialog.setAttribute("aria-labelledby", "rank-dialog-title");
  dialog.innerHTML = `
    <div class="rank-heading"><h2 id="rank-dialog-title">オンラインランキング</h2><button type="button" data-close>閉じる</button></div>
    <form data-register-form hidden>
      <label>ニックネーム <input name="nickname" autocomplete="nickname" required maxlength="40" aria-describedby="rank-public-note"></label>
      <p id="rank-public-note">ニックネーム（20文字以内）と今回の記録が公開されます。</p>
      <button type="submit">記録を登録</button>
    </form>
    <p role="status" data-register-status></p>
    <div class="rank-modes"><label>モード <select aria-label="ランキングのモード">
      <option value="normal">通常モード</option><option value="slow">ゆっくりモード</option>
    </select></label></div>
    <p role="status" data-list-status></p>
    <div class="rank-table"><table><thead><tr>
      <th scope="col">順位</th><th scope="col">ニックネーム</th><th scope="col" data-metric></th><th scope="col" data-detail></th>
    </tr></thead><tbody></tbody></table></div>`;
  const neutronStage = document.getElementById("neutron-rank-view")?.closest("#stage");
  (neutronStage || document.body).append(dialog);
  const modes = dialog.querySelector(".rank-modes");
  const modePicker = modes.querySelector("select");
  const form = dialog.querySelector("form");
  const body = dialog.querySelector("tbody");
  const listStatus = dialog.querySelector("[data-list-status]");
  const postStatus = dialog.querySelector("[data-register-status]");
  const submit = form.querySelector("button");
  const nickname = form.querySelector("input");

  function formatEnergy(mev) {
    const units = ["MeV", "GeV", "TeV", "PeV", "EeV", "ZeV", "YeV"];
    if (mev < 1) return decimal.format(mev * 1000) + " keV";
    let unit = 0;
    while (mev >= 1000 && unit < units.length - 1) {
      mev /= 1000;
      unit++;
    }
    return (mev >= 1000 ? mev.toExponential(2).replace("e+", "×10^") : decimal.format(mev)) + " " + units[unit];
  }

  async function list() {
    listRequest?.abort();
    body.replaceChildren();
    if (!endpoint) {
      listStatus.textContent = "ランキングは準備中です。";
      return;
    }
    const request = new AbortController();
    listRequest = request;
    const game = activeGame;
    const url = new URL(endpoint);
    url.searchParams.set("game", game);
    url.searchParams.set("mode", activeMode);
    listStatus.textContent = "読み込み中…";
    try {
      const response = await rankRequest(url, { signal: request.signal });
      if (!response.ok) throw Error("Request failed");
      const { records } = await response.json();
      if (request.signal.aborted) return;
      records.forEach((record, index) => {
        const row = body.insertRow();
        const values = game === "neutron"
          ? [index + 1, record.nickname, decimal.format(record.fissions), decimal.format(record.score)]
          : game === "radiation-dodge"
            ? [index + 1, record.nickname, decimal.format(record.score), (record.elapsed_ms / 1000).toFixed(1) + "秒"]
            : [index + 1, record.nickname, formatEnergy(record.energy), record.result];
        for (const value of values) row.insertCell().textContent = value;
      });
      listStatus.textContent = records.length ? "" : "登録された記録はまだありません。";
    } catch {
      if (!request.signal.aborted) listStatus.textContent = "ランキングを読み込めませんでした。";
    }
  }

  for (const button of document.querySelectorAll("[data-rankings]")) {
    button.addEventListener("click", () => {
      activeGame = button.dataset.rankings;
      activeRun = button.hasAttribute("data-register") ? results.get(activeGame) : undefined;
      activeMode = activeGame === "accelerator" ? activeRun?.mode ?? "normal" : "standard";
      if (activeGame === "accelerator") modePicker.value = activeMode;
      modes.hidden = activeGame !== "accelerator";
      form.hidden = !activeRun || !endpoint;
      postStatus.textContent = "";
      submit.disabled = false;
      dialog.querySelector("[data-metric]").textContent = activeGame === "neutron" ? "総分裂回数" : activeGame === "radiation-dodge" ? "スコア" : "到達エネルギー";
      dialog.querySelector("[data-detail]").textContent = activeGame === "neutron" ? "スコア" : activeGame === "radiation-dodge" ? "生存時間" : "結果";
      dialog.showModal();
      list();
    });
  }

  modePicker.addEventListener("change", () => {
    activeMode = modePicker.value;
    list();
  });
  dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => listRequest?.abort());

  async function register(event) {
    event.preventDefault();
    if (!activeRun || submit.disabled) return;
    const name = nickname.value.trim();
    if (!name || [...name].length > 20) {
      postStatus.textContent = "ニックネームを1〜20文字で入力してください。";
      return;
    }
    const run = activeRun;
    const game = activeGame;
    submit.disabled = true;
    postStatus.textContent = "登録中…";
    try {
      const response = await rankRequest(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ game, nickname: name, run }),
      });
      if (activeRun !== run || !dialog.open) return;
      if (response.ok || response.status === 409) {
        postStatus.textContent = response.ok ? "ランキングに登録しました。" : "この記録は登録済みです。";
        form.hidden = true;
        if (game === "accelerator") modePicker.value = activeMode = run.mode;
        list();
        return;
      }
      postStatus.textContent = response.status === 422 ? "この記録を確認できませんでした。" : "登録できませんでした。もう一度お試しください。";
    } catch {
      if (activeRun === run && dialog.open) postStatus.textContent = "登録できませんでした。もう一度お試しください。";
    } finally {
      if (activeRun === run && dialog.open) submit.disabled = false;
    }
  }
  form.addEventListener("submit", register);
  if (embeddedNeutron) {
    submit.addEventListener("click", register);
    nickname.addEventListener("keydown", event => {
      if (event.key === "Enter") register(event);
    });
  }
  window.jnsRankings = { setResult(game, result) { results.set(game, result); } };
})();
