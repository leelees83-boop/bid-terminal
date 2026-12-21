/* ============================================================
   관리자 전용 화면 문지기 + Firebase 분석 자료 읽기 (js/vault.js 와 함께)
   · data-mode="page"   : 화면 전체를 가리고, 관리자 로그인이 확인돼야 엽니다 (분석판).
   · data-mode="inline" : 관리자 화면에서 자료가 아직 Firebase 에 없으면 '자료 옮기기' 띠를 띄웁니다.
   · 자료 위치: Firestore adminVault/{이름~순번} (gzip → base64 조각), 목록은 adminVault/__index.
   · 관리자 판정은 js/firebase-config.js 의 ADMIN_EMAILS, 실제 차단은 firestore.rules 가 합니다.
   ============================================================ */
import { FIREBASE_CONFIG, FIREBASE_SDK_VERSION, isFirebaseConfigured, isAdminEmail } from "./firebase-config.js";

const SDK = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/`;
const me = document.querySelector('script[src*="vault-gate.js"]');
const MODE = (me && me.dataset.mode) || "page";
const V = window.BTVault;
const COL = "adminVault";
const CHUNK = 900000;   // 문서 1개 1MiB 한도 안쪽

/* 한 번 옮기기 — 2026-12-21 잠그기 직전 커밋의 원자료 (옮긴 뒤 이 코드는 지웁니다) */
const MIGRATE_SRC = "https://raw.githubusercontent.com/leelees83-boop/bid-terminal/471fd21/data/";
const NAMES = ["analysis-summary", "analysis-sajeong", "bid-index", "agency-class", "companies"];
for (let y = 2022; y <= 2026; y++) for (let m = 1; m <= 12; m++) NAMES.push(`detail-${y}-${String(m).padStart(2, "0")}`);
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

let ctx = null, user = null, lastErr = "", index = undefined, migrating = "", sawLocked = false;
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
  try { if (isMobile()) { await A.signInWithRedirect(auth, p); return; } await A.signInWithPopup(auth, p); }
  catch (e) { if (e.code !== "auth/popup-closed-by-user") { try { await A.signInWithRedirect(auth, p); } catch (e2) { lastErr = "로그인하지 못했어요. 다시 눌러 주세요."; paint(); } } }
}
async function signOut() { try { const { auth, A } = await init(); await A.signOut(auth); } catch (e) {} }
const isAdminUser = (u) => !!(u && u.email && u.emailVerified && isAdminEmail(u.email));
const errText = (e) => (e && e.code === "permission-denied")
  ? "Firebase 보안 규칙이 아직 게시되지 않았어요 (adminVault 읽기 거부)."
  : "Firebase 에서 자료를 읽지 못했어요. 새로고침해 주세요.";

/* ---- base64 ↔ bytes, gzip ---- */
function b64(bytes) { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); }
function unb64(str) { const bin = atob(str); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
async function gz(text) { return new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()); }
async function ungz(bytes) { return await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text(); }

async function readIndex() {
  const { db, F } = await init();
  const snap = await F.getDoc(F.doc(db, COL, "__index"));
  return snap.exists() ? snap.data() : null;
}
const cache = new Map();
async function load(name) {
  if (cache.has(name)) return cache.get(name);
  const p = (async () => {
    const { db, F } = await init();
    if (index === undefined) index = await readIndex();
    const n = index && index.files && index.files[name];
    if (!n) return null;
    const parts = await Promise.all(Array.from({ length: n }, (_, i) => F.getDoc(F.doc(db, COL, `${name}~${i}`))));
    return await ungz(unb64(parts.map((s) => (s.exists() ? s.data().z : "")).join("")));
  })();
  cache.set(name, p);
  p.catch(() => cache.delete(name));
  return p;
}

async function migrate() {
  if (migrating) return;
  const { db, F } = await init();
  const files = {}; lastErr = "";
  try {
    for (let k = 0; k < NAMES.length; k++) {
      const name = NAMES[k];
      migrating = `자료 옮기는 중… ${k + 1}/${NAMES.length}`; paint();
      const r = await fetch(MIGRATE_SRC + srcPath(name), { cache: "no-store" });
      if (!r.ok) continue;
      const z = b64(await gz(await r.text()));
      const n = Math.ceil(z.length / CHUNK);
      for (let i = 0; i < n; i++) {
        await F.setDoc(F.doc(db, COL, `${name}~${i}`), { name, i, n, z: z.slice(i * CHUNK, (i + 1) * CHUNK), at: F.serverTimestamp() });
      }
      files[name] = n;
    }
    await F.setDoc(F.doc(db, COL, "__index"), { files, count: Object.keys(files).length, at: F.serverTimestamp(), src: "471fd21" });
    index = await readIndex(); migrating = ""; V.setLoader(load);
    /* 대시보드 '낙찰 데이터' 칸을 Firebase 자료로 다시 읽기 */
    const rf = document.getElementById("dash-refresh"); if (rf) rf.click();
  } catch (e) { migrating = ""; lastErr = errText(e); }
  paint();
}

function paint() {
  const s = V.state();
  if (MODE === "inline") {
    let b = document.getElementById("vgb");
    const need = isAdminUser(user) && (index === null || lastErr || migrating);
    if (!need) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement("div"); b.id = "vgb"; document.body.prepend(b); }
    b.innerHTML = migrating
      ? `<span>${migrating} 창을 닫지 말아 주세요.</span>`
      : `<span>분석판 자료가 아직 Firebase 에 없어요. 한 번만 옮기면 관리자 로그인만으로 열려요.</span>
         <button type="button" id="vgb-go">분석 자료 Firebase로 옮기기</button><span class="err">${lastErr}</span>`;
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
  else if (index === null) body = `<p>분석판 자료가 아직 Firebase 에 없어요. 관리자 화면 맨 위 띠에서 <b>분석 자료 Firebase로 옮기기</b>를 한 번 눌러 주세요.</p>
      <div class="row"><a class="g" href="admin.html">관리자 화면</a></div>`;
  else body = `<p>관리자 확인 중…</p>`;
  g.innerHTML = `<div class="bx" role="dialog" aria-modal="true" aria-labelledby="vg-h"><h1 id="vg-h">관리자 전용</h1>${body}<div class="err">${lastErr}</div></div>`;
  const $ = (id) => document.getElementById(id);
  if ($("vg-in")) $("vg-in").onclick = signIn;
  if ($("vg-sw")) $("vg-sw").onclick = async () => { await signOut(); signIn(); };
}

if (MODE === "inline") V.setFailFast(true);
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", paint); else paint();
V.onChange(() => paint());
if (isFirebaseConfigured()) {
  init().then(({ auth, A }) => {
    A.getRedirectResult(auth).catch(() => {});
    A.onAuthStateChanged(auth, async (u) => {
      user = u; const ok = isAdminUser(u); V.setAdmin(ok);
      if (ok) {
        try { index = await readIndex(); lastErr = ""; if (index) { V.setLoader(load); if (MODE === "inline" && sawLocked) { const rf = document.getElementById("dash-refresh"); if (rf) rf.click(); } } }
        catch (e) { lastErr = errText(e); }
      }
      paint();
    });
  }).catch(() => { lastErr = "로그인 도구를 불러오지 못했어요. 새로고침해 주세요."; paint(); });
}
