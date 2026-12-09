-- Departments can be hidden from HR (HR then sees none of their reports or staff).
-- Every Finance department starts hidden; the Super Admin can change this per department.
-- Applied by Netlify on deploy. Never edit after it has been deployed; add a new migration instead.
ALTER TABLE departments ADD COLUMN IF NOT EXISTS hidden_from_hr INTEGER NOT NULL DEFAULT 0;
UPDATE departments SET hidden_from_hr = 1 WHERE lower(name) LIKE '%financ%';
