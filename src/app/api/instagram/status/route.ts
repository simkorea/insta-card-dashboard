import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

// 홈 화면용 인스타 상태: 토큰이 살아 있는지, 최근 게시물의 형식별(릴스/캐러셀) 도달.
// 토큰은 서버 안에서만 쓰고 응답에 넣지 않는다. 토큰이 무효화되면 9일 동안 모른 적이 있어서 맨 위에 알린다.

export const dynamic = 'force-dynamic';

const IG = 'https://graph.instagram.com/v21.0';

type Media = { id: string; media_product_type?: string };
type Insight = { name: string; values?: { value?: number }[] };

export async function GET() {
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: acc } = await admin.from('sns_accounts').select('access_token').eq('platform', 'instagram').limit(1).maybeSingle();
  if (!acc?.access_token) return NextResponse.json({ tokenOk: false, reason: '인스타 연동 정보가 없습니다.', formats: [] });

  const get = async (path: string) => {
    const res = await fetch(`${IG}/${path}${path.includes('?') ? '&' : '?'}access_token=${acc.access_token}`, { cache: 'no-store' });
    return res.json();
  };

  try {
    const list = await get('me/media?fields=id,media_product_type&limit=30');
    // code 190 = 토큰 만료·무효. 다른 오류(일시 장애)로는 재연동하라고 하지 않는다.
    if (list.error) {
      return NextResponse.json({ tokenOk: list.error.code !== 190, reason: String(list.error.message ?? '').slice(0, 160), formats: [] });
    }

    const rows = await Promise.all(
      (list.data as Media[]).map(async m => {
        const ins = await get(`${m.id}/insights?metric=reach`);
        const reach = (ins.data as Insight[] | undefined)?.[0]?.values?.[0]?.value;
        return { reel: m.media_product_type === 'REELS', reach };
      }),
    );

    const formats = [
      { name: '릴스', reel: true },
      { name: '카드뉴스', reel: false },
    ].map(f => {
      const r = rows.filter(x => x.reel === f.reel && typeof x.reach === 'number').map(x => x.reach as number);
      return { name: f.name, count: r.length, avg: r.length ? Math.round((r.reduce((a, b) => a + b, 0) / r.length) * 10) / 10 : 0, max: r.length ? Math.max(...r) : 0 };
    });

    return NextResponse.json({ tokenOk: true, formats });
  } catch (e) {
    return NextResponse.json({ tokenOk: true, reason: e instanceof Error ? e.message : String(e), formats: [] });
  }
}
