import { createClient } from '@supabase/supabase-js';
import {
  getInstagramAccount,
  getFollowStatus,
  sendInstagramMessage,
  truncateToBytes,
  type InstagramAccount,
  type InstagramMessagePayload,
} from './instagramApi';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// ─────────────────────────────────────────────────────────────
// 인스타 자동 DM 2단계(팔로우 확인)
//
// Meta 스펙 요약 (2026-12 확인)
// · 비공개 답장(recipient.comment_id)은 댓글 1건당 1회, 댓글 후 7일 이내.
//   공식 문서의 예시는 텍스트지만 버튼 템플릿도 실제로 동작한다는 사례가 많아
//   버튼으로 먼저 시도하고, 거절당하면 같은 댓글에 텍스트로 폴백한다(1회 제한을 아끼기 위해).
// · 버튼 탭은 messaging_postbacks 웹훅으로 오고, 이 탭이 24시간 대화 창을 연다.
// · is_user_follow_business 는 상대가 메시지를 보내거나 버튼·아이스브레이커를 누른 뒤에만 답한다.
//   그 전에는 "User consent is required to access user profile" 오류 → 확인 불가(unknown).
// · 확인 불가일 때는 실사용자를 잃지 않도록 자료를 먼저 보낸다(fail-open) + 원인 로그.
// ─────────────────────────────────────────────────────────────

export const FOLLOW_CHECK_PREFIX = 'FOLLOW_CHECK:';

export const DEFAULT_FOLLOW_PROMPT =
  '자료를 받으시려면 먼저 계정을 팔로우해 주세요 🙏\n팔로우 후 아래 버튼을 누르면 바로 보내드릴게요.';
export const DEFAULT_FOLLOW_RETRY =
  '아직 팔로우가 확인되지 않았어요 🥲\n계정을 팔로우하신 뒤 아래 버튼을 다시 눌러주세요. 바로 보내드릴게요!';

// 버튼 템플릿이 거절당했을 때 텍스트 비공개 답장 뒤에 붙이는 안내.
// 상대가 이 문구대로 답장하면 messages 웹훅으로 오고, 그때 프로필 조회 동의도 함께 생긴다.
const TEXT_FALLBACK_HINT = "\n\n※ 버튼이 안 보이면, 팔로우 하신 뒤 이 대화에 '확인'이라고 답장해 주세요.";
const PROMPT_BUTTON_TITLE = '팔로우 확인 & 자료 받기';
const RETRY_BUTTON_TITLE = '팔로우 완료! 마저 확인';

const MAX_TEMPLATE_TEXT = 640; // 버튼 템플릿 본문 한도
const MAX_MESSAGE_BYTES = 1000; // 메시지 텍스트 한도(UTF-8 바이트)

export interface DmAutomationRule {
  id: string;
  keyword: string;
  dm_message: string;
  comment_reply: string | null;
  is_active: boolean;
  match_count: number | null;
  require_follow?: boolean | null;
  follow_prompt_message?: string | null;
  follow_retry_message?: string | null;
}

export type FollowCheckStatus =
  | 'prompted' // 버튼 포함 1차 안내 발송
  | 'prompted_text' // 버튼 실패 → 텍스트 1차 안내 발송
  | 'retry' // 미팔로우 재안내 발송
  | 'sent' // 팔로우 확인 후 자료 발송
  | 'sent_unverified' // 확인 불가 → 자료 먼저 발송(fail-open)
  | 'skipped' // 규칙 꺼짐·삭제 등으로 발송하지 않음
  | 'error'; // 발송 실패

export type FollowCheckAction = 'sent' | 'retry' | 'sent_unverified' | 'skipped' | 'error';

function buildFollowTemplate(text: string, ruleId: string, buttonTitle: string): InstagramMessagePayload {
  return {
    attachment: {
      type: 'template',
      payload: {
        template_type: 'button',
        text: truncateToBytes(text, MAX_TEMPLATE_TEXT),
        buttons: [
          {
            type: 'postback',
            title: buttonTitle.slice(0, 20),
            payload: `${FOLLOW_CHECK_PREFIX}${ruleId}`,
          },
        ],
      },
    },
  };
}

