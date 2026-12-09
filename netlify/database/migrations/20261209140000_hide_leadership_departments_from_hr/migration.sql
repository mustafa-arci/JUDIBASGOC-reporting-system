-- Leadership departments (Directors / Asst. Directors, C-D & Managemental) are hidden from HR,
-- like Finance. The Super Admin can still change this per department.
-- Applied by Netlify on deploy. Never edit after it has been deployed; add a new migration instead.
UPDATE departments SET hidden_from_hr = 1
WHERE lower(name) LIKE '%director%' OR lower(name) LIKE '%c-d%' OR lower(name) LIKE '%managemental%';
