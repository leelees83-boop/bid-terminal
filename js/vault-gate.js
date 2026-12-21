/* ============================================================
   관리자 전용 화면 문지기 (js/vault.js 와 함께)
   · data-mode="page"   : 화면 전체를 가리고, 관리자 로그인 + 열쇠가 확인돼야 엽니다 (분석판).
   · data-mode="inline" : 관리자 화면 위에 '분석 자료 열쇠' 띠만 띄웁니다 (admin.html).
   · 관리자 판정은 js/firebase-config.js 의 ADMIN_EMAILS 와 같습니다.
   ============================================================ */
import { FIREBASE_CONFIG, FIREBASE_SDK_VERSION, isFirebaseConfigured, isAdminEmail } from "./firebase-config.js";

const SDK = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/`;
const me = document.currentScript || document.querySelector('script[src*="vault-gate.js"]');
const MODE = (me && me.dataset.mode) || "page";
const V = window.BTVault;

const css = `
#vg{position:fixed;inset:0;z-index:2147483000;background:#071019;color:#e8f1f7;display:flex;align-items:center;justify-content:center;font:15px/1.6 Pretendard,system-ui,sans-serif;padding:20px}
#vg .bx{width:min(440px,100%);background:#0e1b27;border:1px solid #1f3243;border-radius:16px;padding:26px 24px;box-shadow:0 20px 60px #0008}
#vg h1{font-size:20px;margin:0 0 6px}#vg p{margin:6px 0 14px;color:#a9bccb;font-size:14px}
#vg button,#vg label.b{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:44px;padding:0 18px;border-radius:10px;border:0;background:#17c3a5;color:#04211c;font-weight:700;font-size:15px;cursor:pointer}
#vg .g{background:#1c2b38;color:#d8e6ef}#vg .row{display:flex;gap:8px;flex-wrap:wrap}#vg .err{color:#ff8f8f;font-size:13.5px;min-height:1.2em}
#vg input[type=file]{display:none}
#vgb{position:sticky;top:0;z-index:50;background:#fff6db;color:#5a4300;border-bottom:1px solid #f0d98a;padding:10px 16px;font:14px/1.5 Pretendard,system-ui,sans-serif;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
#vgb label{cursor:pointer;background:#5a4300;color:#fff;border-radius:8px;padding:6px 12px;font-weight:700}#vgb input{display:none}#vgb .err{color:#b00020}
`;
const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

let authCtx = null, user = null, lastErr = "";
async function initAuth() {
  if (authCtx) return authCtx;
  const [appMod, A] = await Promise.all([import(`${SDK}firebase-app.js`), import(`${SDK}firebase-auth.js`)]);
  let app; try { app = appMod.initializeApp(FIREBASE_CONFIG); } catch (e) { app = appMod.getApp(); }
  authCtx = { auth: A.getAuth(app), A };
  return authCtx;
}
const isMobile = () => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && innerWidth < 900);
async function signIn() {
  const { auth, A } = await initAuth();
  const p = new A.GoogleAuthProvider(); p.setCustomParameters({ prompt: "select_account" });
  try { if (isMobile()) { await A.signInWithRedirect(auth, p); return; } await A.signInWithPopup(auth, p); }
  catch (e) { if (e.code !== "auth/popup-closed-by-user") { try { await A.signInWithRedirect(auth, p); } catch (e2) { lastErr = "로그인하지 못했어요. 다시 눌러 주세요."; paint(); } } }
}
async function signOut() { try { const { auth, A } = await initAuth(); await A.signOut(auth); } catch (e) {} }
const isAdminUser = (u) => !!(u && u.email && u.emailVerified && isAdminEmail(u.email));

async function pickKey(file) {
  lastErr = "";
  try { await V.useKeyText(await file.text()); }
  catch (e) { lastErr = e.message === "wrong_key" ? "열쇠가 맞지 않아요. 받은 열쇠 파일을 다시 골라 주세요." : "열쇠 파일이 아니에요."; }
  paint();
}
function fileInput(id) {
  return `<input type="file" id="${id}" accept=".txt,text/plain">`;
}
function bindFile(id) {
  const el = document.getElementById(id);
  if (el) el.onchange = () => el.files[0] && pickKey(el.files[0]);
}

function paint() {
  const s = V.state();
  if (MODE === "inline") {
    let b = document.getElementById("vgb");
    if (!isAdminUser(user) || s.key) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement("div"); b.id = "vgb"; document.body.prepend(b); }
    b.innerHTML = `<span>분석판·통계 자료는 잠겨 있어요. 이 기기에서 한 번만 <b>열쇠 파일</b>을 골라 주세요.</span>
      <label>열쇠 파일 고르기${fileInput("vgbf")}</label><span class="err">${lastErr}</span>`;
    bindFile("vgbf");
    return;
  }
  let g = document.getElementById("vg");
  if (s.ready) { if (g) g.remove(); return; }
  if (!g) { g = document.createElement("div"); g.id = "vg"; document.body.appendChild(g); }
  let body;
  if (!isFirebaseConfigured()) body = `<p>관리자 로그인이 설정되지 않았어요.</p>`;
  else if (!user) body = `<p>사정률 분석판은 관리자 전용이에요. 관리자 계정으로 로그인해 주세요.</p>
      <div class="row"><button type="button" id="vg-in">관리자 로그인</button><a class="g" href="./" style="display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border-radius:10px;color:#d8e6ef;text-decoration:none">홈으로</a></div>`;
  else if (!isAdminUser(user)) body = `<p>이 계정은 관리자가 아니에요. 관리자 계정으로 다시 로그인해 주세요.</p>
      <div class="row"><button type="button" id="vg-sw">다른 계정으로 로그인</button></div>`;
  else body = `<p>관리자 확인됐어요. 이 기기에서 처음이라 <b>열쇠 파일</b>이 한 번 필요해요. 고르면 이 기기에 기억해 둬요.</p>
      <div class="row"><label class="b">열쇠 파일 고르기${fileInput("vgf")}</label><button type="button" class="g" id="vg-out">로그아웃</button></div>`;
  g.innerHTML = `<div class="bx" role="dialog" aria-modal="true" aria-labelledby="vg-h"><h1 id="vg-h">관리자 전용</h1>${body}<div class="err">${lastErr}</div></div>`;
  const $ = (id) => document.getElementById(id);
  if ($("vg-in")) $("vg-in").onclick = signIn;
  if ($("vg-sw")) $("vg-sw").onclick = async () => { await signOut(); signIn(); };
  if ($("vg-out")) $("vg-out").onclick = signOut;
  bindFile("vgf");
}

if (MODE === "inline") V.setFailFast(true);
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", paint); else paint();
V.onChange(() => paint());
if (isFirebaseConfigured()) {
  initAuth().then(({ auth, A }) => {
    A.getRedirectResult(auth).catch(() => {});
    A.onAuthStateChanged(auth, (u) => { user = u; V.setAdmin(isAdminUser(u)); paint(); });
  }).catch(() => { lastErr = "로그인 도구를 불러오지 못했어요. 새로고침해 주세요."; paint(); });
}