async function logFollowCheck(row: {
  ruleId: string;
  igsid?: string | null;
  commentId?: string | null;
  status: FollowCheckStatus;
  followStatus?: boolean | null;
  detail?: string | null;
}) {
  if (!row.igsid) return;
  const { error } = await supabase.from('dm_automation_follow_checks').insert({
    rule_id: row.ruleId,
    igsid: row.igsid,
    comment_id: row.commentId ?? null,
    status: row.status,
    follow_status: row.followStatus ?? null,
    detail: row.detail ? row.detail.slice(0, 500) : null,
  });
  // 로그 테이블이 아직 없으면(마이그레이션 전) 자동화 자체는 계속 돌아야 하므로 조용히 넘어간다.
  if (error && !/does not exist|schema cache/i.test(error.message)) {
    console.error('[dm-automation] 팔로우 체크 로그 저장 실패', JSON.stringify({ ruleId: row.ruleId, detail: error.message }));
  }
}

export interface FollowPromptResult {
  ok: boolean;
  messageId?: string;
  /** 버튼 템플릿이 거절돼 텍스트로 보냈는지 */
  usedTextFallback: boolean;
  /** 실제로 보낸 1차 안내 문구(받은함 기록용) */
  text: string;
  error?: string;
}

/** 1단계: 댓글에 비공개 답장으로 "팔로우 확인" 버튼을 보낸다. */
export async function sendFollowPrompt(params: {
  account: InstagramAccount;
  rule: DmAutomationRule;
  commentId: string;
  igsid: string;
}): Promise<FollowPromptResult> {
  const { account, rule, commentId, igsid } = params;
  const promptText = truncateToBytes(
    rule.follow_prompt_message?.trim() || DEFAULT_FOLLOW_PROMPT,
    MAX_TEMPLATE_TEXT
  );

  const buttonRes = await sendInstagramMessage(
    account,
    { comment_id: commentId },
    buildFollowTemplate(promptText, rule.id, PROMPT_BUTTON_TITLE)
  );
  if (buttonRes.ok) {
    await logFollowCheck({ ruleId: rule.id, igsid, commentId, status: 'prompted' });
    return { ok: true, messageId: buttonRes.messageId, usedTextFallback: false, text: promptText };
  }

  // 버튼 템플릿이 비공개 답장에서 거절될 수 있다 → 같은 댓글에 텍스트로 한 번 더 시도.
  const fallbackText = truncateToBytes(promptText + TEXT_FALLBACK_HINT, MAX_MESSAGE_BYTES);
  const textRes = await sendInstagramMessage(account, { comment_id: commentId }, { text: fallbackText });

  await logFollowCheck({
    ruleId: rule.id,
    igsid,
    commentId,
    status: textRes.ok ? 'prompted_text' : 'error',
    detail: textRes.ok
      ? `버튼 템플릿 실패 → 텍스트 폴백: ${buttonRes.error ?? ''}`
      : `버튼 실패(${buttonRes.error ?? ''}) / 텍스트도 실패(${textRes.error ?? ''})`,
  });

  if (textRes.ok) {
    return { ok: true, messageId: textRes.messageId, usedTextFallback: true, text: promptText };
  }
  return {
    ok: false,
    usedTextFallback: true,
    text: promptText,
    error: `버튼 실패(${buttonRes.error ?? 'unknown'}) → 텍스트 폴백도 실패(${textRes.error ?? 'unknown'})`,
  };
}

