import { createClient } from '@supabase/supabase-js';
import { getInstagramAccount, sendInstagramMessage, truncateToBytes } from './instagramApi';
import { sendFollowPrompt, type DmAutomationRule } from './followCheck';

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
//   { recipient: { comment_id }, message: { text | attachment } }
// recipient.id(일반 DM)는 상대가 24시간 안에 우리 계정에 DM한 경우에만 허용되므로,
// 댓글만 남긴 사람에게는 실패한다. comment_id 방식은 댓글 작성 후 7일 내 1회 허용된다.
//
// 규칙이 2단계(require_follow)면 여기서는 자료를 보내지 않고, "팔로우 확인" 버튼이 달린
// 1차 안내만 보낸다. 버튼 탭은 messaging_postbacks 웹훅 → followCheck.handleFollowCheck 로 이어진다.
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
  const rule = rules.find(r => lowerText.includes(String(r.keyword).toLowerCase())) as
    | DmAutomationRule
    | undefined;
  if (!rule) return { matched: false };

  const account = await getInstagramAccount();
  if (!account) return { matched: false };

  if (rule.require_follow === true) {
    const prompt = await sendFollowPrompt({
      account,
      rule,
      commentId: igObjectId,
      igsid: fromIgId,
    });

    if (!prompt.ok) {
      logAutomationFailure(inboxId, rule, igObjectId, prompt.error ?? '알 수 없는 오류');
      return { matched: false, ruleId: rule.id, error: prompt.error };
    }

    if (rule.comment_reply?.trim()) {
      await postPublicReply(account.accessToken, igObjectId, rule.comment_reply.trim());
    }

    await supabase
      .from('instagram_inbox')
      .update({
        status: 'sent',
        chosen_reply: `[자동 DM 1단계 · 팔로우 확인${
          prompt.usedTextFallback ? ' · 텍스트 폴백' : ''
        }] ${prompt.text}`,
        sent_reply_id: prompt.messageId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', inboxId);

    return { matched: true, ruleId: rule.id };
  }

  // 1단계: 팔로우 확인 없이 자료를 바로 보낸다.
  const dmRes = await sendInstagramMessage(account, { comment_id: igObjectId }, {
    text: truncateToBytes(rule.dm_message, 1000),
  });

  if (!dmRes.ok) {
    // 댓글 7일 경과·이미 1회 발송·권한 부족 등 — 사유를 삼키지 않고 남긴다.
    logAutomationFailure(inboxId, rule, igObjectId, dmRes.error ?? '알 수 없는 오류');
    return { matched: false, ruleId: rule.id, error: dmRes.error };
  }

  if (rule.comment_reply?.trim()) {
    await postPublicReply(account.accessToken, igObjectId, rule.comment_reply.trim());
  }

  await supabase
    .from('instagram_inbox')
    .update({
      status: 'sent',
      chosen_reply: `[자동 DM 발송 · 규칙 "${rule.keyword}"] ${rule.dm_message}`,
      sent_reply_id: dmRes.messageId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', inboxId);

  await supabase
    .from('dm_automation_rules')
    .update({ match_count: (rule.match_count ?? 0) + 1 })
    .eq('id', rule.id);

  return { matched: true, ruleId: rule.id };
}

async function postPublicReply(accessToken: string, commentId: string, message: string) {
  await fetch(`https://graph.instagram.com/v21.0/${commentId}/replies`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ message, access_token: accessToken }),
  }).catch(() => {});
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
