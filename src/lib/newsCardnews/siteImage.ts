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

// 단지 이름에 자주 나오는 영어 단어의 한글 읽기. 없는 단어는 알파벳 한 글자씩 읽는다("THE S" → "더에스", "SK" → "에스케이").
// shortcut: 사전에 없는 영어 단어는 글자 읽기라 실제 발음과 다를 수 있다 — 안 맞는 현장이 나오면 여기에 단어를 더한다.
const EN_WORDS: Record<string, string> = {
  the: '더', park: '파크', view: '뷰', sky: '스카이', city: '시티', hills: '힐스', hill: '힐', one: '원',
  first: '퍼스트', central: '센트럴', river: '리버', palace: '팰리스', tower: '타워', home: '홈', star: '스타',
  prugio: '푸르지오', hillstate: '힐스테이트', ipark: '아이파크', xi: '자이', lotte: '롯데', castle: '캐슬',
  sharp: '샵', suite: '스위트', forena: '포레나', raemian: '래미안', bay: '베이', ocean: '오션',
  front: '프론트', grand: '그랜드', royal: '로얄', ville: '빌', village: '빌리지', valley: '밸리', high: '하이',
  new: '뉴', town: '타운', square: '스퀘어', hue: '휴', signature: '시그니처', prime: '프라임', edu: '에듀',
};
const EN_LETTERS: Record<string, string> = {
  a: '에이', b: '비', c: '씨', d: '디', e: '이', f: '에프', g: '지', h: '에이치', i: '아이', j: '제이', k: '케이', l: '엘', m: '엠',
  n: '엔', o: '오', p: '피', q: '큐', r: '알', s: '에스', t: '티', u: '유', v: '브이', w: '더블유', x: '엑스', y: '와이', z: '제트',
};

/** 영어 부분을 한글 읽기로 바꾼 이름. "일광 THE S" → "일광더에스", "e편한세상" → "이편한세상" */
export function koreanReading(name: string): string {
  const replaced = name
    .replace(/\([^)]*\)/g, '')
    .replace(/[A-Za-z]+/g, w => EN_WORDS[w.toLowerCase()] ?? [...w.toLowerCase()].map(c => EN_LETTERS[c]).join(''));
  return normalizeSiteName(replaced);
}

/** 한쪽이 다른 쪽을 품으면 같은 현장으로 본다. 너무 짧은 이름("더샵")은 엉뚱한 곳에 붙으므로 4자 미만은 거절.
 *  영어·한글 표기가 섞여도("일광 THE S" ↔ "일광 더 에스") 맞도록 한글 읽기로도 한 번 더 비교한다. */
export function sameSite(a: string, b: string): boolean {
  const contains = (x: string, y: string) => x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x));
  return contains(normalizeSiteName(a), normalizeSiteName(b)) || contains(koreanReading(a), koreanReading(b));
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
