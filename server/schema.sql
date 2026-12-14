create table if not exists spaces(id uuid primary key default gen_random_uuid(), name text not null);
create table if not exists members(id uuid primary key default gen_random_uuid(),org uuid references spaces not null,name text not null,email text unique not null,password text not null, role text not null check(role in ('owner','editor','viewer')),mfa text, pending text,last_step bigint);
create table if not exists sessions(hashed text primary key,member uuid references members,expires timestamptz default now()+interval '12 hours',seen timestamptz default now());
create table if not exists invites(hashed text primary key,org uuid references spaces,email text not null,role text not null,expires timestamptz default now()+interval '48 hours');
create table if not exists docs(id uuid primary key default gen_random_uuid(),org uuid references spaces not null,owner uuid references members not null,parent uuid references docs,created timestamptz default now(),updated timestamptz default now(),status text not null default 'Draft',draft jsonb not null,revision int not null default 1,terms jsonb not null,hold boolean default false,
 source bytea,final bytea,certificate bytea,proof jsonb,digest text,commitment text,fingerprint text,sealed boolean default false,expires timestamptz,sent timestamptz,completed timestamptz,next_reminder timestamptz);
create index if not exists workspace_docs on docs(org,updated desc);
create index if not exists doc_search on docs using gin(to_tsvector('simple',coalesce(draft->>'title','')||' '||coalesce(draft->>'body','')));
create table if not exists versions(doc uuid references docs on delete cascade,revision int,draft jsonb not null,at timestamptz default now(),primary key(doc,revision));
create table if not exists decisions(doc uuid references docs on delete cascade,idx int,at timestamptz,mark text,answers jsonb,nonce text unique,code text,otp text,valid timestamptz,attempts int default 0,requested timestamptz,primary key(doc,idx));
create table if not exists events(seq bigint generated always as identity primary key,doc uuid references docs on delete cascade,actor text,event text,detail text,at text,prev text,hash text);
create index if not exists doc_events on events(doc,seq);
create table if not exists tasks(id uuid primary key default gen_random_uuid(),doc uuid references docs on delete cascade,title text,due date,assigned text,done boolean default false,notified boolean default false);
create table if not exists review_playbooks(
  org uuid not null references spaces on delete cascade,
  version int not null check (version > 0),
  rules jsonb not null,
  actor uuid not null references members,
  at timestamptz not null default clock_timestamp(),
  primary key(org, version)
);
create table if not exists inference_limits(
  org uuid primary key references spaces on delete cascade,
  day date not null,
  used int not null check (used > 0)
);
create table if not exists assets(id uuid primary key default gen_random_uuid(),org uuid references spaces,kind text,name text,data text);
create table if not exists jobs(id uuid primary key default gen_random_uuid(), doc uuid references docs on delete cascade,email text,kind text,payload text,state text default 'Queued',attempts int default 0,available timestamptz default now(),created timestamptz default now(),dedup text unique);
create index if not exists queue on jobs(available) where state in ('Queued','Retry','Sending');
create table if not exists api_keys(hashed text primary key,member uuid references members,scope text,created timestamptz default now());
create table if not exists requests(org uuid references spaces,key text,hash text,doc uuid references docs on delete cascade,primary key(org,key));
create table if not exists legacy_archive(org uuid references spaces,legacy_id text,doc uuid references docs,manifest jsonb,primary key(org,legacy_id));
create table if not exists legacy_files(doc uuid references docs,location text,bytes bytea,sha text,primary key(doc,location));
create table if not exists forms(doc uuid primary key references docs on delete cascade,revision int,nonce text unique,expires timestamptz);
alter table docs add column if not exists erase_at timestamptz;
create table if not exists erasures(org uuid references spaces,doc uuid primary key,erased timestamptz default now());
create table if not exists delegation(id uuid primary key default gen_random_uuid(),doc uuid unique references docs on delete cascade,idx int,name text,email text,accepted uuid references docs);
alter table members add column if not exists suspended boolean not null default false;
create table if not exists member_events(
  seq bigint generated always as identity primary key,
  org uuid not null references spaces,
  actor uuid not null references members,
  subject uuid not null references members,
  access text not null check(access in ('editor','viewer','suspended')),
  at timestamptz not null default clock_timestamp()
);
create index if not exists membership_history on member_events(org,seq);
alter table sessions add column if not exists public_id uuid not null default gen_random_uuid();
alter table invites add column if not exists public_id uuid not null default gen_random_uuid();
alter table api_keys add column if not exists public_id uuid not null default gen_random_uuid();
alter table members add column if not exists factor_expires timestamptz;
create table if not exists recovery_codes(member uuid not null references members on delete cascade,hashed text not null,primary key(member,hashed));
alter table jobs add column if not exists authority text;
create table if not exists copy_grants(hashed text primary key,doc uuid not null references docs on delete cascade,expires timestamptz not null default clock_timestamp()+interval '10 minutes');

