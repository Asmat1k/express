const { describe, before, after, test } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const { Pool } = require('pg');
const crypto = require('node:crypto');

const testDbUrl = process.env.TEST_DATABASE_URL;
if (!testDbUrl) {
  throw new Error('TEST_DATABASE_URL is required');
}

const testLogin = `test_user_${Date.now()}`;
const testFullName = `Test User ${Date.now()}`;
const testToken = `test_token_${Date.now()}`;

const testPool = new Pool({ connectionString: testDbUrl });

function startServer(extraEnv) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, ...extraEnv };
    const proc = spawn('node', ['src/server.js'], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let resolved = false;
    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      const match = stdout.match(/Server listening on 0\.0\.0\.0:(\d+)/);
      if (match && !resolved) {
        resolved = true;
        const port = Number(match[1]);
        resolve({
          proc,
          port,
          baseUrl: `http://127.0.0.1:${port}`,
        });
      }
    });

    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    proc.on('error', (err) => {
      if (!resolved) reject(err);
    });

    proc.on('exit', (code) => {
      if (!resolved) {
        reject(new Error(`Server exited with code ${code}\n${stderr}`));
      }
    });

    setTimeout(() => {
      if (!resolved) {
        proc.kill();
        reject(new Error(`Server startup timeout\n${stderr}`));
      }
    }, 10000);
  });
}

async function request(baseUrl, path, opts = {}) {
  const url = new URL(path, baseUrl);
  const headers = new Headers(opts.headers);
  if (opts.token) {
    headers.set('Authorization', `Bearer ${opts.token}`);
  }
  const res = await fetch(url, {
    method: opts.method || 'GET',
    headers,
    body: opts.body,
  });
  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const text = await res.text();
  const body = isJson ? JSON.parse(text) : text;
  return { status: res.status, headers: res.headers, body };
}

function assertApiError(response, expectedStatus) {
  assert.strictEqual(response.status, expectedStatus);
  const ct = response.headers.get('content-type') || '';
  assert.ok(ct.includes('application/json'), `Expected JSON, got ${ct}`);
  assert.ok(response.body && typeof response.body === 'object', 'Error body must be an object');
  assert.deepStrictEqual(Object.keys(response.body), ['error']);
  assert.strictEqual(typeof response.body.error, 'string');
}

function assertNoSecrets(text, tokens) {
  assert.strictEqual(typeof text, 'string');
  for (const token of tokens) {
    assert.ok(!text.includes(token), `Token leaked in error: ${text}`);
  }
  assert.ok(!text.includes('postgresql://'), `Database URL leaked in error: ${text}`);
  assert.ok(!text.includes('public.tasks'), `SQL leaked in error: ${text}`);
  assert.ok(!text.includes('    at '), `Stack trace leaked in error: ${text}`);
}

let runCounter = 0;
function makeRunId() {
  return `run-${Date.now()}-${++runCounter}-${crypto.randomBytes(4).toString('hex')}`;
}

async function createTask(baseUrl, token, title, runId) {
  const res = await request(baseUrl, '/api/tasks/', {
    method: 'POST',
    token,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, runId }),
  });
  assert.strictEqual(res.status, 201);
  assert.ok((res.headers.get('content-type') || '').includes('application/json'));
  return res.body;
}

