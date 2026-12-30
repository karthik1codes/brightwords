const companionService = require('./agent/companionService');

function sendError(res, err, fallback) {
  const status = err.status || (String(err.message || '').includes('required') ? 400 : 500);
  const safe = status >= 500 ? fallback : (err.message || fallback);
  if (status >= 500) console.error(fallback, err.message);
  return res.status(status).json({ error: safe });
}

function registerCompanionRoutes(app) {
  app.get('/api/companion/profile', async (req, res) => {
    try {
      return res.json(await companionService.getProfile(req.user));
    } catch (err) {
      return sendError(res, err, 'Unable to load the learning companion.');
    }
  });

  app.post('/api/companion/plan', async (req, res) => {
    try {
      return res.status(201).json(await companionService.createPlan(req.user, req.body || {}));
    } catch (err) {
      return sendError(res, err, 'Unable to create a learning plan.');
    }
  });

  app.post('/api/companion/plan/decision', async (req, res) => {
    try {
      return res.json(await companionService.approvePlan(req.user, req.body || {}));
    } catch (err) {
      return sendError(res, err, 'Unable to update the learning plan.');
    }
  });

  app.post('/api/companion/session/start', async (req, res) => {
    try {
      return res.json(await companionService.startSession(req.user, req.body || {}));
    } catch (err) {
      return sendError(res, err, 'Unable to start the session.');
    }
  });

  app.post('/api/companion/session/respond', async (req, res) => {
    try {
      return res.json(await companionService.submitResponse(req.user, req.body || {}));
    } catch (err) {
      return sendError(res, err, 'Unable to check that response.');
    }
  });

  app.post('/api/companion/session/hint', async (req, res) => {
    try {
      return res.json(await companionService.requestHint(req.user, req.body || {}));
    } catch (err) {
      return sendError(res, err, 'Unable to load a hint.');
    }
  });

  app.post('/api/companion/session/skip', async (req, res) => {
    try {
      return res.json(await companionService.skipExercise(req.user, req.body || {}));
    } catch (err) {
      return sendError(res, err, 'Unable to skip that exercise.');
    }
  });

  app.post('/api/companion/session/pause', async (req, res) => {
    try {
      return res.json(await companionService.pauseSession(req.user, req.body || {}));
    } catch (err) {
      return sendError(res, err, 'Unable to pause the session.');
    }
  });

  app.post('/api/companion/session/end', async (req, res) => {
    try {
      return res.json(await companionService.endSession(req.user, req.body || {}));
    } catch (err) {
      return sendError(res, err, 'Unable to end the session.');
    }
  });

  app.get('/api/companion/session/:sessionId', async (req, res) => {
    try {
      return res.json(await companionService.getSessionState(req.user, req.params.sessionId));
    } catch (err) {
      return sendError(res, err, 'Unable to load the session.');
    }
  });

  app.get('/api/companion/sessions', async (req, res) => {
    try {
      return res.json({ sessions: await companionService.listSessions(req.user) });
    } catch (err) {
      return sendError(res, err, 'Unable to load session history.');
    }
  });

  app.get('/api/companion/session/:sessionId/trace', async (req, res) => {
    try {
      return res.json(await companionService.getTrace(req.user, req.params.sessionId));
    } catch (err) {
      return sendError(res, err, 'Unable to load the session trace.');
    }
  });

  app.get('/api/companion/settings', async (req, res) => {
    try {
      const profile = await companionService.getProfile(req.user);
      return res.json({ settings: profile.settings });
    } catch (err) {
      return sendError(res, err, 'Unable to load settings.');
    }
  });

  app.put('/api/companion/settings', async (req, res) => {
    try {
      const fromParent = req.body?.parentMode === true;
      const settings = await companionService.updateSettings(req.user, req.body || {}, { fromParent });
      return res.json({ settings });
    } catch (err) {
      return sendError(res, err, 'Unable to save settings.');
    }
  });

  app.post('/api/progress/exercises', async (req, res) => {
    try {
      const saved = await require('./progressStore').recordExerciseOutcome(req.user, req.body || {});
      return res.status(201).json({ progress: saved.progress });
    } catch (err) {
      return sendError(res, err, 'Unable to save exercise progress.');
    }
  });
}

module.exports = { registerCompanionRoutes };
