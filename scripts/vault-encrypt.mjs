// 분석판 자료 잠그기 (관리자 전용) — 평문 JSON → data/vault/*.bin (gzip + AES-256-GCM)
// 사용: node scripts/vault-encrypt.mjs <열쇠파일 경로>
//  · 열쇠 파일(BTVAULT1:...)은 저장소에 절대 넣지 않습니다.
//  · 평문 원본(data/analysis-*.json 등)은 .gitignore 로 막혀 있습니다. 잠근 .bin 만 올립니다.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import crypto from 'node:crypto';
const keyFile = process.argv[2]; if (!keyFile) { console.error('열쇠 파일 경로가 필요합니다'); process.exit(1); }
const m = fs.readFileSync(keyFile, 'utf8').trim().match(/^BTVAULT1:([A-Za-z0-9+/=]{40,})$/); if (!m) throw new Error('열쇠 형식 오류');
const key = Buffer.from(m[1], 'base64'); if (key.length !== 32) throw new Error('열쇠 길이 오류');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(root, 'data/vault'); fs.mkdirSync(out, { recursive: true });
const seal = (buf) => { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(zlib.gzipSync(buf, { level: 9 })), c.final()]); return Buffer.concat([iv, ct, c.getAuthTag()]); };
const jobs = [];
for (const n of ['analysis-summary', 'analysis-sajeong', 'bid-index', 'agency-class', 'companies']) jobs.push([`data/${n}.json`, `${n}.bin`]);
const dd = path.join(root, 'data/detail');
if (fs.existsSync(dd)) for (const f of fs.readdirSync(dd)) if (/^\d{4}-\d{2}\.json$/.test(f)) jobs.push([`data/detail/${f}`, `detail-${f.replace('.json', '')}.bin`]);
let n = 0;
for (const [src, dst] of jobs) { const p = path.join(root, src); if (!fs.existsSync(p)) continue; fs.writeFileSync(path.join(out, dst), seal(fs.readFileSync(p))); n++; }
fs.writeFileSync(path.join(out, 'check.bin'), seal(Buffer.from('bt-vault-ok')));
console.log(`잠금 완료: ${n}개 + check.bin → data/vault/`);