/** 2단계: 버튼 탭(또는 '확인' 답장)을 받아 팔로우 여부를 확인하고 자료를 보낸다. */
export async function handleFollowCheck(params: {
  igsid: string;
  ruleId: string;
  source: 'postback' | 'message';
  commentId?: string | null;
  inboxId?: string | null;
}): Promise<{ action: FollowCheckAction; detail?: string }> {
  const { igsid, ruleId, commentId, inboxId } = params;

  const { data: rule } = await supabase
    .from('dm_automation_rules')
    .select('*')
    .eq('id', ruleId)
    .maybeSingle<DmAutomationRule>();

  if (!rule) {
    console.error('[dm-automation] 팔로우 확인: 규칙을 찾을 수 없음', JSON.stringify({ ruleId, igsid }));
    return { action: 'skipped', detail: '규칙 없음' };
  }

  // 규칙이 꺼져 있으면 자동 발송을 멈춘다 — 준형님이 끈 문구가 나가지 않도록.
  if (!rule.is_active) {
    await logFollowCheck({ ruleId, igsid, commentId, status: 'skipped', detail: '규칙이 꺼져 있어 발송하지 않음' });
    return { action: 'skipped', detail: '규칙 꺼짐' };
  }

  const account = await getInstagramAccount();
  if (!account) {
    await logFollowCheck({ ruleId, igsid, commentId, status: 'error', detail: '인스타 계정 연동 정보 없음' });
    return { action: 'error', detail: '인스타 계정 연동 정보 없음' };
  }

  // 규칙이 2단계에서 1단계로 바뀐 경우 — 설정대로 자료를 바로 보낸다.
  if (rule.require_follow !== true) {
    return deliverMaterial({ account, rule, igsid, commentId, inboxId, followStatus: null, status: 'sent' });
  }

  const follow = await getFollowStatus(account, igsid);

  if (follow.state === 'follows') {
    if (await recentlyDelivered(ruleId, igsid)) {
      return { action: 'skipped', detail: '10분 내 이미 자료 발송(중복 웹훅)' };
    }
    return deliverMaterial({ account, rule, igsid, commentId, inboxId, followStatus: true, status: 'sent' });
  }

  if (follow.state === 'not_follows') {
    if (await recentlyHandled(ruleId, igsid, ['retry'], 1)) {
      return { action: 'skipped', detail: '1분 내 이미 재안내 발송(중복 웹훅)' };
    }
    return sendRetryPrompt({ account, rule, igsid, commentId });
  }

  // 확인 불가(동의 미완료·차단·API 오류) — 실사용자를 잃지 않도록 자료를 먼저 보낸다.
  if (await recentlyDelivered(ruleId, igsid)) {
    return { action: 'skipped', detail: '10분 내 이미 자료 발송(중복 웹훅)' };
  }
  return deliverMaterial({
    account,
    rule,
    igsid,
    commentId,
    inboxId,
    followStatus: null,
    status: 'sent_unverified',
    detail: follow.detail,
  });
}

