-- =====================================================================
-- PrintQR Supabase Schema (Run ONCE in Supabase Dashboard -> SQL Editor)
-- =====================================================================

-- 1. Shops / Shopkeeper Accounts (ONE account works on Mobile + Laptop + Anywhere!)
create table if not exists public.shops (
  id text primary key,
  shop_id text not null unique,
  shop_name text not null,
  owner_name text not null,
  phone text not null unique,
  salt text not null,
  password_hash text not null,
  address text default '',
  is_open boolean default true,
  rates jsonb default '{"bwSingle":2,"bwDuplex":3,"colorSingle":10,"colorDuplex":18,"stapleFee":5,"spiralFee":30}'::jsonb,
  created_at timestamptz default now()
);

-- 2. Print Orders (Order metadata & payment stay even after 1-hour document deletion!)
create table if not exists public.print_orders (
  id text primary key,
  token text not null,
  shop_id text not null,
  shop_name text not null,
  customer_name text not null,
  customer_phone text default '',
  overall_note text default '',
  items jsonb not null default '[]'::jsonb,
  total_amount numeric not null default 0,
  total_sheets integer not null default 0,
  total_pages integer not null default 0,
  status text not null default 'WAITING',
  status_reason text default '',
  is_paid boolean not null default false,
  visibility_minutes integer not null default 60,
  expires_at bigint not null,
  file_expired boolean not null default false,
  status_history jsonb default '[]'::jsonb,
  created_at bigint not null,
  updated_at bigint not null
);

-- Index for fast shop queue queries & cleanup
create index if not exists idx_print_orders_shop_id on public.print_orders (shop_id, created_at desc);
create index if not exists idx_print_orders_expires on public.print_orders (file_expired, expires_at);

-- 3. Private Storage Bucket for uploaded PDFs / Photos / Signatures
insert into storage.buckets (id, name, public)
values ('printqr-files', 'printqr-files', false)
on conflict (id) do nothing;

-- 4. Enable Real-time updates on print_orders
do $$
begin
  alter publication supabase_realtime add table public.print_orders;
exception when duplicate_object then
  null;
end $$;

-- 5. Policies (RLS)
alter table public.shops enable row level security;
alter table public.print_orders enable row level security;

drop policy if exists "printqr_shops_all" on public.shops;
create policy "printqr_shops_all" on public.shops
  for all using (true) with check (true);

drop policy if exists "printqr_orders_all" on public.print_orders;
create policy "printqr_orders_all" on public.print_orders
  for all using (true) with check (true);

drop policy if exists "printqr_storage_insert" on storage.objects;
create policy "printqr_storage_insert" on storage.objects
  for insert with check (bucket_id = 'printqr-files');

drop policy if exists "printqr_storage_select" on storage.objects;
create policy "printqr_storage_select" on storage.objects
  for select using (bucket_id = 'printqr-files');

drop policy if exists "printqr_storage_delete" on storage.objects;
create policy "printqr_storage_delete" on storage.objects
  for delete using (bucket_id = 'printqr-files');
