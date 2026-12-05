import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { generateReplyDrafts } from '@/lib/comments/generateReplyDrafts';
import { runDmAutomationForComment } from '@/lib/dmAutomation/runRules';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// Meta의 웹훅 구독 확인 (앱 대시보드에서 콜백 URL 등록 시 1회 호출됨)
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const mode = searchParams.get('hub.mode');
  const token = searchParams.get('hub.verify_token');
  const challenge = searchParams.get('hub.challenge');

  if (mode === 'subscribe' && token === process.env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN && challenge) {
    return new NextResponse(challenge, { status: 200 });
  }
  return NextResponse.json({ error: 'verify_token 불일치' }, { status: 403 });
}

// 웹훅 서명(X-Hub-Signature-256) 검증.
// Instagram 로그인 앱 시크릿(INSTAGRAM_APP_SECRET)으로 서명되는 것이 기본이고,
// Meta 앱 대시보드 기준으로 메인 앱 시크릿(META_APP_SECRET)이 쓰이는 경우도 있어
// 두 값 중 하나라도 HMAC-SHA256 이 일치하면 통과시킨다. 시크릿 값은 env 에서만 읽는다.
function isValidSignature(rawBody: string, signatureHeader: string | null): boolean {
  if (!signatureHeader) return false;
  const candidates: Array<{ name: string; secret: string }> = [
    { name: 'INSTAGRAM_APP_SECRET', secret: process.env.INSTAGRAM_APP_SECRET ?? '' },
    { name: 'META_APP_SECRET', secret: process.env.META_APP_SECRET ?? '' },
  ].filter(c => Boolean(c.secret));
  if (candidates.length === 0) return false;

  for (const { name, secret } of candidates) {
    const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    try {
      if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signatureHeader))) {
        // 어느 환경변수의 시크릿으로 검증됐는지 이름만 남긴다 (값은 절대 로그에 남기지 않음).
        console.log(`[instagram-webhook] 서명 검증 통과 (${name})`);
        return true;
      }
    } catch {
      // 길이 불일치 등 — 다음 시크릿으로 계속
    }
  }
  return false;
}

interface InboxRow {
  source: 'comment' | 'dm';
  ig_object_id: string;
  thread_or_media_id: string | null;
  from_ig_id: string | null;
  from_username: string | null;
  text: string;
}

function extractInboxRows(payload: any): InboxRow[] {
  const rows: InboxRow[] = [];
  const entries = payload?.entry ?? [];

  for (const entry of entries) {
    // 댓글 이벤트
    for (const change of entry.changes ?? []) {
      if (change.field !== 'comments') continue;
      const v = change.value ?? {};
      if (!v.id || !v.text) continue;
      rows.push({
        source: 'comment',
        ig_object_id: v.id,
        thread_or_media_id: v.media?.id ?? null,
        from_ig_id: v.from?.id ?? null,
        from_username: v.from?.username ?? null,
        text: v.text,
      });
    }

    // DM 이벤트
    for (const msg of entry.messaging ?? []) {
      if (!msg.message?.text || !msg.message?.mid) continue;
      if (msg.message.is_echo) continue; // 우리가 보낸 메시지 에코는 무시
      rows.push({
        source: 'dm',
        ig_object_id: msg.message.mid,
        thread_or_media_id: msg.sender?.id ?? null,
        from_ig_id: msg.sender?.id ?? null,
        from_username: null,
        text: msg.message.text,
      });
    }
  }

  return rows;
}

export async function POST(request: NextRequest) {
  const rawBody = await request.text();

  if (!isValidSignature(rawBody, request.headers.get('x-hub-signature-256'))) {
    return NextResponse.json({ error: '서명 검증 실패' }, { status: 401 });
  }

  let payload: any;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: '잘못된 payload' }, { status: 400 });
  }

  const rows = extractInboxRows(payload);

  for (const row of rows) {
    const { data: inserted, error } = await supabase
      .from('instagram_inbox')
      .upsert(
        { ...row, status: 'pending' },
        { onConflict: 'ig_object_id', ignoreDuplicates: true }
      )
      .select('id')
      .maybeSingle();

    if (error || !inserted) continue; // 중복 웹훅이거나 저장 실패 — 초안 생성 생략

    if (row.source === 'comment') {
      const auto = await runDmAutomationForComment(inserted.id, row.text, row.from_ig_id, row.ig_object_id);
      if (auto.matched) continue; // 키워드 자동화 규칙이 처리함 — AI 초안 생성 생략
      if (auto.error) {
        // 규칙은 매칭됐지만 발송이 실패한 경우 — 받은함 행을 pending 으로 두고 서버 로그에 사유를 남긴다.
        console.error(
          '[instagram-webhook] 자동 DM 실패',
          JSON.stringify({ inboxId: inserted.id, ruleId: auto.ruleId, commentId: row.ig_object_id, detail: auto.error })
        );
      }
    }

    try {
      const replies = await generateReplyDrafts({ comment: row.text, tone: 'friendly' });
      await supabase
        .from('instagram_inbox')
        .update({ ai_drafts: replies, status: 'drafted', updated_at: new Date().toISOString() })
        .eq('id', inserted.id);
    } catch {
      // 초안 생성 실패해도 원본은 이미 저장됨 — 받은함에서 수동으로 재생성 가능하도록 pending 유지
    }
  }

  // Meta는 200 응답을 빠르게 받아야 재시도를 하지 않음
  return NextResponse.json({ received: rows.length });
}
