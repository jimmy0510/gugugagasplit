-- 群組背景：自訂顏色或上傳一張圖
--
-- 兩個欄位二選一（用戶端一次只會設其中一個，另一個清成 null）：
--   background_color  '#RRGGBB'。只收這個格式，免得有人塞進 CSS 字串之類的東西。
--   background_path   Storage 路徑 {group_id}/{隨機 id}.jpg。存路徑不存網址——
--                     bucket 是私有的，網址每次都要重新簽章，存下來只會過期。
--
-- 每次上傳都用新的檔名，而不是覆蓋同一個檔案：這樣 background_path 一定會變，
-- groups.updated_at 跟著前進，增量同步與 realtime 才會把新背景帶給其他成員。
-- 舊檔案由用戶端在換成新背景後順手刪掉。
--
-- 權限沿用 groups 既有的規則：群組成員都能改群組（groups_update），
-- 所以這裡不用另外開 policy。

alter table public.groups
  add column if not exists background_color text
    check (background_color is null or background_color ~ '^#[0-9A-Fa-f]{6}$'),
  add column if not exists background_path text
    check (
      background_path is null
      or (string_to_array(background_path, '/'))[1] = id::text
    );

-- ---------------------------------------------------------------------------
-- 背景圖檔案
--
-- 路徑規約：group-backgrounds/{group_id}/{隨機 id}.jpg
-- 權限跟收據一樣：「我是不是這個群組的成員？」路徑第一段就是 group_id。
-- 上限 3MB：用戶端會先壓到寬 1600px / JPEG q0.75（約 200–400KB），這只是最後防線。
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('group-backgrounds', 'group-backgrounds', false, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "group_backgrounds_read" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'group-backgrounds'
    and public.is_group_member(((string_to_array(name, '/'))[1])::uuid)
  );

create policy "group_backgrounds_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'group-backgrounds'
    and public.is_group_member(((string_to_array(name, '/'))[1])::uuid)
  );

create policy "group_backgrounds_update" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'group-backgrounds'
    and public.is_group_member(((string_to_array(name, '/'))[1])::uuid)
  )
  with check (
    bucket_id = 'group-backgrounds'
    and public.is_group_member(((string_to_array(name, '/'))[1])::uuid)
  );

-- 換背景後刪掉舊圖，不然免費方案的 1GB 會被孤兒檔案慢慢吃掉。
-- 背景圖不是帳目，刪了也不影響任何人的結餘，所以開放成員刪除。
create policy "group_backgrounds_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'group-backgrounds'
    and public.is_group_member(((string_to_array(name, '/'))[1])::uuid)
  );
