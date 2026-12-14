-- Created only by an operator running a workspace rehearsal. A snapshot belongs
-- to one source and one target. No application route consumes these relations.
create table if not exists legacy_workspaces (
 org uuid primary key references spaces,
 source_org text unique not null,
 owner uuid not null references members,
 digest text not null,
 staged_at timestamptz not null default clock_timestamp()
);
create table if not exists legacy_inventory (
 org uuid not null references legacy_workspaces,
 kind text not null,
 ordinal bigint not null,
 payload jsonb not null,
 primary key(org,kind,ordinal)
);
create table if not exists legacy_objects (
 org uuid not null references legacy_workspaces,
 location text not null,
 sha text not null,
 bytes bytea not null,
 primary key(org,location)
);
create table if not exists legacy_promotions (
 org uuid not null references legacy_workspaces,
 kind text not null check(kind in ('contact','draft','template','member')),
 legacy_id text not null,
 target uuid not null,
 primary key(org,kind,legacy_id),
 unique(org,kind,target)
);
