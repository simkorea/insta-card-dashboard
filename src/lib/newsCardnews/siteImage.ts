// 뉴스가 특정 분양 현장을 다룰 때 그 현장 조감도를 찾는다 — AI 없음.
//
// scripts/upload-site-photos.mjs 가 우리 컴퓨터의 현장 폴더에서 조감도·투시도를 골라
// card-images/site-photos/ 에 올리고 index.json 을 만든다. 크론은 그 목록만 읽는다.
//
// 인터넷에서 찾는 길은 시험 후 뺐다(2026-12-07 대표 결정):
//  - 청약홈 공고 PDF 에는 조감도가 없다(서초 2026000547 55쪽: 로고·인증서뿐).
//  - 공고에 적힌 현장 홈페이지의 대표 이미지(og:image)는 글자·로고가 박힌 가로 배너라
//    세로 카드에 깔면 카드 글씨와 겹친다(라온프라이빗·트리븐 가흥 샘플 확인).
// 못 찾으면 호출 쪽이 무료 사진(Unsplash)을 쓴다.

import { BUCKET } from '@/lib/mcp/photoBg';

export const SITE_PHOTO_INDEX = 'site-photos/index.json';

/** 이름 비교용: 공백·괄호 안 설명·기호를 뺀다. "서초 롯데캐슬 아트팰리스(2회차)" → "서초롯데캐슬아트팰리스" */
export function normalizeSiteName(name: string): string {
  return name.replace(/\([^)]*\)/g, '').replace(/[^0-9A-Za-z가-힣]/g, '').toLowerCase();
}

/** 한쪽이 다른 쪽을 품으면 같은 현장으로 본다. 너무 짧은 이름("더샵")은 엉뚱한 곳에 붙으므로 4자 미만은 거절. */
export function sameSite(a: string, b: string): boolean {
  const x = normalizeSiteName(a);
  const y = normalizeSiteName(b);
  if (x.length < 4 || y.length < 4) return false;
  return x.includes(y) || y.includes(x);
}

export type SitePhoto = { name: string; url: string };

export async function loadSitePhotoIndex(supabaseUrl: string): Promise<SitePhoto[]> {
  try {
    const res = await fetch(`${supabaseUrl}/storage/v1/object/public/${BUCKET}/${SITE_PHOTO_INDEX}`, {
      signal: AbortSignal.timeout(8_000),
      cache: 'no-store',
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data.filter(e => e && typeof e.name === 'string' && typeof e.url === 'string') : [];
  } catch {
    return [];
  }
}

/** 현장 이름에 맞는 조감도 주소. 없으면 null. */
export function findSitePhoto(siteName: string, index: SitePhoto[]): SitePhoto | null {
  return index.find(e => sameSite(siteName, e.name)) ?? null;
}