// Meta가 웹훅을 재전송하거나 상대가 같은 버튼을 연달아 눌렀을 때 자료가 두 번 가지 않게 막는다.
// 로그 테이블이 아직 없으면(마이그레이션 전) 그냥 통과시킨다.
async function recentlyHandled(
  ruleId: string,
  igsid: string,
  statuses: FollowCheckStatus[],
  minutes: number
): Promise<boolean> {
  const since = new Date(Date.now() - minutes * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from('dm_automation_follow_checks')
    .select('id')
    .eq('rule_id', ruleId)
    .eq('igsid', igsid)
    .in('status', statuses)
    .gte('created_at', since)
    .limit(1)
    .maybeSingle();
  if (error) return false;
  return Boolean(data);
}

function recentlyDelivered(ruleId: string, igsid: string): Promise<boolean> {
  return recentlyHandled(ruleId, igsid, ['sent', 'sent_unverified'], 10);
}

async function deliverMaterial(params: {
  account: InstagramAccount;
  rule: DmAutomationRule;
  igsid: string;
  commentId?: string | null;
  inboxId?: string | null;
  followStatus: boolean | null;
  status: 'sent' | 'sent_unverified';
  detail?: string;
}): Promise<{ action: FollowCheckAction; detail?: string }> {
  const { account, rule, igsid, commentId, inboxId, followStatus, status, detail } = params;

  const text = truncateToBytes(rule.dm_message, MAX_MESSAGE_BYTES);
  const res = await sendInstagramMessage(account, { id: igsid }, { text });

  if (!res.ok) {
    await logFollowCheck({ ruleId: rule.id, igsid, commentId, status: 'error', followStatus, detail: `자료 발송 실패: ${res.error ?? ''}` });
    console.error(
      '[dm-automation] 팔로우 확인 후 자료 발송 실패',
      JSON.stringify({ ruleId: rule.id, igsid, detail: res.error })
    );
    return { action: 'error', detail: res.error };
  }

  await logFollowCheck({ ruleId: rule.id, igsid, commentId, status, followStatus, detail });

  await supabase
    .from('dm_automation_rules')
    .update({ match_count: (rule.match_count ?? 0) + 1 })
    .eq('id', rule.id);

  const label =
    status === 'sent_unverified'
      ? '[자동 DM 2단계 · 팔로우 확인 불가 → 자료 선발송]'
      : '[자동 DM 2단계 · 팔로우 확인 완료]';

  const inboxUpdate = {
    status: 'sent',
    chosen_reply: `${label} ${rule.dm_message}`,
    sent_reply_id: res.messageId,
    updated_at: new Date().toISOString(),
  };
  if (commentId) {
    await supabase.from('instagram_inbox').update(inboxUpdate).eq('ig_object_id', commentId);
  } else if (inboxId) {
    await supabase.from('instagram_inbox').update(inboxUpdate).eq('id', inboxId);
  }

  return { action: status };
}

async function sendRetryPrompt(params: {
  account: InstagramAccount;
  rule: DmAutomationRule;
  igsid: string;
  commentId?: string | null;
}): Promise<{ action: FollowCheckAction; detail?: string }> {
  const { account, rule, igsid, commentId } = params;
  const retryText = truncateToBytes(
    rule.follow_retry_message?.trim() || DEFAULT_FOLLOW_RETRY,
    MAX_TEMPLATE_TEXT
  );

  const buttonRes = await sendInstagramMessage(
    account,
    { id: igsid },
    buildFollowTemplate(retryText, rule.id, RETRY_BUTTON_TITLE)
  );
  if (buttonRes.ok) {
    await logFollowCheck({ ruleId: rule.id, igsid, commentId, status: 'retry', followStatus: false });
    return { action: 'retry' };
  }

  const textRes = await sendInstagramMessage(account, { id: igsid }, {
    text: truncateToBytes(retryText + TEXT_FALLBACK_HINT, MAX_MESSAGE_BYTES),
  });
  await logFollowCheck({
    ruleId: rule.id,
    igsid,
    commentId,
    status: textRes.ok ? 'retry' : 'error',
    followStatus: false,
    detail: textRes.ok
      ? `재안내 버튼 실패 → 텍스트 폴백: ${buttonRes.error ?? ''}`
      : `재안내 버튼(${buttonRes.error ?? ''})·텍스트(${textRes.error ?? ''}) 모두 실패`,
  });

  if (textRes.ok) return { action: 'retry' };
  return { action: 'error', detail: textRes.error };
}

// '확인' 답장처럼 버튼 없이 돌아온 응답에서 어떤 규칙을 확인할지 찾는다.
async function findPendingFollowCheck(
  igsid: string
): Promise<{ rule_id: string; comment_id: string | null } | null> {
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from('dm_automation_follow_checks')
    .select('rule_id, comment_id, created_at')
    .eq('igsid', igsid)
    .in('status', ['prompted', 'prompted_text', 'retry'])
    .gte('created_at', weekAgo)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data?.rule_id) return null;
  return { rule_id: data.rule_id, comment_id: data.comment_id ?? null };
}

const CONFIRM_PATTERN =
  /^(확인|확인요|확인했습니다|확인했어요|팔로우\s*완료|팔로우\s*했|팔로우했습니다|넵|네|ㅇㅋ|ok|okay|done)/i;

function isFollowConfirmation(text: string): boolean {
  const normalized = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!normalized || normalized.length > 30) return false;
  return CONFIRM_PATTERN.test(normalized);
}

/**
 * 상대가 DM으로 보낸 메시지가 팔로우 확인 요청인지 판단하고, 맞으면 2단계를 실행한다.
 * 처리했으면 true — 웹훅은 AI 초안 생성을 건너뛴다.
 */
export async function handleFollowConfirmationMessage(params: {
  igsid: string | null;
  text: string;
  quickReplyPayload?: string | null;
  inboxId?: string | null;
}): Promise<boolean> {
  const { igsid, text, quickReplyPayload, inboxId } = params;
  if (!igsid) return false;

  if (quickReplyPayload?.startsWith(FOLLOW_CHECK_PREFIX)) {
    const ruleId = quickReplyPayload.slice(FOLLOW_CHECK_PREFIX.length);
    if (ruleId) {
      await handleFollowCheck({ igsid, ruleId, source: 'message', inboxId });
      return true;
    }
  }

  if (!isFollowConfirmation(text)) return false;

  const pending = await findPendingFollowCheck(igsid);
  if (!pending) return false;

  await handleFollowCheck({
    igsid,
    ruleId: pending.rule_id,
    source: 'message',
    commentId: pending.comment_id,
    inboxId,
  });
  return true;
}
