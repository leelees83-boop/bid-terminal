/* ============================================================
   데이터 로더
   - Firebase 가 설정돼 있으면 Firestore(companies + meta/portal)에서 읽습니다.
   - 설정이 없거나 읽기에 실패하면 data/awards.json 정적 폴백으로 읽습니다.
   두 경우 모두 같은 모양으로 돌려줍니다:
     { mode:'live'|'static', meta:{...}, companies:[...] }
   ============================================================ */
import {
  FIREBASE_SDK_VERSION, COLLECTION, META_COLLECTION, META_DOC,
  isFirebaseConfigured,
} from "./firebase-config.js";

const SDK = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/`;
let ctxPromise = null;

/** Firebase 앱/인증/Firestore 모듈을 필요할 때 한 번만 불러옵니다. */
export function getFirebase() {
  if (!isFirebaseConfigured()) return Promise.reject(new Error("firebase_not_configured"));
  if (!ctxPromise) {
    ctxPromise = (async () => {
      const [appMod, authMod, dbMod] = await Promise.all([
        import(`${SDK}firebase-app.js`),
        import(`${SDK}firebase-auth.js`),
        import(`${SDK}firebase-firestore.js`),
      ]);
      const { FIREBASE_CONFIG } = await import("./firebase-config.js");
      let app;
      try { app = appMod.initializeApp(FIREBASE_CONFIG); }
      catch (e) { app = appMod.getApp(); }   // 다른 모듈(vault-gate.js 등)이 먼저 초기화한 경우
      const auth = authMod.getAuth(app);
      const db = dbMod.getFirestore(app);
      return { app, auth, db, A: authMod, F: dbMod };
    })().catch((e) => { ctxPromise = null; throw e; });
  }
  return ctxPromise;
}

function withId(doc) {
  const c = doc.data() || {};
  return {
    id: doc.id,
    rank: c.rank ?? 0,
    origRank: c.origRank ?? null,
    name: c.name || "",
    ceo: c.ceo || "",
    y2024: c.y2024 ?? null,
    y2025: c.y2025 ?? null,
    y2026: c.y2026 ?? null,
    y2027est: c.y2027est ?? null,
    bids2026: c.bids2026 ?? (c.bids ? c.bids.length : 0),
    avgRate: c.avgRate ?? null,
    avgBidders: c.avgBidders ?? null,
    bids: Array.isArray(c.bids) ? c.bids : [],
  };
}

function assignAmountRanks(companies) {
  const ranked = [...companies].sort((a, b) => {
    const sa = (a.bids || []).reduce((s, x) => s + (Number(x.amount) || 0), 0);
    const sb = (b.bids || []).reduce((s, x) => s + (Number(x.amount) || 0), 0);
    return sb - sa || (b.bids?.length || 0) - (a.bids?.length || 0) || a.name.localeCompare(b.name, "ko");
  });
  ranked.forEach((c, idx) => {
    if (c.origRank == null) c.origRank = c.rank;
    c.rank = idx + 1;
  });
  return companies;
}

/** Firestore에서 전체 업체 + 메타 읽기 */
export async function loadFromFirestore() {
  const { db, F } = await getFirebase();
  const [snap, metaSnap] = await Promise.all([
    F.getDocs(F.collection(db, COLLECTION)),
    F.getDoc(F.doc(db, META_COLLECTION, META_DOC)).catch(() => null),
  ]);
  const companies = assignAmountRanks(snap.docs.map(withId))
    .sort((a, b) => (a.rank ?? 9e9) - (b.rank ?? 9e9) || a.name.localeCompare(b.name, "ko"));
  const rawMeta = metaSnap && metaSnap.exists() ? (metaSnap.data() || {}) : {};
  const all = companies.flatMap((c) => c.bids || []);
  const dates = all.map((b) => b.date).filter(Boolean).sort();
  const updatedAt = rawMeta.updatedAt
    ? (typeof rawMeta.updatedAt.toDate === "function" ? rawMeta.updatedAt.toDate().toISOString() : rawMeta.updatedAt)
    : null;
  return {
    mode: "live",
    companies,
    meta: {
      companyCount: companies.length,
      bidCount: all.length,
      periodStart: dates[0] || null,
      periodEnd: dates[dates.length - 1] || null,
      source: "Firestore",
      dataNotes: [],
      ...rawMeta,
      updatedAt,
    },
  };
}

/** 정적 폴백 (data/awards.json) */
export async function loadFromStatic() {
  const res = await fetch("data/awards.json", { cache: "no-store" });
  if (!res.ok) throw new Error("static_load_failed_" + res.status);
  const json = await res.json();
  return {
    mode: "static",
    companies: assignAmountRanks((json.companies || []).map((c) => ({ bids: [], ...c }))),
    meta: json.meta || {},
  };
}

/** 공개 페이지용 진입점 */
export async function loadPortal() {
  if (isFirebaseConfigured()) {
    try {
      const live = await loadFromFirestore();
      if (live.companies.length) return live;
      // Firestore가 비어 있으면 조용히 폴백 (관리자 화면에서 초기 업로드 안내)
      const st = await loadFromStatic();
      return { ...st, mode: "static", note: "firestore_empty" };
    } catch (err) {
      console.warn("[portal] Firestore 읽기 실패 → 정적 폴백", err);
      const st = await loadFromStatic();
      return { ...st, mode: "static", note: String(err && err.message || err) };
    }
  }
  return loadFromStatic();
}

export { isFirebaseConfigured };

/** 전국 낙찰판 — 정적 JSON (나라장터 오픈API 변환본, data/national/bids.json) */
export async function loadNational() {
  const res = await fetch("data/national/bids.json?v=20261216-4y");  // 자료 바뀌면 이 값 올리기
  if (!res.ok) throw new Error("national_load_failed_" + res.status);
  const json = await res.json();
  return json;
}

/** 업체별 페이지 지도 — 사업자번호 → 페이지 경로 (scripts/build_company_pages.py 생성, 약 20KB)
 *  실패해도 낙찰판은 그대로 뜨고 업체명 링크만 안 걸린다. */
export async function loadCompanyPages() {
  const res = await fetch("data/company-pages.json?v=20261211-1");
  if (!res.ok) throw new Error("company_pages_load_failed_" + res.status);
  return res.json();
}

/** 폐기물 처리업 허가 정보 — 별도 경량 파일(scripts/build_permits.py 생성, 약 300KB)
 *  실패해도 낙찰판은 그대로 뜨고 배지만 비어 있게 한다. */
export async function loadPermits() {
  const res = await fetch("data/permits.json");
  if (!res.ok) throw new Error("permits_load_failed_" + res.status);
  return res.json();
}
