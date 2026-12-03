-- 안 쓰는 그림 찾기가 "canceling statement due to statement timeout" 으로 실패하던 것을 고친다.
-- 원인(추정): 본문 수십 MB 에서 주소를 뽑는 card_image_refs 를 NOT IN 하위 질의로 써서 느렸다.
-- 한 번만 뽑아 두고(materialized) 비교하며, 이 함수만 시간 제한을 늘린다.
-- Supabase SQL 편집기에서 한 번 실행한다. (storage_cleanup.sql 이 먼저 적용돼 있어야 한다)
create or replace function public.orphan_card_images(min_age_hours int default 24)
returns table(name text, size_bytes bigint, created_at timestamptz)
language sql stable
set statement_timeout = '60s'
as $$
  with refs as materialized (select r.name from public.card_image_refs(true) r)
  select o.name, (o.metadata->>'size')::bigint, o.created_at
  from storage.objects o
  where o.bucket_id = 'card-images'
    -- mcp-uploads/(사람이 올린 원본 사진)·uploads/·videos/ 는 다시 쓸 수 있어서 건드리지 않는다
    and (o.name like 'auto/%' or o.name like 'mcp-bg/%' or o.name like 'notebook/%')
    and o.created_at < now() - make_interval(hours => min_age_hours)
    and not exists (select 1 from refs where refs.name = o.name)
$$;

revoke execute on function public.orphan_card_images(int) from public, anon, authenticated;
grant execute on function public.orphan_card_images(int) to service_role;
