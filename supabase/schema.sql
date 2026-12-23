-- =====================================================================
-- PrintQR — Hardened Supabase PostgreSQL Schema (ZERO public USING(true))
-- Safe & idempotent: paste into Supabase SQL Editor and click Run
-- Access model: React Frontend -> Authenticated Node.js Backend -> Supabase
-- =====================================================================

create table if not exists public.shops (
  id text primary key,
  shop_id text not null unique,
  auth_uid uuid unique,
  shop_name text not null check (char_length(trim(shop_name)) >= 2),
  owner_name text not null check (char_length(trim(owner_name)) >= 2),
  phone text not null unique check (phone ~ '^[6-9][0-9]{9}$'),
  salt text not null,
  password_hash text not null,
  address text not null default '',
  is_open boolean not null default true,
  default_visibility_minutes integer not null default 60
    check (default_visibility_minutes = 60),
  rates jsonb not null default '{
    "bwSingle": 2,
    "bwDuplex": 3,
    "colorSingle": 10,
    "colorDuplex": 18,
    "stapleFee": 5,
    "spiralFee": 30
  }'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.shop_sessions (
  token_hash text primary key,
  shop_pk text not null references public.shops (id) on delete cascade,
  shop_id text not null references public.shops (shop_id) on update cascade on delete cascade,
  device_label text not null default '',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days'),
  revoked_at timestamptz
);

create table if not exists public.print_orders (
  id text primary key,
  token text not null,
  shop_id text not null references public.shops (shop_id) on update cascade on delete cascade,
  shop_name text not null,
  customer_name text not null check (char_length(trim(customer_name)) >= 1),
  customer_phone text not null default ''
    check (customer_phone = '' or customer_phone ~ '^[0-9]{10}$'),
  overall_note text not null default '',
  items jsonb not null default '[]'::jsonb,
  total_amount numeric(10, 2) not null default 0 check (total_amount >= 0),
  total_sheets integer not null default 0 check (total_sheets >= 0),
  total_pages integer not null default 0 check (total_pages >= 0),
  status text not null default 'WAITING'
    check (status in ('WAITING', 'ACCEPTED', 'PRINTING', 'READY', 'COMPLETED', 'REJECTED', 'CANCELLED')),
  status_reason text not null default '',
  is_paid boolean not null default false,
  visibility_minutes integer not null default 60 check (visibility_minutes = 60),
  expires_at bigint not null,
  file_expired boolean not null default false,
  status_history jsonb not null default '[]'::jsonb,
  created_at bigint not null,
  updated_at bigint not null
);

create table if not exists public.order_documents (
  id text primary key,
  order_id text not null references public.print_orders (id) on delete cascade,
  shop_id text not null references public.shops (shop_id) on update cascade on delete cascade,
  file_id text not null,
  storage_path text not null default '',
  file_name text not null,
  mime_type text not null default 'application/octet-stream',
  file_size bigint not null default 0 check (file_size >= 0),
  total_pages integer not null default 1 check (total_pages >= 1),
  selected_pages integer not null default 1 check (selected_pages >= 1),
  sheets_per_copy integer not null default 1 check (sheets_per_copy >= 1),
  total_sheets integer not null default 1 check (total_sheets >= 1),
  color_mode text not null default 'bw' check (color_mode in ('bw', 'color')),
  sides text not null default 'single' check (sides in ('single', 'duplex')),
  paper_size text not null default 'A4' check (paper_size in ('A4', 'Legal', 'A3', 'Photo')),
  copies integer not null default 1 check (copies >= 1 and copies <= 500),
  page_range_mode text not null default 'all' check (page_range_mode in ('all', 'custom')),
  page_range text not null default '',
  binding text not null default 'none' check (binding in ('none', 'staple', 'spiral')),
  orientation text not null default 'portrait' check (orientation in ('portrait', 'landscape')),
  note text not null default '',
  price numeric(10, 2) not null default 0 check (price >= 0),
  doc_status text not null default 'AVAILABLE'
    check (doc_status in ('UPLOADED', 'AVAILABLE', 'EXPIRED', 'DELETED')),
  uploaded_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  expires_at bigint not null,
  deleted_at bigint
);

