/* SAMS - shared helpers (teacher + student) */
(function () {
  const C = window.SAMS_CONFIG || {};
  const configured = C.SUPABASE_URL && !C.SUPABASE_URL.includes("YOUR-PROJECT") &&
                     C.SUPABASE_ANON_KEY && !C.SUPABASE_ANON_KEY.includes("PASTE");

  const sb = configured ? window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY) : null;

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const SESSION_TYPES = [
    { code: "theory", label: "Theory", category: "theory" },
    { code: "practical", label: "Practical", category: "practical" },
    { code: "tutorial", label: "Tutorial", category: "theory" },
    { code: "sdl", label: "SDL", category: "theory" },
    { code: "ece", label: "ECE", category: "practical" },
    { code: "aetcom", label: "AETCOM", category: "theory" }
  ];
  const typeLabel = (code, types = SESSION_TYPES) => (types.find((t) => t.code === code) || {}).label || code;

  // ----- dates (India time) -----
  const TZ = C.TIMEZONE || "Asia/Kolkata";
  function todayISO() {
    return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  }
  function monthRange(ym) { // "2026-12" -> [from, to]
    const [y, m] = ym.split("-").map(Number);
    const last = new Date(y, m, 0).getDate();
    return [`${ym}-01`, `${ym}-${String(last).padStart(2, "0")}`];
  }
  const thisMonth = () => todayISO().slice(0, 7);
  function fmtDate(iso) {
    if (!iso) return "";
    const d = new Date(iso.length <= 10 ? iso + "T00:00:00" : iso);
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  }
  function fmtDateTime(iso) {
    if (!iso) return "";
    return new Date(iso).toLocaleString("en-IN", { timeZone: TZ, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  }
  function monthLabel(ym) {
    const [y, m] = ym.split("-").map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  }

  // ----- UI helpers -----
  function toast(msg, kind = "info", ms = 3500) {
    let box = $("#toasts");
    if (!box) { box = document.createElement("div"); box.id = "toasts"; document.body.appendChild(box); }
    const t = document.createElement("div");
    t.className = "toast " + kind; t.textContent = msg;
    box.appendChild(t);
    setTimeout(() => t.remove(), ms);
  }

  // modal({title, body(html), actions:[{label, kind, onClick(close)}]})
  function modal({ title, body, actions = [], wide = false }) {
    const wrap = document.createElement("div");
    wrap.className = "modal-backdrop";
    wrap.innerHTML = `<div class="modal ${wide ? "wide" : ""}" role="dialog">
        <div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" data-x aria-label="Close">✕</button></div>
        <div class="modal-body">${body}</div>
        <div class="modal-foot"></div></div>`;
    const close = () => wrap.remove();
    $("[data-x]", wrap).onclick = close;
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
    const foot = $(".modal-foot", wrap);
    if (!actions.length) actions = [{ label: "Close", kind: "ghost", onClick: (c) => c() }];
    actions.forEach((a) => {
      const b = document.createElement("button");
      b.className = "btn " + (a.kind || "");
      b.textContent = a.label;
      b.onclick = async () => {
        b.disabled = true;
        try { await a.onClick(close, wrap); } catch (e) { toast(errMsg(e), "error"); }
        b.disabled = false;
      };
      foot.appendChild(b);
    });
    document.body.appendChild(wrap);
    const first = $("input,select,textarea", wrap); if (first) first.focus();
    return { el: wrap, close };
  }

  function errMsg(e) {
    if (!e) return "Unknown error";
    const m = e.message || e.error_description || e.msg || String(e);
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "No internet connection. Please check mobile data / Wi-Fi.";
    return m.replace(/^.*?ERROR:\s*/, "");
  }

  async function rpc(name, args = {}) {
    if (!sb) throw new Error("SAMS is not configured yet (see js/config.js).");
    const { data, error } = await sb.rpc(name, args);
    if (error) throw error;
    return data;
  }

  function options(list, valueKey, labelKey, selected, placeholder) {
    return (placeholder ? `<option value="">${esc(placeholder)}</option>` : "") +
      list.map((o) => `<option value="${esc(o[valueKey])}" ${String(o[valueKey]) === String(selected) ? "selected" : ""}>${esc(o[labelKey])}</option>`).join("");
  }

  const pct = (p, t) => (t > 0 ? Math.round((1000 * p) / t) / 10 : null);
  const pctText = (v) => (v === null || v === undefined ? "–" : v.toFixed(1) + "%");

  function download(filename, blob) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  const safeName = (s) => String(s).replace(/[^A-Za-z0-9 _.-]+/g, "").replace(/\s+/g, "_");

  function registerSW() {
    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    }
  }

  window.SAMS = { sb, configured, $, $$, esc, SESSION_TYPES, typeLabel, todayISO, monthRange, thisMonth,
    fmtDate, fmtDateTime, monthLabel, toast, modal, errMsg, rpc, options, pct, pctText, download, safeName, registerSW };
})();
