// 우리 컴퓨터의 현장 폴더에서 현장마다 조감도·투시도 1장을 골라 Supabase 에 올린다.
// 자동 카드뉴스(src/lib/newsCardnews/siteImage.ts)가 뉴스 속 현장 이름으로 이 목록을 찾아 배경에 쓴다.
//
// 실행: node scripts/upload-site-photos.mjs            (없는 현장만 올림)
//       node scripts/upload-site-photos.mjs --dry      (고를 그림만 보여 주고 올리지 않음)
//       node scripts/upload-site-photos.mjs --force    (전부 다시 올림)
// 현장 폴더에 새 조감도를 넣었으면 다시 돌리면 된다.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { createClient } from '@supabase/supabase-js';

const ROOT = 'D:/다운로드/ai등 공부 자료 및 잡동/00_중앙비서실/1_Projects (현재 집중 현장)/전체_일문서_112개현장';
const BUCKET = 'card-images';
const INDEX = 'site-photos/index.json';
const DRY = process.argv.includes('--dry');
const FORCE = process.argv.includes('--force');

// .env → .env.local → .env.development.local 순으로 읽는다(뒤가 이긴다, next dev 와 같은 순서). 값은 화면에 찍지 않는다.
for (const f of ['.env', '.env.local', '.env.development.local']) {
  if (!fs.existsSync(f)) continue;
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 가 없습니다.');
const supabase = createClient(url, key, { auth: { persistSession: false } });

// 파일 이름 점수: 조감도가 제일 낫고, 낮 투시도, 전경·외관, 야경 순. 평면도·배치도·지도는 배경으로 못 쓴다.
const KEYWORDS = [['조감', 40], ['주경', 30], ['투시', 25], ['전경', 20], ['외관', 15], ['야경', 10]];
const BAD = /평면|배치|지도|위치|약도|로고|logo|커뮤니티|단위세대|타입/i;
const IMG = /\.(jpe?g|png|webp)$/i;

function score(file) {
  const base = path.basename(file);
  if (BAD.test(base)) return 0;
  let s = 0;
  for (const [k, v] of KEYWORDS) if (base.includes(k)) s = Math.max(s, v);
  if (s && /세로/.test(base)) s += 5; // 이미 세로로 잘라 둔 것이 카드(4:5)에 맞다
  if (s && /축소|temp/i.test(base)) s -= 3;
  return s;
}

function walk(dir, depth = 0, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && depth < 3) walk(p, depth + 1, out);
    else if (e.isFile() && IMG.test(e.name)) out.push(p);
  }
  return out;
}

// 현장 이름 → 후보 그림들
const candidates = new Map();
for (const e of fs.readdirSync(ROOT, { withFileTypes: true })) {
  if (e.isDirectory()) {
    candidates.set(e.name, [...(candidates.get(e.name) || []), ...walk(path.join(ROOT, e.name))]);
  } else if (e.isFile() && IMG.test(e.name)) {
    // 맨 위에 바로 둔 그림: "2026000547 서초 롯데캐슬 아트팰리스 조감도_세로자름.jpg"
    const m = e.name.match(/^(?:\d+\s+)?(.+?)\s+(조감도|투시도|전경)/);
    if (m) candidates.set(m[1], [...(candidates.get(m[1]) || []), path.join(ROOT, e.name)]);
  }
}

const { data: existingRaw } = await supabase.storage.from(BUCKET).download(INDEX).catch(() => ({ data: null }));
const existing = existingRaw ? JSON.parse(await existingRaw.text()) : [];
const index = FORCE ? [] : existing;
const have = new Set(index.map(e => e.name));

let added = 0;
for (const [name, files] of candidates) {
  const best = files
    .map(f => ({ f, s: score(f), size: fs.statSync(f).size }))
    .filter(x => x.s > 0 && x.size > 30_000)
    .sort((a, b) => b.s - a.s || b.size - a.size)[0];
  if (!best) continue;
  if (have.has(name)) continue;
  console.log(`${name}  ←  ${path.relative(ROOT, best.f)}`);
  if (DRY) continue;

  // 세로 1080px 안쪽 JPEG 로 줄인다 — 원본(수 MB)을 그대로 올리면 무료 저장공간(1GB)을 금방 채운다
  const buf = await sharp(best.f).rotate().resize({ width: 1080, height: 1350, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  const file = `site-photos/${crypto.createHash('sha1').update(name).digest('hex').slice(0, 16)}.jpg`;
  const { error } = await supabase.storage.from(BUCKET).upload(file, buf, { contentType: 'image/jpeg', upsert: true });
  if (error) {
    console.warn(`  올리기 실패: ${error.message}`);
    continue;
  }
  index.push({ name, url: supabase.storage.from(BUCKET).getPublicUrl(file).data.publicUrl, source: path.relative(ROOT, best.f) });
  added++;
}

if (!DRY) {
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(INDEX, Buffer.from(JSON.stringify(index, null, 1)), { contentType: 'application/json', upsert: true, cacheControl: '60' });
  if (error) throw new Error(`목록 저장 실패: ${error.message}`);
}
console.log(`\n${DRY ? '(미리보기) ' : ''}새로 올림 ${added}곳 · 목록 전체 ${index.length}곳`);
