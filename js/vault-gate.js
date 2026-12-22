/* ============================================================
   관리자 전용 화면 문지기 + Firebase 분석 자료 읽기 (js/vault.js 와 함께)
   · data-mode="page"   : 화면 전체를 가리고, 관리자 로그인이 확인돼야 엽니다 (분석판).
   · data-mode="inline" : 관리자 화면에서 자료가 아직 Firebase 에 없으면 '자료 옮기기' 띠를 띄웁니다.
   · 자료 위치: Firestore adminVault/{이름~순번} (gzip → base64 조각), 목록은 adminVault/__index.
   · 관리자 판정은 js/firebase-config.js 의 ADMIN_EMAILS, 실제 차단은 firestore.rules 가 합니다.
   ============================================================ */
import { FIREBASE_CONFIG, FIREBASE_SDK_VERSION, isFirebaseConfigured, isAdminEmail } from "./firebase-config.js";

/* 앱 안 브라우저(웹뷰·카카오톡·네이버 등) — 리다이렉트 로그인이 실패해 팝업을 먼저 씁니다 */
const isInAppBrowser = () => {
  const ua = navigator.userAgent || "";
  if (/; wv\)/i.test(ua)) return true;
  if (/(KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\/|DaumApps|Pickle)/i.test(ua)) return true;
  if (/Android/i.test(ua) && !window.chrome) return true;
  return false;
};
const SDK = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/`;
const me = document.querySelector('script[src*="vault-gate.js"]');
const MODE = (me && me.dataset.mode) || "page";
const V = window.BTVault;
const CHUNK = 900000;   // 문서 1개 1MiB 한도 안쪽

/* 자료 보관 두 곳
   · adminVault  : 사정률 분석판 원자료 — 관리자만
   · privateData : 그 밖의 비공개 입찰 자료 — tier 'customer' 는 승인 고객도, 'admin' 은 관리자만
   옮기기 원본: 잠그기 직전 공개 커밋 (옮긴 뒤 이 코드와 공개 파일은 지웁니다) */
const RAW = "https://raw.githubusercontent.com/leelees83-boop/bid-terminal/";
const ANALYSIS = ["analysis-summary", "analysis-sajeong", "bid-index", "agency-class", "companies"];
for (let y = 2022; y <= 2026; y++) for (let m = 1; m <= 12; m++) ANALYSIS.push(`detail-${y}-${String(m).padStart(2, "0")}`);
const PRIV_CUSTOMER = ["rate-dist", "company-index", "company-awards", "awards"];
const PRIV_ADMIN = ["bar-companies", "gap-companies", "bid-info", "open-notices", "yeoga", "seed"];
const STORES = {
  adminVault:  { names: ANALYSIS, tierOf: () => "admin", src: "471fd21", label: "분석판 자료" },
  privateData: { names: PRIV_CUSTOMER.concat(PRIV_ADMIN), tierOf: (n) => (PRIV_CUSTOMER.includes(n) ? "customer" : "admin"), src: "542cace", label: "비공개 입찰 자료" },
};
const storeOf = (n) => (STORES.privateData.names.includes(n) ? "privateData" : "adminVault");
const srcPath = (n) => n.startsWith("detail-") ? `detail/${n.slice(7)}.json` : `${n}.json`;

const css = `
#vg{position:fixed;inset:0;z-index:2147483000;background:#071019;color:#e8f1f7;display:flex;align-items:center;justify-content:center;font:15px/1.6 Pretendard,system-ui,sans-serif;padding:20px}
#vg .bx{width:min(440px,100%);background:#0e1b27;border:1px solid #1f3243;border-radius:16px;padding:26px 24px;box-shadow:0 20px 60px #0008}
#vg h1{font-size:20px;margin:0 0 6px}#vg p{margin:6px 0 14px;color:#a9bccb;font-size:14px}
#vg button,#vg a.g{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 18px;border-radius:10px;border:0;background:#17c3a5;color:#04211c;font-weight:700;font-size:15px;cursor:pointer;text-decoration:none}
#vg .g{background:#1c2b38!important;color:#d8e6ef!important}#vg .row{display:flex;gap:8px;flex-wrap:wrap}#vg .err{color:#ff8f8f;font-size:13.5px;min-height:1.2em}
#vgb{position:sticky;top:0;z-index:50;background:#fff6db;color:#5a4300;border-bottom:1px solid #f0d98a;padding:10px 16px;font:14px/1.5 Pretendard,system-ui,sans-serif;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
#vgb button{cursor:pointer;background:#5a4300;color:#fff;border:0;border-radius:8px;padding:7px 12px;font-weight:700}#vgb .err{color:#b00020}
`;
const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

let ctx = null, user = null, lastErr = "", migrating = "", sawLocked = false, role = "";
const idx = { adminVault: undefined, privateData: undefined };
V.onChange((st) => { if (st.note) sawLocked = true; });
async function init() {
  if (ctx) return ctx;
  const [appMod, A, F] = await Promise.all([
    import(`${SDK}firebase-app.js`), import(`${SDK}firebase-auth.js`), import(`${SDK}firebase-firestore.js`),
  ]);
  let app; try { app = appMod.initializeApp(FIREBASE_CONFIG); } catch (e) { app = appMod.getApp(); }
  ctx = { auth: A.getAuth(app), A, db: F.getFirestore(app), F };
  return ctx;
}
const isMobile = () => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && innerWidth < 900);
async function signIn() {
  const { auth, A } = await init();
  const p = new A.GoogleAuthProvider(); p.setCustomParameters({ prompt: "select_account" });
  try { if (isMobile() && !isInAppBrowser()) { await A.signInWithRedirect(auth, p); return; } await A.signInWithPopup(auth, p); }
  catch (e) { if (e.code !== "auth/popup-closed-by-user") { try { await A.signInWithRedirect(auth, p); } catch (e2) { lastErr = "로그인하지 못했어요. 다시 눌러 주세요."; paint(); } } }
}
async function signOut() { try { const { auth, A } = await init(); await A.signOut(auth); } catch (e) {} }
const isAdminUser = (u) => !!(u && u.email && u.emailVerified && isAdminEmail(u.email));
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const errText = (e) => (e && e.code === "permission-denied")
  ? "Firebase 보안 규칙이 아직 게시되지 않았어요 (adminVault 읽기 거부)."
  : "Firebase 에서 자료를 읽지 못했어요. 새로고침해 주세요.";

/* ---- base64 ↔ bytes, gzip ---- */
function b64(bytes) { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); }
function unb64(str) { const bin = atob(str); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
async function gz(text) { return new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()); }
async function ungz(bytes) { return await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text(); }

async function readIndex(col) {
  const { db, F } = await init();
  const snap = await F.getDoc(F.doc(db, col, "__index"));
  return snap.exists() ? snap.data() : null;
}
const cache = new Map();
async function load(name) {
  const col = storeOf(name);
  if (role !== "admin" && !(col === "privateData" && STORES.privateData.tierOf(name) === "customer")) return null;
  if (cache.has(name)) return cache.get(name);
  const p = (async () => {
    const { db, F } = await init();
    if (idx[col] === undefined) idx[col] = await readIndex(col);
    const n = idx[col] && idx[col].files && idx[col].files[name];
    if (!n) return null;
    const parts = await Promise.all(Array.from({ length: n }, (_, i) => F.getDoc(F.doc(db, col, `${name}~${i}`))));
    return await ungz(unb64(parts.map((s) => (s.exists() ? s.data().z : "")).join("")));
  })();
  cache.set(name, p);
  p.catch(() => cache.delete(name));
  return p;
}
async function migrateStore(col) {
  const { db, F } = await init();
  const S = STORES[col]; const files = {};
  for (let k = 0; k < S.names.length; k++) {
    const name = S.names[k]; const tier = S.tierOf(name);
    migrating = `${S.label} 옮기는 중… ${k + 1}/${S.names.length}`; paint();
    const r = await fetch(`${RAW}${S.src}/data/${srcPath(name)}`, { cache: "no-store" });
    if (!r.ok) continue;
    const z = b64(await gz(await r.text()));
    const n = Math.ceil(z.length / CHUNK);
    for (let i = 0; i < n; i++) {
      await F.setDoc(F.doc(db, col, `${name}~${i}`), { name, i, n, tier, z: z.slice(i * CHUNK, (i + 1) * CHUNK), at: F.serverTimestamp() });
    }
    files[name] = n;
  }
  await F.setDoc(F.doc(db, col, "__index"), { files, count: Object.keys(files).length, tier: "customer", at: F.serverTimestamp(), src: S.src });
  idx[col] = await readIndex(col);
}
async function migrate() {
  if (migrating) return;
  lastErr = "";
  try {
    for (const col of Object.keys(STORES)) if (!idx[col]) await migrateStore(col);
    migrating = ""; V.setLoader(load);
    /* 대시보드 '낙찰 데이터' 칸을 Firebase 자료로 다시 읽기 */
    const rf = document.getElementById("dash-refresh"); if (rf) rf.click();
  } catch (e) { migrating = ""; lastErr = errText(e); }
  paint();
}

function paint() {
  const s = V.state();
  if (MODE === "customer") return;
  if (MODE === "inline") {
    let b = document.getElementById("vgb");
    const missing = Object.keys(STORES).filter((c) => idx[c] === null).map((c) => STORES[c].label);
    const need = isAdminUser(user) && (missing.length || lastErr || migrating);
    if (!need) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement("div"); b.id = "vgb"; document.body.prepend(b); }
    b.innerHTML = migrating
      ? `<span>${migrating} 창을 닫지 말아 주세요.</span>`
      : `<span>${missing.join("·") || "자료"}가 아직 Firebase 에 없어요. 한 번만 옮기면 로그인한 사람만 읽을 수 있어요.</span>
         <button type="button" id="vgb-go">${missing.length > 1 || !missing.length ? "자료" : esc(missing[0])} Firebase로 옮기기</button><span class="err">${lastErr}</span>`;
    const go = document.getElementById("vgb-go"); if (go) go.onclick = migrate;
    return;
  }
  let g = document.getElementById("vg");
  if (s.ready && !lastErr) { if (g) g.remove(); return; }
  if (!g) { g = document.createElement("div"); g.id = "vg"; document.body.appendChild(g); }
  let body;
  if (!isFirebaseConfigured()) body = `<p>관리자 로그인이 설정되지 않았어요.</p>`;
  else if (!user) body = `<p>사정률 분석판은 관리자 전용이에요. 관리자 계정으로 로그인해 주세요.</p>
      <div class="row"><button type="button" id="vg-in">관리자 로그인</button><a class="g" href="./">홈으로</a></div>`;
  else if (!isAdminUser(user)) body = `<p>이 계정은 관리자가 아니에요. 관리자 계정으로 다시 로그인해 주세요.</p>
      <div class="row"><button type="button" id="vg-sw">다른 계정으로 로그인</button></div>`;
  else if (idx.adminVault === null) body = `<p>분석판 자료가 아직 Firebase 에 없어요. 관리자 화면 맨 위 띠에서 <b>분석 자료 Firebase로 옮기기</b>를 한 번 눌러 주세요.</p>
      <div class="row"><a class="g" href="admin.html">관리자 화면</a></div>`;
  else body = `<p>관리자 확인 중…</p>`;
  g.innerHTML = `<div class="bx" role="dialog" aria-modal="true" aria-labelledby="vg-h"><h1 id="vg-h">관리자 전용</h1>${body}<div class="err">${lastErr}</div></div>`;
  const $ = (id) => document.getElementById(id);
  if ($("vg-in")) $("vg-in").onclick = signIn;
  if ($("vg-sw")) $("vg-sw").onclick = async () => { await signOut(); signIn(); };
}

if (MODE === "inline" || MODE === "customer") V.setFailFast(true);
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", paint); else paint();
V.onChange(() => paint());
if (isFirebaseConfigured()) {
  init().then(({ auth, A }) => {
    A.getRedirectResult(auth).catch(() => {});
    A.onAuthStateChanged(auth, async (u) => {
      user = u; role = "";
      if (isAdminUser(u)) role = "admin";
      else if (u && MODE === "customer") {
        try { const { db, F } = await init(); const c = await F.getDoc(F.doc(db, "customers", u.uid)); if (c.exists() && c.data().status === "approved") role = "customer"; } catch (e) {}
      }
      V.setAdmin(!!role);
      if (!role && MODE === "customer") { V.deny(); paint(); return; }
      if (role) {
        try {
          if (role === "admin") idx.adminVault = await readIndex("adminVault");
          try { idx.privateData = await readIndex("privateData"); } catch (e) { if (role === "admin") idx.privateData = null; }
          lastErr = "";
          if (idx.adminVault || idx.privateData) {
            V.setLoader(load);
            if (MODE === "inline" && sawLocked) { const rf = document.getElementById("dash-refresh"); if (rf) rf.click(); }
          }
        } catch (e) { lastErr = errText(e); }
      }
      paint();
    });
  }).catch(() => { lastErr = "로그인 도구를 불러오지 못했어요. 새로고침해 주세요."; paint(); });
}