create table if not exists public.order_status_history (
  id bigserial primary key,
  order_id text not null references public.print_orders (id) on delete cascade,
  shop_id text not null references public.shops (shop_id) on update cascade on delete cascade,
  status text not null
    check (status in ('WAITING', 'ACCEPTED', 'PRINTING', 'READY', 'COMPLETED', 'REJECTED', 'CANCELLED')),
  reason text not null default '',
  changed_by text not null default 'system',
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

create table if not exists public.document_cleanup_queue (
  id bigserial primary key,
  document_id text not null references public.order_documents (id) on delete cascade,
  order_id text not null references public.print_orders (id) on delete cascade,
  storage_path text not null,
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5,
  next_attempt_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  last_error text,
  completed_at bigint,
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

-- Indexes
create index if not exists idx_shops_phone on public.shops (phone);
create index if not exists idx_shops_shop_id on public.shops (shop_id);
create index if not exists idx_shop_sessions_shop_pk on public.shop_sessions (shop_pk);
create index if not exists idx_shop_sessions_shop_id on public.shop_sessions (shop_id);
create index if not exists idx_shop_sessions_active on public.shop_sessions (expires_at) where revoked_at is null;
create index if not exists idx_print_orders_shop_created on public.print_orders (shop_id, created_at desc);
create index if not exists idx_print_orders_shop_status on public.print_orders (shop_id, status);
create index if not exists idx_print_orders_token on public.print_orders (token);
create index if not exists idx_print_orders_paid on public.print_orders (shop_id, is_paid);
create index if not exists idx_print_orders_expiry_worker on public.print_orders (file_expired, expires_at);
create index if not exists idx_order_documents_order_id on public.order_documents (order_id);
create index if not exists idx_order_documents_shop_status on public.order_documents (shop_id, doc_status);
create index if not exists idx_order_documents_expiry_worker on public.order_documents (doc_status, expires_at) where doc_status in ('UPLOADED', 'AVAILABLE');
create index if not exists idx_order_status_history_order_id on public.order_status_history (order_id, created_at asc);
create index if not exists idx_cleanup_queue_pending on public.document_cleanup_queue (next_attempt_at) where completed_at is null;

-- Hardened Triggers (fixed search_path + server-enforced 1-hour expiry)
create or replace function public.set_shops_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_shops_updated_at on public.shops;
create trigger trg_shops_updated_at
  before update on public.shops
  for each row
  execute function public.set_shops_updated_at();

create or replace function public.enforce_one_hour_order_expiry()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  server_now_ms bigint := (extract(epoch from now()) * 1000)::bigint;
begin
  if tg_op = 'INSERT' then
    new.created_at := server_now_ms;
    new.updated_at := server_now_ms;
    new.visibility_minutes := 60;
    new.expires_at := server_now_ms + (60 * 60 * 1000);
    new.is_paid := coalesce(new.is_paid, false);
  elsif tg_op = 'UPDATE' then
    new.updated_at := server_now_ms;
    new.expires_at := old.expires_at;
    new.visibility_minutes := 60;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_enforce_order_expiry on public.print_orders;
create trigger trg_enforce_order_expiry
  before insert or update on public.print_orders
  for each row
  execute function public.enforce_one_hour_order_expiry();

create or replace function public.is_document_accessible(p_doc_id text)
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select exists (
    select 1
    from public.order_documents d
    where d.id = p_doc_id
      and d.doc_status in ('UPLOADED', 'AVAILABLE')
      and (extract(epoch from now()) * 1000)::bigint < d.expires_at
  );
$$;

-- Private Storage Bucket
insert into storage.buckets (id, name, public, file_size_limit)
values ('printqr-files', 'printqr-files', false, null)
on conflict (id) do update
  set public = false;

-- Strict Privileges: REVOKE ALL from public, anon, authenticated
revoke all on table public.shops from public, anon, authenticated;
revoke all on table public.shop_sessions from public, anon, authenticated;
revoke all on table public.print_orders from public, anon, authenticated;
revoke all on table public.order_documents from public, anon, authenticated;
revoke all on table public.order_status_history from public, anon, authenticated;
revoke all on table public.document_cleanup_queue from public, anon, authenticated;
revoke all on sequence public.order_status_history_id_seq from public, anon, authenticated;
revoke all on sequence public.document_cleanup_queue_id_seq from public, anon, authenticated;
revoke execute on function public.is_document_accessible(text) from public, anon, authenticated;

grant all on table public.shops to service_role;
grant all on table public.shop_sessions to service_role;
grant all on table public.print_orders to service_role;
grant all on table public.order_documents to service_role;
grant all on table public.order_status_history to service_role;
grant all on table public.document_cleanup_queue to service_role;
grant usage, select on sequence public.order_status_history_id_seq to service_role;
grant usage, select on sequence public.document_cleanup_queue_id_seq to service_role;
grant execute on function public.is_document_accessible(text) to service_role;

-- Strict Row Level Security (ZERO USING(true) / WITH CHECK(true))
alter table public.shops enable row level security;
alter table public.shop_sessions enable row level security;
alter table public.print_orders enable row level security;
alter table public.order_documents enable row level security;
alter table public.order_status_history enable row level security;
alter table public.document_cleanup_queue enable row level security;

drop policy if exists "printqr_shops_all" on public.shops;
drop policy if exists "printqr_sessions_all" on public.shop_sessions;
drop policy if exists "printqr_orders_all" on public.print_orders;
drop policy if exists "printqr_documents_all" on public.order_documents;
drop policy if exists "printqr_history_all" on public.order_status_history;
drop policy if exists "printqr_cleanup_queue_all" on public.document_cleanup_queue;
drop policy if exists "printqr_storage_insert" on storage.objects;
drop policy if exists "printqr_storage_select" on storage.objects;
drop policy if exists "printqr_storage_delete" on storage.objects;
drop policy if exists "shops_service_role_only" on public.shops;
drop policy if exists "shop_sessions_service_role_only" on public.shop_sessions;
drop policy if exists "print_orders_service_role_only" on public.print_orders;
drop policy if exists "order_documents_service_role_only" on public.order_documents;
drop policy if exists "order_status_history_service_role_only" on public.order_status_history;
drop policy if exists "cleanup_queue_service_role_only" on public.document_cleanup_queue;
drop policy if exists "shops_owner_select_own" on public.shops;
drop policy if exists "print_orders_owner_own_shop" on public.print_orders;
drop policy if exists "order_documents_owner_own_shop" on public.order_documents;
drop policy if exists "shops_deny_anon" on public.shops;
drop policy if exists "shop_sessions_deny_anon" on public.shop_sessions;
drop policy if exists "print_orders_deny_anon" on public.print_orders;
drop policy if exists "order_documents_deny_anon" on public.order_documents;
drop policy if exists "order_status_history_deny_anon" on public.order_status_history;
drop policy if exists "cleanup_queue_deny_anon" on public.document_cleanup_queue;
drop policy if exists "printqr_files_service_role_only" on storage.objects;
drop policy if exists "printqr_files_deny_public" on storage.objects;

create policy "shops_service_role_only" on public.shops
  for all to service_role
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

create policy "shop_sessions_service_role_only" on public.shop_sessions
  for all to service_role
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

create policy "print_orders_service_role_only" on public.print_orders
  for all to service_role
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

create policy "order_documents_service_role_only" on public.order_documents
  for all to service_role
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

create policy "order_status_history_service_role_only" on public.order_status_history
  for all to service_role
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

create policy "cleanup_queue_service_role_only" on public.document_cleanup_queue
  for all to service_role
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

create policy "shops_owner_select_own" on public.shops
  for select to authenticated
  using (auth_uid is not null and auth_uid = auth.uid());

create policy "print_orders_owner_own_shop" on public.print_orders
  for select to authenticated
  using (
    exists (
      select 1 from public.shops s
      where s.shop_id = print_orders.shop_id
        and s.auth_uid = auth.uid()
    )
  );

create policy "order_documents_owner_own_shop" on public.order_documents
  for select to authenticated
  using (
    doc_status in ('UPLOADED', 'AVAILABLE')
    and (extract(epoch from now()) * 1000)::bigint < expires_at
    and exists (
      select 1 from public.shops s
      where s.shop_id = order_documents.shop_id
        and s.auth_uid = auth.uid()
    )
  );

create policy "shops_deny_anon" on public.shops
  for all to anon using (false) with check (false);
create policy "shop_sessions_deny_anon" on public.shop_sessions
  for all to anon using (false) with check (false);
create policy "print_orders_deny_anon" on public.print_orders
  for all to anon using (false) with check (false);
create policy "order_documents_deny_anon" on public.order_documents
  for all to anon using (false) with check (false);
create policy "order_status_history_deny_anon" on public.order_status_history
  for all to anon using (false) with check (false);
create policy "cleanup_queue_deny_anon" on public.document_cleanup_queue
  for all to anon using (false) with check (false);

create policy "printqr_files_service_role_only" on storage.objects
  for all to service_role
  using (bucket_id = 'printqr-files' and auth.role() = 'service_role')
  with check (bucket_id = 'printqr-files' and auth.role() = 'service_role');

create policy "printqr_files_deny_public" on storage.objects
  for all to anon, authenticated
  using (bucket_id = 'printqr-files' and false)
  with check (bucket_id = 'printqr-files' and false);

-- Reload PostgREST schema cache immediately
notify pgrst, 'reload schema';
