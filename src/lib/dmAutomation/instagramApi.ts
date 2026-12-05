import { createClient } from '@supabase/supabase-js';

// Instagram API with Instagram Login (graph.instagram.com) 호출을 한 곳에 모은다.
// 토큰은 sns_accounts 에서만 읽고 응답·로그에 절대 싣지 않는다.

const GRAPH = 'https://graph.instagram.com/v21.0';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export interface InstagramAccount {
  accessToken: string;
  igUserId: string;
}

export async function getInstagramAccount(): Promise<InstagramAccount | null> {
  const { data } = await supabase
    .from('sns_accounts')
    .select('access_token, platform_user_id')
    .eq('platform', 'instagram')
    .limit(1)
    .maybeSingle();
  if (!data?.access_token || !data.platform_user_id) return null;
  return { accessToken: data.access_token, igUserId: data.platform_user_id };
}

export interface SendResult {
  ok: boolean;
  messageId?: string;
  /** 비공개 답장(comment_id)으로 보낸 경우 Meta가 돌려주는 상대 IGSID */
  recipientId?: string;
  error?: string;
  errorCode?: number;
}

export type MessageRecipient = { id: string } | { comment_id: string };

interface GraphErrorBody {
  error?: { message?: string; code?: number; error_subcode?: number };
  message_id?: string;
  recipient_id?: string;
  is_user_follow_business?: unknown;
  username?: unknown;
}

export type InstagramMessagePayload = { text: string } | {
  attachment: {
    type: 'template';
    payload: {
      template_type: 'button';
      text: string;
      buttons: { type: 'postback'; title: string; payload: string }[];
    };
  };
};

/** POST /<IG_ID>/messages — 텍스트·템플릿 공통 전송 */
export async function sendInstagramMessage(
  account: InstagramAccount,
  recipient: MessageRecipient,
  message: InstagramMessagePayload
): Promise<SendResult> {
  let res: Response;
  let data: GraphErrorBody;
  try {
    res = await fetch(`${GRAPH}/${account.igUserId}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${account.accessToken}`,
      },
      body: JSON.stringify({ recipient, message }),
      cache: 'no-store',
    });
    data = await res.json().catch(() => ({}));
  } catch (e) {
    return { ok: false, error: `네트워크 오류: ${describeError(e)}` };
  }

  if (!res.ok || data?.error) {
    return { ok: false, error: formatGraphError(res.status, data), errorCode: data?.error?.code };
  }
  return { ok: true, messageId: data?.message_id, recipientId: data?.recipient_id };
}

// 메시지 텍스트 한도(1,000바이트)에 맞춰 자른다. 한글은 글자당 3바이트라 글자수로는 넘치기 쉽다.
export function truncateToBytes(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  let out = '';
  let bytes = 0;
  for (const ch of text) {
    const b = Buffer.byteLength(ch, 'utf8');
    if (bytes + b > maxBytes - 3) break; // 말줄임표 자리 확보
    out += ch;
    bytes += b;
  }
  return `${out}…`;
}

// 팔로우 여부 조회 결과 3가지.
// - follows / not_follows: Meta가 명확히 답한 경우
// - unknown: 동의 미완료("User consent is required"), 차단, 토큰·네트워크 오류 등 확인 불가
//   (User Profile API는 상대가 우리 계정에 메시지를 보내거나 버튼·아이스브레이커를 누른 뒤에만 답한다)
export type FollowState = 'follows' | 'not_follows' | 'unknown';

export interface FollowStatusResult {
  state: FollowState;
  username?: string;
  detail?: string;
}

/** GET /<IGSID>?fields=is_user_follow_business,username */
export async function getFollowStatus(
  account: InstagramAccount,
  igsid: string
): Promise<FollowStatusResult> {
  try {
    const res = await fetch(
      `${GRAPH}/${encodeURIComponent(igsid)}?fields=is_user_follow_business,username`,
      {
        headers: { Authorization: `Bearer ${account.accessToken}` },
        cache: 'no-store',
      }
    );
    const data = (await res.json().catch(() => ({}))) as GraphErrorBody;

    if (!res.ok || data?.error) {
      return { state: 'unknown', detail: formatGraphError(res.status, data) };
    }
    if (typeof data?.is_user_follow_business === 'boolean') {
      return {
        state: data.is_user_follow_business ? 'follows' : 'not_follows',
        username: typeof data.username === 'string' ? data.username : undefined,
      };
    }
    return { state: 'unknown', detail: 'is_user_follow_business 값이 응답에 없음' };
  } catch (e) {
    return { state: 'unknown', detail: `네트워크 오류: ${describeError(e)}` };
  }
}

function describeError(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function formatGraphError(status: number, data: GraphErrorBody): string {
  const err = data?.error;
  if (!err) return `HTTP ${status}`;
  const parts = [`HTTP ${status}`, String(err.message ?? '')];
  if (err.code) parts.push(`code ${err.code}`);
  if (err.error_subcode) parts.push(`subcode ${err.error_subcode}`);
  return parts.filter(Boolean).join(' · ');
}
