create table if not exists oidc_links(
 issuer text not null, subject text not null,
 member uuid unique not null references members on delete cascade,
 linked_at timestamptz not null default now(),
 primary key(issuer,subject)
);
create table if not exists oidc_states(
 hashed text primary key, browser_hash text not null, client_hash text not null,
 verifier text not null, nonce text not null,
 member uuid references members on delete cascade, session_hash text,
 expires timestamptz not null default now()+interval '5 minutes',
 check((member is null)=(session_hash is null))
);
create index if not exists oidc_expiry on oidc_states(expires);
create table if not exists oidc_factors(
 hashed text primary key, member uuid not null references oidc_links(member) on delete cascade,
 client_hash text not null, attempts integer not null default 0,
 expires timestamptz not null default now()+interval '3 minutes'
);
