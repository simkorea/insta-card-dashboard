import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/**
 * dm_automation_follow_check.sql 마이그레이션이 적용됐는지 확인한다.
 * 아직이면 팔로우 체크 필드를 저장하지 않고 경고를 돌려줘, 기존 1단계 기능이 깨지지 않게 한다.
 */
export async function hasFollowColumns(): Promise<boolean> {
  const { error } = await supabase.from('dm_automation_rules').select('require_follow').limit(1);
  return !error;
}

export const MIGRATION_HINT =
  'DB에 팔로우 체크 컬럼이 아직 없어요. Supabase SQL Editor에서 dm_automation_follow_check.sql 을 실행한 뒤 다시 저장해 주세요. (그 전까지는 1단계 즉시 발송으로만 저장됩니다)';
