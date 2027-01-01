/* SAMS - Teacher / Admin dashboard - VERSION 15 (1 Jan 2027: live roll-number grid) */
(function () {
  const S = window.SAMS;
  const { sb, $, $$, esc, toast, modal, rpc, options, pct, pctText, fmtDate, fmtDateTime } = S;
  const app = $("#app");

  const state = {
    me: null, departments: [], batches: [], types: S.SESSION_TYPES,
    settings: {}, tab: "attend", live: null, clockOffset: 0
  };

  // ================================================================ boot
  // Password-reset links from the email open SAMS with "#...type=recovery" (or an error if the link expired)
  const RECOVERY = /type=recovery/.test(location.hash);
  const LINK_ERR = /error_code=([^&]+)/.exec(location.hash);
  let recoveryShown = false;

  async function boot() {
    S.registerSW();
    if (!S.configured) return renderNotConfigured();
    sb.auth.onAuthStateChange((ev) => { if (ev === "PASSWORD_RECOVERY" && !recoveryShown) renderNewPassword("recovery"); });
    if (LINK_ERR) {
      history.replaceState(null, "", location.pathname + location.search);
      return renderLogin("This password-reset link has expired or was already used. Click \u201cForgot password?\u201d to get a new link, or ask the SAMS administrator for a temporary password.");
    }
    if (RECOVERY) {
      for (let i = 0; i < 20 && !recoveryShown; i++) {     // wait until the link has signed the user in
        const { data } = await sb.auth.getSession();
        if (data.session) return recoveryShown || renderNewPassword("recovery");
        await new Promise((r) => setTimeout(r, 250));
      }
      if (!recoveryShown) return renderLogin("The password-reset link could not be used. Please request a new one.");
      return;
    }
    const { data } = await sb.auth.getSession();
    if (!data.session) return renderLogin();
    await afterLogin();
  }

  function renderNotConfigured() {
    app.innerHTML = `<div class="auth-card"><img src="icons/sams-192.png" class="logo" alt="">
      <h1>SAMS setup needed</h1>
      <p>Open <b>js/config.js</b> and paste your Supabase project URL and anon key.
      Follow <b>README.md</b> (step 2) for the 10-minute free setup.</p></div>`;
  }

  async function afterLogin() {
    const { data: u } = await sb.auth.getUser();
    if (!u.user) return renderLogin();
    const { data: me } = await sb.from("staff").select("*").eq("user_id", u.user.id).maybeSingle();
    if (!me) return renderCompleteProfile(u.user);
    state.me = me;
    if (me.status !== "active") return renderPending(me);
    if (me.must_change_password) return renderNewPassword("forced");
    await loadMasters();
    renderShell();
  }

  async function loadMasters() {
    const [d, b, s] = await Promise.all([
      sb.from("departments").select("*").order("name"),
      sb.from("batches").select("*").order("name", { ascending: false }),
      sb.from("app_settings").select("*")
    ]);
    state.departments = d.data || [];
    state.batches = b.data || [];
    state.settings = Object.fromEntries((s.data || []).map((r) => [r.key, r.value]));
    if (Array.isArray(state.settings.session_types)) state.types = state.settings.session_types;
  }

  // ================================================================ auth screens
  function renderLogin(msg) {
    app.innerHTML = `<div class="auth-card">
      <img src="icons/sams-192.png" class="logo" alt="SAMS">
      <h1>Smart Attendance<br>Management System</h1>
      <p class="muted">Faculty login</p>
      ${msg ? `<div class="note">${esc(msg)}</div>` : ""}
      <form id="f">
        <label>Email<input name="email" type="email" required autocomplete="username"></label>
        <label>Password<input name="password" type="password" required autocomplete="current-password"></label>
        <button class="btn primary block">Log in</button>
      </form>
      <p class="small"><a href="#" id="toForgot">Forgot password?</a></p>
      <p class="small">New faculty? <a href="#" id="toSignup">Create a faculty account</a></p>
      <p class="small muted">Students: open <a href="student.html">student.html</a> on your phone.</p>
    </div>`;
    $("#toSignup").onclick = (e) => { e.preventDefault(); renderSignup(); };
    $("#toForgot").onclick = (e) => { e.preventDefault(); renderForgot(); };
    $("#f").onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const { error } = await sb.auth.signInWithPassword({ email: f.get("email").trim(), password: f.get("password") });
      if (error) return toast(S.errMsg(error), "error");
      afterLogin();
    };
  }

  // ---------------------------------------------------------------- passwords
  function renderForgot() {
    app.innerHTML = `<div class="auth-card">
      <img src="icons/sams-192.png" class="logo" alt="SAMS">
      <h1>Forgot password</h1>
      <p class="small muted">Enter the email of your SAMS faculty account. A link to set a new password will be sent to it.</p>
      <form id="f"><label>Email<input name="email" type="email" required autocomplete="username"></label>
        <button class="btn primary block">Send reset link</button></form>
      <div class="note small"><b>No email?</b> Check the Spam folder. If it still does not arrive, ask the SAMS administrator to give you a
        <b>temporary password</b> (Administration → Staff accounts). You will choose your own password after logging in with it.</div>
      <p class="small"><a href="#" id="back">Back to login</a></p></div>`;
    $("#back").onclick = (e) => { e.preventDefault(); renderLogin(); };
    $("#f").onsubmit = async (e) => {
      e.preventDefault();
      const email = new FormData(e.target).get("email").trim();
      const btn = $("#f button"); btn.disabled = true;
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
      btn.disabled = false;
      if (error) {
        const m = S.errMsg(error);
        return toast(/rate limit/i.test(m) ? "Too many reset emails were sent in the last hour. Try again later, or ask the administrator for a temporary password." : m, "error", 8000);
      }
      renderLogin(`If ${email} has a SAMS account, an email with a reset link has been sent. Open the link on this computer (check Spam too). The link works once.`);
    };
  }

  // mode: "recovery" (opened from the email link) or "forced" (after a temporary password from the administrator)
  function renderNewPassword(mode) {
    recoveryShown = true;
    app.innerHTML = `<div class="auth-card">
      <img src="icons/sams-192.png" class="logo" alt="SAMS">
      <h1>Set a new password</h1>
      <p class="small muted">${mode === "forced" ? "You logged in with a temporary password from the administrator. Please choose your own password now." : "Choose a new password for your SAMS faculty account."}</p>
      <form id="f">
        <label>New password (min 8 characters)<input name="p1" type="password" minlength="8" required autocomplete="new-password"></label>
        <label>Repeat new password<input name="p2" type="password" minlength="8" required autocomplete="new-password"></label>
        <button class="btn primary block">Save new password</button></form>
      ${mode === "forced" ? `<p class="small"><a href="#" id="lo">Log out</a></p>` : ""}</div>`;
    const lo = $("#lo"); if (lo) lo.onclick = (e) => { e.preventDefault(); logout(); };
    $("#f").onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      if (f.get("p1") !== f.get("p2")) return toast("The two passwords are not the same", "warn");
      const { error } = await sb.auth.updateUser({ password: f.get("p1") });
      if (error) return toast(/different from the old/i.test(S.errMsg(error)) ? "Please choose a password different from the old one." : S.errMsg(error), "error", 7000);
      try { await rpc("staff_password_changed"); } catch (er) { /* account may still be pending */ }
      history.replaceState(null, "", location.pathname + location.search);
      toast("Password changed. Use the new password next time you log in.", "success", 6000);
      afterLogin();
    };
  }

  // logged-in staff member changes own password (current password is checked first)
  function changePasswordModal() {
    modal({
      title: "Change password",
      body: `<label>Current password<input id="cp0" type="password" autocomplete="current-password"></label>
        <label>New password (min 8 characters)<input id="cp1" type="password" minlength="8" autocomplete="new-password"></label>
        <label>Repeat new password<input id="cp2" type="password" minlength="8" autocomplete="new-password"></label>`,
      actions: [{ label: "Cancel", kind: "ghost", onClick: (c) => c() }, { label: "Change password", kind: "primary", onClick: async (c, el) => {
        const p0 = $("#cp0", el).value, p1 = $("#cp1", el).value, p2 = $("#cp2", el).value;
        if (p1.length < 8) return toast("The new password must have at least 8 characters", "warn");
        if (p1 !== p2) return toast("The two new passwords are not the same", "warn");
        if (p1 === p0) return toast("The new password must be different from the current one", "warn");
        const chk = await sb.auth.signInWithPassword({ email: state.me.email, password: p0 });
        if (chk.error) return toast("Current password is not correct", "error");
        const { error } = await sb.auth.updateUser({ password: p1 });
        if (error) return toast(S.errMsg(error), "error");
        try { await rpc("staff_password_changed"); } catch (er) { /* ignore */ }
        toast("Password changed", "success"); c();
      } }]
    });
  }

  // administrator gives a staff member a temporary password (no email needed)
  function tempPasswordModal(u) {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
    const rnd = crypto.getRandomValues(new Uint32Array(10));
    const gen = Array.from(rnd, (n) => chars[n % chars.length]).join("");
    modal({
      title: `Temporary password – ${u.full_name}`,
      body: `<p class="small">Use this when <b>${esc(u.full_name)}</b> (${esc(u.email)}) has forgotten the password. Give the temporary password to them
        <b>in person or by phone</b>. At the next login SAMS will ask them to choose their own password. They are logged out on other devices.</p>
        <label>Temporary password<input id="tp" value="${gen}" minlength="8"></label>`,
      actions: [{ label: "Cancel", kind: "ghost", onClick: (c) => c() }, { label: "Set temporary password", kind: "primary", onClick: async (c, el) => {
        const pw = $("#tp", el).value.trim();
        if (pw.length < 8) return toast("At least 8 characters", "warn");
        await rpc("admin_set_staff_password", { p_user: u.user_id, p_password: pw });
        c();
        modal({ title: "Temporary password set", body: `<p>Tell <b>${esc(u.full_name)}</b>:</p>
          <p>Email: <b>${esc(u.email)}</b><br>Temporary password: <b class="mono" style="font-size:1.2em">${esc(pw)}</b></p>
          <p class="small muted">They must change it at the first login. This action is recorded (the password itself is not stored).</p>` });
      } }]
    });
  }

  async function renderSignup() {
    let depts = [];
    try { depts = await rpc("public_departments"); } catch (e) { /* first run: none */ }
    app.innerHTML = `<div class="auth-card">
      <img src="icons/sams-192.png" class="logo" alt="SAMS">
      <h1>Create faculty account</h1>
      <p class="small muted">The first account created becomes the Administrator. Later accounts need admin approval.</p>
      <form id="f">
        <label>Full name<input name="name" required></label>
        <label>Email<input name="email" type="email" required></label>
        <label>Mobile<input name="mobile" inputmode="tel"></label>
        <label>Department<select name="dept" ${depts.length ? "required" : ""}>${options(depts, "id", "name", "", depts.length ? "Select your department" : "(admin will add departments)")}</select></label>
        <label>Password (min 8)<input name="password" type="password" minlength="8" required></label>
        <button class="btn primary block">Create account</button>
      </form>
      <p class="small"><a href="#" id="back">Back to login</a></p></div>`;
    $("#back").onclick = (e) => { e.preventDefault(); renderLogin(); };
    $("#f").onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const profile = { name: f.get("name").trim(), mobile: f.get("mobile").trim(), dept: f.get("dept") || null };
      localStorage.setItem("sams_pending_profile", JSON.stringify(profile));
      const { data, error } = await sb.auth.signUp({ email: f.get("email").trim(), password: f.get("password") });
      if (error) return toast(S.errMsg(error), "error");
      if (!data.session) return renderLogin("Account created. If an email confirmation link was sent, confirm it, then log in.");
      afterLogin();
    };
  }

  function renderCompleteProfile(user) {
    const saved = JSON.parse(localStorage.getItem("sams_pending_profile") || "null");
    const finish = async (p) => {
      const r = await rpc("register_staff", { p_name: p.name, p_mobile: p.mobile || null, p_department_id: p.dept ? Number(p.dept) : null });
      localStorage.removeItem("sams_pending_profile");
      if (r.role === "admin") toast("You are the Administrator of this SAMS installation.", "success", 6000);
      afterLogin();
    };
    if (saved && saved.name) return finish(saved).catch((e) => toast(S.errMsg(e), "error"));
    app.innerHTML = `<div class="auth-card"><h1>Complete your profile</h1>
      <form id="f"><label>Full name<input name="name" required></label>
      <label>Mobile<input name="mobile"></label><button class="btn primary block">Save</button></form></div>`;
    $("#f").onsubmit = (e) => { e.preventDefault(); const f = new FormData(e.target);
      finish({ name: f.get("name"), mobile: f.get("mobile") }).catch((er) => toast(S.errMsg(er), "error")); };
  }

  function renderPending(me) {
    app.innerHTML = `<div class="auth-card"><img src="icons/sams-192.png" class="logo" alt="">
      <h1>Awaiting approval</h1>
      <p>Hello ${esc(me.full_name)}, your faculty account is <b>${esc(me.status)}</b>.
      Please ask the SAMS administrator to approve it.</p>
      <button class="btn" id="re">Check again</button> <button class="btn ghost" id="lo">Log out</button></div>`;
    $("#re").onclick = afterLogin;
    $("#lo").onclick = logout;
  }

  async function logout() { stopLive(); await sb.auth.signOut(); renderLogin(); }

  // ================================================================ shell
  const TABS = [
    { id: "attend", label: "Take attendance", icon: "▣", roles: ["admin", "faculty"] },
    { id: "sessions", label: "Sessions & corrections", icon: "☰", roles: ["admin", "faculty", "viewer"] },
    { id: "reports", label: "Reports", icon: "▤", roles: ["admin", "faculty", "viewer"] },
    { id: "students", label: "Students & devices", icon: "☺", roles: ["admin"] },
    { id: "groups", label: "Practical groups", icon: "▦", roles: ["admin", "faculty"] },
    { id: "prior", label: "Old attendance (before SAMS)", icon: "⏮", roles: ["admin", "faculty", "viewer"] },
    { id: "audit", label: "Audit trail", icon: "⚑", roles: ["admin", "faculty", "viewer"] },
    { id: "admin", label: "Administration", icon: "⚙", roles: ["admin"] }
  ];
  const ROLE_LABEL = { admin: "Administrator", faculty: "Faculty", viewer: "Dean office viewer" };

  // ----- role helpers -----
  const role = () => state.me.role;
  const isAdminRole = () => role() === "admin";
  const isViewer = () => role() === "viewer";
  // departments this user may SEE
  function viewDepts() {
    if (role() === "admin") return state.departments;
    if (role() === "viewer" && !state.me.department_id) return state.departments;
    return state.departments.filter((d) => d.id === state.me.department_id);
  }
  // departments this user may TAKE / CORRECT attendance for
  function takeDepts() {
    if (role() === "admin") return state.departments;
    if (role() === "faculty") return state.departments.filter((d) => d.id === state.me.department_id);
    return [];
  }
  const canTake = (deptId) => takeDepts().some((d) => d.id === Number(deptId));
  // practical groups (sub-batches)
  const grp = (g) => (g ? String(g).trim().toUpperCase() : "");
  const applies = (sessionGroup, studentGroup) => !grp(sessionGroup) || grp(sessionGroup) === grp(studentGroup);
  const groupLabel = (g) => (grp(g) ? `Group ${grp(g)}` : "Whole batch");
  const canCombined = () => role() === "admin" || (role() === "viewer" && !state.me.department_id);

  function renderShell() {
    const myTabs = TABS.filter((t) => t.roles.includes(role()));
    if (!myTabs.some((t) => t.id === state.tab)) state.tab = myTabs.some((t) => t.id === "reports") && isViewer() ? "reports" : myTabs[0].id;
    app.innerHTML = `<div class="layout">
      <aside class="side">
        <div class="brand"><img src="icons/sams-192.png" alt=""><div><b>SAMS</b><span>${esc(state.settings.institution_name || "")}</span></div></div>
        <nav>${myTabs.map((t) =>
          `<a href="#" data-tab="${t.id}" class="${state.tab === t.id ? "active" : ""}"><span>${t.icon}</span>${t.label}</a>`).join("")}
          ${isViewer() ? "" : `<a href="#" id="shareLink" class="share-link"><span>⇪</span>Share student / parent link</a>`}</nav>
        <div class="who"><b>${esc(state.me.full_name)}</b><span>${esc(ROLE_LABEL[role()] || role())}
          ${state.me.department_id ? " · " + esc(deptName(state.me.department_id)) : isViewer() ? " · All departments" : ""}</span>
          <button class="btn ghost small" id="chpw">Change password</button> <button class="btn ghost small" id="logout">Log out</button>
          <span class="small" style="opacity:.6;display:block;margin-top:.3rem">SAMS version 15</span></div>
      </aside>
      <main id="main"></main></div>`;
    $$("[data-tab]").forEach((a) => (a.onclick = (e) => {
      e.preventDefault();
      if (state.live && a.dataset.tab !== "attend") { stopLive(); toast("Attendance left open – resume it from 'Take attendance'.", "warn", 5000); }
      state.tab = a.dataset.tab; renderShell();
    }));
    $("#logout").onclick = logout;
    $("#chpw").onclick = changePasswordModal;
    const sl = $("#shareLink"); if (sl) sl.onclick = (e) => { e.preventDefault(); shareStudentLink(); };
    const views = { attend: viewAttend, sessions: viewSessions, reports: viewReports, students: viewStudents, groups: viewGroups, prior: viewPrior, audit: viewAudit, admin: viewAdmin };
    (views[state.tab] || viewAttend)();
  }

  const deptName = (id) => (state.departments.find((d) => d.id === Number(id)) || {}).name || "";
  const batchName = (id) => (state.batches.find((b) => b.id === Number(id)) || {}).name || "";
  const typeLabel = (c) => S.typeLabel(c, state.types);
  const activeBatches = () => state.batches.filter((b) => b.active);

  // mode "take" = departments where the user may take attendance; "view" = departments the user may see
  function deptSelect(name = "dept", selected, mode = "view", withCombined = false) {
    const list = mode === "take" ? takeDepts() : viewDepts();
    const def = selected ?? state.me.department_id ?? (withCombined || !list.length ? null : list[0].id);
    const combined = withCombined && canCombined() && list.length > 1 ? `<option value="ALL">All departments (combined)</option>` : "";
    return `<select name="${name}" required>${list.length > 1 ? `<option value="">Select department</option>` : ""}${combined}${options(list, "id", "name", def)}</select>`;
  }
  const batchSelect = (name = "batch", selected) =>
    `<select name="${name}" required>${options(activeBatches(), "id", "name", selected ?? (activeBatches()[0] || {}).id, "Select batch")}</select>`;
  // session types usable for a department: active, and for all departments or this department
  const typesFor = (deptId) => state.types.filter((t) => t.active !== false && (!t.department_id || Number(t.department_id) === Number(deptId)));
  // attendances one class of this type counts as by default (set in Administration), e.g. practical = 2
  const perClass = (code) => Math.max(1, Math.min(6, Number((state.types.find((t) => t.code === code) || {}).per_class) || 1));
  const wSel = (name, sel) => `<select name="${name}">${[1, 2, 3, 4, 5, 6].map((n) => `<option value="${n}" ${n === sel ? "selected" : ""}>${n} attendance${n > 1 ? "s" : ""}${n > 1 ? ` (${n}-hour class)` : ""}</option>`).join("")}</select>`;
  const wTag = (w) => (Number(w) > 1 ? ` <span class="tag open">×${w}</span>` : "");
  const typeSelect = (name = "type", selected, deptId) =>
    `<select name="${name}" required>${options(deptId ? typesFor(deptId) : state.types.filter((t) => t.active !== false), "code", "label", selected || "theory")}</select>`;

  function needMasters(main) {
    if (role() === "faculty" && !state.me.department_id) {
      main.innerHTML = `<div class="card"><h2>No department assigned</h2><p>Your faculty account does not have a department yet.
        Please ask the SAMS administrator to assign your department in <b>Administration → Faculty accounts</b>.</p></div>`;
      return true;
    }
    if (state.departments.length && !viewDepts().length) {
      main.innerHTML = `<div class="card"><h2>No department access</h2><p>Please ask the SAMS administrator to check your account.</p></div>`;
      return true;
    }
    if (!state.departments.length || !state.batches.length) {
      main.innerHTML = `<div class="card"><h2>Welcome to SAMS</h2><p>Before taking attendance, the administrator must add at least one
        <b>department</b> and one <b>MBBS batch</b>, then import the student list.</p>
        ${state.me.role === "admin" ? `<button class="btn primary" id="goAdmin">Open Administration</button>` : ""}</div>`;
      const g = $("#goAdmin"); if (g) g.onclick = () => { state.tab = "admin"; renderShell(); };
      return true;
    }
    return false;
  }


  // ================================================================ SHARE STUDENT LINK
  function studentLink(page = "student.html") {
    const u = new URL(location.href);
    u.hash = ""; u.search = "";
    u.pathname = u.pathname.replace(/[^/]*$/, "") + page;
    return u.href;
  }

  function shareStudentLink(who = "student") {
    const parent = who === "parent";
    const link = studentLink(parent ? "parent.html" : "student.html");
    const inst = state.settings.institution_name || "";
    const msg = parent ? `*SAMS Parent – see your ward's attendance${inst ? " (" + inst + ")" : ""}*
1. Open this link: ${link}
2. Android (Chrome): tap ⋮ → *Add to Home screen / Install app*. iPhone (Safari): Share → *Add to Home Screen*.
3. Tap *New registration*: enter your name, *your mobile number or email as given to the college*, your ward's batch and roll number, and create a password.
4. You can then see daily attendance and the monthly report, and you will get alerts if your ward is absent on more than ${state.settings.parent_absent_days ?? 5} consecutive class days or monthly attendance falls below ${state.settings.parent_alert_pct ?? 75}%.
More than one child in the college? Use *Profile → Add child*.` : `*SAMS – Attendance App${inst ? " (" + inst + ")" : ""}*
1. Open this link on *your own phone*: ${link}
2. Android (Chrome): tap ⋮ → *Add to Home screen / Install app*.
   iPhone (Safari): tap Share → *Add to Home Screen*, then open SAMS from the new icon.
3. Open SAMS → *New registration* → select batch, enter roll number, *the mobile number given to the college*, and create a password. (Email is not accepted.)
4. This phone becomes your registered device – attendance can be marked only from it.
5. In class: tap *Scan QR* and scan the code shown on the screen.
6. Next time, log in with your mobile number and password.
⚠️ Only mobile phones can be used – not tablets or computers. Do not register on a friend's phone. Changing your phone later needs teacher approval.`;
    const qr = window.qrcode(0, "M"); qr.addData(link); qr.make();
    const svg = qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
    const copy = async (text, what) => {
      try { await navigator.clipboard.writeText(text); toast(what + " copied", "success"); }
      catch (e) { prompt("Copy this:", text); }
    };
    const m = modal({
      title: parent ? "Share the parent app" : "Share the student app", wide: true,
      body: `<div class="seg" style="max-width:360px"><button class="${parent ? "" : "on"}" data-who="student">Student app</button><button class="${parent ? "on" : ""}" data-who="parent">Parent app</button></div>
        <div class="share-grid">
          <div class="share-qr" id="shareQr">${svg}<p class="qr-hint">Scan to open <b>${parent ? "SAMS Parent" : "SAMS Student"}</b></p></div>
          <div>
            <label>${parent ? "Parent" : "Student"} link<input id="slink" value="${esc(link)}" readonly></label>
            <div class="btn-row"><button class="btn primary" id="cpLink">Copy link</button>
              <button class="btn" id="cpMsg">Copy WhatsApp message</button>
              <a class="btn" id="waBtn" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(msg)}">Open in WhatsApp</a></div>
            <div class="btn-row"><button class="btn" id="fsQr">⛶ Show QR full screen</button><button class="btn" id="dlQr">⬇ Download QR image</button></div>
            <p class="small muted">${parent ? "Parents can register only with the parent mobile / email recorded in Students &amp; devices (Parent Mobile / Parent Email columns)."
              : "Import the student list first (Students &amp; devices). Students can register only if their roll number and mobile number are on that list."}</p>
          </div></div>`
    });
    $$("[data-who]", m.el).forEach((b) => (b.onclick = () => { m.close(); shareStudentLink(b.dataset.who); }));
    $("#cpLink", m.el).onclick = () => copy(link, "Link");
    $("#cpMsg", m.el).onclick = () => copy(msg, "Message");
    $("#fsQr", m.el).onclick = () => { const p = $("#shareQr", m.el); (p.requestFullscreen || p.webkitRequestFullscreen).call(p); };
    $("#dlQr", m.el).onclick = () => {
      const size = 1000, img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas"); c.width = size; c.height = size + 120;
        const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, size, size);
        g.fillStyle = "#1e3a5f"; g.font = "bold 44px Segoe UI, Arial"; g.textAlign = "center";
        g.fillText(parent ? "SAMS Parent – scan to open" : "SAMS Student – scan to open", size / 2, size + 60);
        c.toBlob((b) => S.download(parent ? "SAMS_parent_link_QR.png" : "SAMS_student_link_QR.png", b));
      };
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent($("#shareQr svg", m.el).outerHTML);
    };
  }

  // ================================================================ TAKE ATTENDANCE
  async function viewAttend() {
    const main = $("#main");
    if (state.live) return renderLive();
    if (needMasters(main)) return;
    const { data: open } = await sb.from("class_sessions").select("*").eq("status", "open")
      .eq("faculty_id", state.me.user_id).order("created_at", { ascending: false });
    main.innerHTML = `<h1>Take attendance</h1>
      <div class="grid2">
      <form class="card" id="start">
        <h2>Start a new class</h2>
        <label>Department${deptSelect("dept_start", null, "take")}</label>
        <label>MBBS batch${batchSelect()}</label>
        <label>Session type<span id="typeBox">${typeSelect("type", null, state.me.department_id || (takeDepts()[0] || {}).id)}</span></label>
        <label>Each student present gets<span id="wBox">${wSel("weight", 1)}</span>
          <span class="small muted">For a 2-hour practical choose 2, for a 3-hour dissection 3 – one QR scan then counts as 2 or 3 attendances.</span></label>
        <label>Students attending<select name="group" id="grpSel"><option value="">Whole batch (all students)</option></select>
          <span class="small muted" id="grpInfo"></span></label>
        <label>Topic (optional)<input name="topic" placeholder="e.g. Cardiac cycle"></label>
        <label>Date<input type="date" name="date" value="${S.todayISO()}" required></label>
        <button class="btn primary block big">Start & show QR code</button>
      </form>
      <div class="card"><h2>Open sessions</h2>
        ${(open || []).length ? `<table class="tbl"><tr><th>Date</th><th>Class</th><th></th></tr>${open.map((s) => `<tr>
          <td>${fmtDate(s.session_date)}</td><td>${esc(deptName(s.department_id))} · ${esc(batchName(s.batch_id))}<br>
          <span class="muted">${esc(typeLabel(s.session_type))}${wTag(s.weight)}${s.group_name ? " · Group " + esc(s.group_name) : ""}${s.topic ? " – " + esc(s.topic) : ""}</span></td>
          <td><button class="btn small" data-resume="${s.id}">Resume</button></td></tr>`).join("")}</table>`
          : `<p class="muted">No open sessions.</p>`}
        <h3>How it works</h3>
        <ol class="small"><li>Click <b>Start</b>; project the QR code on the screen.</li>
        <li>Students tap <b>Scan QR</b> in the SAMS student app on their registered phone.</li>
        <li>The code changes every ${esc(state.settings.qr_interval_sec || 10)} seconds, so a photo forwarded on WhatsApp stops working almost immediately.</li>
        <li>Do 1–2 <b>random checks</b>, use <b>Alternative entry</b> for students without a phone, then <b>Close</b>. Unmarked students become absent.</li></ol>
      </div></div>`;
    $$("[data-resume]").forEach((b) => (b.onclick = () => startLive(open.find((s) => s.id === b.dataset.resume))));
    const loadGroups = async () => {
      const sel = $("#grpSel"), info = $("#grpInfo"), b = $("#start select[name=batch]").value, dp = $("#start select[name=dept_start]").value;
      sel.innerHTML = `<option value="">Whole batch (all students)</option>`; info.textContent = "";
      if (!b) return;
      try {
        const g = await rpc("batch_groups", { p_batch_id: Number(b), p_department_id: dp ? Number(dp) : null });
        sel.innerHTML += g.groups.map((x) => `<option value="${esc(x.group)}">Practical group ${esc(x.group)} (${x.students} students)</option>`).join("");
        info.textContent = g.groups.length
          ? (g.own_division ? "Using this department's own group division." : "Using the default groups.") +
            (g.ungrouped ? ` ${g.ungrouped} student(s) have no group – they are included only in whole-batch classes.` : "")
          : "No practical groups set for this batch yet (see 'Practical groups' in the menu).";
      } catch (e) { /* ignore */ }
    };
    const loadTypes = () => {
      const dp = $("#start select[name=dept_start]").value, cur = ($("#start select[name=type]") || {}).value;
      $("#typeBox").innerHTML = typeSelect("type", typesFor(dp).some((t) => t.code === cur) ? cur : null, dp);
      const setW = () => { $("#start select[name=weight]").value = String(perClass($("#start select[name=type]").value)); };
      $("#start select[name=type]").onchange = setW; setW();
    };
    $("#start select[name=batch]").onchange = loadGroups;
    $("#start select[name=dept_start]").onchange = () => { loadTypes(); loadGroups(); };
    loadTypes(); loadGroups();
    $("#start").onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        const s = await rpc("start_session", {
          p_department_id: Number(f.get("dept_start")), p_batch_id: Number(f.get("batch")),
          p_type: f.get("type"), p_topic: f.get("topic"), p_date: f.get("date"), p_group: f.get("group") || null,
          p_weight: Number(f.get("weight")) || 1
        });
        startLive(s);
      } catch (er) { toast(S.errMsg(er), "error"); }
    };
  }

  async function syncClock() {
    try {
      const t0 = Date.now();
      const st = await rpc("server_time");
      const t1 = Date.now();
      state.clockOffset = new Date(st).getTime() - (t0 + t1) / 2;
    } catch (e) { state.clockOffset = 0; }
  }

  async function hmacHex(secret, msg) {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(msg)));
    return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  async function startLive(session) {
    await syncClock();
    state.live = { s: session, win: null, roster: [], timer: null, poll: null };
    state.tab = "attend";
    renderShell();
  }

  function stopLive() {
    if (!state.live) return;
    clearInterval(state.live.timer); clearInterval(state.live.poll);
    state.live = null;
  }

  function renderLive() {
    const L = state.live, s = L.s;
    const main = $("#main");
    main.innerHTML = `<div class="live">
      <div class="live-head">
        <div><h1>${esc(deptName(s.department_id))} · ${esc(typeLabel(s.session_type))}${s.weight > 1 ? ` <span class="tag open">counts ×${s.weight}</span>` : ""}</h1>
          <div class="muted">${esc(batchName(s.batch_id))}${s.group_name ? ` · <b class="tag open">Group ${esc(s.group_name)}</b>` : ""} · ${fmtDate(s.session_date)}${s.topic ? " · " + esc(s.topic) : ""}</div></div>
        <div class="count"><b id="cPresent">0</b><span>present of <b id="cTotal">–</b></span></div>
      </div>
      <div class="live-body">
        <div class="live-stage" id="stage">
        <div class="qr-panel" id="qrPanel">
          <div id="qr" class="qr"></div>
          <div class="bar"><div id="bar"></div></div>
          <p class="qr-hint">Open <b>SAMS Student</b> → <b>Scan QR</b>. Code refreshes every ${s.qr_interval_sec} s.</p>
          <button class="btn ghost small" id="fs">⛶ Full screen (best for large halls)</button>
        </div>
        <div class="rgrid" id="rgrid">
          <button class="rg-tab" id="rgOpen" title="Show roll numbers"><span>▦ Roll numbers</span><b id="rgTabCount">0</b></button>
          <div class="rg-panel">
            <div class="rg-head"><b>Roll numbers</b> <span class="rg-count"><b id="rgP">0</b>/<span id="rgT">0</span> scanned</span>
              <button class="rg-btn" id="rgHide" title="Minimise (the QR code becomes bigger)">✕</button></div>
            <div class="rg-tools">
              <select id="rgFilter" title="Which students to show"><option value="all">All students</option><option value="left">Not yet scanned</option></select>
              <label class="rg-chk" title="Show only the last 3 digits of the roll number"><input type="checkbox" id="rgShort"> last 3 digits</label>
              <button class="rg-btn" id="rgSmall" title="Smaller boxes">A−</button><button class="rg-btn" id="rgBig" title="Bigger boxes">A+</button>
            </div>
            <div class="rg-boxes" id="rgBoxes"></div>
            <div class="rg-legend"><span class="rg-box">123</span> not yet <span class="rg-box on">123</span> scanned (QR)
              <span class="rg-box on man">123</span> entered by teacher</div>
          </div>
        </div>
        </div>
        <div class="live-side">
          <div class="btn-col">
            <button class="btn" id="rnd">🎲 Random physical check</button>
            <button class="btn" id="alt">✎ Alternative entry</button>
            <button class="btn danger" id="close">■ Close attendance</button>
            <button class="btn ghost small" id="min">Leave open & go back</button>
          </div>
          <div id="flagBox"></div>
          <h3>Recently marked</h3><ol id="recent" class="recent"></ol>
        </div>
      </div></div>`;
    // full screen shows the QR code AND the roll-number grid (the grid can be minimised to make the QR bigger)
    $("#fs").onclick = () => { const p = $("#stage"); (p.requestFullscreen || p.webkitRequestFullscreen).call(p); };
    setupRollGrid();
    $("#min").onclick = () => { stopLive(); renderShell(); };
    $("#close").onclick = closeLive;
    $("#rnd").onclick = randomCheck;
    $("#alt").onclick = () => alternativeEntry(L.s, L.roster, refreshRoster);

    clearInterval(L.timer); clearInterval(L.poll);
    L.win = null;
    L.timer = setInterval(tickQR, 250); tickQR();
    L.poll = setInterval(refreshRoster, 2000); refreshRoster();
  }

  // ---------- live roll-number grid: a box per student, turns green as soon as the student has scanned
  const RG_KEY = "sams_rollgrid";
  const rgPrefs = () => { try { return Object.assign({ open: true, size: 3, short: null, filter: "all" }, JSON.parse(localStorage.getItem(RG_KEY) || "{}")); } catch (e) { return { open: true, size: 3, short: null, filter: "all" }; } };
  const rgSave = (p) => { try { localStorage.setItem(RG_KEY, JSON.stringify(p)); } catch (e) { /* ignore */ } };
  function setupRollGrid() {
    const p = rgPrefs(), g = $("#rgrid");
    const apply = () => {
      g.classList.toggle("collapsed", !p.open);
      g.style.setProperty("--bw", [40, 48, 58, 70, 86, 104][p.size] + "px");
      $("#rgFilter").value = p.filter;
      if (p.short !== null) $("#rgShort").checked = p.short;
      rgSave(p); drawRollGrid(true);
    };
    $("#rgOpen").onclick = () => { p.open = true; apply(); };
    $("#rgHide").onclick = () => { p.open = false; apply(); };
    $("#rgSmall").onclick = () => { p.size = Math.max(0, p.size - 1); apply(); };
    $("#rgBig").onclick = () => { p.size = Math.min(5, p.size + 1); apply(); };
    $("#rgFilter").onchange = (e) => { p.filter = e.target.value; apply(); };
    $("#rgShort").onchange = (e) => { p.short = e.target.checked; apply(); };
    apply();
  }
  function drawRollGrid(force) {
    const L = state.live, box = $("#rgBoxes");
    if (!L || !box || !L.roster) return;
    const p = rgPrefs(), list = L.roster.slice().sort((a, b) => String(a.roll_no).localeCompare(String(b.roll_no), undefined, { numeric: true }));
    // default for "last 3 digits": on when all roll numbers are long and start alike (e.g. 2026001 … 2026125)
    if (p.short === null) {
      const r = list.map((x) => String(x.roll_no));
      const auto = r.length > 0 && r.every((x) => x.length >= 6 && x.slice(0, -3) === r[0].slice(0, -3));
      $("#rgShort").checked = auto;
    }
    const short = $("#rgShort").checked;
    const present = list.filter((x) => x.status === "present");
    $("#rgP").textContent = present.length; $("#rgT").textContent = list.length;
    $("#rgTabCount").textContent = `${present.length}/${list.length}`;
    const key = list.map((x) => x.id + (x.status === "present" ? "p" : "") + (x.method || "")).join(",") + "|" + short + p.filter;
    if (!force && box.dataset.key === key) return;            // nothing changed: no redraw (no flicker)
    const before = new Set((box.dataset.on || "").split(",").filter(Boolean));
    box.dataset.key = key; box.dataset.on = present.map((x) => x.id).join(",");
    const shown = p.filter === "left" ? list.filter((x) => x.status !== "present") : list;
    box.innerHTML = shown.length ? shown.map((x) => {
      const on = x.status === "present", man = on && x.method && x.method !== "qr";
      const label = short ? String(x.roll_no).slice(-3) : x.roll_no;
      const tip = `${x.roll_no} ${x.full_name}${on ? " – " + (man ? x.method + " entry " : "scanned ") + fmtDateTime(x.marked_at).split(", ").pop() : " – not yet"}`;
      return `<span class="rg-box${on ? " on" : ""}${man ? " man" : ""}${on && box.dataset.first && !before.has(String(x.id)) ? " new" : ""}" title="${esc(tip)}" data-n="${esc(tip)}">${esc(label)}</span>`;
    }).join("") : `<p class="small muted">${p.filter === "left" ? "Everyone has scanned ✓" : "No students"}</p>`;
    box.dataset.first = "1";
    $$(".rg-box", box).forEach((b) => (b.onclick = () => toast(b.dataset.n, "info", 2500)));
  }

  async function tickQR() {
    const L = state.live; if (!L) return;
    const now = Date.now() + state.clockOffset;
    const int = L.s.qr_interval_sec * 1000;
    const w = Math.floor(now / int);
    const bar = $("#bar"); if (bar) bar.style.width = (100 - ((now % int) / int) * 100) + "%";
    if (w === L.win) return;
    L.win = w;
    const sig = (await hmacHex(L.s.secret, `${L.s.id}:${w}`)).slice(0, 16);
    // Upper-case "alphanumeric" QR with low error correction = fewer, BIGGER squares -> readable from the back benches
    const text = `SAMS1.${L.s.id}.${w}.${sig}`.toUpperCase();
    const qr = window.qrcode(0, "L"); qr.addData(text, "Alphanumeric"); qr.make();
    const box = $("#qr"); if (box) box.innerHTML = qr.createSvgTag({ cellSize: 8, margin: 3, scalable: true });
  }

  async function refreshRoster() {
    const L = state.live; if (!L) return;
    try {
      const r = await rpc("session_roster", { p_session: L.s.id });
      if (!state.live) return;
      L.roster = r.students;
      drawFlags(r.flags || [], L.s, $("#flagBox"), refreshRoster);
      const present = L.roster.filter((x) => x.status === "present");
      drawRollGrid();
      $("#cPresent").textContent = present.length;
      $("#cTotal").textContent = L.roster.length;
      const recent = present.slice().sort((a, b) => (b.marked_at || "").localeCompare(a.marked_at || "")).slice(0, 14);
      $("#recent").innerHTML = recent.map((x) => `<li><b>${esc(x.roll_no)}</b> ${esc(x.full_name)}
        ${x.method !== "qr" ? `<span class="tag">${esc(x.method)}</span>` : ""}<span class="muted"> ${fmtDateTime(x.marked_at).split(", ").pop()}</span></li>`).join("");
    } catch (e) { /* temporary network issue: keep showing QR */ }
  }

  // Two roll numbers marked from the same phone hardware -> teacher checks both students
  function drawFlags(flags, session, box, after) {
    if (!box) return;
    const key = flags.map((f) => f.id).join(",");
    if (box.dataset.key === key) return;        // unchanged: keep buttons stable
    box.dataset.key = key;
    if (!flags.length) { box.innerHTML = ""; return; }
    box.innerHTML = `<div class="flag-card"><b>⚠ Same phone used for two roll numbers (${flags.length})</b>
      <p class="small">Call both names. If both stand up with their own phones, click <b>Both present</b>. Otherwise mark the missing student absent.</p>
      ${flags.map((f) => `<div class="flag-row" data-f="${f.id}"><div><b>${esc(f.a_roll)}</b> ${esc(f.a_name)} &nbsp;&amp;&nbsp; <b>${esc(f.b_roll)}</b> ${esc(f.b_name)}</div>
        <div class="btn-row"><button class="btn small ok" data-v="${f.id}">✓ Both present (own phones)</button>
        <button class="btn small danger" data-x="${f.id}" data-st="${f.a_id}">✗ ${esc(f.a_roll)} not in class</button>
        <button class="btn small danger" data-x="${f.id}" data-st="${f.b_id}">✗ ${esc(f.b_roll)} not in class</button></div></div>`).join("")}</div>`;
    $$("[data-v]", box).forEach((b) => (b.onclick = async () => {
      try { await rpc("resolve_flag", { p_flag: Number(b.dataset.v), p_action: "verified" }); toast("Noted – these two will not be flagged again", "success"); box.dataset.key = "-"; after && after(); }
      catch (e) { toast(S.errMsg(e), "error"); }
    }));
    $$("button[data-x]", box).forEach((b) => (b.onclick = async () => {
      try {
        await rpc("correct_attendance", { p_session: session.id, p_student: Number(b.dataset.st), p_status: "absent", p_method: "manual",
          p_reason: "Not in class – marked from another student's phone (shared phone)" });
        await rpc("resolve_flag", { p_flag: Number(b.dataset.x), p_action: "handled" });
        toast("Marked absent and logged in the audit trail", "success"); box.dataset.key = "-"; after && after();
      } catch (e) { toast(S.errMsg(e), "error"); }
    }));
  }

  function randomCheck() {
    const L = state.live;
    const pool = L.roster.filter((x) => x.status === "present" && x.method === "qr");
    if (!pool.length) return toast("No QR-marked students yet.", "warn");
    const n = Math.min(pool.length, Number(localStorage.getItem("sams_rnd_n") || 5));
    const pick = pool.slice().sort(() => Math.random() - 0.5).slice(0, n);
    const m = modal({
      title: `Random physical check (${n} students)`,
      body: `<p class="small">Call each name aloud. If the student does not stand up, mark <b>Not in class</b> –
        the attendance is changed to absent and logged in the audit trail.</p>
        <table class="tbl">${pick.map((x) => `<tr data-id="${x.id}"><td class="big-roll">${esc(x.roll_no)}</td><td class="big-name">${esc(x.full_name)}</td>
        <td class="nowrap"><button class="btn small ok" data-ok>✓ Present</button> <button class="btn small danger" data-no>✗ Not in class</button></td></tr>`).join("")}</table>
        <label class="small">Students per check <input type="number" id="rn" min="1" max="20" value="${n}" style="width:70px"></label>`,
      wide: true,
      actions: [{ label: "Done", kind: "primary", onClick: (c) => { localStorage.setItem("sams_rnd_n", $("#rn").value || 5); c(); } }]
    });
    $$("tr[data-id]", m.el).forEach((tr) => {
      $("[data-ok]", tr).onclick = () => { tr.classList.add("row-ok"); tr.lastElementChild.innerHTML = "Verified ✓"; };
      $("[data-no]", tr).onclick = async () => {
        try {
          await rpc("correct_attendance", { p_session: L.s.id, p_student: Number(tr.dataset.id), p_status: "absent",
            p_method: "manual", p_reason: "Failed random physical verification (proxy suspected)" });
          tr.classList.add("row-bad"); tr.lastElementChild.innerHTML = "Marked ABSENT";
          refreshRoster();
        } catch (e) { toast(S.errMsg(e), "error"); }
      };
    });
  }

  const ALT_REASONS = ["No smartphone", "Phone not working / battery dead", "App or internet problem", "Camera not working",
    "New phone awaiting approval", "Other"];

  function alternativeEntry(session, roster, after) {
    const pending = roster.filter((x) => x.status !== "present");
    const m = modal({
      title: "Alternative attendance entry",
      body: `<p class="small">For students who are physically present but cannot scan. Every entry is saved with a reason in the audit trail.</p>
        <label>Search roll no / name<input id="q" placeholder="Type to filter"></label>
        <div class="pick-list" id="pl"></div>
        <label>Reason<select id="rs">${ALT_REASONS.map((r) => `<option>${r}</option>`).join("")}</select></label>
        <input id="rso" placeholder="Details (required for 'Other')" class="hide">`,
      actions: [{ label: "Close", kind: "ghost", onClick: (c) => c() }]
    });
    const draw = () => {
      const q = $("#q", m.el).value.trim().toLowerCase();
      const list = pending.filter((x) => !q || x.roll_no.toLowerCase().includes(q) || x.full_name.toLowerCase().includes(q)).slice(0, 40);
      $("#pl", m.el).innerHTML = list.map((x) => `<div class="pick"><span><b>${esc(x.roll_no)}</b> ${esc(x.full_name)}</span>
        <button class="btn small ok" data-id="${x.id}">Mark present</button></div>`).join("") || `<p class="muted">No unmarked students match.</p>`;
      $$("[data-id]", m.el).forEach((b) => (b.onclick = async () => {
        let reason = $("#rs", m.el).value;
        const other = $("#rso", m.el).value.trim();
        if (reason === "Other" && !other) return toast("Please type the reason.", "warn");
        if (other) reason += " – " + other;
        try {
          await rpc("correct_attendance", { p_session: session.id, p_student: Number(b.dataset.id), p_status: "present", p_method: "alternative", p_reason: reason });
          const i = pending.findIndex((x) => x.id === Number(b.dataset.id)); if (i >= 0) pending.splice(i, 1);
          toast("Marked present", "success"); draw(); after && after();
        } catch (e) { toast(S.errMsg(e), "error"); }
      }));
    };
    $("#q", m.el).oninput = draw;
    $("#rs", m.el).onchange = (e) => $("#rso", m.el).classList.toggle("hide", e.target.value !== "Other");
    draw();
  }

  function closeLive() {
    const L = state.live;
    modal({
      title: "Close attendance?",
      body: `<p>All students who have not marked will be recorded as <b>absent</b>. You can still correct records later (with a reason).</p>
        <label class="check"><input type="checkbox" id="dl" checked> Download this class's attendance as Excel</label>`,
      actions: [{ label: "Cancel", kind: "ghost", onClick: (c) => c() },
        { label: "Close attendance", kind: "danger", onClick: async (c, el) => {
          const wantDl = $("#dl", el).checked;
          const r = await rpc("close_session", { p_session: L.s.id });
          if (wantDl) await exportSession(L.s);
          c(); stopLive();
          toast(`Closed: ${r.present} present, ${r.absent} absent${r.alerts ? ` · ${r.alerts} shortage alerts sent` : ""}`, "success", 7000);
          renderShell();
        } }]
    });
  }

  // ================================================================ exports
  function sessionTitle(s) {
    return `${deptName(s.department_id)} - ${batchName(s.batch_id)}${s.group_name ? " - Group " + s.group_name : ""} - ${typeLabel(s.session_type)}${s.weight > 1 ? " (x" + s.weight + ")" : ""} - ${s.session_date}`;
  }
  // ---------- Excel colours ----------
  const XS = {
    head: { font: { bold: true, color: { rgb: "FFFFFF" } }, fill: { patternType: "solid", fgColor: { rgb: "1E3A5F" } } },
    title: { font: { bold: true, sz: 13, color: { rgb: "1E3A5F" } } },
    absent: { font: { color: { rgb: "9C1C1C" } }, fill: { patternType: "solid", fgColor: { rgb: "FBDADA" } } },
    absentBold: { font: { bold: true, color: { rgb: "9C1C1C" } }, fill: { patternType: "solid", fgColor: { rgb: "FBDADA" } } },
    present: { font: { color: { rgb: "1F7A4D" } } },
    warn: { font: { color: { rgb: "8A5300" } }, fill: { patternType: "solid", fgColor: { rgb: "FFF1D6" } } }
  };
  function styleRow(ws, r, ncol, style) {
    for (let c = 0; c < ncol; c++) {
      const a = XLSX.utils.encode_cell({ r, c });
      if (!ws[a]) ws[a] = { t: "s", v: "" };
      ws[a].s = style;
    }
  }

  async function exportSession(s) {
    const r = await rpc("session_roster", { p_session: s.id });
    const rows = r.students.map((x) => ({
      "Roll No": x.roll_no, "Name": x.full_name, "Group": x.group || "", "Status": x.status ? x.status.toUpperCase() : "ABSENT",
      "Method": x.method === "auto_absent" ? "" : (x.method || ""), "Time": x.marked_at && x.status === "present" ? fmtDateTime(x.marked_at) : "", "Note": x.note || ""
    }));
    const nAbs = rows.filter((x) => x.Status !== "PRESENT").length;
    const head = [[state.settings.institution_name || ""], [sessionTitle(s) + (s.topic ? " - " + s.topic : "")],
      [`Present: ${rows.length - nAbs} / ${rows.length}    Absent: ${nAbs} (absent rows are shown in red)` +
        (r.session.weight > 1 ? `    This class counts as ${r.session.weight} attendances for each student` : "")], []];
    const ws = XLSX.utils.aoa_to_sheet(head);
    XLSX.utils.sheet_add_json(ws, rows, { origin: "A5" });
    ws["!cols"] = [{ wch: 12 }, { wch: 30 }, { wch: 8 }, { wch: 10 }, { wch: 12 }, { wch: 18 }, { wch: 40 }];
    // colours: header row navy, ABSENT rows red
    ws["A1"].s = XS.title; ws["A2"].s = XS.title;
    styleRow(ws, 4, 7, XS.head);
    rows.forEach((x, i) => { if (x.Status !== "PRESENT") styleRow(ws, 5 + i, 7, XS.absent); });
    ws["!freeze"] = { xSplit: 0, ySplit: 5 };
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Attendance");
    XLSX.writeFile(wb, S.safeName("SAMS " + sessionTitle(s)) + ".xlsx");
  }

  function priorNote(pr) {
    if (!pr || !pr.length) return "";
    const inc = pr.filter((p) => p.included), exc = pr.filter((p) => !p.included);
    const t = (l) => l.map((p) => `${esc(p.label)} ${fmtDate(p.from)} – ${fmtDate(p.upto)}`).join("; ");
    return `<p class="small note">${inc.length ? `Includes old attendance from before SAMS: ${t(inc)}. ` : ""}${exc.length ? `Old attendance (${t(exc)}) is <b>not</b> included in this period –
      choose <b>Cumulative</b> (or a range that covers it) to include it.` : ""}</p>`;
  }

  // Build summary table data from attendance_summary JSON
  function buildSummary(sum) {
    const types = (sum.types || state.types).filter((t) => (sum.totals || {})[t.code] > 0);
    const d = sum.department;
    const rows = sum.students.map((st) => {
      const r = { id: st.id, roll_no: st.roll_no, full_name: st.full_name, mobile: st.mobile, group: grp(st.group), cells: {}, cat: {} };
      let tp = 0, tt = 0, pp = 0, pt = 0;
      types.forEach((t) => {
        // T = classes held FOR THIS STUDENT (whole batch + own practical group)
        const P = st.present[t.code] || 0, T = st.totals ? (st.totals[t.code] || 0) : (sum.totals[t.code] || 0);
        r.cells[t.code] = { P, T, pct: pct(P, T) };
        if (t.category === "practical") { pp += P; pt += T; } else { tp += P; tt += T; }
      });
      r.cat.theory = { P: tp, T: tt, pct: pct(tp, tt) };
      r.cat.practical = { P: pp, T: pt, pct: pct(pp, pt) };
      r.shortTheory = tt > 0 && r.cat.theory.pct < d.theory_threshold;
      r.shortPractical = pt > 0 && r.cat.practical.pct < d.practical_threshold;
      r.short = r.shortTheory || r.shortPractical;
      return r;
    });
    const groups = [...new Set(rows.map((r) => r.group).filter(Boolean))].sort();
    return { types, rows, dept: d, batch: sum.batch, groups, prior: sum.prior || [] };
  }
  // same report limited to one practical group
  function forGroup(B, g) { return g ? { ...B, rows: B.rows.filter((r) => r.group === g), group: g } : B; }

  // Excel sheet names: max 31 chars, no []:*?/\
  const sheetName = (t) => t.replace(/[\[\]:*?/\\]/g, " ").slice(0, 31);

  function exportSummaryExcel(B, reg, periodText) {
    const wb = XLSX.utils.book_new();
    addSummarySheets(wb, B, reg, periodText, "");
    XLSX.writeFile(wb, S.safeName(`SAMS ${B.dept.name} ${B.batch}${B.group ? " Group " + B.group : ""} ${periodText}`) + ".xlsx");
  }

  function addSummarySheets(wb, B, reg, periodText, prefix) {
    const gTxt = B.group ? ` - Group ${B.group}` : "";
    const header = ["Roll No", "Name", "Group"];
    B.types.forEach((t) => header.push(`${t.label} (P/T)`, `${t.label} %`));
    header.push(`Theory total % (req ${B.dept.theory_threshold}%)`, `Practical total % (req ${B.dept.practical_threshold}%)`, "Status");
    const aoa = [[state.settings.institution_name || ""], [`Attendance summary - ${B.dept.name} - ${B.batch}${gTxt}`], [`Period: ${periodText}`],
      ["P/T = classes attended / classes held for that student (whole-batch classes + classes of the student's own practical group)"], header];
    B.rows.forEach((r) => {
      const line = [r.roll_no, r.full_name, r.group || ""];
      B.types.forEach((t) => line.push(`${r.cells[t.code].P}/${r.cells[t.code].T}`, r.cells[t.code].pct));
      line.push(r.cat.theory.pct ?? "-", r.cat.practical.pct ?? "-",
        r.short ? "SHORTAGE" + (r.shortTheory ? " (Theory)" : "") + (r.shortPractical ? " (Practical)" : "") : "Eligible");
      aoa.push(line);
    });
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = [{ wch: 12 }, { wch: 28 }, { wch: 7 }, ...B.types.flatMap(() => [{ wch: 13 }, { wch: 10 }]), { wch: 16 }, { wch: 18 }, { wch: 24 }];
    styleRow(ws, 4, header.length, XS.head);
    B.rows.forEach((r, i) => { if (r.short) styleRow(ws, 5 + i, header.length, XS.absent); });
    XLSX.utils.book_append_sheet(wb, ws, sheetName(prefix ? `${prefix} Summary` : "Summary"));

    const sessions = reg ? reg.sessions.filter((s) => !B.group || applies(s.group, B.group)) : [];
    if (sessions.length) {
      const ids = new Set(B.rows.map((r) => r.id));
      const h1 = ["Roll No", "Name", "Group", ...sessions.map((s) => `${s.date.slice(8, 10)}/${s.date.slice(5, 7)} ${typeLabel(s.type)}${s.weight > 1 ? " x" + s.weight : ""}${grp(s.group) ? " Gr-" + grp(s.group) : ""}${s.time ? " " + s.time : ""}`)];
      const raoa = [[`Day-wise register - ${B.dept.name} - ${B.batch}${gTxt} - ${periodText}`],
        ["P = present, A = absent, * = manual/alternative entry, NA = class of another practical group (not counted)"], [], h1];
      reg.students.filter((st) => ids.has(st.id)).forEach((st) => raoa.push([st.roll_no, st.full_name, grp(st.group),
        ...sessions.map((s) => st.marks[s.id] || (!applies(s.group, st.group) ? "NA" : s.status === "open" ? "open" : "-"))]));
      const rs = XLSX.utils.aoa_to_sheet(raoa);
      rs["!cols"] = [{ wch: 12 }, { wch: 28 }, { wch: 7 }, ...sessions.map(() => ({ wch: 10 }))];
      styleRow(rs, 3, h1.length, XS.head);
      for (let r = 4; r < raoa.length; r++) for (let c = 3; c < h1.length; c++) {
        const cell = rs[XLSX.utils.encode_cell({ r, c })];
        if (cell && /^A/.test(cell.v)) cell.s = XS.absentBold; else if (cell && /^P/.test(cell.v)) cell.s = XS.present;
      }
      XLSX.utils.book_append_sheet(wb, rs, sheetName(prefix ? `${prefix} Register` : "Register"));
      const list = [["Date", "Time", "Type", "Students", "Topic", "Faculty", "Status"], ...sessions.map((s) => [s.date, s.time, typeLabel(s.type), groupLabel(s.group), s.topic || "", s.faculty || "", s.status])];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(list), sheetName(prefix ? `${prefix} Sessions` : "Sessions"));
    }
  }

  // ---------- combined "All departments" report ----------
  function buildCombined(list) {
    const depts = list.map(buildSummary);
    const map = new Map();
    depts.forEach((B) => B.rows.forEach((r) => {
      if (!map.has(r.id)) map.set(r.id, { id: r.id, roll_no: r.roll_no, full_name: r.full_name, group: r.group, d: {}, shortages: [] });
      const o = map.get(r.id);
      o.d[B.dept.id] = r;
      if (r.shortTheory) o.shortages.push(`${B.dept.name} (Theory)`);
      if (r.shortPractical) o.shortages.push(`${B.dept.name} (Practical)`);
    }));
    const rows = [...map.values()].sort((a, b) => a.roll_no.localeCompare(b.roll_no, undefined, { numeric: true }));
    return { depts, rows };
  }

  function renderCombined(C, P) {
    const cls = (v, thr) => (v === null || v === undefined ? "" : v < thr ? "bad" : v < thr + 5 ? "warn" : "good");
    const short = C.rows.filter((r) => r.shortages.length);
    $("#rep").innerHTML = !C.depts.length ? `<div class="card"><p class="muted">No closed classes in this period for this batch.</p></div>` : `
      <div class="stats">
        <div class="stat"><b>${C.rows.length}</b><span>students</span></div>
        <div class="stat"><b>${C.depts.length}</b><span>departments with classes</span></div>
        <div class="stat ${short.length ? "bad" : "good"}"><b>${short.length}</b><span>with shortage in any subject</span></div>
        <div class="stat"><b>${esc(P.batchName)}</b><span>${esc(P.periodText)}</span></div>
      </div>
      <div class="card">
        <div class="toolbar"><b>All departments · ${esc(P.batchName)} · ${esc(P.periodText)}</b><span class="grow"></span>
          <label class="check"><input type="checkbox" id="onlyShort"> Shortage only</label>
          <input id="q" placeholder="Search" style="width:140px">
          <button class="btn small" id="cxls">⬇ Excel (all departments)</button><button class="btn small" id="cpdf">⬇ PDF overview</button></div>
        <div class="scroll"><table class="tbl rep" id="rt">
          <tr><th rowspan="2">Roll</th><th rowspan="2">Name</th><th rowspan="2">Group</th>${C.depts.map((B) => `<th colspan="2" class="center">${esc(B.dept.name)}</th>`).join("")}<th rowspan="2">Status</th></tr>
          <tr>${C.depts.map((B) => `<th>Theory %<br><span class="muted">req ${B.dept.theory_threshold}</span></th><th>Practical %<br><span class="muted">req ${B.dept.practical_threshold}</span></th>`).join("")}</tr>
          ${C.rows.map((r) => `<tr data-short="${r.shortages.length ? 1 : 0}" data-q="${esc((r.roll_no + " " + r.full_name).toLowerCase())}">
            <td>${esc(r.roll_no)}</td><td>${esc(r.full_name)}</td><td>${esc(r.group || "–")}</td>
            ${C.depts.map((B) => { const x = r.d[B.dept.id]; return x
              ? `<td class="pct ${cls(x.cat.theory.pct, B.dept.theory_threshold)}">${pctText(x.cat.theory.pct)}</td><td class="pct ${cls(x.cat.practical.pct, B.dept.practical_threshold)}">${pctText(x.cat.practical.pct)}</td>`
              : "<td>–</td><td>–</td>"; }).join("")}
            <td>${r.shortages.length ? `<span class="tag absent">Shortage</span> <span class="small">${esc(r.shortages.join(", "))}</span>` : `<span class="tag present">Eligible</span>`}</td></tr>`).join("")}
        </table></div>
        <p class="small muted">Each department uses its own thresholds. For per-class details, choose a single department.</p>
      </div>`;
    if (!C.depts.length) return;
    const filter = () => {
      const only = $("#onlyShort").checked, q = $("#q").value.toLowerCase();
      $$("#rt tr[data-q]").forEach((tr) => (tr.style.display = (!only || tr.dataset.short === "1") && tr.dataset.q.includes(q) ? "" : "none"));
    };
    $("#onlyShort").onchange = filter; $("#q").oninput = filter;
    $("#cxls").onclick = () => exportCombinedExcel(C, P).catch((e) => toast(S.errMsg(e), "error"));
    $("#cpdf").onclick = () => exportCombinedPDF(C, P);
  }

  async function exportCombinedExcel(C, P) {
    const wb = XLSX.utils.book_new();
    const h1 = ["Roll No", "Name", "Group"], h0 = ["", "", ""];
    C.depts.forEach((B) => { h0.push(B.dept.name, ""); h1.push(`Theory % (req ${B.dept.theory_threshold})`, `Practical % (req ${B.dept.practical_threshold})`); });
    h0.push(""); h1.push("Status");
    const aoa = [[state.settings.institution_name || ""], [`Attendance overview - all departments - ${P.batchName}`], [`Period: ${P.periodText}`], [], h0, h1];
    C.rows.forEach((r) => {
      const line = [r.roll_no, r.full_name, r.group || ""];
      C.depts.forEach((B) => { const x = r.d[B.dept.id]; line.push(x ? x.cat.theory.pct ?? "-" : "-", x ? x.cat.practical.pct ?? "-" : "-"); });
      line.push(r.shortages.length ? "SHORTAGE: " + r.shortages.join(", ") : "Eligible");
      aoa.push(line);
    });
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = [{ wch: 12 }, { wch: 28 }, { wch: 7 }, ...C.depts.flatMap(() => [{ wch: 16 }, { wch: 18 }]), { wch: 50 }];
    ws["!merges"] = C.depts.map((B, i) => ({ s: { r: 4, c: 3 + 2 * i }, e: { r: 4, c: 4 + 2 * i } }));
    XLSX.utils.book_append_sheet(wb, ws, "Overview");
    for (const B of C.depts) {
      const reg = await rpc("attendance_register", { p_department_id: B.dept.id, p_batch_id: P.batch, p_from: P.from || "2000-01-01", p_to: P.to || "2999-12-31" });
      addSummarySheets(wb, B, reg, P.periodText, B.dept.code || B.dept.name.slice(0, 12));
    }
    XLSX.writeFile(wb, S.safeName(`SAMS All departments ${P.batchName} ${P.periodText}`) + ".xlsx");
  }

  function exportCombinedPDF(C, P) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    doc.setFontSize(14); doc.text(state.settings.institution_name || "Smart Attendance Management System", 14, 14);
    doc.setFontSize(11); doc.text(`Attendance overview - all departments - ${P.batchName}`, 14, 21);
    doc.setFontSize(9); doc.text(`Period: ${P.periodText}   |   Generated: ${new Date().toLocaleString("en-IN")}`, 14, 27);
    const head = [["Roll No", "Name", "Group", ...C.depts.flatMap((B) => [`${B.dept.name} T% (${B.dept.theory_threshold})`, `${B.dept.name} P% (${B.dept.practical_threshold})`]), "Status"]];
    const body = C.rows.map((r) => [r.roll_no, r.full_name, r.group || "", ...C.depts.flatMap((B) => { const x = r.d[B.dept.id];
      return [x ? pctText(x.cat.theory.pct) : "–", x ? pctText(x.cat.practical.pct) : "–"]; }),
      r.shortages.length ? "SHORTAGE: " + r.shortages.join(", ") : "Eligible"]);
    doc.autoTable({ head, body, startY: 31, styles: { fontSize: 7.5, cellPadding: 1.3 }, headStyles: { fillColor: [30, 58, 95] },
      didParseCell: (d) => { if (d.section === "body" && C.rows[d.row.index] && C.rows[d.row.index].shortages.length) d.cell.styles.textColor = [176, 32, 32]; } });
    const y = doc.lastAutoTable.finalY + 14;
    doc.setFontSize(9); doc.text("Signature of Sub-Dean / Dean: ____________________", 14, Math.min(y, 195));
    doc.save(S.safeName(`SAMS All departments ${P.batchName} ${P.periodText}`) + ".pdf");
  }

  function exportSummaryPDF(B, periodText, onlyShort) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    doc.setFontSize(14); doc.text(state.settings.institution_name || "Smart Attendance Management System", 14, 14);
    doc.setFontSize(11);
    doc.text(`Attendance ${onlyShort ? "shortage list" : "summary"} - ${B.dept.name} - ${B.batch}${B.group ? " - Group " + B.group : ""}`, 14, 21);
    doc.setFontSize(9);
    doc.text(`Period: ${periodText}   |   Required: Theory ${B.dept.theory_threshold}%, Practical ${B.dept.practical_threshold}%   |   Generated: ${new Date().toLocaleString("en-IN")}`, 14, 27);
    const head = [["Roll No", "Name", "Group", ...B.types.map((t) => t.label), "Theory %", "Practical %", "Status"]];
    const rows = B.rows.filter((r) => !onlyShort || r.short);
    const body = rows.map((r) => [r.roll_no, r.full_name, r.group || "", ...B.types.map((t) => `${r.cells[t.code].P}/${r.cells[t.code].T}`),
      pctText(r.cat.theory.pct), pctText(r.cat.practical.pct), r.short ? "SHORTAGE" : "Eligible"]);
    doc.autoTable({
      head, body, startY: 31, styles: { fontSize: 8, cellPadding: 1.5 }, headStyles: { fillColor: [30, 58, 95] },
      didParseCell: (d) => { if (d.section === "body" && rows[d.row.index] && rows[d.row.index].short) d.cell.styles.textColor = [176, 32, 32]; }
    });
    const y = doc.lastAutoTable.finalY + 14;
    doc.setFontSize(9); doc.text("Signature of Faculty / HOD: ____________________", 14, Math.min(y, 195));
    doc.save(S.safeName(`SAMS ${onlyShort ? "Shortage" : "Summary"} ${B.dept.name} ${B.batch}${B.group ? " Group " + B.group : ""} ${periodText}`) + ".pdf");
  }

  // ================================================================ SESSIONS & CORRECTIONS
  async function viewSessions() {
    const main = $("#main");
    if (needMasters(main)) return;
    const [from, to] = S.monthRange(S.thisMonth());
    main.innerHTML = `<h1>Sessions & corrections</h1>
      <form class="filters card" id="flt">
        <label>Department${deptSelect("dept")}</label><label>Batch${batchSelect()}</label>
        <label>From<input type="date" name="from" value="${from}"></label><label>To<input type="date" name="to" value="${to}"></label>
        <button class="btn primary">Show</button></form>
      <div id="list" class="card"><p class="muted">Choose filters and click Show.</p></div>`;
    $("#flt").onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const { data, error } = await sb.from("class_sessions").select("*")
        .eq("department_id", f.get("dept")).eq("batch_id", f.get("batch"))
        .gte("session_date", f.get("from")).lte("session_date", f.get("to"))
        .order("session_date", { ascending: false }).order("start_time", { ascending: false });
      if (error) return toast(S.errMsg(error), "error");
      $("#list").innerHTML = data.length ? `<table class="tbl"><tr><th>Date</th><th>Time</th><th>Type</th><th>Counts as</th><th>Students</th><th>Topic</th><th>Faculty</th><th>Status</th><th></th></tr>
        ${data.map((s) => `<tr><td>${fmtDate(s.session_date)}</td><td>${esc((s.start_time || "").slice(0, 5))}</td><td>${esc(typeLabel(s.session_type))}</td>
        <td class="nowrap">${s.weight || 1}${canTake(s.department_id) ? ` <button class="btn small ghost" data-w="${s.id}" title="Change">✎</button>` : ""}</td>
        <td>${esc(groupLabel(s.group_name))}</td><td>${esc(s.topic || "")}</td><td>${esc(s.faculty_name || "")}</td><td><span class="tag ${s.status}">${s.status}</span></td>
        <td class="nowrap"><button class="btn small" data-open="${s.id}">${canTake(s.department_id) ? "Roster / correct" : "View roster"}</button>
        <button class="btn small ghost" data-xls="${s.id}">Excel</button></td></tr>`).join("")}</table>`
        : `<p class="muted">No sessions in this period.</p>`;
      $$("[data-open]").forEach((b) => (b.onclick = () => openRoster(data.find((s) => s.id === b.dataset.open))));
      $$("[data-xls]").forEach((b) => (b.onclick = () => exportSession(data.find((s) => s.id === b.dataset.xls)).catch((er) => toast(S.errMsg(er), "error"))));
      $$("[data-w]").forEach((b) => (b.onclick = () => editWeight(data.find((s) => s.id === b.dataset.w), () => $("#flt").requestSubmit())));
    };
    $("#flt").requestSubmit();
  }

  // change how many attendances a class counts as (recorded with reason)
  function editWeight(s, after) {
    modal({
      title: `Counts as – ${typeLabel(s.session_type)}, ${fmtDate(s.session_date)}`,
      body: `<p class="small">Every student <b>present</b> in this class gets this many attendances (and every absent student this many absences).</p>
        <label>This class counts as${wSel("w", s.weight || 1)}</label>
        <label>Reason (recorded)<input id="wr" placeholder="e.g. 2-hour practical – forgot to choose 2"></label>`,
      actions: [{ label: "Cancel", kind: "ghost", onClick: (c) => c() }, { label: "Save", kind: "primary", onClick: async (c, el) => {
        const w = Number($("select[name=w]", el).value), why = $("#wr", el).value.trim();
        if (!why) return toast("Please give a reason", "warn");
        await rpc("set_session_weight", { p_session: s.id, p_weight: w, p_reason: why });
        toast(`Saved – this class now counts as ${w} attendance${w > 1 ? "s" : ""}.`, "success"); c(); after && after();
      } }]
    });
  }

  async function openRoster(s) {
    const editable = canTake(s.department_id);
    const draw = async (m) => {
      const r = await rpc("session_roster", { p_session: s.id });
      const P = r.students.filter((x) => x.status === "present").length;
      $(".modal-body", m.el).innerHTML = `<div id="rflags"></div><p><b>${P}</b> present of ${r.students.length} · status <span class="tag ${s.status}">${s.status}</span>
        ${r.session.weight > 1 ? ` · counts as <b>${r.session.weight}</b> attendances` : ""}</p>
        ${(r.weight_changes || []).map((c) => `<p class="small muted">'Counts as' changed ${c.old} → ${c.new} by ${esc(c.by)}, ${esc(fmtDateTime(c.at))}: ${esc(c.reason)}</p>`).join("")}
        <input id="rq" placeholder="Filter roll no / name" class="mb">
        <table class="tbl" id="rt"><tr><th>Roll</th><th>Name</th><th>Status</th><th>Method</th><th>Note</th><th></th></tr>
        ${r.students.map((x) => `<tr data-q="${esc((x.roll_no + " " + x.full_name).toLowerCase())}">
          <td>${esc(x.roll_no)}</td><td>${esc(x.full_name)}</td>
          <td><span class="tag ${x.status || "none"}">${esc(x.status || (s.status === "open" ? "not marked" : "absent"))}</span></td>
          <td>${esc(x.method === "auto_absent" ? "" : x.method || "")}</td><td class="small">${esc(x.note || "")}</td>
          <td>${editable ? `<button class="btn small" data-fix="${x.id}" data-cur="${x.status || ""}">Change</button>` : ""}</td></tr>`).join("")}</table>`;
      if (editable) drawFlags(r.flags || [], s, $("#rflags", m.el), () => draw(m));
      $("#rq", m.el).oninput = (e) => { const q = e.target.value.toLowerCase(); $$("#rt tr[data-q]", m.el).forEach((tr) => (tr.style.display = tr.dataset.q.includes(q) ? "" : "none")); };
      $$("[data-fix]", m.el).forEach((b) => (b.onclick = () => correctionDialog(s, r.students.find((x) => x.id === Number(b.dataset.fix)), () => draw(m))));
      return r;
    };
    const m = modal({
      title: `${deptName(s.department_id)} · ${typeLabel(s.session_type)}${s.group_name ? " · Group " + s.group_name : ""} · ${fmtDate(s.session_date)}`,
      body: `<p class="muted">Loading…</p>`, wide: true,
      actions: [
        ...(editable && s.status === "open" ? [{ label: "Close attendance", kind: "danger", onClick: async (c) => { const r = await rpc("close_session", { p_session: s.id }); s.status = "closed"; toast(`Closed: ${r.present} present`, "success"); draw(m); } }] : []),
        ...(editable ? [{ label: "Alternative entry", onClick: async () => { const r = await rpc("session_roster", { p_session: s.id }); alternativeEntry(s, r.students, () => draw(m)); } }] : []),
        { label: "Audit of this class", onClick: () => showAudit({ session: s.id }) },
        { label: "Close", kind: "ghost", onClick: (c) => c() }]
    });
    draw(m).catch((e) => toast(S.errMsg(e), "error"));
  }

  function correctionDialog(s, st, after) {
    const next = st.status === "present" ? "absent" : "present";
    modal({
      title: `Correct attendance – ${st.roll_no} ${st.full_name}`,
      body: `<label>New status<select id="ns"><option value="present" ${next === "present" ? "selected" : ""}>Present</option>
        <option value="absent" ${next === "absent" ? "selected" : ""}>Absent</option></select></label>
        <label>Entry type<select id="nm"><option value="manual">Manual correction</option><option value="alternative">Alternative entry (no phone / technical problem)</option></select></label>
        <label>Reason (required – saved in audit trail)<textarea id="nr" rows="3" placeholder="e.g. Scanned but network failed; verified present by faculty"></textarea></label>`,
      actions: [{ label: "Cancel", kind: "ghost", onClick: (c) => c() },
        { label: "Save correction", kind: "primary", onClick: async (c, el) => {
          const reason = $("#nr", el).value.trim();
          if (reason.length < 5) return toast("Please write a clear reason.", "warn");
          await rpc("correct_attendance", { p_session: s.id, p_student: st.id, p_status: $("#ns", el).value, p_method: $("#nm", el).value, p_reason: reason });
          toast("Correction saved and logged", "success"); c(); after && after();
        } }]
    });
  }

  // ================================================================ REPORTS
  async function viewReports() {
    const main = $("#main");
    if (needMasters(main)) return;
    main.innerHTML = `<h1>Reports</h1>
      <form class="filters card" id="flt">
        <label>Department${deptSelect("dept", null, "view", true)}</label><label>Batch${batchSelect()}</label>
        <label>Period<select name="mode"><option value="month">Month</option><option value="all">Cumulative (all to date)</option><option value="range">Custom range</option></select></label>
        <label class="m-month">Month<input type="month" name="month" value="${S.thisMonth()}"></label>
        <label class="m-range hide">From<input type="date" name="from"></label><label class="m-range hide">To<input type="date" name="to"></label>
        <button class="btn primary">Generate</button></form>
      <div id="rep"></div>`;
    const f = $("#flt");
    f.mode.onchange = () => {
      $$(".m-month").forEach((x) => x.classList.toggle("hide", f.mode.value !== "month"));
      $$(".m-range").forEach((x) => x.classList.toggle("hide", f.mode.value !== "range"));
    };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(f);
      let from = null, to = null, periodText = "Cumulative to " + fmtDate(S.todayISO());
      if (fd.get("mode") === "month") { [from, to] = S.monthRange(fd.get("month")); periodText = S.monthLabel(fd.get("month")); }
      if (fd.get("mode") === "range") { from = fd.get("from"); to = fd.get("to"); if (!from || !to) return toast("Choose both dates", "warn"); periodText = `${fmtDate(from)} to ${fmtDate(to)}`; }
      if (!fd.get("dept")) return toast("Choose a department", "warn");
      const batch = Number(fd.get("batch"));
      $("#rep").innerHTML = `<div class="card"><p class="muted">Calculating…</p></div>`;
      if (fd.get("dept") === "ALL") {
        try {
          const all = await rpc("all_departments_summary", { p_batch_id: batch, p_from: from, p_to: to });
          renderCombined(buildCombined(all.departments), { batch, batchName: all.batch, from, to, periodText });
        } catch (er) { toast(S.errMsg(er), "error"); }
        return;
      }
      const dept = Number(fd.get("dept"));
      try {
        const sum = await rpc("attendance_summary", { p_department_id: dept, p_batch_id: batch, p_from: from, p_to: to });
        renderReport(buildSummary(sum), { dept, batch, from, to, periodText });
      } catch (er) { toast(S.errMsg(er), "error"); }
    };
  }

  function renderReport(Ball, P, g = "") {
    const B = forGroup(Ball, g);
    const short = B.rows.filter((r) => r.short);
    const sessions = Math.max(0, ...B.rows.map((r) => B.types.reduce((a, t) => a + r.cells[t.code].T, 0)));
    const cls = (v, thr) => (v === null ? "" : v < thr ? "bad" : v < thr + 5 ? "warn" : "good");
    $("#rep").innerHTML = `
      <div class="stats">
        <div class="stat"><b>${B.rows.length}</b><span>students</span></div>
        <div class="stat"><b>${sessions}</b><span>classes held${g ? " for Group " + esc(g) : " (max per student)"}</span></div>
        <div class="stat ${short.length ? "bad" : "good"}"><b>${short.length}</b><span>with shortage</span></div>
        <div class="stat"><b>${B.dept.theory_threshold}% / ${B.dept.practical_threshold}%</b><span>theory / practical required</span></div>
      </div>
      <div class="card">
        <div class="toolbar"><b>${esc(B.dept.name)} · ${esc(B.batch)}${g ? " · Group " + esc(g) : ""} · ${esc(P.periodText)}</b>
          <span class="grow"></span>
          ${Ball.groups.length ? `<label>Practical group <select id="gsel"><option value="">All students</option>${Ball.groups.map((x) =>
            `<option value="${esc(x)}" ${x === g ? "selected" : ""}>Group ${esc(x)}</option>`).join("")}</select></label>` : ""}
          <label class="check"><input type="checkbox" id="onlyShort"> Shortage only</label>
          <input id="q" placeholder="Search" style="width:140px">
          <button class="btn small" id="xls">⬇ Excel</button><button class="btn small" id="pdf">⬇ PDF</button>
          <button class="btn small" id="pdfS">⬇ Shortage PDF</button>${canTake(B.dept.id) ? `<button class="btn small" id="alert">🔔 Send shortage alerts</button>` : ""}</div>
        <div class="scroll"><table class="tbl rep" id="rt"><tr><th>Roll</th><th>Name</th>${Ball.groups.length ? "<th>Group</th>" : ""}${B.types.map((t) => `<th>${esc(t.label)}</th>`).join("")}
          <th>Theory %</th><th>Practical %</th><th>Status</th></tr>
        ${B.rows.map((r) => `<tr data-short="${r.short ? 1 : 0}" data-q="${esc((r.roll_no + " " + r.full_name).toLowerCase())}">
          <td>${esc(r.roll_no)}</td><td><a href="#" data-stu="${r.id}">${esc(r.full_name)}</a></td>${Ball.groups.length ? `<td>${esc(r.group || "–")}</td>` : ""}
          ${B.types.map((t) => { const c = r.cells[t.code]; return `<td class="nowrap">${c.P}/${c.T} <span class="muted small">${pctText(c.pct)}</span></td>`; }).join("")}
          <td class="pct ${cls(r.cat.theory.pct, B.dept.theory_threshold)}">${pctText(r.cat.theory.pct)}</td>
          <td class="pct ${cls(r.cat.practical.pct, B.dept.practical_threshold)}">${pctText(r.cat.practical.pct)}</td>
          <td>${r.short ? `<span class="tag absent">Shortage</span>` : `<span class="tag present">Eligible</span>`}</td></tr>`).join("")}</table></div>
        ${priorNote(Ball.prior)}
        <p class="small muted">P/T = attended / held <b>for that student</b> (whole-batch classes + classes of the student's own practical group; a class that counts as 2 or 3 attendances is counted 2 or 3 times).
          Theory % includes ${esc(B.types.filter((t) => t.category !== "practical").map((t) => t.label).join(", ") || "–")};
          Practical % includes ${esc(B.types.filter((t) => t.category === "practical").map((t) => t.label).join(", ") || "–")} (change in Administration).</p>
      </div>`;
    const filter = () => {
      const only = $("#onlyShort").checked, q = $("#q").value.toLowerCase();
      $$("#rt tr[data-q]").forEach((tr) => (tr.style.display = (!only || tr.dataset.short === "1") && tr.dataset.q.includes(q) ? "" : "none"));
    };
    $("#onlyShort").onchange = filter; $("#q").oninput = filter;
    if ($("#gsel")) $("#gsel").onchange = (e) => renderReport(Ball, P, e.target.value);
    $("#xls").onclick = async () => {
      try {
        const reg = await rpc("attendance_register", { p_department_id: P.dept, p_batch_id: P.batch, p_from: P.from || "2000-01-01", p_to: P.to || "2999-12-31" });
        exportSummaryExcel(B, reg, P.periodText);
      } catch (e) { toast(S.errMsg(e), "error"); }
    };
    $("#pdf").onclick = () => exportSummaryPDF(B, P.periodText, false);
    $("#pdfS").onclick = () => exportSummaryPDF(B, P.periodText, true);
    if ($("#alert")) $("#alert").onclick = async () => {
      try { const n = await rpc("send_shortage_alerts", { p_department_id: P.dept, p_batch_id: P.batch });
        toast(n ? `${n} shortage notifications sent (based on cumulative attendance).` : "No new alerts (each student is alerted at most once a week).", "success", 6000);
      } catch (e) { toast(S.errMsg(e), "error"); }
    };
    $$("[data-stu]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); studentDetail(B, B.rows.find((r) => r.id === Number(a.dataset.stu)), P).catch((er) => toast(S.errMsg(er), "error")); }));
  }

  async function studentDetail(B, r, P) {
    const reg = await rpc("attendance_register", { p_department_id: P.dept, p_batch_id: P.batch, p_from: P.from || "2000-01-01", p_to: P.to || "2999-12-31" });
    const me = reg.students.find((x) => x.id === r.id) || { marks: {} };
    modal({
      title: `${r.roll_no} · ${r.full_name}`, wide: true,
      body: `<p class="muted">${esc(B.dept.name)} · ${esc(B.batch)}${r.group ? " · Practical group " + esc(r.group) : ""} · ${esc(P.periodText)}${r.mobile ? " · 📞 " + esc(r.mobile) : ""}</p>
        <table class="tbl"><tr><th>Type</th><th>Present</th><th>Held</th><th>%</th></tr>
        ${B.types.map((t) => `<tr><td>${esc(t.label)}</td><td>${r.cells[t.code].P}</td><td>${r.cells[t.code].T}</td><td>${pctText(r.cells[t.code].pct)}</td></tr>`).join("")}
        <tr class="b"><td>Theory (total)</td><td>${r.cat.theory.P}</td><td>${r.cat.theory.T}</td><td>${pctText(r.cat.theory.pct)}</td></tr>
        <tr class="b"><td>Practical (total)</td><td>${r.cat.practical.P}</td><td>${r.cat.practical.T}</td><td>${pctText(r.cat.practical.pct)}</td></tr></table>
        <h3>Day-wise</h3><div class="scroll" style="max-height:300px"><table class="tbl"><tr><th>Date</th><th>Type</th><th>Students</th><th>Topic</th><th>Status</th></tr>
        ${reg.sessions.filter((s) => applies(s.group, r.group) || me.marks[s.id]).reverse().map((s) => { const v = me.marks[s.id] || "-"; return `<tr><td>${fmtDate(s.date)}</td><td>${esc(typeLabel(s.type))}${wTag(s.weight)}</td><td>${esc(groupLabel(s.group))}</td><td>${esc(s.topic || "")}</td>
          <td><span class="tag ${v.startsWith("P") ? "present" : v.startsWith("A") ? "absent" : ""}">${v.startsWith("P") ? "Present" : v.startsWith("A") ? "Absent" : s.status}</span>${v.endsWith("*") ? " *" : ""}</td></tr>`; }).join("")}</table></div>`
    });
  }

  // ================================================================ STUDENTS & DEVICES
  async function viewStudents() {
    const main = $("#main");
    if (!isAdminRole()) { main.innerHTML = `<div class="card"><p>Only the administrator manages students and phones.</p></div>`; return; }
    if (needMasters(main)) return;
    const pend = await rpc("pending_devices").catch(() => []);
    main.innerHTML = `<h1>Students & devices</h1>
      ${pend.length ? `<div class="card attention"><h2>Phone change requests (${pend.length} ${pend.length === 1 ? "student" : "students"})</h2>
        <p class="small">One row per student (the latest request). <b>Same phone ✓</b> = the request comes from the same phone hardware as the registered
          one – usually the student opened SAMS from WhatsApp, another browser, or iPhone Safari instead of the home-screen icon. These are safe to approve.
          <b>Different phone ⚠</b> = approve only after the student has met you in person. Approving disables the old registration.
          <b>Shared phone? ⚠</b> = this phone has the same hardware as <i>another student's</i> registered phone – check both students' phones in person
          (two identical-model phones are fine; approving remembers that they are different phones).</p>
        ${pend.some((p) => p.same_phone) ? `<button class="btn ok" id="apSame">✓ Approve all "same phone" requests (${pend.filter((p) => p.same_phone).length})</button>` : ""}
        <div class="scroll" style="max-height:50vh"><table class="tbl"><tr><th>Student</th><th>Batch</th><th>Check</th><th>Registered phone</th><th>Requesting from</th><th>Requested</th><th></th></tr>
        ${pend.map((p) => `<tr><td><b>${esc(p.roll_no)}</b> ${esc(p.full_name)}${p.requests > 1 ? ` <span class="tag">${p.requests} requests</span>` : ""}</td><td>${esc(p.batch)}</td>
        <td>${p.note ? `<span class="tag absent">Shared phone? ⚠</span><br><span class="small">${esc(p.note)}</span>`
              : p.same_phone ? `<span class="tag present">Same phone ✓</span>` : `<span class="tag absent">Different phone ⚠</span>`}</td>
        <td class="small">${esc(p.old_device || "–")}</td><td class="small">${esc(p.label || "")}</td><td class="nowrap">${fmtDateTime(p.requested_at)}</td>
        <td class="nowrap"><button class="btn small ok" data-ap="${p.id}">Approve</button> <button class="btn small danger" data-rj="${p.id}">Reject</button></td></tr>`).join("")}</table></div></div>` : ""}
      <div class="card"><div class="toolbar"><label>Batch ${batchSelect("batch")}</label><span class="grow"></span>
        <input id="q" placeholder="Search" style="width:150px">
        <button class="btn small" id="tpl">⬇ Import template</button>
        <label class="btn small primary">⬆ Import Excel<input type="file" id="imp" accept=".xlsx,.xls,.csv" hidden></label>
        <button class="btn small" id="add">+ Add student</button></div>
        <div id="stuList"><p class="muted">Loading…</p></div></div>
      <div class="card" id="sharedCard"></div>
      <div class="card"><div class="toolbar"><h2 style="margin:0">Phone change history</h2><span class="grow"></span>
        <input id="hq" placeholder="Search" style="width:150px"><button class="btn small" id="hxls">⬇ Excel</button></div>
        <p class="small muted">Phone changes approved for the selected batch – visible to the administrator only.</p>
        <div id="devHist"><p class="muted">Loading…</p></div></div>`;
    const aps = $("#apSame"); if (aps) aps.onclick = () => modal({ title: "Approve same-phone requests?",
      body: `<p>All requests marked <b>Same phone ✓</b> will be approved. Each student's SAMS will work again on the phone/browser they are using now.</p>
        <p class="small">Requests marked <b>Different phone ⚠</b> are not touched.</p>`,
      actions: [{ label: "Cancel", kind: "ghost", onClick: (c) => c() }, { label: "Approve all", kind: "ok", onClick: async (c) => {
        const n = await rpc("approve_same_phone_requests"); toast(`${n} requests approved`, "success"); c(); viewStudents(); } }] });
    $$("[data-ap]").forEach((b) => (b.onclick = async () => { try { await rpc("decide_device", { p_device_row: Number(b.dataset.ap), p_approve: true }); toast("New phone approved", "success"); viewStudents(); } catch (e) { toast(S.errMsg(e), "error"); } }));
    $$("[data-rj]").forEach((b) => (b.onclick = async () => { try { await rpc("decide_device", { p_device_row: Number(b.dataset.rj), p_approve: false }); toast("Request rejected"); viewStudents(); } catch (e) { toast(S.errMsg(e), "error"); } }));
    const bsel = $("select[name=batch]");
    const load = () => { loadStudents(Number(bsel.value)); loadDeviceHistory(Number(bsel.value)); loadSharedPhones(); };
    bsel.onchange = load;
    $("#q").oninput = (e) => { const q = e.target.value.toLowerCase(); $$("#stuList tr[data-q]").forEach((tr) => (tr.style.display = tr.dataset.q.includes(q) ? "" : "none")); };
    $("#tpl").onclick = () => {
      const ws = XLSX.utils.aoa_to_sheet([["Roll No", "Name", "Mobile", "Email", "Group", "Parent Mobile", "Parent Email"],
        ["25001", "Example Student", "9876543210", "student@example.com", "A", "9812345678", "parent@example.com"],
        ["25002", "Second Student", "9876500000", "", "B", "9898989898", ""]]);
      ws["!cols"] = [{ wch: 12 }, { wch: 30 }, { wch: 14 }, { wch: 28 }, { wch: 8 }, { wch: 15 }, { wch: 28 }];
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Students"); XLSX.writeFile(wb, "SAMS_student_import_template.xlsx");
    };
    $("#imp").onchange = (e) => importStudents(e.target.files[0], Number(bsel.value)).finally(() => { e.target.value = ""; load(); });
    $("#add").onclick = () => editStudent(null, Number(bsel.value), load);
    load();
  }

  async function loadSharedPhones() {
    const box = $("#sharedCard"); if (!box) return;
    let groups;
    try { groups = await rpc("shared_phones"); } catch (e) { box.innerHTML = ""; return; }
    box.innerHTML = `<h2 style="margin:0 0 .4rem">Possible shared phones ${groups.length ? `<span class="tag absent">${groups.length}</span>` : ""}</h2>
      <p class="small muted">Registered phones with identical hardware. Either one phone is being used for several roll numbers, or the students own
        identical-model phones. Check their phones in person: <b>Verified</b> if they are separate phones, or <b>Reset</b> the roll number that is not genuine.</p>
      ${groups.length ? groups.map((g) => `<div class="flag-row"><div class="small muted">${esc(g.phone || "")}</div>
        <div>${g.students.map((x) => `<span class="shared-stu"><b>${esc(x.roll_no)}</b> ${esc(x.full_name)} <span class="muted small">${esc(x.batch)}</span>
          <button class="btn small ghost" data-srs="${x.id}" data-name="${esc(x.roll_no + " " + x.full_name)}">Reset</button></span>`).join("")}</div>
        <button class="btn small ok" data-vg="${esc(g.fingerprint)}">✓ Verified – separate phones</button></div>`).join("")
      : `<p class="muted">None found. (Phone details fill in as students open SAMS.)</p>`}`;
    $$("[data-vg]", box).forEach((b) => (b.onclick = async () => {
      try { await rpc("verify_shared_group", { p_fingerprint: b.dataset.vg }); toast("Marked as separate phones", "success"); loadSharedPhones(); }
      catch (e) { toast(S.errMsg(e), "error"); }
    }));
    $$("[data-srs]", box).forEach((b) => (b.onclick = () => modal({ title: "Reset registration?",
      body: `<p><b>${esc(b.dataset.name)}</b> will be logged out and the registered phone removed. The genuine student must register again on their <b>own</b> phone.
        Attendance records are not changed – correct wrongly marked classes in Sessions & corrections.</p>`,
      actions: [{ label: "Cancel", kind: "ghost", onClick: (c) => c() }, { label: "Reset", kind: "danger", onClick: async (c) => {
        await rpc("reset_student", { p_student: Number(b.dataset.srs) }); toast("Registration reset", "success"); c(); viewStudents(); } }] })));
  }

  async function loadDeviceHistory(batch) {
    const box = $("#devHist"); if (!box) return;
    let data;
    try { data = await rpc("device_history", { p_batch_id: batch }); }
    catch (e) { box.innerHTML = `<p class="muted">${esc(S.errMsg(e))}</p>`; return; }
    box.innerHTML = data.length ? `<p class="small">${data.length} approved change${data.length === 1 ? "" : "s"} ·
        ${new Set(data.map((d) => d.roll_no)).size} student${new Set(data.map((d) => d.roll_no)).size === 1 ? "" : "s"}</p>
      <div class="scroll" style="max-height:50vh"><table class="tbl" id="ht"><tr><th>Student</th><th>Old phone</th><th>New phone</th><th>Requested</th><th>Approved</th><th>By</th></tr>
      ${data.map((d) => `<tr data-q="${esc((d.roll_no + " " + d.full_name).toLowerCase())}"><td><b>${esc(d.roll_no)}</b> ${esc(d.full_name)}</td>
        <td class="small">${esc(d.old_phone || "–")}</td><td class="small">${esc(d.new_phone || "–")}${d.current ? ` <span class="tag present">current</span>` : ""}</td>
        <td class="nowrap">${fmtDateTime(d.requested_at)}</td><td class="nowrap">${fmtDateTime(d.approved_at)}</td><td>${esc(d.approved_by || "")}</td></tr>`).join("")}</table></div>`
      : `<p class="muted">No phone changes approved for this batch.</p>`;
    $("#hq").oninput = (e) => { const q = e.target.value.toLowerCase(); $$("#ht tr[data-q]").forEach((tr) => (tr.style.display = tr.dataset.q.includes(q) ? "" : "none")); };
    $("#hxls").onclick = () => {
      if (!data.length) return toast("Nothing to download", "warn");
      const ws = XLSX.utils.json_to_sheet(data.map((d) => ({ "Roll No": d.roll_no, "Name": d.full_name, "Old phone": d.old_phone || "",
        "New phone": d.new_phone || "", "Current phone": d.current ? "Yes" : "No", "Requested": fmtDateTime(d.requested_at),
        "Approved": fmtDateTime(d.approved_at), "Approved by": d.approved_by || "" })));
      ws["!cols"] = [{ wch: 12 }, { wch: 26 }, { wch: 40 }, { wch: 40 }, { wch: 12 }, { wch: 18 }, { wch: 18 }, { wch: 20 }];
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Phone changes");
      XLSX.writeFile(wb, S.safeName(`SAMS Phone changes ${batchName(batch)}`) + ".xlsx");
    };
  }

  async function loadStudents(batch) {
    const list = await rpc("students_overview", { p_batch_id: batch }).catch((e) => { toast(S.errMsg(e), "error"); return []; });
    const reg = list.filter((s) => s.registered).length;
    const viaEmail = list.filter((s) => s.registered && s.registered_with === "email");
    const notPhone = list.filter((s) => s.device_kind && s.device_kind !== "phone" && !s.allow_nonphone && s.status === "active");
    const withTxt = (s) => !s.registered ? "" : s.registered_with === "email" ? `<span class="tag absent">Email</span>`
      : s.registered_with === "mobile" ? "Mobile" : `<span class="muted" title="Registered before SAMS recorded this; the student has both a mobile and an email in the records">not recorded</span>`;
    const kindTxt = (s) => s.device_kind === "tablet" ? ` <span class="tag absent">Tablet ⚠</span>` : s.device_kind === "computer" ? ` <span class="tag absent">Computer ⚠</span>` : "";
    const gc = {}; list.forEach((x) => { if (x.status === "active") { const k = x.group || "none"; gc[k] = (gc[k] || 0) + 1; } });
    $("#stuList").innerHTML = `<p class="small">${list.length} students · ${reg} registered · ${list.length - reg} not yet registered ·
      Practical groups: ${Object.keys(gc).length ? Object.entries(gc).sort().map(([k, n]) => `${k === "none" ? "<b>no group</b>" : "Group " + esc(k)}: ${n}`).join(", ") : "–"}
      <span class="muted">(set groups with the "Group" column in Import Excel, or with Edit)</span></p>
      <p class="small">Registered with email: <b>${viaEmail.length}</b>${viaEmail.length ? ` (${viaEmail.map((x) => esc(x.roll_no)).join(", ")})` : ""}
        · Registered device is not a phone: <b>${notPhone.length}</b>
        <label class="inline">Show <select id="sflt"><option value="">all students</option><option value="email">registered with email</option>
          <option value="notphone">device is not a phone</option><option value="unreg">not yet registered</option><option value="nomob">no mobile number in records</option></select></label></p>
      ${notPhone.length ? `<div class="card attention"><h2 style="margin:0 0 .3rem">Not on a mobile phone <span class="tag absent">${notPhone.length}</span></h2>
        <p class="small">These students' registered device is a <b>tablet or computer</b>. It can no longer mark attendance. Ask them to register their own phone:
          click <b>Reset login/phone</b>, then the student registers on the phone. Use <b>Allow this device</b> only if it really is the student's phone
          (e.g. a foldable phone that SAMS sees as a tablet).</p>
        <table class="tbl small">${notPhone.map((x) => `<tr><td>${esc(x.roll_no)} ${esc(x.full_name)}</td><td>${esc(x.device || "")}${kindTxt(x)}</td>
          <td class="nowrap"><button class="btn small danger" data-rs="${x.id}">Reset login/phone</button>
          <button class="btn small ghost" data-al="${x.id}">Allow this device</button></td></tr>`).join("")}</table></div>` : ""}
      <div class="scroll"><table class="tbl"><tr><th>Roll</th><th>Name</th><th>Default group</th><th>Mobile</th><th>Email</th><th>Registered</th><th>Registered with</th><th>Phone</th><th>Parent contact</th><th>Parent app</th><th>Status</th><th></th></tr>
      ${list.map((s) => `<tr data-q="${esc((s.roll_no + " " + s.full_name + " " + (s.mobile || "")).toLowerCase())}" data-f="${[s.registered && s.registered_with === "email" ? "email" : "",
          s.device_kind && s.device_kind !== "phone" && !s.allow_nonphone ? "notphone" : "", s.registered ? "" : "unreg", s.mobile ? "" : "nomob"].join(" ")}" class="${s.status !== "active" ? "dim" : ""}">
        <td>${esc(s.roll_no)}</td><td>${esc(s.full_name)}</td><td><b>${esc(s.group || "–")}</b></td><td>${esc(s.mobile || "")}</td><td class="small">${esc(s.email || "")}</td>
        <td>${s.registered ? "✓" : `<span class="muted">no</span>`}</td>
        <td class="small">${withTxt(s)}</td>
        <td class="small">${esc(s.device || "")}${kindTxt(s)}${s.allow_nonphone ? ` <span class="tag open" title="Allowed by admin">non-phone allowed</span>` : ""}${s.pending_device ? ` <span class="tag warn">change requested</span>` : ""}</td>
        <td class="small">${esc([s.parent_mobile, s.parent_email].filter(Boolean).join(", ") || "–")}</td>
        <td>${s.parents ? "✓" : `<span class="muted">no</span>`}</td>
        <td>${esc(s.status)}</td>
        <td class="nowrap"><button class="btn small" data-ed="${s.id}">Edit</button>
          ${s.registered ? `<button class="btn small ghost" data-rs="${s.id}">Reset login/phone</button>` : ""}
          ${s.parents ? `<button class="btn small ghost" data-rp="${s.id}">Reset parent login</button>` : ""}</td></tr>`).join("")}</table></div>`;
    $$("[data-ed]").forEach((b) => (b.onclick = () => editStudent(list.find((s) => s.id === Number(b.dataset.ed)), batch, () => loadStudents(batch))));
    $("#sflt").onchange = (e) => { const v = e.target.value; $("#q").value = "";
      $$("#stuList tr[data-q]").forEach((tr) => (tr.style.display = !v || tr.dataset.f.split(" ").includes(v) ? "" : "none")); };
    $$("[data-al]").forEach((b) => (b.onclick = () => {
      const x = list.find((y) => y.id === Number(b.dataset.al));
      modal({ title: "Allow this device?", body: `<p><b>${esc(x.roll_no)} ${esc(x.full_name)}</b> – ${esc(x.device || "")}</p>
        <p>Allow only after you have <b>seen that this is the student's own phone</b> (for example a foldable phone that SAMS sees as a tablet).
        A real tablet should not be allowed – that is how absent students get proxy attendance.</p>
        <p class="small">You can remove the permission later in Edit.</p>`,
        actions: [{ label: "Cancel", kind: "ghost", onClick: (c) => c() }, { label: "Allow", kind: "primary", onClick: async (c) => {
          await rpc("set_allow_nonphone", { p_student: x.id, p_allow: true }); toast("Allowed", "success"); c(); loadStudents(batch); } }] });
    }));
    $$("[data-rp]").forEach((b) => (b.onclick = () => {
      const s = list.find((x) => x.id === Number(b.dataset.rp));
      modal({ title: "Reset parent login?", body: `<p>The parent account linked to <b>${esc(s.roll_no)} ${esc(s.full_name)}</b> will be removed from this student.
        The parent can register again (e.g. after a forgotten password or a changed number). Attendance is not affected.</p>
        <p class="small">Check the parent contact in <b>Edit</b> first if the number has changed.</p>`,
        actions: [{ label: "Cancel", kind: "ghost", onClick: (c) => c() }, { label: "Reset parent login", kind: "danger", onClick: async (c) => {
          await rpc("reset_parent", { p_student: s.id }); toast("Parent login reset", "success"); c(); loadStudents(batch); } }] });
    }));
    $$("[data-rs]").forEach((b) => (b.onclick = () => {
      const s = list.find((x) => x.id === Number(b.dataset.rs));
      modal({ title: "Reset registration?", body: `<p><b>${esc(s.roll_no)} ${esc(s.full_name)}</b> will be logged out and the registered phone removed.
        The student must use <b>New registration</b> again (with roll no + mobile number) on <b>their own mobile phone</b>. Attendance records are not affected.</p>
        <p class="small">Use this for forgotten passwords or a lost/changed phone.</p>`,
        actions: [{ label: "Cancel", kind: "ghost", onClick: (c) => c() }, { label: "Reset", kind: "danger", onClick: async (c) => {
          await rpc("reset_student", { p_student: s.id }); toast("Registration reset", "success"); c(); loadStudents(batch); } }] });
    }));
  }

  async function importStudents(file, batch) {
    if (!file) return;
    const wb = XLSX.read(await file.arrayBuffer());
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: false });
    const norm = (k) => k.toLowerCase().replace(/[^a-z]/g, "");
    const isParent = (k) => /parent|father|mother|guardian/.test(norm(k));
    // student columns ignore "Parent ..." columns; parent columns use only them
    const pick = (r, keys, parent = false) => { for (const k of Object.keys(r)) if (isParent(k) === parent && keys.some((x) => norm(k).includes(x))) return String(r[k]).trim(); return ""; };
    const data = rows.map((r) => ({ roll_no: pick(r, ["roll", "regno", "enrol"]), full_name: pick(r, ["name"]), mobile: pick(r, ["mobile", "phone", "contact"]),
      email: pick(r, ["email", "mail"]), group: pick(r, ["group", "practicalbatch", "subbatch"]).toUpperCase(),
      parent_mobile: pick(r, ["mobile", "phone", "contact"], true), parent_email: pick(r, ["email", "mail"], true) }))
      .filter((r) => r.roll_no && r.full_name);
    if (!data.length) return toast("No rows found. Columns needed: Roll No, Name, Mobile, Email.", "error", 6000);
    return new Promise((resolve) => modal({
      title: `Import ${data.length} students into ${batchName(batch)}?`,
      body: `<p class="small">First rows:</p><table class="tbl"><tr><th>Roll</th><th>Name</th><th>Mobile</th><th>Email</th><th>Group</th><th>Parent mobile</th><th>Parent email</th></tr>${data.slice(0, 5).map((r) => `<tr><td>${esc(r.roll_no)}</td><td>${esc(r.full_name)}</td><td>${esc(r.mobile)}</td><td>${esc(r.email)}</td><td>${esc(r.group)}</td><td>${esc(r.parent_mobile)}</td><td>${esc(r.parent_email)}</td></tr>`).join("")}</table>
        <p class="small">Existing roll numbers are updated; new ones are added. Each student needs a mobile <i>or</i> email to register.</p>`,
      actions: [{ label: "Cancel", kind: "ghost", onClick: (c) => { c(); resolve(); } },
        { label: "Import", kind: "primary", onClick: async (c) => {
          const r = await rpc("import_students", { p_batch_id: batch, p_rows: data });
          toast(`Imported: ${r.inserted} new, ${r.updated} updated, ${r.skipped} skipped`, "success", 6000); c(); resolve(); } }]
    }));
  }

  function editStudent(s, batch, after) {
    modal({
      title: s ? `Edit ${s.roll_no}` : `Add student to ${batchName(batch)}`,
      body: `<label>Roll No<input id="e_roll" value="${esc(s ? s.roll_no : "")}" ${s ? "disabled" : ""}></label>
        <label>Name<input id="e_name" value="${esc(s ? s.full_name : "")}"></label>
        <label>Mobile<input id="e_mob" value="${esc(s ? s.mobile || "" : "")}"></label>
        <label>Email<input id="e_mail" value="${esc(s ? s.email || "" : "")}"></label>
        <label>Parent mobile (for the parent app)<input id="e_pm" value="${esc(s ? s.parent_mobile || "" : "")}"></label>
        <label>Parent email<input id="e_pe" value="${esc(s ? s.parent_email || "" : "")}"></label>
        <label>Default practical group (e.g. A, B, C – departments may use their own division)<input id="e_grp" value="${esc(s ? s.group || "" : "")}" maxlength="10"></label>
        ${s ? `<label class="check"><input type="checkbox" id="e_anp" ${s.allow_nonphone ? "checked" : ""}> Allow a device that SAMS does not recognise as a phone
          <span class="small muted">(only for the student's own phone, e.g. a foldable phone seen as a tablet – never for a tablet)</span></label>` : ""}
        ${s ? `<label>Status<select id="e_st"><option value="active" ${s.status === "active" ? "selected" : ""}>Active</option><option value="inactive" ${s.status !== "active" ? "selected" : ""}>Inactive (left / transferred)</option></select></label>` : ""}`,
      actions: [{ label: "Cancel", kind: "ghost", onClick: (c) => c() }, { label: "Save", kind: "primary", onClick: async (c, el) => {
        const rec = { full_name: $("#e_name", el).value.trim(), mobile: $("#e_mob", el).value.trim() || null, email: ($("#e_mail", el).value.trim().toLowerCase()) || null,
          practical_group: $("#e_grp", el).value.trim().toUpperCase() || null,
          parent_mobile: $("#e_pm", el).value.trim() || null, parent_email: $("#e_pe", el).value.trim().toLowerCase() || null };
        if (!rec.full_name) return toast("Name is required", "warn");
        let res;
        if (s) res = await sb.from("students").update({ ...rec, status: $("#e_st", el).value }).eq("id", s.id);
        else { const roll = $("#e_roll", el).value.trim(); if (!roll) return toast("Roll No is required", "warn"); res = await sb.from("students").insert({ ...rec, roll_no: roll, batch_id: batch }); }
        if (res.error) return toast(S.errMsg(res.error), "error");
        if (s && $("#e_anp", el).checked !== !!s.allow_nonphone) await rpc("set_allow_nonphone", { p_student: s.id, p_allow: $("#e_anp", el).checked });
        toast("Saved", "success"); c(); after && after();
      } }]
    });
  }


  // ================================================================ PRACTICAL GROUPS
  async function viewGroups() {
    const main = $("#main");
    if (needMasters(main)) return;
    const depts = takeDepts();
    main.innerHTML = `<h1>Practical groups</h1>
      <p class="muted">The administrator sets the <b>default groups</b> for each MBBS batch. A department may use the default groups
        or make <b>its own division</b> – it then applies only to that department's classes and percentages. Every change is recorded.</p>
      <form class="filters card" id="gflt">
        <label>Division for<select name="dept">${isAdminRole() ? `<option value="DEFAULT">Default groups (all departments)</option>` : ""}${options(depts, "id", "name", isAdminRole() ? "" : state.me.department_id)}</select></label>
        <label>Batch${batchSelect()}</label><button class="btn primary">Show</button></form>
      <div id="gbox"></div>`;
    $("#gflt").onsubmit = (e) => { e.preventDefault(); const f = new FormData(e.target); loadGroupEditor(f.get("dept"), Number(f.get("batch"))); };
    $("#gflt").requestSubmit();
  }

  async function loadGroupEditor(deptVal, batch) {
    const box = $("#gbox");
    const isDefault = deptVal === "DEFAULT";
    const dept = isDefault ? null : Number(deptVal);
    box.innerHTML = `<div class="card"><p class="muted">Loading…</p></div>`;
    let list;
    try {
      if (isDefault) {
        list = (await rpc("students_overview", { p_batch_id: batch })).filter((x) => x.status === "active")
          .map((x) => ({ id: x.id, roll_no: x.roll_no, full_name: x.full_name, default_group: grp(x.group), dept_group: grp(x.group), group: grp(x.group) }));
      } else {
        list = await rpc("dept_group_list", { p_department_id: dept, p_batch_id: batch });
      }
    } catch (e) { box.innerHTML = ""; return toast(S.errMsg(e), "error"); }
    const own = !isDefault && list.some((x) => x.dept_group);
    const title = isDefault ? `Default groups · ${batchName(batch)}` : `${deptName(dept)} · ${batchName(batch)}`;
    const counts = () => {
      const c = {}; $$("#gt input[data-id]").forEach((i) => { const v = grp(i.value) || grp(i.placeholder) || "–"; c[v] = (c[v] || 0) + 1; });
      return Object.entries(c).sort().map(([k, n]) => `${k === "–" ? "<b>no group</b>" : "Group " + esc(k)}: ${n}`).join(" · ");
    };
    box.innerHTML = `<div class="card">
      <div class="toolbar"><b>${esc(title)}</b>
        ${isDefault ? "" : `<span class="tag ${own ? "open" : ""}">${own ? "Using this department's own division" : "Using default groups"}</span>`}
        <span class="grow"></span>
        <button class="btn small" id="gAuto">⚙ Auto-divide</button>
        <label class="btn small">⬆ Import Excel<input type="file" id="gImp" accept=".xlsx,.xls,.csv" hidden></label>
        <button class="btn small" id="gXls">⬇ Excel</button>
        ${!isDefault && own ? `<button class="btn small danger" id="gReset">Use default groups</button>` : ""}
        <button class="btn small primary" id="gSave">Save changes</button></div>
      <p class="small" id="gCount"></p>
      <p class="small muted">${isDefault ? "Type a group (A, B, C …) for each student." :
        "Type this department's group for each student. Leave a box empty to use the student's default group (shown in grey)."}</p>
      <div class="scroll"><table class="tbl" id="gt"><tr><th>Roll</th><th>Name</th>${isDefault ? "" : "<th>Default group</th>"}<th>${isDefault ? "Default group" : esc(deptName(dept)) + " group"}</th></tr>
      ${list.map((x) => `<tr><td>${esc(x.roll_no)}</td><td>${esc(x.full_name)}</td>${isDefault ? "" : `<td class="muted">${esc(x.default_group || "–")}</td>`}
        <td><input data-id="${x.id}" value="${esc(isDefault ? x.group || "" : x.dept_group || "")}" placeholder="${esc(isDefault ? "" : x.default_group || "")}" maxlength="10" style="width:90px;text-transform:uppercase"></td></tr>`).join("")}
      </table></div></div>`;
    const refresh = () => ($("#gCount").innerHTML = counts());
    $$("#gt input").forEach((i) => (i.oninput = refresh)); refresh();

    $("#gAuto").onclick = () => modal({
      title: "Auto-divide by roll number",
      body: `<p class="small">Students are taken in roll-number order and split into equal consecutive groups.</p>
        <label>Number of groups<input type="number" id="an" min="2" max="26" value="4"></label>
        <label>Group names<select id="as"><option value="L">A, B, C, D …</option><option value="N">1, 2, 3, 4 …</option><option value="P">Prefix + number (e.g. D1, D2 …)</option></select></label>
        <label>Prefix (only for "Prefix + number")<input id="ap" value="${esc(isDefault ? "G" : (deptName(dept) || "G").slice(0, 1).toUpperCase())}" maxlength="4"></label>
        <p class="small muted">Nothing is saved until you click <b>Save changes</b>.</p>`,
      actions: [{ label: "Cancel", kind: "ghost", onClick: (c) => c() }, { label: "Fill groups", kind: "primary", onClick: (c, el) => {
        const n = Math.max(2, Math.min(26, Number($("#an", el).value) || 4)), st = $("#as", el).value, pre = $("#ap", el).value.trim().toUpperCase();
        const inputs = $$("#gt input[data-id]"), size = Math.ceil(inputs.length / n);
        inputs.forEach((inp, k) => { const g = Math.floor(k / size); inp.value = st === "L" ? String.fromCharCode(65 + g) : st === "N" ? String(g + 1) : pre + (g + 1); });
        refresh(); c(); toast("Groups filled – check them, then click Save changes.", "info", 5000);
      } }]
    });
    $("#gImp").onchange = async (e) => {
      const f = e.target.files[0]; e.target.value = ""; if (!f) return;
      const wb = XLSX.read(await f.arrayBuffer());
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: false });
      const key = (r, words) => Object.keys(r).find((k) => words.some((w) => k.toLowerCase().replace(/[^a-z]/g, "").includes(w)));
      const byRoll = new Map(list.map((x) => [String(x.roll_no).trim().toLowerCase(), x.id]));
      let n = 0, miss = 0;
      rows.forEach((r) => {
        const kr = key(r, ["roll"]), kg = key(r, ["group", "batch"]); if (!kr || !kg) return;
        const id = byRoll.get(String(r[kr]).trim().toLowerCase());
        const inp = id && $(`#gt input[data-id="${id}"]`);
        if (inp) { inp.value = grp(r[kg]); n++; } else miss++;
      });
      refresh();
      toast(n ? `${n} groups filled from Excel${miss ? `, ${miss} roll numbers not found` : ""}. Click Save changes.` : "No rows found. Columns needed: Roll No, Group.", n ? "info" : "error", 6000);
    };
    $("#gXls").onclick = () => {
      const aoa = [["Roll No", "Name", ...(isDefault ? [] : ["Default group"]), "Group"]];
      list.forEach((x) => { const inp = $(`#gt input[data-id="${x.id}"]`); aoa.push([x.roll_no, x.full_name, ...(isDefault ? [] : [x.default_group || ""]), grp(inp.value) || grp(inp.placeholder)]); });
      const ws = XLSX.utils.aoa_to_sheet(aoa); ws["!cols"] = [{ wch: 12 }, { wch: 30 }, { wch: 14 }, { wch: 10 }];
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Groups");
      XLSX.writeFile(wb, S.safeName(`SAMS Groups ${isDefault ? "Default" : deptName(dept)} ${batchName(batch)}`) + ".xlsx");
    };
    const r = $("#gReset"); if (r) r.onclick = () => modal({
      title: "Use default groups?", body: `<p>${esc(deptName(dept))}'s own division for ${esc(batchName(batch))} will be removed and all students go back to their default groups.
        Past attendance records are not changed, but percentages are recalculated with the default groups.</p>`,
      actions: [{ label: "Cancel", kind: "ghost", onClick: (c) => c() }, { label: "Use default groups", kind: "danger", onClick: async (c) => {
        await rpc("reset_dept_groups", { p_department_id: dept, p_batch_id: batch }); c(); toast("Default groups restored", "success"); loadGroupEditor(deptVal, batch); } }]
    });
    $("#gSave").onclick = async () => {
      const rows = $$("#gt input[data-id]").map((i) => ({ student_id: Number(i.dataset.id), group: grp(i.value) }));
      try {
        const res = isDefault ? await rpc("set_default_groups", { p_batch_id: batch, p_rows: rows })
                              : await rpc("set_dept_groups", { p_department_id: dept, p_batch_id: batch, p_rows: rows });
        toast(`Saved (${(res.set || 0) + (res.cleared || 0)} changes). All changes are recorded in the audit trail.`, "success", 5000);
        loadGroupEditor(deptVal, batch);
      } catch (e) { toast(S.errMsg(e), "error"); }
    };
  }

  // ================================================================ AUDIT
  // ================================================================ OLD ATTENDANCE (before SAMS)
  async function viewPrior() {
    const main = $("#main");
    if (needMasters(main)) return;
    const depts = isViewer() ? viewDepts() : takeDepts();
    main.innerHTML = `<h1>Old attendance (before SAMS)</h1>
      <p class="muted">Add the attendance of the months <b>before SAMS started</b> so that students, parents and reports show the
        <b>cumulative</b> percentage. Upload one Excel file per session type (Theory, Practical, …). The file may have either
        <b>classes held + classes attended</b> for each student, or a <b>date-wise P/A register</b> – SAMS counts the P and A.</p>
      <form class="filters card" id="pflt">
        <label>Department<select name="dept" required>${options(depts, "id", "name", state.me.department_id || (depts[0] || {}).id)}</select></label>
        <label>Batch${batchSelect()}</label><button class="btn primary">Show</button></form>
      <div id="pbox"></div>`;
    $("#pflt").onsubmit = (e) => { e.preventDefault(); const f = new FormData(e.target); loadPrior(Number(f.get("dept")), Number(f.get("batch"))); };
    $("#pflt").requestSubmit();
  }

  async function loadPrior(dept, batch) {
    const box = $("#pbox");
    box.innerHTML = `<div class="card"><p class="muted">Loading…</p></div>`;
    let L;
    try { L = await rpc("prior_list", { p_batch_id: batch, p_department_id: dept }); } catch (e) { box.innerHTML = ""; return toast(S.errMsg(e), "error"); }
    const edit = canTake(dept);
    const { data: first } = await sb.from("class_sessions").select("session_date").eq("department_id", dept).eq("batch_id", batch)
      .eq("status", "closed").order("session_date").limit(1);
    const firstSams = first && first[0] ? first[0].session_date : null;
    const dayBefore = (d) => { const x = new Date(d + "T00:00:00"); x.setDate(x.getDate() - 1); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
    box.innerHTML = `
      <div class="card"><h2>Uploaded for ${esc(deptName(dept))} · ${esc(batchName(batch))}</h2>
        ${L.types.length ? `<table class="tbl"><tr><th>Session type</th><th>Period</th><th>Students</th><th>Most classes held</th><th>Average %</th><th></th></tr>
          ${L.types.map((t) => `<tr><td><b>${esc(t.label)}</b></td><td>${fmtDate(t.from)} – ${fmtDate(t.upto)}</td><td>${t.students}</td><td>${t.held_max}</td>
            <td>${t.avg_pct ?? "–"}%</td><td class="nowrap"><button class="btn small" data-pv="${esc(t.type)}">View</button>
            ${edit ? `<button class="btn small danger" data-pd="${esc(t.type)}">Remove</button>` : ""}</td></tr>`).join("")}</table>`
          : `<p class="muted">Nothing uploaded yet – students' percentages are from SAMS classes only.</p>`}
      </div>
      ${edit ? `<div class="card"><h2>Upload old attendance</h2>
        <ol class="small steps-list">
          <li>Click <b>Download template</b> – it already has all roll numbers and names of this batch.</li>
          <li>Fill <b>Classes held</b> and <b>Classes attended</b> for each student (from your register; count a 2-hour practical as 2, a 3-hour dissection as 3), <i>or</i> upload your own date-wise
            register with one column per class and P / A in the cells.</li>
          <li>Choose the session type and the period, then choose the file. You will see a preview before anything is saved.</li></ol>
        <form id="pup" class="filters">
          <label>Session type${typeSelect("type", null, dept)}</label>
          <label>From<input type="date" name="from" required></label>
          <label>Up to<input type="date" name="upto" required ${firstSams ? `max="${dayBefore(firstSams)}" value="${dayBefore(firstSams)}"` : ""}></label>
          <label>Excel file<input type="file" name="file" accept=".xlsx,.xls,.csv" required></label>
          <button class="btn primary">Check file</button>
          <button type="button" class="btn ghost" id="ptpl">⬇ Download template</button></form>
        <p class="small muted">${firstSams ? `SAMS classes in this department start on <b>${fmtDate(firstSams)}</b>, so the old period must end on or before
          <b>${fmtDate(dayBefore(firstSams))}</b> (no class is counted twice). ` : ""}Uploading the same session type again <b>replaces</b> the earlier upload.
          Old attendance counts in <b>Cumulative</b> reports, the students' and parents' term percentages and shortage alerts – not in month-wise views.</p></div>` : ""}
      <div class="card"><h2>Upload history</h2>${L.log.length ? `<table class="tbl small"><tr><th>When</th><th>By</th><th>Action</th><th>Type</th><th>Period</th><th>Students</th><th>File</th></tr>
        ${L.log.map((l) => `<tr><td>${esc(new Date(l.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }))}</td><td>${esc(l.by)}</td>
          <td>${esc(l.action)}</td><td>${esc(l.type)}</td><td>${l.from ? fmtDate(l.from) + " – " + fmtDate(l.upto) : ""}</td><td>${l.students ?? ""}</td><td>${esc(l.file || "")}</td></tr>`).join("")}</table>`
        : `<p class="muted small">No uploads yet.</p>`}</div>`;
    $$("[data-pv]", box).forEach((b) => (b.onclick = async () => {
      try {
        const rows = await rpc("prior_detail", { p_batch_id: batch, p_department_id: dept, p_type: b.dataset.pv });
        modal({ title: `${typeLabel(b.dataset.pv)} – old attendance (${rows.length} students)`, wide: true,
          body: `<div class="scroll" style="max-height:60vh"><table class="tbl small"><tr><th>Roll</th><th>Name</th><th>Held</th><th>Attended</th><th>%</th></tr>
            ${rows.map((r) => `<tr><td>${esc(r.roll_no)}</td><td>${esc(r.full_name)}</td><td>${r.held}</td><td>${r.attended}</td><td>${pctText(pct(r.attended, r.held))}</td></tr>`).join("")}</table></div>` });
      } catch (e) { toast(S.errMsg(e), "error"); }
    }));
    $$("[data-pd]", box).forEach((b) => (b.onclick = () => modal({
      title: `Remove old ${typeLabel(b.dataset.pd)} attendance?`,
      body: `<p>The old ${esc(typeLabel(b.dataset.pd))} figures of ${esc(deptName(dept))} · ${esc(batchName(batch))} will no longer be added to the
        students' percentages. SAMS attendance is not affected. This is recorded in the upload history.</p>`,
      actions: [{ label: "Cancel", kind: "ghost", onClick: (c) => c() }, { label: "Remove", kind: "danger", onClick: async (c) => {
        const n = await rpc("prior_delete", { p_batch_id: batch, p_department_id: dept, p_type: b.dataset.pd });
        toast(`Removed for ${n} students`, "success"); c(); loadPrior(dept, batch); } }]
    })));
    if (!edit) return;
    $("#ptpl").onclick = () => priorTemplate(dept, batch, new FormData($("#pup")).get("type")).catch((e) => toast(S.errMsg(e), "error"));
    $("#pup").onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      if (f.get("from") > f.get("upto")) return toast("'From' must be before 'Up to'", "warn");
      try { await priorPreview(dept, batch, f.get("type"), f.get("from"), f.get("upto"), f.get("file")); } catch (er) { toast(S.errMsg(er), "error", 8000); }
    };
  }

  async function priorTemplate(dept, batch, type) {
    const { data, error } = await sb.from("students").select("roll_no, full_name").eq("batch_id", batch).eq("status", "active").order("roll_no");
    if (error) throw error;
    const aoa = [["Roll No", "Name", "Classes held", "Classes attended"], ...data.map((s) => [s.roll_no, s.full_name, "", ""])];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = [{ wch: 12 }, { wch: 30 }, { wch: 14 }, { wch: 16 }];
    styleRow(ws, 0, 4, XS.head);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Old attendance");
    XLSX.writeFile(wb, S.safeName(`SAMS old attendance ${deptName(dept)} ${batchName(batch)} ${typeLabel(type)}`) + ".xlsx");
  }

  // Read an old-attendance Excel: (a) Held / Attended columns, or (b) date-wise register with P / A cells
  function parsePriorSheet(rows) {
    const norm = (k) => String(k).toLowerCase().replace(/[^a-z]/g, "");
    const keys = rows.length ? Object.keys(rows[0]) : [];
    const rollKey = keys.find((k) => /roll|regno|enrol/.test(norm(k)));
    if (!rollKey) throw new Error("No 'Roll No' column found in the file.");
    const nameKey = keys.find((k) => k !== rollKey && /name/.test(norm(k)));
    const heldKey = keys.find((k) => /held|conducted|delivered|totalclass|total|classes$/.test(norm(k)) && !/attend|present/.test(norm(k)) && k !== rollKey && k !== nameKey);
    const attKey = keys.find((k) => /attend|present/.test(norm(k)) && !/percent|%/.test(String(k).toLowerCase() + norm(k)));
    const P = /^(p|present|1|✓|√|y|yes)$/i, A = /^(a|ab|abs|absent|0|x|✗|n|no)$/i;
    const val = (v) => String(v ?? "").trim();
    const data = rows.filter((r) => val(r[rollKey])).map((r) => ({ roll_no: val(r[rollKey]), name: nameKey ? val(r[nameKey]) : "" }));
    if (heldKey && attKey) {
      rows.filter((r) => val(r[rollKey])).forEach((r, i) => { data[i].held = val(r[heldKey]); data[i].attended = val(r[attKey]); });
      return { format: `Totals – columns “${heldKey}” and “${attKey}”`, data };
    }
    // date-wise register: every other column whose cells are mostly P / A
    const regCols = keys.filter((k) => {
      if (k === rollKey || k === nameKey) return false;
      const vals = rows.map((r) => val(r[k])).filter(Boolean);
      return vals.length && vals.filter((v) => P.test(v) || A.test(v)).length >= vals.length * 0.8;
    });
    if (!regCols.length) throw new Error("Could not read the file. Use the template (Classes held / Classes attended) or a register with P / A in each class column.");
    const bad = [];
    rows.filter((r) => val(r[rollKey])).forEach((r, i) => {
      let h = 0, a = 0;
      regCols.forEach((k) => { const v = val(r[k]); if (!v || v === "-") return; if (P.test(v)) { h++; a++; } else if (A.test(v)) h++; else bad.push(`${data[i].roll_no}: “${v}” in ${k}`); });
      data[i].held = h; data[i].attended = a;
    });
    return { format: `Date-wise register – ${regCols.length} class columns counted (P = present, A/AB = absent, blank = not applicable)`, data, bad };
  }

  async function priorPreview(dept, batch, type, from, upto, file) {
    if (!file || !file.size) throw new Error("Choose the Excel file");
    const wb = XLSX.read(await file.arrayBuffer());
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: false });
    const R = parsePriorSheet(rows);
    if (!R.data.length) throw new Error("No student rows found in the file.");
    const show = R.data.slice(0, 8);
    modal({
      title: `Upload old ${typeLabel(type)} attendance – ${deptName(dept)}`, wide: true,
      body: `<p><b>${R.data.length}</b> students · period <b>${fmtDate(from)} – ${fmtDate(upto)}</b> · batch ${esc(batchName(batch))}</p>
        <p class="small">File read as: ${esc(R.format)}</p>
        ${R.bad && R.bad.length ? `<div class="note warn small">Some cells were not P or A and were ignored: ${esc(R.bad.slice(0, 6).join("; "))}${R.bad.length > 6 ? " …" : ""}</div>` : ""}
        <table class="tbl small"><tr><th>Roll</th><th>Name</th><th>Held</th><th>Attended</th><th>%</th></tr>
          ${show.map((r) => `<tr><td>${esc(r.roll_no)}</td><td>${esc(r.name)}</td><td>${esc(r.held)}</td><td>${esc(r.attended)}</td><td>${pctText(pct(Number(r.attended), Number(r.held)))}</td></tr>`).join("")}
          ${R.data.length > show.length ? `<tr><td colspan="5" class="muted">… and ${R.data.length - show.length} more</td></tr>` : ""}</table>
        <div id="perr"></div>
        <p class="small muted">Nothing is saved until you click Upload. If any row has a problem, nothing is saved and the problems are listed here.</p>`,
      actions: [{ label: "Cancel", kind: "ghost", onClick: (c) => c() }, { label: "Upload", kind: "primary", onClick: async (c, el) => {
        const res = await rpc("prior_import", { p_batch_id: batch, p_department_id: dept, p_type: type, p_from: from, p_upto: upto,
          p_rows: R.data.map((r) => ({ roll_no: r.roll_no, held: r.held, attended: r.attended })), p_file: file.name });
        if (!res.ok) {
          $("#perr", el).innerHTML = `<div class="note error small"><b>Not saved – please correct ${res.error_count} row(s) in the file:</b><br>${res.errors.map(esc).join("<br>")}${res.error_count > res.errors.length ? "<br>…" : ""}</div>`;
          return;
        }
        c();
        toast(`Saved old ${typeLabel(type)} attendance for ${res.saved} students${res.replaced ? " (earlier upload replaced)" : ""}.`, "success", 6000);
        if (res.missing.length) modal({ title: `${res.missing.length} students were not in the file`,
          body: `<p>These students have no old ${esc(typeLabel(type))} attendance (their % is from SAMS classes only). If they should have, add them to the file and upload it again.</p>
            <p class="small">${res.missing.map(esc).join("<br>")}</p>` });
        loadPrior(dept, batch);
      } }]
    });
  }

  async function viewAudit() {
    const main = $("#main");
    if (needMasters(main)) return;
    const [from, to] = S.monthRange(S.thisMonth());
    main.innerHTML = `<h1>Audit trail</h1><p class="muted">Every manual correction and alternative entry, with reason, faculty and time. Records cannot be edited or deleted.</p>
      <form class="filters card" id="flt"><label>Department${deptSelect("dept")}</label><label>Batch${batchSelect()}</label>
      <label>Class date from<input type="date" name="from" value="${from}"></label><label>to<input type="date" name="to" value="${to}"></label>
      <button class="btn primary">Show</button></form>
      <h2>Attendance corrections</h2><div id="al" class="card"></div>
      <h2>Practical group changes</h2><div id="gl" class="card"></div>`;
    $("#flt").onsubmit = (e) => { e.preventDefault(); const f = new FormData(e.target);
      showAudit({ dept: f.get("dept"), batch: f.get("batch"), from: f.get("from"), to: f.get("to") }, $("#al"));
      showGroupHistory(Number(f.get("dept")), Number(f.get("batch"))); };
    $("#flt").requestSubmit();
  }


  async function showGroupHistory(dept, batch) {
    const box = $("#gl");
    let data;
    try { data = await rpc("group_history", { p_department_id: dept, p_batch_id: batch }); }
    catch (e) { box.innerHTML = `<p class="muted">${esc(S.errMsg(e))}</p>`; return; }
    box.innerHTML = data.length ? `<div class="toolbar"><span class="small muted">Changes to ${esc(deptName(dept))}'s own groups and to default groups (all ${esc(batchName(batch))} students).</span>
        <span class="grow"></span><button class="btn small" id="gaxls">⬇ Excel</button></div>
      <div class="scroll" style="max-height:45vh"><table class="tbl"><tr><th>Changed at</th><th>Division</th><th>Student</th><th>Change</th><th>By</th></tr>
      ${data.map((a) => `<tr><td class="nowrap">${fmtDateTime(a.changed_at)}</td><td>${esc(a.scope)}</td><td><b>${esc(a.roll_no)}</b> ${esc(a.full_name)}</td>
        <td>${esc(a.old_group || "none")} → <b>${esc(a.new_group || (a.scope === "Default group" ? "none" : "default"))}</b></td><td>${esc(a.by || "")}</td></tr>`).join("")}</table></div>`
      : `<p class="muted">No group changes recorded.</p>`;
    const b = $("#gaxls"); if (b) b.onclick = () => {
      const ws = XLSX.utils.json_to_sheet(data.map((a) => ({ "Changed at": fmtDateTime(a.changed_at), "Division": a.scope, "Roll No": a.roll_no,
        "Name": a.full_name, "Old group": a.old_group || "", "New group": a.new_group || "", "By": a.by })));
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Group changes"); XLSX.writeFile(wb, "SAMS_group_changes.xlsx");
    };
  }

  async function showAudit(flt, target) {
    let q = sb.from("attendance_audit").select("*, students(roll_no, full_name), class_sessions!inner(session_date, session_type, department_id, batch_id, topic)")
      .order("changed_at", { ascending: false }).limit(1000);
    if (flt.session) q = q.eq("session_id", flt.session);
    if (flt.dept) q = q.eq("class_sessions.department_id", flt.dept);
    if (flt.batch) q = q.eq("class_sessions.batch_id", flt.batch);
    if (flt.from) q = q.gte("class_sessions.session_date", flt.from);
    if (flt.to) q = q.lte("class_sessions.session_date", flt.to);
    const { data, error } = await q;
    if (error) return toast(S.errMsg(error), "error");
    const html = data.length ? `<div class="toolbar"><span class="grow"></span><button class="btn small" id="axls">⬇ Excel</button></div>
      <div class="scroll"><table class="tbl"><tr><th>Changed at</th><th>Class</th><th>Student</th><th>Change</th><th>Type</th><th>Reason</th><th>By</th></tr>
      ${data.map((a) => `<tr><td class="nowrap">${fmtDateTime(a.changed_at)}</td><td>${fmtDate(a.class_sessions.session_date)} ${esc(typeLabel(a.class_sessions.session_type))}</td>
      <td><b>${esc(a.students.roll_no)}</b> ${esc(a.students.full_name)}</td><td>${esc(a.old_status || "none")} → <b>${esc(a.new_status)}</b></td>
      <td>${esc(a.new_method)}</td><td class="small">${esc(a.reason)}</td><td>${esc(a.changed_by_name || "")}</td></tr>`).join("")}</table></div>`
      : `<p class="muted">No corrections found.</p>`;
    if (target) target.innerHTML = html; else modal({ title: "Audit trail", body: html, wide: true });
    const b = $("#axls"); if (b) b.onclick = () => {
      const ws = XLSX.utils.json_to_sheet(data.map((a) => ({ "Changed at": fmtDateTime(a.changed_at), "Class date": a.class_sessions.session_date,
        "Type": typeLabel(a.class_sessions.session_type), "Roll No": a.students.roll_no, "Name": a.students.full_name,
        "Old": a.old_status || "", "New": a.new_status, "Entry": a.new_method, "Reason": a.reason, "By": a.changed_by_name })));
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Audit"); XLSX.writeFile(wb, "SAMS_audit_trail.xlsx");
    };
  }

  // ================================================================ ADMIN
  async function viewAdmin() {
    const main = $("#main");
    if (state.me.role !== "admin") { main.innerHTML = `<p>Admins only.</p>`; return; }
    await loadMasters();
    const { data: staff } = await sb.from("staff").select("*").order("status").order("full_name");
    const st = state.settings;
    main.innerHTML = `<h1>Administration</h1>
      <div class="grid2">
      <div class="card"><h2>Departments & eligibility thresholds</h2>
        <table class="tbl" id="dt"><tr><th>Name</th><th>Code</th><th>Theory %</th><th>Practical %</th><th></th></tr>
        ${state.departments.map((d) => `<tr data-id="${d.id}"><td><input value="${esc(d.name)}" data-k="name"></td><td><input value="${esc(d.code || "")}" data-k="code" style="width:70px"></td>
          <td><input type="number" min="0" max="100" value="${d.theory_threshold}" data-k="theory_threshold" style="width:70px"></td>
          <td><input type="number" min="0" max="100" value="${d.practical_threshold}" data-k="practical_threshold" style="width:70px"></td>
          <td><button class="btn small" data-save>Save</button></td></tr>`).join("")}
        <tr data-new><td><input placeholder="New department" data-k="name"></td><td><input data-k="code" style="width:70px"></td>
          <td><input type="number" value="75" data-k="theory_threshold" style="width:70px"></td><td><input type="number" value="80" data-k="practical_threshold" style="width:70px"></td>
          <td><button class="btn small primary" data-save>Add</button></td></tr></table></div>
      <div class="card"><h2>MBBS batches</h2>
        <table class="tbl" id="bt"><tr><th>Batch name</th><th>Start year</th><th>Active</th><th></th></tr>
        ${state.batches.map((b) => `<tr data-id="${b.id}"><td><input value="${esc(b.name)}" data-k="name"></td><td><input type="number" value="${b.start_year || ""}" data-k="start_year" style="width:80px"></td>
          <td><input type="checkbox" ${b.active ? "checked" : ""} data-k="active"></td><td><button class="btn small" data-save>Save</button></td></tr>`).join("")}
        <tr data-new><td><input placeholder="e.g. MBBS 2025-26" data-k="name"></td><td><input type="number" data-k="start_year" style="width:80px"></td>
          <td><input type="checkbox" checked data-k="active"></td><td><button class="btn small primary" data-save>Add</button></td></tr></table></div>
      </div>
      <div class="card"><h2>Staff accounts</h2>
        <p class="small muted">Staff create their own account from the login page; approve them here and choose the role.<br>
        <b>Faculty</b>: takes and sees attendance of their own department only (department required).
        <b>Dean office viewer</b>: can only view and download – choose one department, or "All departments".
        <b>Admin</b>: everything, including students, phones and settings.</p>
        <table class="tbl" id="st"><tr><th>Name</th><th>Email</th><th>Mobile</th><th>Department</th><th>Role</th><th>Status</th><th></th></tr>
        ${staff.map((u) => `<tr data-id="${u.user_id}" class="${u.status === "pending" ? "attention" : ""}"><td>${esc(u.full_name)}</td><td class="small">${esc(u.email)}</td><td>${esc(u.mobile || "")}</td>
          <td><select data-k="department_id">${options(state.departments, "id", "name", u.department_id, "— none / All departments —")}</select></td>
          <td><select data-k="role">${[["faculty", "Faculty"], ["viewer", "Dean office viewer"], ["admin", "Admin"]].map(([v, l]) =>
            `<option value="${v}" ${u.role === v ? "selected" : ""}>${l}</option>`).join("")}</select></td>
          <td><select data-k="status">${["pending", "active", "disabled"].map((x) => `<option ${u.status === x ? "selected" : ""}>${x}</option>`).join("")}</select></td>
          <td class="nowrap"><button class="btn small" data-save>Save</button>
            ${u.user_id !== state.me.user_id ? `<button class="btn small ghost" data-tpw="${u.user_id}" title="For a staff member who forgot the password">Temporary password</button>` : ""}</td></tr>`).join("")}</table>
        <p class="small muted"><b>Forgot password?</b> Staff can use \u201cForgot password?\u201d on the login page (reset link by email), or you can give them a
          <b>Temporary password</b> here – they must choose their own password at the next login.</p></div>
      <div class="card"><h2>Settings</h2>
        <div class="grid3">
          <label>Institution name<input id="s_inst" value="${esc(st.institution_name || "")}"></label>
          <label>QR refresh interval (seconds)<input id="s_int" type="number" min="5" max="60" value="${esc(st.qr_interval_sec || 10)}"></label>
          <label>Min. sessions before shortage alerts<input id="s_min" type="number" min="1" value="${esc(st.min_sessions_for_alert || 5)}"></label>
          <label>Parent alert: monthly Theory / Practical below (%)<input id="s_ppct" type="number" min="1" max="100" value="${esc(st.parent_alert_pct ?? 75)}"></label>
          <label>Parent alert: absent on more than (consecutive class days)<input id="s_pdays" type="number" min="1" max="60" value="${esc(st.parent_absent_days ?? 5)}"></label>
        </div>
        <h3>Session types → eligibility group</h3>
        <p class="small muted">The six standard types are always available. Use <b>Add session type</b> for others, e.g. <i>Histology practical</i> or
          <i>Dissection</i> for Anatomy – choose the department (or all departments) and whether it counts towards <b>Theory</b> or <b>Practical</b> attendance.
          A type that has been used cannot be deleted; untick <b>Active</b> to hide it from new classes (past records stay).
          <b>Attendances per class</b> is the usual number of hours: e.g. Practical 2, Dissection 3. It is filled in automatically when a teacher
          starts that class (the teacher can still change it for one class).</p>
        <table class="tbl" id="tt"><tr><th>Type</th><th>Label (shown to everyone)</th><th>Department</th><th>Counts towards</th><th>Attendances per class</th><th>Active</th></tr>
        ${state.types.map((t) => `<tr data-code="${esc(t.code)}" data-custom="${t.custom ? 1 : 0}">
          <td class="small">${t.custom ? `<span class="tag open">other</span>` : esc(t.code)}</td>
          <td><input value="${esc(t.label)}" data-k="label" maxlength="40"></td>
          <td>${t.custom ? `<select data-k="department_id">${options(state.departments, "id", "name", t.department_id || "", "All departments")}</select>` : `<span class="muted">All departments</span>`}</td>
          <td><select data-k="category"><option value="theory" ${t.category === "theory" ? "selected" : ""}>Theory</option><option value="practical" ${t.category === "practical" ? "selected" : ""}>Practical</option></select></td>
          <td><select data-k="per_class">${[1, 2, 3, 4, 5, 6].map((n) => `<option ${n === perClass(t.code) ? "selected" : ""}>${n}</option>`).join("")}</select></td>
          <td>${t.custom ? `<input type="checkbox" data-k="active" ${t.active !== false ? "checked" : ""}>` : `<span class="muted">✓</span>`}</td></tr>`).join("")}
        <tr id="newType"><td class="small"><b>+ New</b></td><td><input id="nt_label" placeholder="e.g. Histology practical" maxlength="40"></td>
          <td><select id="nt_dept">${options(state.departments, "id", "name", "", "All departments")}</select></td>
          <td><select id="nt_cat"><option value="practical">Practical</option><option value="theory">Theory</option></select></td>
          <td><select id="nt_pc">${[1, 2, 3, 4, 5, 6].map((n) => `<option>${n}</option>`).join("")}</select></td>
          <td><button class="btn small primary" id="ntAdd" type="button">Add session type</button></td></tr></table>
        <button class="btn primary" id="saveSet">Save settings</button></div>`;

    const rowVals = (tr) => Object.fromEntries($$("[data-k]", tr).map((i) => [i.dataset.k, i.type === "checkbox" ? i.checked : i.type === "number" ? (i.value === "" ? null : Number(i.value)) : i.value.trim() || null]));
    const bindTable = (sel, table) => $$(`${sel} [data-save]`).forEach((b) => (b.onclick = async () => {
      const tr = b.closest("tr"); const v = rowVals(tr);
      if (!v.name) return toast("Name is required", "warn");
      const res = tr.dataset.new !== undefined ? await sb.from(table).insert(v) : await sb.from(table).update(v).eq("id", tr.dataset.id);
      if (res.error) return toast(S.errMsg(res.error), "error");
      toast("Saved", "success"); viewAdmin();
    }));
    bindTable("#dt", "departments"); bindTable("#bt", "batches");
    $$("#st [data-tpw]").forEach((b) => (b.onclick = () => tempPasswordModal(staff.find((x) => x.user_id === b.dataset.tpw))));
    $$("#st [data-save]").forEach((b) => (b.onclick = async () => {
      const tr = b.closest("tr"); const v = rowVals(tr);
      if (v.role === "faculty" && !v.department_id) return toast("Choose a department for this faculty account.", "warn", 5000);
      try { await rpc("admin_update_staff", { p_user: tr.dataset.id, p_role: v.role, p_status: v.status, p_department_id: v.department_id ? Number(v.department_id) : null });
        toast("Saved", "success"); } catch (e) { toast(S.errMsg(e), "error"); }
    }));
    $("#ntAdd").onclick = () => {
      const label = $("#nt_label").value.trim();
      if (!label) return toast("Type a label for the new session type", "warn");
      const code = "c_" + Date.now().toString(36);
      const tr = document.createElement("tr");
      tr.dataset.code = code; tr.dataset.custom = "1";
      tr.innerHTML = `<td class="small"><span class="tag open">other</span></td><td><input data-k="label" maxlength="40" value="${esc(label)}"></td>
        <td><select data-k="department_id">${options(state.departments, "id", "name", $("#nt_dept").value, "All departments")}</select></td>
        <td><select data-k="category"><option value="theory">Theory</option><option value="practical">Practical</option></select></td>
        <td><select data-k="per_class">${[1, 2, 3, 4, 5, 6].map((n) => `<option>${n}</option>`).join("")}</select></td>
        <td><input type="checkbox" data-k="active" checked></td>`;
      $("[data-k=category]", tr).value = $("#nt_cat").value;
      $("[data-k=per_class]", tr).value = $("#nt_pc").value;
      $("#newType").before(tr);
      $("#nt_label").value = "";
      toast(`"${label}" added – click Save settings to keep it.`, "info", 5000);
    };
    $("#saveSet").onclick = async () => {
      const types = $$("#tt tr[data-code]").map((tr) => {
        const t = { code: tr.dataset.code, label: $("[data-k=label]", tr).value.trim() || tr.dataset.code, category: $("[data-k=category]", tr).value,
          per_class: Number($("[data-k=per_class]", tr).value) || 1 };
        if (tr.dataset.custom === "1") {
          const d = $("[data-k=department_id]", tr).value;
          Object.assign(t, { custom: true, department_id: d ? Number(d) : null, active: $("[data-k=active]", tr).checked });
        }
        return t;
      });
      const labels = types.map((t) => t.label.toLowerCase() + "|" + (t.department_id || ""));
      if (new Set(labels).size !== labels.length) return toast("Two session types have the same label for the same department.", "warn", 5000);
      const int = Math.max(5, Math.min(60, Number($("#s_int").value) || 10));
      const rows = [{ key: "institution_name", value: $("#s_inst").value.trim() }, { key: "qr_interval_sec", value: int },
        { key: "min_sessions_for_alert", value: Number($("#s_min").value) || 5 }, { key: "session_types", value: types },
        { key: "parent_alert_pct", value: Math.max(1, Math.min(100, Number($("#s_ppct").value) || 75)) },
        { key: "parent_absent_days", value: Math.max(1, Number($("#s_pdays").value) || 5) }];
      const { error } = await sb.from("app_settings").upsert(rows);
      if (error) return toast(S.errMsg(error), "error");
      toast("Settings saved", "success"); await loadMasters(); renderShell();
    };
  }

  window.addEventListener("beforeunload", (e) => { if (state.live) { e.preventDefault(); e.returnValue = ""; } });
  boot().catch((e) => { app.innerHTML = `<div class="auth-card"><h1>Error</h1><p>${esc(S.errMsg(e))}</p></div>`; });
})();
