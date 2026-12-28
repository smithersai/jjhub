-- Apply before deploying the repository config API on existing databases.
CREATE TABLE IF NOT EXISTS repository_landing_settings (
    repository_id BIGINT PRIMARY KEY REFERENCES repositories(id) ON DELETE CASCADE,
    auto_delete_bookmark_on_land BOOLEAN NOT NULL DEFAULT FALSE,
    require_approval_count INTEGER NOT NULL DEFAULT 0 CHECK (require_approval_count >= 0)
);
