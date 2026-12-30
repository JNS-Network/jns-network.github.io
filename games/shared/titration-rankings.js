(() => {
  "use strict";
  const api = "https://vjcnziwedgznkspfzoxt.supabase.co/functions/v1/titration-rankings";
  const publicKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZqY256aXdlZGd6bmtzcGZ6b3h0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcxNTc1MTQsImV4cCI6MjExMjczMzUxNH0.9bpaVziBM5FdzWPLEkEnNOa-BHf1Gct9BQwhlWfVho4";
  const apiHeaders = { apikey: publicKey, Authorization: "Bearer " + publicKey };
  const allowedGames = ["titration", "inso2025-e1-titration"];
  const game = window.JNSNetGame?.gameId;
  if (!allowedGames.includes(game)) return;

  const dialog = document.createElement("dialog");
  dialog.className = "titration-rank";
  dialog.setAttribute("aria-labelledby", "titration-rank-title");
  dialog.innerHTML = `
    <header><h2 id="titration-rank-title">オンラインランキング</h2><button type="button" data-close>閉じる</button></header>
    <form hidden>
      <label>ニックネーム（20文字以内）<input name="nickname" required maxlength="40" autocomplete="nickname"></label>
      <p>ニックネームと今回のスコアが公開されます。</p>
      <button type="submit">記録を登録</button>
    </form>
    <p role="status" data-registration></p>
    <p role="status" data-loading></p>
    <table><thead><tr><th>順位</th><th>ニックネーム</th><th>スコア</th></tr></thead><tbody></tbody></table>
    <button type="button" data-more hidden>続きを表示</button>`;
  document.body.append(dialog);
  const form = dialog.querySelector("form");
  const registration = dialog.querySelector("[data-registration]");
  const loading = dialog.querySelector("[data-loading]");
  const rows = dialog.querySelector("tbody");
  const more = dialog.querySelector("[data-more]");
  const submit = form.querySelector('button[type="submit"]');
  const endpoint = new URL(api);
  endpoint.searchParams.set("game", game);
  const format = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 1 });

  let run = null;
  let listing = null;
  let nextOffset = null;
  let snapshot = null;
  let previousScore = null;
  let rank = 0;
  window.addEventListener("jnsnet:result", event => {
    if (event.detail?.gameId !== game) return;
    run = {
      id: crypto.randomUUID(),
      ...(game === "titration" ? {
        scoringVersion: event.detail.version === "1.1.0" ? 2 : 1,
        rounds: event.detail.rounds.map(({ vb, veq }) => ({ vb, veq }))
      } : { measuredMl: event.detail.measuredMl, d50Est: event.detail.d50Est })
    };
  });

  async function list(append = false) {
    listing?.abort();
    const request = new AbortController();
    listing = request;
    loading.textContent = "読み込み中…";
    more.disabled = true;
    if (!append) {
      rows.replaceChildren();
      more.hidden = true;
      nextOffset = null;
      snapshot = null;
      previousScore = null;
      rank = 0;
    }
    const url = new URL(endpoint);
    const offset = nextOffset ?? 0;
    if (append) {
      url.searchParams.set("offset", offset);
      url.searchParams.set("snapshot", snapshot);
    }
    try {
      const response = await fetch(url, { headers: apiHeaders, signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]) });
      if (!response.ok) throw new Error("Ranking request failed");
      const page = await response.json();
      const { records } = page;
      if (listing !== request || request.signal.aborted) return;
      for (const [index, record] of records.entries()) {
        const row = rows.insertRow();
        if (record.score !== previousScore) {
          rank = offset + index + 1;
          previousScore = record.score;
        }
        row.insertCell().textContent = rank;
        row.insertCell().textContent = record.nickname;
        row.insertCell().textContent = format.format(record.score);
      }
      nextOffset = page.nextOffset ?? null;
      snapshot = page.snapshot ?? null;
      more.hidden = nextOffset === null;
      loading.textContent = rows.rows.length ? "" : "まだ記録がありません。";
    } catch {
      if (listing === request && !request.signal.aborted) loading.textContent = "ランキングを読み込めませんでした。";
    } finally {
      if (listing === request) more.disabled = false;
    }
  }

  more.addEventListener("click", () => list(true));
  document.querySelectorAll("[data-titration-ranking]").forEach(button => {
    button.addEventListener("click", () => {
      form.hidden = !button.hasAttribute("data-register") || !run;
      registration.textContent = "";
      dialog.showModal();
      list();
    });
  });
  dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => listing?.abort());
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const nickname = form.elements.nickname.value.trim();
    if (!run || !nickname || [...nickname].length > 20) {
      registration.textContent = "ニックネームを1〜20文字で入力してください。";
      return;
    }
    submit.disabled = true;
    try {
      const response = await fetch(api, {
        method: "POST",
        headers: { ...apiHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ game, nickname, run }),
        signal: AbortSignal.timeout(10000)
      });
      if (response.status !== 201 && response.status !== 409) throw new Error("Registration failed");
      registration.textContent = response.status === 201 ? "登録しました。" : "このプレイは登録済みです。";
      form.hidden = true;
      list();
    } catch {
      registration.textContent = "登録できませんでした。時間をおいて再度お試しください。";
    } finally {
      submit.disabled = false;
    }
  });
})();

