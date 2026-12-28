-- Apply before deploying the bookmark protection API on existing databases.
ALTER TABLE protected_bookmarks
    ADD COLUMN IF NOT EXISTS block_force_push BOOLEAN NOT NULL DEFAULT FALSE;
