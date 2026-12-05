import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { generateReplyDrafts } from '@/lib/comments/generateReplyDrafts';
import { runDmAutomationForComment } from '@/lib/dmAutomation/runRules';
import { handleFollowCheck, handleFollowConfirmationMessage, FOLLOW_CHECK_PREFIX } from '@/lib/dmAutomation/followCheck';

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
  /** 퀵리플라이를 눌렀을 때 함께 오는 payload (팔로우 확인 버튼 등) */
  quick_reply_payload?: string | null;
}

interface PostbackEvent {
  senderId: string | null;
  payload: string;
  title: string | null;
}

function extractEvents(payload: any): { rows: InboxRow[]; postbacks: PostbackEvent[] } {
  const rows: InboxRow[] = [];
  const postbacks: PostbackEvent[] = [];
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

    for (const msg of entry.messaging ?? []) {
      // 버튼 템플릿 탭 → messaging_postbacks (본문·mid 없이 postback 객체로 온다)
      if (msg.postback?.payload) {
        postbacks.push({
          senderId: msg.sender?.id ?? null,
          payload: String(msg.postback.payload),
          title: msg.postback.title ?? null,
        });
        continue;
      }

      // DM 이벤트
      if (!msg.message?.text || !msg.message?.mid) continue;
      if (msg.message.is_echo) continue; // 우리가 보낸 메시지 에코는 무시
      rows.push({
        source: 'dm',
        ig_object_id: msg.message.mid,
        thread_or_media_id: msg.sender?.id ?? null,
        from_ig_id: msg.sender?.id ?? null,
        from_username: null,
        text: msg.message.text,
        quick_reply_payload: msg.message.quick_reply?.payload ?? null,
      });
    }
  }

  return { rows, postbacks };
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

  const { rows, postbacks } = extractEvents(payload);

  // 2단계: 팔로우 확인 버튼 탭. 받은함 저장 없이 바로 확인·발송한다.
  for (const pb of postbacks) {
    if (!pb.payload.startsWith(FOLLOW_CHECK_PREFIX)) continue;
    const ruleId = pb.payload.slice(FOLLOW_CHECK_PREFIX.length);
    if (!pb.senderId || !ruleId) continue;
    try {
      const result = await handleFollowCheck({ igsid: pb.senderId, ruleId, source: 'postback' });
      console.log(
        '[instagram-webhook] 팔로우 확인',
        JSON.stringify({ ruleId, igsid: pb.senderId, action: result.action, detail: result.detail })
      );
    } catch (e: any) {
      console.error(
        '[instagram-webhook] 팔로우 확인 처리 실패',
        JSON.stringify({ ruleId, igsid: pb.senderId, detail: e?.message ?? String(e) })
      );
    }
  }

  for (const row of rows) {
    const { data: inserted, error } = await supabase
      .from('instagram_inbox')
      .upsert(
        {
          source: row.source,
          ig_object_id: row.ig_object_id,
          thread_or_media_id: row.thread_or_media_id,
          from_ig_id: row.from_ig_id,
          from_username: row.from_username,
          text: row.text,
          status: 'pending',
        },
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

    if (row.source === 'dm') {
      // 버튼 없이 '확인' 답장으로 팔로우를 확인하는 경우(버튼 템플릿이 거절당한 폴백 경로)
      const handled = await handleFollowConfirmationMessage({
        igsid: row.from_ig_id,
        text: row.text,
        quickReplyPayload: row.quick_reply_payload ?? null,
        inboxId: inserted.id,
      });
      if (handled) continue;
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
  return NextResponse.json({ received: rows.length + postbacks.length });
}
