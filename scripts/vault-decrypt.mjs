// 잠근 분석판 자료를 작업용으로 풀기 — data/vault/*.bin → 평문 JSON (원래 경로, 커밋 금지: .gitignore)
// 사용: node scripts/vault-decrypt.mjs <열쇠파일 경로>   (build_*.py 가 원본 JSON 을 읽어야 할 때)
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import crypto from 'node:crypto';
const m = fs.readFileSync(process.argv[2], 'utf8').trim().match(/^BTVAULT1:([A-Za-z0-9+/=]{40,})$/); const key = Buffer.from(m[1], 'base64');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..'); const vd = path.join(root, 'data/vault');
const open = (b) => { const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(b.length - 16));
  return zlib.gunzipSync(Buffer.concat([d.update(b.subarray(12, b.length - 16)), d.final()])); };
let n = 0;
for (const f of fs.readdirSync(vd)) { if (!f.endsWith('.bin') || f === 'check.bin') continue;
  const name = f.replace('.bin', ''); const dst = name.startsWith('detail-') ? `data/detail/${name.slice(7)}.json` : `data/${name}.json`;
  fs.mkdirSync(path.dirname(path.join(root, dst)), { recursive: true }); fs.writeFileSync(path.join(root, dst), open(fs.readFileSync(path.join(vd, f)))); n++; }
console.log(`풀기 완료: ${n}개`);
