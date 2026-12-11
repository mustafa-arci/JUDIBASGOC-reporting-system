-- Hidden "Secret Viewer" role (observer): sees every report, invisible to everyone except the Super Admin.
-- Applied by Netlify on deploy. Never edit after it has been deployed; add a new migration instead.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('super_admin','director','asst_director','management','hr','team_lead','employee','observer'));
