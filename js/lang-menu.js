// PC の右上の言語の切り替え: 「🌐 Language ⌄」のボタン。押すと、小さな一覧(日本語 / English / Tiếng Việt)が開く
//   ・PC(画面の幅が 900px 以上)だけ。スマホは、これまで通りの「日本語 ⌄」の選択(#lang-select)
//   ・選ぶと、#lang-select の値を変えて、これまでと同じ「言語が変わったとき」の処理を動かす
//     (言語を切り替える仕組みそのものは変えない)
(function setupLangMenu() {
  const select = document.getElementById("lang-select");
  if (!select) return;

  const LANGS = [
    { value: "ja", label: "日本語" },
    { value: "en", label: "English" },
    { value: "vi", label: "Tiếng Việt" },
  ];
  const GLOBE =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/></svg>';
  const CARET =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
  const CHECK =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

  const wrap = document.createElement("div");
  wrap.className = "lang-menu";
  wrap.innerHTML =
    `<button type="button" class="lang-menu-btn" aria-haspopup="true" aria-expanded="false">${GLOBE}<span>Language</span>${CARET}</button>` +
    `<ul class="lang-menu-list" role="menu" hidden></ul>`;
  select.insertAdjacentElement("afterend", wrap);

  const btn = wrap.querySelector(".lang-menu-btn");
  const list = wrap.querySelector(".lang-menu-list");

  function renderList() {
    list.innerHTML = LANGS.map(
      (l) =>
        `<li role="none"><button type="button" role="menuitemradio" aria-checked="${select.value === l.value}" ` +
        `class="lang-menu-item${select.value === l.value ? " is-on" : ""}" data-lang="${l.value}" lang="${l.value}">` +
        `<span>${l.label}</span>${select.value === l.value ? CHECK : ""}</button></li>`
    ).join("");
  }
  function open(on) {
    if (on) renderList();
    list.hidden = !on;
    btn.setAttribute("aria-expanded", String(on));
    wrap.classList.toggle("is-open", on);
  }

  btn.addEventListener("click", () => open(list.hidden));
  list.addEventListener("click", (event) => {
    const item = event.target.closest("[data-lang]");
    if (!item) return;
    open(false);
    if (select.value === item.dataset.lang) return;
    select.value = item.dataset.lang;
    select.dispatchEvent(new Event("change", { bubbles: true })); // これまでと同じ、言語を切り替える処理を動かす
  });
  // 一覧の外を押す・Esc キーで閉じる
  document.addEventListener("click", (event) => {
    if (!list.hidden && !wrap.contains(event.target)) open(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !list.hidden) {
      open(false);
      btn.focus();
    }
  });
})();
