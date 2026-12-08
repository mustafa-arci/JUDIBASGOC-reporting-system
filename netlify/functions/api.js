// Netlify Function: runs the portal's API. netlify.toml sends every /api/* request here.
// Needs the environment variable NETLIFY_DATABASE_URL (set automatically by Netlify DB)
// or DATABASE_URL (a Neon / Postgres connection string).
const serverless = require('serverless-http');
const { createApp } = require('../../portal');

if (!process.env.NETLIFY_DATABASE_URL && !process.env.DATABASE_URL) {
  console.error('No database configured: set NETLIFY_DATABASE_URL or DATABASE_URL in Netlify > Site configuration > Environment variables.');
}

const handler = serverless(createApp({ serveStatic: false }), { binary: ['application/pdf'] });

exports.handler = async (event, context) => {
  context.callbackWaitsForEmptyEventLoop = false; // keep the database pool open between requests
  return handler(event, context);
};
