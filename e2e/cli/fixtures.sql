-- Disposable CLI test database only. A populated instance must never be seeded.
\getenv write_fixture JJHUB_WRITE_TOKEN
\getenv read_fixture JJHUB_READ_TOKEN
\getenv non_admin_fixture JJHUB_NON_ADMIN_WRITE_TOKEN
BEGIN;
DO $$
BEGIN
    IF current_database() <> 'jjhub' OR EXISTS (SELECT FROM users) OR EXISTS (SELECT FROM organizations) THEN
        RAISE EXCEPTION 'CLI fixtures require an empty jjhub test database';
    END IF;
END $$;

-- The same per-run values are consumed by the CLI test helpers.
CREATE TEMP TABLE cli_identities (
    username TEXT PRIMARY KEY,
    fixture TEXT NOT NULL UNIQUE CHECK (fixture ~ '^jjhub_[0-9a-f]{40}$'),
    scopes TEXT NOT NULL
) ON COMMIT DROP;
INSERT INTO cli_identities VALUES
    ('alice', :'write_fixture', 'all'),
    ('bob', :'read_fixture', 'read:repository,read:organization,read:user'),
    ('charlie', :'non_admin_fixture', 'write:repository,write:user');

INSERT INTO users (username, lower_username, is_admin)
VALUES ('alice', 'alice', true), ('bob', 'bob', false), ('charlie', 'charlie', false);
INSERT INTO organizations (name, lower_name) VALUES ('acme', 'acme');
INSERT INTO org_members (organization_id, user_id, role)
SELECT o.id, u.id, CASE WHEN u.lower_username = 'alice' THEN 'owner' ELSE 'member' END
FROM organizations o CROSS JOIN users u
WHERE o.lower_name = 'acme' AND u.lower_username IN ('alice', 'bob');

INSERT INTO access_tokens (user_id, name, token_hash, token_last_eight, scopes)
SELECT u.id, 'cli-test', encode(digest(t.fixture, 'sha256'), 'hex'), right(t.fixture, 8), t.scopes
FROM cli_identities t
JOIN users u ON u.lower_username = t.username;
COMMIT;