describe('Wave 2 API', { concurrency: 1 }, () => {
  let server;
  let baseUrl;

  before(async () => {
    server = await startServer({
      DATABASE_URL: testDbUrl,
      MOODLE_LOGIN: testLogin,
      MOODLE_FULL_NAME: testFullName,
      API_TOKEN: testToken,
      PORT: 0,
    });
    baseUrl = server.baseUrl;
  });

  after(async () => {
    if (server) {
      server.proc.kill();
    }
    await testPool.end();
  });

  describe('public /login/', () => {
    const runId = makeRunId();

    test('returns login as text/plain without token', async () => {
      const res = await request(baseUrl, '/login/');
      assert.strictEqual(res.status, 200);
      assert.ok((res.headers.get('content-type') || '').includes('text/plain'));
      assert.strictEqual(res.body, testLogin);
    });

    test('GET /api/author/ returns configured author', async () => {
      const res = await request(baseUrl, '/api/author/', { token: testToken });
      assert.strictEqual(res.status, 200);
      assert.ok((res.headers.get('content-type') || '').includes('application/json'));
      assert.deepStrictEqual(res.body, { login: testLogin, fullName: testFullName });
    });

    test('GET /api/author/ requires token', async () => {
      const res = await request(baseUrl, '/api/author/');
      assertApiError(res, 401);
      assertNoSecrets(res.body.error, [testToken]);
    });

    test('POST /api/tasks/ creates a task', async () => {
      const title = '  Buy milk  ';
      const created = await createTask(baseUrl, testToken, title, runId);
      assert.ok(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(created.id));
      assert.strictEqual(created.ownerLogin, testLogin);
      assert.strictEqual(created.title, 'Buy milk');
      assert.strictEqual(created.done, false);
      assert.strictEqual(created.runId, runId);
      assert.ok(Date.parse(created.createdAt));
      assert.strictEqual(new Date(created.createdAt).toISOString(), created.createdAt);
    });

    test('GET /api/tasks/ lists tasks for runId', async () => {
      const res = await request(baseUrl, `/api/tasks/?runId=${runId}`, { token: testToken });
      assert.strictEqual(res.status, 200);
      assert.ok(Array.isArray(res.body));
      assert.strictEqual(res.body.length, 1);
      assert.strictEqual(res.body[0].runId, runId);
    });

    test('GET /api/tasks/:id/ reads a task', async () => {
      const list = await request(baseUrl, `/api/tasks/?runId=${runId}`, { token: testToken });
      const id = list.body[0].id;
      const res = await request(baseUrl, `/api/tasks/${id}/`, { token: testToken });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.id, id);
    });

    test('PATCH /api/tasks/:id/ updates a task', async () => {
      const list = await request(baseUrl, `/api/tasks/?runId=${runId}`, { token: testToken });
      const id = list.body[0].id;

      const patchTitle = await request(baseUrl, `/api/tasks/${id}/`, {
        method: 'PATCH',
        token: testToken,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: '  Buy groceries  ' }),
      });
      assert.strictEqual(patchTitle.status, 200);
      assert.strictEqual(patchTitle.body.title, 'Buy groceries');
      assert.strictEqual(patchTitle.body.done, false);
      assert.strictEqual(patchTitle.body.id, id);
      assert.strictEqual(patchTitle.body.runId, runId);
      assert.deepStrictEqual(
        Object.keys(patchTitle.body).sort(),
        ['createdAt', 'done', 'id', 'ownerLogin', 'runId', 'title'].sort(),
      );

      const patchDone = await request(baseUrl, `/api/tasks/${id}/`, {
        method: 'PATCH',
        token: testToken,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ done: true }),
      });
      assert.strictEqual(patchDone.status, 200);
      assert.strictEqual(patchDone.body.title, 'Buy groceries');
      assert.strictEqual(patchDone.body.done, true);

      const getRes = await request(baseUrl, `/api/tasks/${id}/`, { token: testToken });
      assert.deepStrictEqual(getRes.body, patchDone.body);

      const patchBoth = await request(baseUrl, `/api/tasks/${id}/`, {
        method: 'PATCH',
        token: testToken,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Multi field patch', done: false }),
      });
      assert.strictEqual(patchBoth.status, 200);
      assert.strictEqual(patchBoth.body.title, 'Multi field patch');
      assert.strictEqual(patchBoth.body.done, false);
      assert.strictEqual(patchBoth.body.id, id);
      assert.strictEqual(patchBoth.body.runId, runId);

      const getAfterBoth = await request(baseUrl, `/api/tasks/${id}/`, { token: testToken });
      assert.deepStrictEqual(getAfterBoth.body, patchBoth.body);
    });

    test('DELETE /api/tasks/:id/ removes a task', async () => {
      const list = await request(baseUrl, `/api/tasks/?runId=${runId}`, { token: testToken });
      const id = list.body[0].id;
      const res = await request(baseUrl, `/api/tasks/${id}/`, {
        method: 'DELETE',
        token: testToken,
      });
      assert.strictEqual(res.status, 204);
      assert.strictEqual(res.body, '');

      const getRes = await request(baseUrl, `/api/tasks/${id}/`, { token: testToken });
      assertApiError(getRes, 404);
    });
  });

  describe('isolation and filtering', () => {
    test('list returns empty array for unknown runId', async () => {
      const res = await request(baseUrl, `/api/tasks/?runId=${makeRunId()}`, { token: testToken });
      assert.strictEqual(res.status, 200);
      assert.deepStrictEqual(res.body, []);
    });

    test('tasks from another runId are excluded', async () => {
      const runA = makeRunId();
      const runB = makeRunId();
      const created = await createTask(baseUrl, testToken, 'run A', runA);
      const listB = await request(baseUrl, `/api/tasks/?runId=${runB}`, { token: testToken });
      assert.deepStrictEqual(listB.body, []);
      const listA = await request(baseUrl, `/api/tasks/?runId=${runA}`, { token: testToken });
      assert.strictEqual(listA.body.length, 1);
      assert.strictEqual(listA.body[0].id, created.id);
    });

    test('different tasks get different UUIDs', async () => {
      const runId = makeRunId();
      const a = await createTask(baseUrl, testToken, 'first', runId);
      const b = await createTask(baseUrl, testToken, 'second', runId);
      assert.notStrictEqual(a.id, b.id);
    });

    test('foreign task is invisible and immutable', async () => {
      const runId = makeRunId();
      const otherLogin = `other_${Date.now()}`;
      const foreignTitle = 'foreign title';
      const insert = await testPool.query(
        `INSERT INTO public.tasks (id, owner_login, title, done, run_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [crypto.randomUUID(), otherLogin, foreignTitle, false, runId, new Date()],
      );
      const foreignId = insert.rows[0].id;

      const list = await request(baseUrl, `/api/tasks/?runId=${runId}`, { token: testToken });
      assert.deepStrictEqual(list.body, []);

      const getRes = await request(baseUrl, `/api/tasks/${foreignId}/`, { token: testToken });
      assertApiError(getRes, 404);

      const patchRes = await request(baseUrl, `/api/tasks/${foreignId}/`, {
        method: 'PATCH',
        token: testToken,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'hacked', done: true }),
      });
      assertApiError(patchRes, 404);

      const deleteRes = await request(baseUrl, `/api/tasks/${foreignId}/`, {
        method: 'DELETE',
        token: testToken,
      });
      assertApiError(deleteRes, 404);

      const check = await testPool.query(
        `SELECT * FROM public.tasks WHERE id = $1`,
        [foreignId],
      );
      assert.strictEqual(check.rows[0].title, foreignTitle);
      assert.strictEqual(check.rows[0].done, false);
    });
  });

  describe('validation and errors', () => {
    test('strict routing requires trailing slash', async () => {
      const withSlash = await request(baseUrl, '/api/author/', { token: testToken });
      assert.strictEqual(withSlash.status, 200);

      const withoutSlash = await request(baseUrl, '/api/author', { token: testToken });
      assertApiError(withoutSlash, 404);
    });

    test('malformed percent-encoded id returns 400', async () => {
      const res = await request(baseUrl, '/api/tasks/%ZZ/', { token: testToken });
      assertApiError(res, 400);
    });

    test('malformed JSON with valid token returns 400', async () => {
      const res = await request(baseUrl, '/api/tasks/', {
        method: 'POST',
        token: testToken,
        headers: { 'Content-Type': 'application/json' },
        body: '{',
      });
      assertApiError(res, 400);
    });

    test('malformed JSON without token returns 401', async () => {
      const res = await request(baseUrl, '/api/tasks/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{',
      });
      assertApiError(res, 401);
    });

    test('malformed JSON with invalid token returns 401', async () => {
      const res = await request(baseUrl, '/api/tasks/', {
        method: 'POST',
        token: 'bad_token',
        headers: { 'Content-Type': 'application/json' },
        body: '{',
      });
      assertApiError(res, 401);
    });

    test('POST rejects empty, null and array bodies', async () => {
      for (const body of ['{}', 'null', '[]']) {
        const res = await request(baseUrl, '/api/tasks/', {
          method: 'POST',
          token: testToken,
          headers: { 'Content-Type': 'application/json' },
          body,
        });
        assertApiError(res, 400);
      }
    });

    test('POST rejects extra and server fields', async () => {
      const runId = makeRunId();
      const badBodies = [
        JSON.stringify({ title: 'x', runId, done: false }),
        JSON.stringify({ title: 'x', runId, id: crypto.randomUUID() }),
        JSON.stringify({ title: 'x', runId, ownerLogin: 'x' }),
      ];
      for (const body of badBodies) {
        const res = await request(baseUrl, '/api/tasks/', {
          method: 'POST',
          token: testToken,
          headers: { 'Content-Type': 'application/json' },
          body,
        });
        assertApiError(res, 400);
      }
    });

    test('PATCH rejects empty body and unknown fields', async () => {
      const runId = makeRunId();
      const created = await createTask(baseUrl, testToken, 'patchable', runId);
      for (const body of ['{}', JSON.stringify({ unknown: 1 }), JSON.stringify({ title: 'x', extra: 1 })]) {
        const res = await request(baseUrl, `/api/tasks/${created.id}/`, {
          method: 'PATCH',
          token: testToken,
          headers: { 'Content-Type': 'application/json' },
          body,
        });
        assertApiError(res, 400);
      }
    });

    test('title length is measured in Unicode code points', async () => {
      const runId = makeRunId();
      const emoji200 = '🙂'.repeat(200);
      const resOk = await request(baseUrl, '/api/tasks/', {
        method: 'POST',
        token: testToken,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: emoji200, runId }),
      });
      assert.strictEqual(resOk.status, 201);
      assert.strictEqual([...resOk.body.title].length, 200);

      const emoji201 = '🙂'.repeat(201);
      const resLong = await request(baseUrl, '/api/tasks/', {
        method: 'POST',
        token: testToken,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: emoji201, runId }),
      });
      assertApiError(resLong, 400);
    });

    test('title boundaries and trimming', async () => {
      const runId = makeRunId();
      const resEmpty = await request(baseUrl, '/api/tasks/', {
        method: 'POST',
        token: testToken,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: '   ', runId }),
      });
      assertApiError(resEmpty, 400);

      const resLong = await request(baseUrl, '/api/tasks/', {
        method: 'POST',
        token: testToken,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'a'.repeat(201), runId }),
      });
      assertApiError(resLong, 400);

      const resOk = await request(baseUrl, '/api/tasks/', {
        method: 'POST',
        token: testToken,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'a'.repeat(200), runId }),
      });
      assert.strictEqual(resOk.status, 201);
      assert.strictEqual(resOk.body.title, 'a'.repeat(200));

      const resTrim = await createTask(baseUrl, testToken, '  trimmed  ', makeRunId());
      assert.strictEqual(resTrim.title, 'trimmed');
    });

    test('done accepts only JSON boolean', async () => {
      const runId = makeRunId();
      const created = await createTask(baseUrl, testToken, 'bool', runId);
      for (const done of [0, 1, 'true', 'false', null]) {
        const res = await request(baseUrl, `/api/tasks/${created.id}/`, {
          method: 'PATCH',
          token: testToken,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ done }),
        });
        assertApiError(res, 400);
      }
      const res = await request(baseUrl, `/api/tasks/${created.id}/`, {
        method: 'PATCH',
        token: testToken,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ done: false }),
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.done, false);
    });

    test('invalid UUID returns 400', async () => {
      const res = await request(baseUrl, '/api/tasks/not-a-uuid/', { token: testToken });
      assertApiError(res, 400);
    });

    test('runId query validation', async () => {
      const missing = await request(baseUrl, '/api/tasks/', { token: testToken });
      assertApiError(missing, 400);

      const duplicate = await request(baseUrl, '/api/tasks/?runId=a&runId=b', { token: testToken });
      assertApiError(duplicate, 400);

      const long = 'a'.repeat(65);
      const tooLong = await request(baseUrl, `/api/tasks/?runId=${long}`, { token: testToken });
      assertApiError(tooLong, 400);

      const invalidChar = await request(baseUrl, '/api/tasks/?runId=a/b', { token: testToken });
      assertApiError(invalidChar, 400);
    });

    test('runId body rejects trailing newline and invalid chars', async () => {
      const runId = makeRunId();
      const bad = await request(baseUrl, '/api/tasks/', {
        method: 'POST',
        token: testToken,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'x', runId: 'abc\n' }),
      });
      assertApiError(bad, 400);

      const ok = await createTask(baseUrl, testToken, 'x', `${runId}_ok-1`);
      assert.strictEqual(ok.runId, `${runId}_ok-1`);
    });
  });

  describe('database unavailability', () => {
    test('503 on tasks while author works', async () => {
      const badToken = 'bad_token_xxx';
      const badServer = await startServer({
        DATABASE_URL: 'postgresql://postgres:wrong@127.0.0.1:1/wave2_test',
        MOODLE_LOGIN: 'bad_user',
        MOODLE_FULL_NAME: 'Bad User',
        API_TOKEN: badToken,
        PORT: 0,
      });

      try {
        const authorRes = await request(badServer.baseUrl, '/api/author/', { token: badToken });
        assert.strictEqual(authorRes.status, 200);
        assert.deepStrictEqual(authorRes.body, { login: 'bad_user', fullName: 'Bad User' });

        const tasksRes = await request(badServer.baseUrl, '/api/tasks/?runId=test', { token: badToken });
        assertApiError(tasksRes, 503);
        assertNoSecrets(tasksRes.body.error, [badToken]);
      } finally {
        badServer.proc.kill();
      }
    });
  });
});