create table if not exists contract_requests(
  id uuid primary key default gen_random_uuid(), org uuid not null references spaces,
  requester uuid not null references members, title text not null, terms jsonb not null,
  brief text not null, created timestamptz not null default clock_timestamp(),
  reviewer uuid references members, reviewed timestamptz, reason text,
  doc uuid unique references docs on delete cascade,
  check (doc is null or reason is null)
);
create index if not exists intake_workspace on contract_requests(org, created desc);
alter table forms add column if not exists reviewed text;
alter table forms add column if not exists binding text;

create table if not exists rate_windows (
  bucket text primary key, hits int not null, until_at timestamptz not null
);
create index if not exists rate_expiry on rate_windows(until_at);
do $$
begin
  if not exists (select from pg_constraint where conrelid='member_events'::regclass and conname='allowed_access') then
    alter table member_events drop constraint if exists member_events_access_check;
    alter table member_events add constraint allowed_access check(access in ('owner','editor','viewer','suspended'));
  end if;
end $$;
create table if not exists approval_policies(
  id uuid primary key default gen_random_uuid(), org uuid not null references spaces,
  reviewer uuid not null references members, criteria jsonb not null,
  created_by uuid not null references members, created timestamptz not null default clock_timestamp(),
  retired_by uuid references members, retired timestamptz
);
create index if not exists active_policies on approval_policies(org) where retired is null;
create table if not exists workspace_reviews(
  doc uuid not null references docs on delete cascade, revision int not null,
  policy uuid not null references approval_policies, reviewer uuid not null references members,
  decision text not null check(decision in ('approve','decline')),
  receipt text not null, reviewed timestamptz not null default clock_timestamp(),
  primary key(doc, revision, policy)
);
alter table docs add column if not exists archived timestamptz;

create table if not exists checkouts(
  doc uuid primary key references docs on delete cascade,
  session text unique not null, intent text unique, amount bigint not null check(amount>0),
  currency text not null, live boolean not null, link text, expires timestamptz,
  state text not null default 'Pending' check(state in ('Pending','Expired','Failed','Paid','Partially refunded','Refunded')),
  refunded bigint not null default 0 check(refunded>=0 and refunded<=amount)
);
create table if not exists payment_events(
  id text primary key, doc uuid not null references checkouts on delete cascade,
  kind text not null, received timestamptz not null default clock_timestamp()
);
create table if not exists originals(
  id uuid primary key,
  doc uuid not null references docs on delete cascade,
  revision int not null,
  name text not null,
  kind text not null check(kind in ('pdf','docx')),
  sha text not null,
  bytes bytea not null,
  preserved boolean not null,
  authority text not null,
  created timestamptz not null default clock_timestamp(),
  unique(doc,sha)
);
create table if not exists negotiation_rooms(
  id uuid primary key default gen_random_uuid(), doc uuid not null references docs on delete cascade,
  revision int not null, creator uuid not null references members, hashed text unique not null,
  start_pos int not null, excerpt text not null, messages jsonb not null default '[]'::jsonb,
  expires timestamptz not null default clock_timestamp()+interval '7 days', closed timestamptz
);
create index if not exists open_discussions on negotiation_rooms(doc,revision) where closed is null;
alter table decisions add column if not exists retrieval_hash text;
alter table decisions add column if not exists retrieval_tag text;
create unique index if not exists participant_retrieval on decisions(retrieval_hash) where retrieval_hash is not null;
alter table tasks add column if not exists repeat_days integer not null default 0 check(repeat_days between 0 and 3650);
alter table tasks add column if not exists escalate text[] not null default '{}';
create index if not exists outstanding_obligations on tasks(due) where not done;

alter table versions add column if not exists label text;
create unique index if not exists version_names on versions(doc,lower(label)) where label is not null;
alter table docs add column if not exists scheduled_for timestamptz;
create index if not exists scheduled_requests on docs(scheduled_for) where status='Scheduled';
