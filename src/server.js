const path = require('path');
const express = require('express');
const { Pool } = require('pg');
const { createApiRouter } = require('./api');

const requiredVariables = [
  'DATABASE_URL',
  'MOODLE_LOGIN',
  'MOODLE_FULL_NAME',
  'API_TOKEN',
];
const invalidVariables = requiredVariables.filter(
  (name) => !process.env[name] || !process.env[name].trim(),
);

const port = process.env.PORT === undefined ? 3000 : Number(process.env.PORT);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  invalidVariables.push('PORT');
}

if (invalidVariables.length > 0) {
  console.error(`Invalid environment variables: ${invalidVariables.join(', ')}`);
  process.exit(1);
}

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
app.locals.pool = pool;
pool.on('error', () => {
  console.error('PostgreSQL connection pool error');
});

app.get('/login/', (req, res) => {
  res.type('text/plain').send(process.env.MOODLE_LOGIN);
});

app.use(express.static(path.join(__dirname, '..', 'public')));

app.use(
  '/api',
  createApiRouter({
    pool,
    login: process.env.MOODLE_LOGIN,
    fullName: process.env.MOODLE_FULL_NAME,
    token: process.env['API_TOKEN'],
  }),
);

const server = app.listen(port, '0.0.0.0');
server.on('listening', () => {
  const address = server.address();
  console.log(`Server listening on 0.0.0.0:${address.port}`);
});
server.on('error', () => {
  console.error(`Failed to listen on port ${port}`);
  process.exit(1);
});
