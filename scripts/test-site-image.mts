// 현장 조감도 찾기 자가 점검: npx tsx --tsconfig tsconfig.json scripts/test-site-image.mts (실제 저장소 목록을 읽는다)
import fs from 'node:fs';
import assert from 'node:assert';
for (const f of ['.env', '.env.local', '.env.development.local']) {
  if (!fs.existsSync(f)) continue;
  for (const l of fs.readFileSync(f, 'utf8').split(/\r?\n/)) { const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }
}
const { findSitePhoto, loadSitePhotoIndex, sameSite } = await import('../src/lib/newsCardnews/siteImage');
assert(sameSite('서초 롯데캐슬 아트팰리스', '서초롯데캐슬아트팰리스(2회차)'));
assert(!sameSite('더샵', '상봉 더샵'));
const index = await loadSitePhotoIndex(process.env.NEXT_PUBLIC_SUPABASE_URL!);
assert(index.length > 0, '목록이 비었습니다 — upload-site-photos.mjs 를 먼저 돌리세요');
assert(findSitePhoto('서초 롯데캐슬 아트팰리스', index));
assert(findSitePhoto('포제스한강', index));
assert(!findSitePhoto('없는단지이름테스트', index));
console.log(`ok — 목록 ${index.length}곳`);
