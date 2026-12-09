// Vercel Function: runs the portal's API for every /api/* request (see vercel.json).
// The database is the Postgres one Vercel connects (Neon): DATABASE_URL or POSTGRES_URL - see db.js.
process.env.PORTAL_ON_VERCEL = '1'; // tells portal.js / db.js they are running online
const { createApp } = require('../portal.js');

module.exports = createApp({ serveStatic: false });
