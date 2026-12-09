-- HR may see C-D & Managemental departments after all (CEO / Manager / Executive reports).
-- Directors / Asst. Directors departments and Finance stay hidden from HR.
-- Applied by Netlify on deploy. Never edit after it has been deployed; add a new migration instead.
UPDATE departments SET hidden_from_hr = 0
WHERE (lower(name) LIKE '%c-d%' OR lower(name) LIKE '%managemental%')
  AND lower(name) NOT LIKE '%director%' AND lower(name) NOT LIKE '%financ%';
