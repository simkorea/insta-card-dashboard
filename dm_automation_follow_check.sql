-- 인스타 자동 DM 2단계(팔로우 확인) — 2026-12-06
-- Supabase SQL Editor에서 1회 실행하세요. 여러 번 실행해도 안전합니다(IF NOT EXISTS).
-- 기존 규칙은 require_follow=false 로 남아 지금처럼 1단계(즉시 발송) 동작을 유지합니다.

-- 1) 규칙에 팔로우 체크 필드 추가
ALTER TABLE dm_automation_rules ADD COLUMN IF NOT EXISTS require_follow BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE dm_automation_rules ADD COLUMN IF NOT EXISTS follow_prompt_message TEXT;
ALTER TABLE dm_automation_rules ADD COLUMN IF NOT EXISTS follow_retry_message TEXT;

-- 2) 팔로우 확인 시도 로그 (누가·어떤 규칙으로·확인 결과·발송 결과)
CREATE TABLE IF NOT EXISTS dm_automation_follow_checks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id UUID REFERENCES dm_automation_rules(id) ON DELETE SET NULL,
  igsid TEXT NOT NULL,
  comment_id TEXT,
  -- prompted: 버튼 포함 1차 안내 / prompted_text: 버튼 실패로 텍스트 1차 안내
  -- retry: 미팔로우 재안내 / sent: 팔로우 확인 후 자료 발송
  -- sent_unverified: 팔로우 조회 불가(동의 미완료 등) → 자료 먼저 발송(fail-open)
  -- skipped: 규칙 꺼짐·삭제 등으로 보내지 않음 / error: 발송 실패
  status TEXT NOT NULL,
  follow_status BOOLEAN,
  detail TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS dm_automation_follow_checks_igsid_idx
  ON dm_automation_follow_checks (igsid, created_at DESC);

ALTER TABLE dm_automation_follow_checks ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'dm_automation_follow_checks'
      AND policyname = 'Allow all on dm_automation_follow_checks'
  ) THEN
    CREATE POLICY "Allow all on dm_automation_follow_checks" ON dm_automation_follow_checks
      FOR ALL USING (true) WITH CHECK (true);
  END IF;
END $$;

-- 3) PostgREST 스키마 캐시 갱신 (새 컬럼이 API에 바로 보이게)
NOTIFY pgrst, 'reload schema';
