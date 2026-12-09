-- Team members get a job title (designation), e.g. "Sales Executive".
-- Applied by Netlify on deploy. Never edit after it has been deployed; add a new migration instead.
ALTER TABLE users ADD COLUMN IF NOT EXISTS designation TEXT NOT NULL DEFAULT '';
