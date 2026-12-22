/* ============================================================
   Firebase 설정 — ★ 여기 한 곳만 고치면 됩니다 ★
   ------------------------------------------------------------
   1) js/firebase-config.js 의 FIREBASE_CONFIG 를 채웁니다.
      (Firebase 콘솔 → 프로젝트 설정 → 내 앱 → SDK 설정 및 구성 → '구성' 개체)
   2) ADMIN_EMAILS 에 강영 님 구글 계정 이메일을 넣습니다.
   3) firestore.rules 의 isAdmin() 목록에도 같은 이메일을 넣습니다.
      (보안 규칙은 서버가 검사하므로 규칙 쪽에도 반드시 있어야 합니다)
   비워 두면 사이트는 정적 폴백(data/awards.json)으로 열람만 되고,
   관리자 로그인은 "설정 필요" 안내로 막힙니다.
   ============================================================ */

export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyBm4ySoOznCpOWpTifoESy9iJi9AhRTErc",
  authDomain: "bid-terminal-portal.firebaseapp.com",
  projectId: "bid-terminal-portal",
  storageBucket: "bid-terminal-portal.firebasestorage.app",
  messagingSenderId: "848761418575",
  appId: "1:848761418575:web:9e09ad9c6073069b910b3a",
};

/* 관리자 이메일 화이트리스트 (소문자로 비교합니다)
   비어 있으면 아무도 관리자로 인정되지 않습니다 — 안전한 기본값입니다. */
export const ADMIN_EMAILS = [
  "leelees83@naver.com",
  "leelees8383@gmail.com",
];

/* 위쪽은 건드리지 말고 아래는 그대로 두세요. */
export const COLLECTION = "companies";
export const META_COLLECTION = "meta";
export const META_DOC = "portal";
export const FIREBASE_SDK_VERSION = "10.14.1";

export function isFirebaseConfigured() {
  const k = (FIREBASE_CONFIG.apiKey || "").trim();
  const p = (FIREBASE_CONFIG.projectId || "").trim();
  return Boolean(k && p && !/PASTE|YOUR_/i.test(k + p));
}

/* 앱 안 브라우저(웹뷰·카카오톡·네이버 등) 판별.
   인앱 브라우저는 저장소가 갈라져 있어 signInWithRedirect 로 돌아왔을 때
   로그인 결과를 읽지 못하고 로그인 화면으로 되돌아옵니다 → 팝업을 먼저 시도합니다. */
export function isInAppBrowser() {
  const ua = (navigator.userAgent || "");
  if (/; wv\)/i.test(ua)) return true;
  if (/(KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\/|DaumApps|Pickle)/i.test(ua)) return true;
  if (/Android/i.test(ua) && !window.chrome) return true;
  return false;
}

export function isAdminEmail(email) {
  if (!email) return false;
  const e = String(email).trim().toLowerCase();
  return ADMIN_EMAILS.some((x) => String(x).trim().toLowerCase() === e);
}
