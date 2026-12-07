import type { SlideBlock, BrandTone } from '@/lib/cardnews/blocks';
import { tone } from '@/lib/cardnews/theme';
import { PHOTO_OVERLAY_V2 } from '@/components/cardnews/PageBand';
import { normalizeHeadlines } from '@/lib/cardnews/normalizeHeadline';
import { resolveStamp, type DraftStyle } from '@/lib/mcp/exactSlides';

// generate_cardnews MCP 도구용 — /api/generate/unified 가 돌려주는 cardNews[]를
// card_designs.pages_data 로 바꾼다.
//
// 원래 이 변환은 src/app/cardnews/page.tsx(handleGenerateUnified, 브라우저 전용)에만
// 있고, 배경이미지 검색(/api/images/search)·AI 노트 이미지 재생성까지 거친다.
// MCP는 그 비용·시간을 쓸 수 없어 최소 버전으로 새로 짠다 — 배경이미지 없이 저장한다.
//
// 렌더는 문제없다: 서버 캡처가 쓰는 CaptureSheet.tsx → HybridRenderer는 blocks·
// styleVariant·noteLabel/noteNumber만 읽고 bgImage/overlay/titleStyle 등은 쓰지 않는다
// (src/app/render/cardnews/[id]/CaptureSheet.tsx 확인). 실제 운영 중인 '자동 뉴스'
// 카테고리 행들도 bgImage:'' 로 저장되어 매일 캡처·발행되고 있다(2026-09-29 DB 확인).
// 에디터 쪽은 3단계에서 브라우저로 직접 확인한다.

type UnifiedCard = {
  page?: number;
  title?: string;
  subtitle?: string;
  body?: string;
  imageKeyword?: string;
  brandTone?: string;
  showFrame?: boolean;
  blocks?: SlideBlock[];
  // 사진 배경(서버가 우리 저장소에 올려 고정한 주소). bgImage 는 '완성 카드 이미지' 칸이라 쓰지 않는다.
  photoBg?: string;
};

export type DraftPage = {
  id: string;
  bgImage: string;
  bgLabel: string;
  overlay: string;
  title: string;
  subtitle: string;
  accent: string;
  layout: 'bottom-left-list';
  blocks: SlideBlock[];
  brandTone: BrandTone;
  showFrame: boolean;
  blocksOffsetY: number;
  ratio: string;
  styleVariant: 'hybrid' | 'hybridPaper' | 'impact';
  noteLabel?: string;
  noteNumber?: string;
  // 있으면 서버 렌더(CaptureSheet)가 사진 + 오버레이 + 글 블록으로 그린다
  photoBg?: string;
  imageKeyword: string;
};

// 카드 스타일. note=손글씨 노트(기본, 정보 전달), impact=어두운 바탕 큰 글자(상담 유입),
// paper=신문 지면. DB에 저장되는 값(styleVariant)은 note → 'hybrid', impact → 'impact',
// paper → 'hybridPaper' (서버 렌더 CaptureSheet 가 이미 지원한다).
export type { DraftStyle };

// 사진 위 글자가 읽히도록 까는 어두운 그라데이션. 값은 generateDraft.ts 의 OVERLAY 와 같다.
const PHOTO_OVERLAY = PHOTO_OVERLAY_V2;

const VARIANT = { note: 'hybrid', impact: 'impact', paper: 'hybridPaper' } as const;
const BG_LABEL = { note: '노트(빠름)', impact: '노트(빠름)', paper: '신문(빠름)' } as const;

export function buildDraftPages(
  cards: UnifiedCard[],
  ratio = '4:5',
  style: DraftStyle = 'note',
  stamp?: { noteLabel?: string; noteNumber?: string }
): DraftPage[] {
  return cards.map((card, i) => {
    const brandTone: BrandTone = card.brandTone === 'sage' ? 'sage' : 'gold';
    const rawBlocks = Array.isArray(card.blocks) && card.blocks.length > 0
      ? card.blocks
      : [{ type: 'headline', text: card.title || `${i + 1}장` } as SlideBlock];

    return {
      id: String(i + 1),
      bgImage: '',
      bgLabel: BG_LABEL[style],
      overlay: card.photoBg ? PHOTO_OVERLAY : '',
      title: card.title || '',
      subtitle: card.subtitle || '',
      accent: tone(brandTone).accent,
      layout: 'bottom-left-list',
      blocks: normalizeHeadlines(rawBlocks),
      brandTone,
      showFrame: card.showFrame !== undefined ? card.showFrame : true,
      blocksOffsetY: i === 0 ? 78 : 90,
      ratio,
      styleVariant: VARIANT[style],
      // 도장 규칙은 resolveStamp 참고 (impact 는 쪽번호, note·paper 는 라벨을 줄 때만)
      ...resolveStamp(style, i, cards.length, stamp),
      ...(card.photoBg ? { photoBg: card.photoBg } : {}),
      imageKeyword: card.imageKeyword || '',
    };
  });
}
