import { tone, GLASS } from '@/lib/cardnews/theme';
import type { SlideBlock, BrandTone } from '@/lib/cardnews/blocks';

const panel = {
  background: GLASS.panel,
  border: `1px solid ${GLASS.border}`,
  backdropFilter: GLASS.blur,
  WebkitBackdropFilter: GLASS.blur,
  borderRadius: 14,
} as const;

import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';

export interface TextStyle {
  fontSize?: number;       // px at 420px canvas width
  fontWeight?: string;     // '300'|'400'|'500'|'600'|'900'
  fontFamily?: string;
  color?: string;
  letterSpacing?: number;  // px
  lineHeight?: number;
  align?: 'left' | 'center' | 'right';
}

export function BlockRenderer({
  blocks,
  brandTone = 'gold',
  accentOverride,
  editable = false,
  onBlockOffsetChange,
  availableHeight,
  isDraggingParent = false,
  titleStyle,
  subtitleStyle,
  bulletStyle,
  pageIndex,
}: {
  blocks: SlideBlock[];
  brandTone?: BrandTone;
  accentOverride?: string;
  editable?: boolean;
  onBlockOffsetChange?: (index: number, offsetY: number) => void;
  availableHeight?: number;
  isDraggingParent?: boolean;
  titleStyle?: TextStyle;
  subtitleStyle?: TextStyle;
  bulletStyle?: TextStyle;
  /** 0이면 표지(가운데 정렬). 그 밖·미지정은 정보형 좌측 정렬 */
  pageIndex?: number;
}) {
  const base = tone(brandTone);
  const isHex6 = typeof accentOverride === 'string' && /^#[0-9A-Fa-f]{6}$/.test(accentOverride);
  const c = accentOverride
    ? {
        ...base,
        accent: accentOverride,
        accentSoft: isHex6 ? `${accentOverride}29` : base.accentSoft,
      }
    : base;
  // 2026-12-07 디자인 기준: 표지만 가운데, 내지는 좌측 정렬(1080 기준 좌측 여백 96px ≈ 420 기준 37px).
  // 바깥 상자들이 모두 left:28 이라 여기서 9px 를 더해 37px 를 맞춘다.
  const align: 'center' | 'left' = pageIndex === 0 ? 'center' : 'left';
  // 골드는 큰 제목·큰 숫자(1080 기준 50px↑ ≈ 420 기준 20px↑)에만. 작은 글자는 흰색 0.9
  const SMALL_TEXT = 'rgba(255,255,255,0.9)';
  const [isDragging, setIsDragging] = useState(false);
  const [activeDragIndex, setActiveDragIndex] = useState<number | null>(null);
  const dragStartRef = useRef<{ index: number; startY: number; startOffset: number } | null>(null);
  const [hoveredGripIndex, setHoveredGripIndex] = useState<number | null>(null);

  // ── Auto-fit: transform scale down when blocks overflow availableHeight ──
  const outerRef = useRef<HTMLDivElement>(null);
  const [fitScale, setFitScale] = useState(1);
  const fitScaleRef = useRef(1);
  const lastObservedSizeRef = useRef<{ width: number; height: number } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    fitScaleRef.current = fitScale;
  }, [fitScale]);

  // Recompute trigger to handle lazy loading (e.g. fonts, layout changes)
  const [recomputeNonce, setRecomputeNonce] = useState(0);
  const triggerRecompute = () => setRecomputeNonce(prev => prev + 1);

  // 1. Core useLayoutEffect for measuring and updating fitScale
  useLayoutEffect(() => {
    if (isDragging || isDraggingParent) return; // Skip updating fitScale while dragging to freeze scale

    const el = outerRef.current;
    if (!el || !availableHeight || availableHeight <= 0) {
      if (fitScale !== 1) {
        setFitScale(1);
      }
      return;
    }

    // Temporarily disable transform to measure absolute unscaled natural height
    const prevTransform = el.style.transform;
    el.style.transform = 'none';

    // Temporarily clear children translateY transforms to prevent measuring height pollution
    const childWrappers = el.querySelectorAll('[data-block-wrapper]') as NodeListOf<HTMLDivElement>;
    const prevChildTransforms: string[] = [];
    childWrappers.forEach((child, idx) => {
      prevChildTransforms[idx] = child.style.transform;
      child.style.transform = 'none';
    });

    const naturalH = el.scrollHeight;

    // Restore children transforms
    childWrappers.forEach((child, idx) => {
      child.style.transform = prevChildTransforms[idx];
    });
    el.style.transform = prevTransform;

    // Minimum scale limit set to 0.55 for absolute safety against overflows
    const newScale = naturalH > availableHeight
      ? Math.max(0.55, availableHeight / naturalH)
      : 1;

    // Diagnostic console logs as requested
    console.log(`[BlockRenderer Diagnosis] recomputeNonce: ${recomputeNonce}`, {
      availableHeight,
      contentHeight: naturalH,
      fitScale: newScale,
      appliedTransformOrigin: 'bottom center',
    });

    if (Math.abs(newScale - fitScale) > 0.005) {
      setFitScale(newScale);
    }
  }, [availableHeight, blocks, recomputeNonce, fitScale]);

  // 2. document.fonts.ready for handling timing issues (Scenario A)
  useEffect(() => {
    if (typeof document !== 'undefined' && document.fonts) {
      document.fonts.ready.then(() => {
        // Trigger a recompute once custom web fonts are fully loaded
        triggerRecompute();
      }).catch(err => {
        console.warn('fonts.ready error:', err);
      });
    }
  }, [availableHeight, blocks]);

  // 3. ResizeObserver to catch any dynamic content dimensions updates (Scenario A)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const observer = new ResizeObserver((entries) => {
      if (!entries || entries.length === 0) return;
      const entry = entries[0];
      const { width, height } = entry.contentRect;

      const lastSize = lastObservedSizeRef.current;
      if (lastSize) {
        const deltaW = Math.abs(width - lastSize.width);
        const deltaH = Math.abs(height - lastSize.height);
        // If the size changes by more than 1.5px (to ignore minor scale float adjustment but catch text updates)
        if (deltaW > 1.5 || deltaH > 1.5) {
          lastObservedSizeRef.current = { width, height };
          triggerRecompute();
        }
      } else {
        lastObservedSizeRef.current = { width, height };
        triggerRecompute();
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
    };
  }, [availableHeight, blocks]);

  // 4. Drag and Drop Pointer Move Event Listeners
  useEffect(() => {
    if (!isDragging) return;

    const handlePointerMove = (e: PointerEvent) => {
      if (!dragStartRef.current || !onBlockOffsetChange) return;
      const { index, startY, startOffset } = dragStartRef.current;
      // Divide drag delta by scale so drag handles move 1:1 with user's pointer
      const currentScale = fitScaleRef.current || 1;
      const deltaY = (e.clientY - startY) / currentScale;
      let newOffset = startOffset + deltaY;
      newOffset = Math.max(-300, Math.min(300, newOffset));
      onBlockOffsetChange(index, newOffset);
    };

    const handlePointerUp = () => {
      dragStartRef.current = null;
      setIsDragging(false);
      setActiveDragIndex(null);
      document.body.style.cursor = '';
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [isDragging, onBlockOffsetChange]);

  const handleHandlePointerDown = (e: React.PointerEvent, index: number, currentOffset: number) => {
    e.stopPropagation();
    e.preventDefault();
    dragStartRef.current = {
      index,
      startY: e.clientY,
      startOffset: currentOffset,
    };
    setIsDragging(true);
    setActiveDragIndex(index);
    document.body.style.cursor = 'ns-resize';
  };

  return (
    <div
      ref={containerRef}
      style={{
        width: '100%',
        position: 'relative',
      }}
    >
      <div
        ref={outerRef}
        style={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          width: '100%',
          textAlign: align,
          paddingLeft: align === 'left' ? 9 : 0,
          boxSizing: 'border-box',
          transform: fitScale < 1 ? `scale(${fitScale})` : undefined,
          transformOrigin: 'bottom center',
        }}
      >
      {blocks.map((b, i) => {
        const blockOffsetY = b.offsetY ?? 0;

        // Render block based on type
        let innerContent = null;
        switch (b.type) {
          case 'eyebrow':
            innerContent = (
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: 4,
                  color: SMALL_TEXT,
                  textAlign: align,
                  textTransform: 'uppercase',
                  marginBottom: 4,
                }}
              >
                {b.text}
              </div>
            );
            break;

          case 'headline':
            innerContent = (
              <div style={{
                fontSize: titleStyle?.fontSize ?? 40,
                fontWeight: titleStyle?.fontWeight ?? '900',
                fontFamily: titleStyle?.fontFamily ?? undefined,
                color: titleStyle?.color ?? '#fff',
                lineHeight: titleStyle?.lineHeight ?? 1.12,
                letterSpacing: titleStyle?.letterSpacing != null ? `${titleStyle.letterSpacing}px` : '-0.5px',
                textAlign: titleStyle?.align ?? undefined,
              }}>
                {b.text}
                {/* 강조어는 마지막 줄로 떼어 골드로 — 질문(흰색) → 팩트(골드). 제목이 작으면 골드 대신 흰색 */}
                {b.accentText && (
                  <span style={{ display: 'block', color: (titleStyle?.fontSize ?? 40) >= 20 ? c.accent : SMALL_TEXT }}>{b.accentText}</span>
                )}
              </div>
            );
            break;

          case 'sub':
            innerContent = (
              <div style={{
                fontSize: subtitleStyle?.fontSize ?? 15,
                fontWeight: subtitleStyle?.fontWeight ?? '400',
                fontFamily: subtitleStyle?.fontFamily ?? undefined,
                color: subtitleStyle?.color ?? 'rgba(255,255,255,0.85)',
                lineHeight: subtitleStyle?.lineHeight ?? 1.4,
                letterSpacing: subtitleStyle?.letterSpacing != null ? `${subtitleStyle.letterSpacing}px` : undefined,
                textAlign: subtitleStyle?.align ?? undefined,
              }}>{b.text}</div>
            );
            break;

          case 'bigNumber':
            innerContent = (
              <div>
                <div style={{ fontSize: 56, fontWeight: 900, color: c.accent, lineHeight: 1, letterSpacing: -1 }}>{b.value}</div>
                {b.caption && (
                  <div style={{
                    fontSize: bulletStyle?.fontSize ?? 14,
                    fontWeight: bulletStyle?.fontWeight ?? '400',
                    fontFamily: bulletStyle?.fontFamily ?? undefined,
                    color: bulletStyle?.color ?? 'rgba(255,255,255,0.65)',
                    lineHeight: bulletStyle?.lineHeight ?? 1.4,
                    letterSpacing: bulletStyle?.letterSpacing != null ? `${bulletStyle.letterSpacing}px` : undefined,
                    textAlign: bulletStyle?.align ?? undefined,
                    marginTop: 6,
                  }}>{b.caption}</div>
                )}
              </div>
            );
            break;

          case 'compareTable':
            // 표 전체에 색을 넣지 않는다. 핵심 행(highlight) 한 줄만 골드 바탕 + 검정 글씨로 뒤집는다
            innerContent = (
              <div style={{ ...panel, padding: 10, display: 'flex', flexDirection: 'column', gap: 4 }}>
                {b.rows.map((r, j) => (
                  <div key={j} style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12,
                    padding: '8px 10px', borderRadius: 10,
                    background: r.highlight ? c.accent : 'transparent',
                  }}>
                    <span style={{
                      fontSize: bulletStyle?.fontSize ?? 15,
                      fontWeight: r.highlight ? 800 : (bulletStyle?.fontWeight ?? '500'),
                      fontFamily: bulletStyle?.fontFamily ?? undefined,
                      color: r.highlight ? '#111' : (bulletStyle?.color ?? SMALL_TEXT),
                      lineHeight: bulletStyle?.lineHeight ?? 1.4,
                      letterSpacing: bulletStyle?.letterSpacing != null ? `${bulletStyle.letterSpacing}px` : undefined,
                      textAlign: 'left',
                    }}>{r.label}</span>
                    <span style={{ fontSize: r.highlight ? 20 : 17, fontWeight: 800, color: r.highlight ? '#111' : '#fff', flexShrink: 0 }}>{r.value}</span>
                  </div>
                ))}
              </div>
            );
            break;

          case 'timeline':
            innerContent = (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {b.items.map((it, j) => {
                  const dot = it.state === 'done' ? c.good : it.state === 'active' ? c.accent : 'rgba(255,255,255,0.35)';
                  return (
                    <div key={j} style={{ display: 'flex', gap: 12 }}>
                      <div style={{ width: 10, height: 10, marginTop: 5, borderRadius: 999, background: dot, flexShrink: 0 }} />
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 700, color: it.state === 'active' ? SMALL_TEXT : dot }}>{it.date}</div>
                        <div style={{
                          fontSize: bulletStyle?.fontSize ? bulletStyle.fontSize + 2 : 16,
                          fontWeight: bulletStyle?.fontWeight ?? '700',
                          fontFamily: bulletStyle?.fontFamily ?? undefined,
                          color: bulletStyle?.color ?? '#fff',
                          lineHeight: bulletStyle?.lineHeight ?? 1.4,
                          letterSpacing: bulletStyle?.letterSpacing != null ? `${bulletStyle.letterSpacing}px` : undefined,
                        }}>{it.title}</div>
                        {it.desc && (
                          <div style={{
                            fontSize: bulletStyle?.fontSize ?? 12,
                            fontWeight: bulletStyle?.fontWeight ?? '400',
                            fontFamily: bulletStyle?.fontFamily ?? undefined,
                            color: bulletStyle?.color ?? 'rgba(255,255,255,0.55)',
                            lineHeight: bulletStyle?.lineHeight ?? 1.4,
                            letterSpacing: bulletStyle?.letterSpacing != null ? `${bulletStyle.letterSpacing}px` : undefined,
                          }}>{it.desc}</div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
            break;

          case 'statGrid':
            innerContent = (
              <div style={{ display: 'grid', gridTemplateColumns: `repeat(${b.cols ?? 3}, 1fr)`, gap: 10 }}>
                {b.items.map((s, j) => (
                  <div key={j} style={{ ...panel, padding: '16px 10px', textAlign: 'center' }}>
                    <div style={{ fontSize: 24, fontWeight: 900, color: c.accent, lineHeight: 1 }}>{s.value}</div>
                    <div style={{
                      fontSize: bulletStyle?.fontSize ?? 11,
                      fontWeight: bulletStyle?.fontWeight ?? '400',
                      fontFamily: bulletStyle?.fontFamily ?? undefined,
                      color: bulletStyle?.color ?? 'rgba(255,255,255,0.7)',
                      lineHeight: bulletStyle?.lineHeight ?? 1.4,
                      letterSpacing: bulletStyle?.letterSpacing != null ? `${bulletStyle.letterSpacing}px` : undefined,
                      marginTop: 6,
                    }}>{s.label}</div>
                  </div>
                ))}
              </div>
            );
            break;

          case 'checklist':
            innerContent = (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {b.items.map((it, j) => (
                  <div key={j} style={{ ...panel, padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span style={{ color: c.good, fontSize: 16, fontWeight: 900, flexShrink: 0 }}>✓</span>
                    <span style={{
                      fontSize: bulletStyle?.fontSize ?? 15,
                      fontWeight: bulletStyle?.fontWeight ?? '600',
                      fontFamily: bulletStyle?.fontFamily ?? undefined,
                      color: bulletStyle?.color ?? '#fff',
                      lineHeight: bulletStyle?.lineHeight ?? 1.35,
                      letterSpacing: bulletStyle?.letterSpacing != null ? `${bulletStyle.letterSpacing}px` : undefined,
                    }}>{it}</span>
                  </div>
                ))}
              </div>
            );
            break;

          case 'badgeRow': {
            // 알약은 핵심 숫자 하나만(숫자가 든 첫 배지). 나머지는 '·' 로 이은 글자
            const keyIdx = b.badges.findIndex(bd => /\d/.test(bd.text));
            const rest = b.badges.filter((_, j) => j !== keyIdx).map(bd => bd.text);
            const fontSize = bulletStyle?.fontSize ?? 13;
            innerContent = (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, justifyContent: align === 'center' ? 'center' : 'flex-start' }}>
                {keyIdx >= 0 && (
                  <span style={{
                    fontSize,
                    fontWeight: 800,
                    fontFamily: bulletStyle?.fontFamily ?? undefined,
                    color: '#111',
                    background: c.accent,
                    padding: '6px 14px',
                    borderRadius: 999,
                  }}>{b.badges[keyIdx].text}</span>
                )}
                {rest.length > 0 && (
                  <span style={{
                    fontSize,
                    fontWeight: bulletStyle?.fontWeight ?? '600',
                    fontFamily: bulletStyle?.fontFamily ?? undefined,
                    color: SMALL_TEXT,
                    letterSpacing: bulletStyle?.letterSpacing != null ? `${bulletStyle.letterSpacing}px` : undefined,
                  }}>{rest.join(' · ')}</span>
                )}
              </div>
            );
            break;
          }

          case 'sourceNote':
            innerContent = (
              <div style={{
                fontSize: bulletStyle?.fontSize ? bulletStyle.fontSize - 4 : 10,
                fontWeight: bulletStyle?.fontWeight ?? '400',
                fontFamily: bulletStyle?.fontFamily ?? undefined,
                color: bulletStyle?.color ?? 'rgba(255,255,255,0.4)',
                letterSpacing: bulletStyle?.letterSpacing != null ? `${bulletStyle.letterSpacing}px` : undefined,
                textAlign: align,
              }}>{b.text}</div>
            );
            break;

          default:
            innerContent = null;
            break;
        }

        if (!innerContent) return null;

        const wrapperStyle: React.CSSProperties = {
          position: 'relative',
          transform: `translateY(${blockOffsetY}px)`,
          transition: isDragging && activeDragIndex === i ? 'none' : 'transform 0.1s ease',
        };

        return (
          <div key={i} style={wrapperStyle} data-block-wrapper>
            {innerContent}
            {editable && (
              <div
                onPointerDown={(e) => handleHandlePointerDown(e, i, blockOffsetY)}
                onMouseEnter={() => setHoveredGripIndex(i)}
                onMouseLeave={() => setHoveredGripIndex(null)}
                style={{
                  position: 'absolute',
                  top: '50%',
                  right: -24,
                  transform: 'translateY(-50%)',
                  width: 16,
                  height: 16,
                  borderRadius: '50%',
                  background: hoveredGripIndex === i ? 'rgba(139, 92, 246, 1.0)' : 'rgba(139, 92, 246, 0.55)',
                  color: '#fff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 9,
                  cursor: 'ns-resize',
                  boxShadow: '0 2px 4px rgba(0,0,0,0.15)',
                  zIndex: 50,
                  userSelect: 'none',
                  pointerEvents: 'auto',
                  opacity: hoveredGripIndex === i ? 1.0 : 0.55,
                  transition: 'opacity 0.15s ease, background-color 0.15s ease',
                  touchAction: 'none',
                }}
                title="드래그하여 개별 세로 위치 조절 (↕)"
              >
                ↕
              </div>
            )}
          </div>
        );
      })}
      </div>
    </div>
  );
}
