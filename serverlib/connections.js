// @ts-nocheck server code (CommonJS, like server.js); its logic is tested in test/connections.test.js
// The Settings screen's "Connected agents": the AI assistants a person has let
// into their list through OAuth (serverlib/oauth.js), and the way to cut one
// off. GET /api/v1/connections lists them, DELETE /api/v1/connections/:id
// disconnects one (its grant, and every token and code made under it, so an
// agent's next request is refused). A person's own Firebase ID token proves who
// they are, and everything is scoped to that uid: someone else's grant id reads
// as "no such connection".

const express = require('express');
const auth = require('./auth');
const adapter = require('./oauthAdapter');

const GRANT_ID = /^[A-Za-z0-9_-]{20,64}$/;

/**
 * @param {{getDb: () => any, getAuth: () => any, enabled: boolean, now?: () => number}} deps
 * @returns {import('express').Router}
 */
function connectionRoutes(deps) {
  const router = express.Router();
  router.use((req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  router.use(auth.requireFirebaseUser(deps.getAuth, { anonymousMessage: 'Log in to see your connected agents' }));

  router.get('/', async function (req, res) {
    // switched off: an empty list, and Settings hides the section
    if (!deps.enabled) return res.json({ enabled: false, connections: [] });
    try {
      res.json({ enabled: true, connections: await adapter.listConnections(deps.getDb(), req.uid, deps.now) });
    } catch (error) {
      console.error('Could not list connected agents: ' + error.message);
      res.status(503).json({ error: 'Could not load your connected agents' });
    }
  });

  router.delete('/:id', async function (req, res) {
    if (!deps.enabled || !GRANT_ID.test(req.params.id)) return res.status(404).json({ error: 'No such connection' });
    try {
      const gone = await adapter.disconnect(deps.getDb(), req.uid, req.params.id);
      if (!gone) return res.status(404).json({ error: 'No such connection' });
      res.status(204).end();
    } catch (error) {
      console.error('Could not disconnect an agent: ' + error.message);
      res.status(503).json({ error: 'Could not disconnect the agent' });
    }
  });

  return router;
}

module.exports = { connectionRoutes, GRANT_ID };
