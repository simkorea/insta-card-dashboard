'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, BarChart3 } from 'lucide-react';

type Status = { tokenOk: boolean; reason?: string; formats: { name: string; count: number; avg: number; max: number }[] };

export default function InstagramStatusCard() {
  const [data, setData] = useState<Status | null>(null);

  useEffect(() => {
    fetch('/api/instagram/status')
      .then(r => (r.ok ? r.json() : null))
      .then(j => { if (j && Array.isArray(j.formats)) setData(j); })
      .catch(() => { /* 상태 카드가 안 떠도 대시보드는 그대로 */ });
  }, []);

  if (!data) return null;

  if (!data.tokenOk) {
    return (
      <div role="alert" className="bg-rose-50 border border-rose-300 rounded-2xl p-4 flex flex-wrap items-center gap-3">
        <AlertTriangle size={18} className="text-rose-600" />
        <div className="flex-1 min-w-[200px]">
          <p className="text-sm font-bold text-rose-800">인스타 재연동이 필요합니다 — 지금은 발행이 모두 실패합니다.</p>
          {data.reason && <p className="text-[11px] text-rose-600 mt-0.5">{data.reason}</p>}
        </div>
        <Link href="/sns-settings" className="px-3 py-2 text-[12px] font-bold text-white bg-rose-600 hover:bg-rose-700 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-rose-800 rounded-lg">
          재연동하러 가기
        </Link>
      </div>
    );
  }

  if (!data.formats.some(f => f.count > 0)) return null;

  return (
    <div className="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm">
      <div className="flex items-center gap-2 mb-2">
        <BarChart3 size={15} className="text-primary-600" />
        <h2 className="text-sm font-bold text-gray-900">형식별 도달</h2>
        <span className="text-[10px] text-gray-400">최근 게시물 30건 · 한 건당 본 사람 수</span>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {data.formats.map(f => (
          <div key={f.name} className="bg-gray-50 rounded-xl p-3">
            <p className="text-[11px] text-gray-500">{f.name} {f.count}건</p>
            <p className="text-lg font-black text-gray-900">{f.count ? `평균 ${f.avg}` : '-'}</p>
            <p className="text-[11px] text-gray-400">{f.count ? `최대 ${f.max}` : '게시물 없음'}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
