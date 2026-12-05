import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export interface AutomationResult {
  matched: boolean;
  ruleId?: string;
  /** DM 발송에 실패한 경우의 사유 (HTTP status + Meta error message) */
  error?: string;
}

// 댓글에 활성화된 키워드 자동화 규칙이 매칭되면 DM을 자동 발송하고, 있다면 댓글에도
// 공개 답글을 남긴다. 규칙은 생성 시 기본 비활성 상태이며, 사람이 미리 문구를 검수하고
// 켠 규칙에 한해서만 동작한다 — 메시지 단위 승인이 아니라 규칙 단위 승인으로
// 자동화를 허용하는 설계 (매번 사람이 눌러야 하는 기존 받은함 흐름과는 별개).
//
// 댓글 → DM 은 Meta 공식 "비공개 답장(Private Reply)" 방식으로 보낸다.
//   POST https://graph.instagram.com/v21.0/{ig_user_id}/messages
//   { recipient: { comment_id }, message: { text } }
// recipient.id(일반 DM)는 상대가 24시간 안에 우리 계정에 DM한 경우에만 허용되므로,
// 댓글만 남긴 사람에게는 실패한다. comment_id 방식은 댓글 작성 후 7일 내 1회 허용된다.
export async function runDmAutomationForComment(
  inboxId: string,
  commentText: string,
  fromIgId: string | null,
  igObjectId: string
): Promise<AutomationResult> {
  if (!fromIgId) return { matched: false };

  const { data: rules } = await supabase
    .from('dm_automation_rules')
    .select('*')
    .eq('is_active', true);
  if (!rules || rules.length === 0) return { matched: false };

  const lowerText = commentText.toLowerCase();
  const rule = rules.find(r => lowerText.includes(String(r.keyword).toLowerCase()));
  if (!rule) return { matched: false };

  const { data: account } = await supabase
    .from('sns_accounts')
    .select('access_token, platform_user_id')
    .eq('platform', 'instagram')
    .limit(1)
    .maybeSingle();
  if (!account?.access_token || !account.platform_user_id) return { matched: false };

  let dmRes: Response;
  let dmResult: any;
  try {
    dmRes = await fetch(`https://graph.instagram.com/v21.0/${account.platform_user_id}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${account.access_token}`,
      },
      body: JSON.stringify({
        recipient: { comment_id: igObjectId },
        message: { text: rule.dm_message },
      }),
    });
    dmResult = await dmRes.json().catch(() => ({}));
  } catch (e: any) {
    const error = `네트워크 오류: ${e?.message ?? e}`;
    logAutomationFailure(inboxId, rule, igObjectId, error);
    return { matched: false, ruleId: rule.id, error };
  }

  if (!dmRes.ok || dmResult?.error) {
    // 댓글 7일 경과·이미 1회 발송·권한 부족 등 — 사유를 삼키지 않고 남긴다.
    const detail = dmResult?.error
      ? `${dmRes.status} ${dmResult.error.message ?? ''}${dmResult.error.code ? ` (code ${dmResult.error.code})` : ''}`.trim()
      : `HTTP ${dmRes.status}`;
    logAutomationFailure(inboxId, rule, igObjectId, detail);
    return { matched: false, ruleId: rule.id, error: detail };
  }

  if (rule.comment_reply?.trim()) {
    await fetch(`https://graph.instagram.com/v21.0/${igObjectId}/replies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ message: rule.comment_reply.trim(), access_token: account.access_token }),
    }).catch(() => {});
  }

  await supabase
    .from('instagram_inbox')
    .update({
      status: 'sent',
      chosen_reply: `[자동 DM 발송 · 규칙 "${rule.keyword}"] ${rule.dm_message}`,
      sent_reply_id: dmResult.message_id,
      updated_at: new Date().toISOString(),
    })
    .eq('id', inboxId);

  await supabase
    .from('dm_automation_rules')
    .update({ match_count: (rule.match_count ?? 0) + 1 })
    .eq('id', rule.id);

  return { matched: true, ruleId: rule.id };
}

// instagram_inbox 에는 오류/메모 전용 컬럼이 없어(스키마: status·chosen_reply·ai_drafts·
// sent_reply_id 등) 실패 사유는 서버 로그(Vercel Runtime Logs)에 남긴다.
// 받은함 행은 pending 으로 남아 사람이 수동 처리하거나 AI 초안을 쓰는 기존 흐름이 유지된다.
function logAutomationFailure(
  inboxId: string,
  rule: { id: string; keyword: string },
  igObjectId: string,
  detail: string
) {
  console.error(
    '[dm-automation] 자동 DM(비공개 답장) 발송 실패',
    JSON.stringify({ inboxId, ruleId: rule.id, keyword: rule.keyword, commentId: igObjectId, detail })
  );
}
