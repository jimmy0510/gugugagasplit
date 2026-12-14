-- 帳目簽名：只能新增的修改紀錄
--
-- 每次在手機上新增、修改、刪除一筆帳，App 會另外寫一筆「修訂」：
-- 內容是那筆帳當下的完整樣子，加上用這支手機的私鑰做的 Ed25519 簽名。
-- 私鑰只在手機上，伺服器拿不到，所以伺服器（或拿到資料庫權限的人）
-- 改了帳卻偽造不出對得上的簽名，其他成員的 App 會看出來。
--
-- 這張表只負責「存」和「擋明顯的垃圾」，不負責判斷可不可信：
--   * 雜湊、欄位一致、作者是不是本人：觸發器在這裡就擋掉，免得別人塞一堆假資料進來；
--   * 簽名對不對、金鑰是誰的：資料庫沒辦法替使用者做主，一律由每支手機自己驗。
-- 換句話說，就算這裡的檢查被繞過，手機端的驗證仍然成立。
--
-- 只新增欄位與表，不動任何既有資料。網頁版還是可以照常寫帳（修訂不簽名、標「網頁版」）。

create table if not exists public.ledger_revisions (
  id          text        primary key check (id ~ '^[0-9a-f]{64}$'),
  group_id    uuid        not null references public.groups (id) on delete cascade,
  entity_type text        not null check (entity_type in ('group', 'member', 'expense', 'transfer', 'baseline')),
  entity_id   text        not null,
  device_key  text        check (device_key is null or device_key ~ '^[0-9a-f]{64}$'),
  payload     text        not null,
  sig         text        check (sig is null or sig ~ '^[0-9a-f]{128}$'),
  source      text        not null check (source in ('app', 'web')),
  created_by  uuid        default auth.uid(),
  received_at timestamptz not null default now(),
  -- 網頁版沒有金鑰：要嘛三樣都沒有（web），要嘛都有（app）
  constraint ledger_revisions_signed_shape check (
    (source = 'web' and device_key is null and sig is null)
    or (source = 'app' and device_key is not null and sig is not null)
  )
);

create index if not exists ledger_revisions_group_received_idx
  on public.ledger_revisions (group_id, received_at);
create index if not exists ledger_revisions_received_idx
  on public.ledger_revisions (received_at);
create index if not exists ledger_revisions_entity_idx
  on public.ledger_revisions (group_id, entity_type, entity_id);

-- ---------------------------------------------------------------------------
-- 寫入前檢查
--
-- received_at 由伺服器蓋：手機用它當拉取的游標，不能讓用戶端自己填。
-- id 必須等於 payload 的 SHA-256，而且表上的欄位要跟 payload 裡寫的一樣，
-- 否則同一筆修訂在表上看起來是 A、驗簽時卻是 B。
-- 作者必須是送出這筆的登入者本人在這個群組的成員身分，避免冒名寫入。
-- ---------------------------------------------------------------------------
create or replace function public.ledger_revisions_check()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  p jsonb;
begin
  new.received_at := now();
  new.created_by := auth.uid();

  if new.id <> encode(extensions.digest(convert_to(new.payload, 'UTF8'), 'sha256'), 'hex') then
    raise exception 'ledger revision id does not match payload hash';
  end if;

  begin
    p := new.payload::jsonb;
  exception when others then
    raise exception 'ledger revision payload is not JSON';
  end;

  if p->>'v' is distinct from '1'
     or p->>'group_id' is distinct from new.group_id::text
     or p->>'entity_type' is distinct from new.entity_type
     or p->>'entity_id' is distinct from new.entity_id
     or p->>'device_key' is distinct from new.device_key
     or p->>'source' is distinct from new.source then
    raise exception 'ledger revision columns do not match payload';
  end if;

  if not exists (
    select 1 from public.group_members m
    where m.id::text = p->>'author_member_id'
      and m.group_id = new.group_id
      and m.user_id = auth.uid()
  ) then
    -- 用 42501（權限不足）：手機把它當「成員還沒同步上來，等等再傳」
    raise exception 'ledger revision author is not the signed-in member'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists ledger_revisions_check on public.ledger_revisions;
create trigger ledger_revisions_check
  before insert on public.ledger_revisions
  for each row execute function public.ledger_revisions_check();

-- ---------------------------------------------------------------------------
-- 權限：群組成員可以讀、可以新增；誰都不能改或刪（只能新增是這張表的重點）。
-- 群組被刪除時靠外鍵 on delete cascade 一起清掉。
-- ---------------------------------------------------------------------------
alter table public.ledger_revisions enable row level security;

create policy ledger_revisions_select on public.ledger_revisions
  for select to authenticated
  using (public.is_group_member(group_id));

create policy ledger_revisions_insert on public.ledger_revisions
  for insert to authenticated
  with check (public.is_group_member(group_id));

revoke update, delete, truncate on public.ledger_revisions from anon, authenticated;

alter publication supabase_realtime add table public.ledger_revisions;
