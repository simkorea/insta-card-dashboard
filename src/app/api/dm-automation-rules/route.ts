import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { toKoreanError } from '@/lib/gemini';
import { hasFollowColumns, MIGRATION_HINT } from '@/lib/dmAutomation/schema';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function GET() {
  const { data, error } = await supabase
    .from('dm_automation_rules')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) return NextResponse.json({ error: toKoreanError(error) }, { status: 500 });

  // 팔로우 체크 컬럼이 아직 없으면 화면에서 안내 배너를 띄울 수 있게 알려준다.
  const followColumns = await hasFollowColumns();
  return NextResponse.json({ items: data, followColumns });
}

// 규칙은 항상 비활성 상태로 생성됨 — 사람이 검토 후 직접 켜야만 실제로 자동 발송이 시작됨
export async function POST(request: NextRequest) {
  try {
    const { keyword, dmMessage, commentReply, requireFollow, followPromptMessage, followRetryMessage } =
      await request.json();
    if (!keyword?.trim() || !dmMessage?.trim()) {
      return NextResponse.json({ error: '키워드와 DM 메시지는 필수입니다' }, { status: 400 });
    }

    const followColumns = await hasFollowColumns();
    const base = {
      keyword: keyword.trim(),
      dm_message: dmMessage.trim(),
      comment_reply: commentReply?.trim() || null,
      is_active: false,
    };
    const follow = {
      require_follow: Boolean(requireFollow),
      follow_prompt_message: followPromptMessage?.trim() || null,
      follow_retry_message: followRetryMessage?.trim() || null,
    };

    const { data, error } = await supabase
      .from('dm_automation_rules')
      .insert(followColumns ? { ...base, ...follow } : base)
      .select()
      .single();
    if (error) throw new Error(error.message);

    return NextResponse.json({
      item: data,
      ...(followColumns ? {} : { warning: MIGRATION_HINT }),
    });
  } catch (error: any) {
    return NextResponse.json({ error: toKoreanError(error) }, { status: 500 });
  }
}
