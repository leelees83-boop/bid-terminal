/* ============================================================
   첫 화면(전국 낙찰판) 상단 — 로그인 상태
   --------------------------------------------------------------
   · 로그인 전 : '로그인' 버튼만. Firebase SDK는 누르기 전까지 받지 않습니다
                 (공개 방문자에게 SDK·데이터를 쓰지 않기 위해).
   · 로그인 후 : 계정 표시 + 로그아웃, 관리자면 상단 '관리자'(편집 화면) 링크.
   · 착륙 : 이 화면에서 로그인하면 그대로 전국 낙찰판에 머뭅니다.
   · 관리자 판정 기준은 admin.html과 같습니다 (js/firebase-config.js ADMIN_EMAILS).
     실제 저장 차단은 firestore.rules 가 합니다 — 여기 표시는 화면용입니다.
   ============================================================ */
import {
  FIREBASE_CONFIG, FIREBASE_SDK_VERSION, isFirebaseConfigured, isAdminEmail,
} from "./firebase-config.js";

const SDK = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/`;
const REDIRECT_FLAG = "bt.login.redirect";   // 모바일 리다이렉트 로그인 표시

/* 앱 안 브라우저(웹뷰·카카오톡·네이버 등) — 리다이렉트 로그인이 실패해 팝업을 먼저 씁니다 */
const isInAppBrowser = () => {
  const ua = navigator.userAgent || "";
  if (/; wv\)/i.test(ua)) return true;
  if (/(KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\/|DaumApps|Pickle)/i.test(ua)) return true;
  if (/Android/i.test(ua) && !window.chrome) return true;
  return false;
};
const $ = (s) => document.querySelector(s);
const loginBtn = $("#auth-login");
const logoutBtn = $("#auth-logout");
const whoEl = $("#auth-who");
const mailEl = $("#auth-mail");
const adminLink = $("#admin-link");
const gateBar = $("#gate-bar");

/* 승인 전 고객에게만 보이는 띠 — 승인된 고객·비로그인·관리자에게는 숨김 */
function showGate(on) {
  if (gateBar) gateBar.hidden = !on;
}

/* 로그인한 사람의 고객 문서 상태 — 없거나 승인 전이면 띠를 띄운다.
   확인하지 못했을 때(null)는 잘못 띄우지 않도록 숨김으로 둔다. */
async function loadCustomerStatus(uid) {
  try {
    const appMod = await import(`${SDK}firebase-app.js`);
    const fsMod = await import(`${SDK}firebase-firestore.js`);
    let app;
    try { app = appMod.initializeApp(FIREBASE_CONFIG); }
    catch (e) { app = appMod.getApp(); }
    const db = fsMod.getFirestore(app);
    const snap = await fsMod.getDoc(fsMod.doc(db, "customers", uid));
    return snap.exists() ? (snap.data().status || "pending") : "none";
  } catch (e) {
    return null;
  }
}
async function paintGate(user) {
  if (!gateBar) return;
  if (!user || isAdminEmail(user.email)) { showGate(false); return; }
  const st = await loadCustomerStatus(user.uid);
  showGate(st === "none" || st === "pending" || st === "rejected");
}

let ctxPromise = null;
let signInBusy = false;
function getAuthCtx() {
  if (!isFirebaseConfigured()) return Promise.reject(new Error("firebase_not_configured"));
  if (!ctxPromise) {
    ctxPromise = (async () => {
      const [appMod, authMod] = await Promise.all([
        import(`${SDK}firebase-app.js`),
        import(`${SDK}firebase-auth.js`),
      ]);
      let app;
      try { app = appMod.initializeApp(FIREBASE_CONFIG); }
      catch (e) { app = appMod.getApp(); }          // 다른 모듈이 먼저 초기화한 경우
      const auth = authMod.getAuth(app);
      return { auth, A: authMod };
    })().catch((e) => { ctxPromise = null; throw e; });
  }
  return ctxPromise;
}

/* 이 브라우저에 로그인 흔적이 있을 때만 SDK를 미리 받는다. */
function hasSessionHint() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) || "";
      if (k.indexOf("firebase:authUser") === 0) return true;
    }
  } catch (e) { /* 저장소 차단 */ }
  try { return sessionStorage.getItem(REDIRECT_FLAG) === "1"; } catch (e) { return false; }
}

const isMobile = () =>
  /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
  (navigator.maxTouchPoints > 1 && window.innerWidth < 900);

/* ---------------- 화면 ---------------- */
function toast(msg, isErr) {
  const el = $("#toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle("err", !!isErr);
  el.classList.add("on");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("on"), isErr ? 4200 : 2400);
}

function paint(user) {
  const admin = !!user && isAdminEmail(user.email);
  if (user) {
    loginBtn.hidden = true;
    whoEl.hidden = false;
    whoEl.title = user.email || "";
    mailEl.textContent = user.email || (admin ? "관리자" : "로그인됨");
    mailEl.dataset.short = admin ? "관리자 계정" : "내 계정";
    logoutBtn.hidden = false;
    if (adminLink) adminLink.hidden = !admin;
  } else {
    loginBtn.hidden = false;
    whoEl.hidden = true;
    mailEl.textContent = "—";
    logoutBtn.hidden = true;
    if (adminLink) adminLink.hidden = true;
  }
}

/* ---------------- 동작 ---------------- */
function handleAuthError(e) {
  const code = (e && e.code) || "";
  if (code === "auth/unauthorized-domain") {
    toast("이 도메인이 승인되지 않았습니다 — Firebase 콘솔의 승인된 도메인에 지금 주소를 추가하세요.", true);
  } else if (code === "auth/operation-not-allowed") {
    toast("Google 로그인이 꺼져 있습니다 — Firebase 콘솔 → Authentication → Sign-in method.", true);
  } else if (code === "auth/configuration-not-found") {
    toast("Firebase Authentication이 아직 시작되지 않았습니다.", true);
  } else {
    console.error(e);
    toast("로그인 실패: " + ((e && e.message) || code || "알 수 없는 오류"), true);
  }
}

async function doSignIn() {
  if (signInBusy) return;
  signInBusy = true;
  loginBtn.disabled = true;
  /* 팝업을 그냥 닫아 버린 경우 등 응답이 오지 않을 때 버튼이 잠긴 채로 남지 않게 */
  const watchdog = setTimeout(() => { signInBusy = false; loginBtn.disabled = false; }, 45000);
  try {
    const { auth, A } = await getAuthCtx();
    const provider = new A.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    try {
      if (isMobile() && !isInAppBrowser()) {
        try { sessionStorage.setItem(REDIRECT_FLAG, "1"); } catch (e) {}
        await A.signInWithRedirect(auth, provider);
        return;
      }
      const cred = await A.signInWithPopup(auth, provider);
      if (cred && cred.user && isAdminEmail(cred.user.email)) {
        location.href = "admin.html";
        return;
      }
    } catch (e) {
      const code = (e && e.code) || "";
      if (["auth/popup-blocked", "auth/operation-not-supported-in-this-environment", "auth/cancelled-popup-request"].includes(code)) {
        try { sessionStorage.setItem(REDIRECT_FLAG, "1"); } catch (e2) {}
        await A.signInWithRedirect(auth, provider);
        return;
      }
      if (code === "auth/popup-closed-by-user") return;
      handleAuthError(e);
    }
  } catch (e) {
    if (e && e.message === "firebase_not_configured") toast("로그인 설정이 아직 연결되지 않았습니다.", true);
    else handleAuthError(e);
  } finally {
    clearTimeout(watchdog);
    signInBusy = false;
    loginBtn.disabled = false;
  }
}

async function doSignOut() {
  logoutBtn.disabled = true;
  try {
    const { auth, A } = await getAuthCtx();
    await A.signOut(auth);
  } catch (e) {
    /* 세션이 이미 없으면 화면만 되돌린다 */
  } finally {
    logoutBtn.disabled = false;
    paint(null);
    showGate(false);
  }
}

/* ---------------- 시작 ---------------- */
async function boot() {
  let hadRedirect = false;
  try { hadRedirect = sessionStorage.getItem(REDIRECT_FLAG) === "1"; } catch (e) {}
  const { auth, A } = await getAuthCtx();
  A.onAuthStateChanged(auth, (u) => {
    if (hadRedirect && u && isAdminEmail(u.email)) {
      hadRedirect = false;
      try { sessionStorage.removeItem(REDIRECT_FLAG); } catch (e) {}
      location.href = "admin.html";
      return;
    }
    paint(u); paintGate(u);
  });
  /* 모바일 리다이렉트 로그인에서 돌아온 경우 결과를 마무리한다 */
  try {
    const res = await A.getRedirectResult(auth);
    if (res && res.user) {
      if (isAdminEmail(res.user.email)) {
        try { sessionStorage.removeItem(REDIRECT_FLAG); } catch (e) {}
        location.href = "admin.html";
        return;
      }
      paint(res.user);
      paintGate(res.user);
    }
  } catch (e) { /* 무시 — onAuthStateChanged가 상태를 맞춘다 */ }
  try { sessionStorage.removeItem(REDIRECT_FLAG); } catch (e) {}
}

/* 로컬 확인용( localhost 전용 ) — 승인 전/승인 후 모습을 Firebase 없이 본다 */
const DEMO = ["localhost", "127.0.0.1"].includes(location.hostname)
  ? new URLSearchParams(location.search).get("demo") : null;

if (loginBtn) loginBtn.addEventListener("click", doSignIn);
if (logoutBtn) logoutBtn.addEventListener("click", doSignOut);

if (DEMO) {
  if (DEMO === "auth") { paint(null); showGate(false); }
  else {
    const admin = DEMO === "admin";
    paint({ uid: "demo-uid", email: admin ? "leelees83@naver.com" : "demo@example.com",
      displayName: admin ? "관리자" : "김데모" });
    showGate(DEMO !== "approved" && DEMO !== "admin");
  }
} else if (isFirebaseConfigured() && hasSessionHint()) {
  boot().catch(() => { /* SDK 차단·오프라인: '로그인' 버튼 상태로 둔다 */ });
} else {
  /* 로그인 흔적이 없으면 SDK를 미리 받지 않는다 */
  paint(null);
}
