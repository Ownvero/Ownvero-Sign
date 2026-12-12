create table if not exists mailbox_states (
 hashed text primary key, org uuid unique not null references spaces,
 member uuid not null references members, session_hash text not null,
 provider text not null check(provider in ('google','microsoft')),
 browser_hash text not null, verifier text not null,
 expires timestamptz not null default now()+interval '10 minutes'
);
create table if not exists mailboxes (
 org uuid primary key references spaces, member uuid not null references members,
 provider text not null check(provider in ('google','microsoft')),
 address text not null, credentials text not null,
 connected timestamptz not null default now(), issue text
);
