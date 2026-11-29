const express = require('express');
const { randomUUID } = require('crypto');

const RUN_ID_RE = /^[A-Za-z0-9_-]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function createApiRouter({ pool, login, fullName, token }) {
  const router = express.Router({ strict: true });

  router.use((req, res, next) => {
    const header = req.headers.authorization;
    if (header !== `Bearer ${token}`) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    next();
  });

  const jsonParser = express.json();

  function handleJsonError(err, req, res, next) {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      return res.status(400).json({ error: 'Invalid JSON' });
    }
    const status = typeof err.status === 'number' ? err.status : 400;
    return res.status(status).json({ error: 'Bad request' });
  }

  function sendDbError(res, err) {
    console.error('Database error:', err.message);
    res.status(503).json({ error: 'Database unavailable' });
  }

  function mapRow(row) {
    return {
      id: row.id,
      ownerLogin: row.owner_login,
      title: row.title,
      done: row.done,
      runId: row.run_id,
      createdAt: row.created_at.toISOString(),
    };
  }

  function validateTitle(value) {
    if (typeof value !== 'string') {
      return { valid: false };
    }
    const trimmed = value.trim();
    if ([...trimmed].length < 1 || [...trimmed].length > 200) {
      return { valid: false };
    }
    return { valid: true, value: trimmed };
  }

  function validateRunId(value) {
    if (typeof value !== 'string') {
      return { valid: false };
    }
    if (value.length < 1 || value.length > 64 || !RUN_ID_RE.test(value)) {
      return { valid: false };
    }
    return { valid: true, value };
  }

  function validateUuid(value) {
    if (typeof value !== 'string' || !UUID_RE.test(value)) {
      return null;
    }
    return value;
  }

  function readRunIdQuery(req) {
    const raw = req.query.runId;
    if (raw === undefined || raw === null || Array.isArray(raw)) {
      return null;
    }
    const result = validateRunId(raw);
    return result.valid ? result.value : null;
  }

  router.get('/author/', (req, res) => {
    res.json({ login, fullName });
  });

  router.post('/tasks/', jsonParser, handleJsonError, async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Invalid body' });
    }
    const keys = Object.keys(body);
    if (keys.length !== 2 || !keys.includes('title') || !keys.includes('runId')) {
      return res.status(400).json({ error: 'Invalid body' });
    }

    const titleResult = validateTitle(body.title);
    if (!titleResult.valid) {
      return res.status(400).json({ error: 'Invalid title' });
    }
    const runIdResult = validateRunId(body.runId);
    if (!runIdResult.valid) {
      return res.status(400).json({ error: 'Invalid runId' });
    }

    try {
      const result = await pool.query(
        `INSERT INTO public.tasks (id, owner_login, title, done, run_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [randomUUID(), login, titleResult.value, false, runIdResult.value, new Date()],
      );
      res.status(201).json(mapRow(result.rows[0]));
    } catch (err) {
      sendDbError(res, err);
    }
  });

  router.get('/tasks/', async (req, res) => {
    const runId = readRunIdQuery(req);
    if (runId === null) {
      return res.status(400).json({ error: 'Invalid runId' });
    }
    try {
      const result = await pool.query(
        `SELECT * FROM public.tasks
         WHERE owner_login = $1 AND run_id = $2
         ORDER BY created_at ASC, id ASC`,
        [login, runId],
      );
      res.json(result.rows.map(mapRow));
    } catch (err) {
      sendDbError(res, err);
    }
  });

  router.get('/tasks/:id/', async (req, res) => {
    const id = validateUuid(req.params.id);
    if (!id) {
      return res.status(400).json({ error: 'Invalid id' });
    }
    try {
      const result = await pool.query(
        `SELECT * FROM public.tasks WHERE id = $1 AND owner_login = $2`,
        [id, login],
      );
      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Not found' });
      }
      res.json(mapRow(result.rows[0]));
    } catch (err) {
      sendDbError(res, err);
    }
  });

  router.patch('/tasks/:id/', jsonParser, handleJsonError, async (req, res) => {
    const id = validateUuid(req.params.id);
    if (!id) {
      return res.status(400).json({ error: 'Invalid id' });
    }
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Invalid body' });
    }
    const keys = Object.keys(body);
    if (keys.length === 0 || keys.some((k) => k !== 'title' && k !== 'done')) {
      return res.status(400).json({ error: 'Invalid body' });
    }

    const setParts = [];
    const values = [];
    let idx = 1;

    if ('title' in body) {
      const titleResult = validateTitle(body.title);
      if (!titleResult.valid) {
        return res.status(400).json({ error: 'Invalid title' });
      }
      setParts.push(`title = $${idx++}`);
      values.push(titleResult.value);
    }
    if ('done' in body) {
      if (typeof body.done !== 'boolean') {
        return res.status(400).json({ error: 'Invalid done' });
      }
      setParts.push(`done = $${idx++}`);
      values.push(body.done);
    }

    values.push(id, login);
    const idIndex = idx++;
    const ownerIndex = idx++;

    try {
      const result = await pool.query(
        `UPDATE public.tasks
         SET ${setParts.join(', ')}
         WHERE id = $${idIndex} AND owner_login = $${ownerIndex}
         RETURNING *`,
        values,
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ error: 'Not found' });
      }
      res.json(mapRow(result.rows[0]));
    } catch (err) {
      sendDbError(res, err);
    }
  });

  router.delete('/tasks/:id/', async (req, res) => {
    const id = validateUuid(req.params.id);
    if (!id) {
      return res.status(400).json({ error: 'Invalid id' });
    }
    try {
      const result = await pool.query(
        `DELETE FROM public.tasks WHERE id = $1 AND owner_login = $2`,
        [id, login],
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ error: 'Not found' });
      }
      res.status(204).send();
    } catch (err) {
      sendDbError(res, err);
    }
  });

  router.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  router.use((err, req, res, next) => {
    console.error('API error:', err.message);
    if (err instanceof URIError || /decode/i.test(err.message || '')) {
      return res.status(400).json({ error: 'Bad request' });
    }
    const status = typeof err.status === 'number' ? err.status : 500;
    res.status(status).json({ error: 'Internal error' });
  });

  return router;
}

module.exports = { createApiRouter };
