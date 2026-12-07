// 사진 카드 공통 장식 (2026-12-07 디자인 기준) — 편집기와 서버 캡처(CaptureSheet)가 같이 쓴다.
// 둘이 다르게 그리면 편집기에서 본 카드와 인스타에 올라간 카드가 달라진다.
// 좌표는 420px 캔버스 기준(BlockRenderer 와 같다).

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 상단 고정 띠: 왼쪽 브랜드, 오른쪽 "01 / 08" 회차 */
export function PageBand({ index, total, brand = '내집타임즈' }: { index: number; total: number; brand?: string }) {
  return (
    <div
      style={{
        position: 'absolute',
        top: 18,
        left: 37,
        right: 37,
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        fontSize: 11,
        fontWeight: 700,
        letterSpacing: 1,
        color: 'rgba(255,255,255,0.92)',
        textShadow: '0 1px 4px rgba(0,0,0,0.55)',
        pointerEvents: 'none',
        zIndex: 5,
      }}
    >
      <span>{brand}</span>
      <span>{pad2(index + 1)} / {pad2(Math.max(total, index + 1))}</span>
    </div>
  );
}

/**
 * 글자 뒤만 어둡게 하는 국소 스크림. 예전처럼 화면 아래 절반을 0.88 로 덮으면 조감도가 죽는다 —
 * 전체 오버레이는 0.55 수준으로 낮추고, 글자가 놓이는 아래쪽만 이걸로 받친다.
 */
export function TextScrim() {
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        background: 'radial-gradient(ellipse 110% 45% at 50% 58%, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0.3) 55%, rgba(0,0,0,0) 85%)',
        pointerEvents: 'none',
      }}
    />
  );
}

/** 새 사진 카드의 기본 오버레이: 하단 0.55 → 위로 갈수록 투명 */
export const PHOTO_OVERLAY_V2 = 'linear-gradient(to top, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0.25) 45%, rgba(0,0,0,0.05) 100%)';
