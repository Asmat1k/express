# Список дел на Express

Локальный сервер волны 1: публичный `GET /login/` и схема PostgreSQL для задач.

Проверено на Node.js **v20.20.2**, npm **10.8.2** и PostgreSQL **17.12** (образ `postgres:17`).

## Установка

Нужны Node.js, Docker и клиент `psql`. В macOS клиент доступен в пакете Homebrew `libpq`.

```sh
npm ci
cp .env.example .env
```

В `.env.example` указаны только локальные тестовые подключение, логин, ФИО и токен. При другом локальном окружении измените значения в `.env`; этот файл игнорируется Git.

## База данных и миграция

Выполняйте команды в одной shell-сессии. Они создают отдельную чистую БД `wave1`, доступную только на `127.0.0.1:55432`.

```sh
pg=$(docker run --rm -d --name express-wave1-postgres \
  -p 127.0.0.1:55432:5432 \
  -e POSTGRES_PASSWORD=wave1_local \
  -e POSTGRES_DB=wave1 \
  postgres:17)
docker exec "$pg" sh -ec 'for i in $(seq 1 30); do pg_isready -q -h 127.0.0.1 -U postgres -d wave1 && exit 0; sleep 1; done; exit 1'

PSQL=psql
command -v "$PSQL" >/dev/null 2>&1 || PSQL="$(brew --prefix libpq)/bin/psql"
set -a
. ./.env
set +a
"$PSQL" "$DATABASE_URL" -v ON_ERROR_STOP=1 -f migrations/001_create_tasks.sql
```

## Запуск и smoke-проверка

```sh
npm run start:local
```

Сервер слушает `0.0.0.0` на порту `3000`, если `PORT` не задан. Не останавливая сервер, в другой shell-сессии выполните запрос без токена:

```sh
curl --fail --silent --show-error --include http://127.0.0.1:3000/login/
```

Ожидаются статус `200`, тип `text/plain` и тело `wave1_user`. Остановите сервер через Ctrl-C, затем удалите тестовый контейнер в первой shell-сессии:

```sh
docker stop "$pg"
```

## Проверка волны 2

Волна 2 добавляет API `/api/*` поверх той же схемы `migrations/001_create_tasks.sql`. Проверка использует одноразовую БД `wave2_test` и не читает `.env`.

Выполняйте команды в одной shell-сессии:

```sh
pg=$(docker run --rm -d -p 127.0.0.1::5432 \
  -e POSTGRES_PASSWORD=wave2_local \
  -e POSTGRES_DB=wave2_test \
  postgres:17)
docker exec "$pg" sh -ec 'for i in $(seq 1 30); do pg_isready -q -h 127.0.0.1 -U postgres -d wave2_test && exit 0; sleep 1; done; exit 1'
docker exec -i "$pg" psql -U postgres -d wave2_test -v ON_ERROR_STOP=1 < migrations/001_create_tasks.sql
port=$(docker port "$pg" 5432/tcp)
TEST_DATABASE_URL="postgresql://postgres:wave2_local@$port/wave2_test" npm test
```

Ожидаемый результат: `npm test` завершается без пропусков, все сценарии проходят. Публичный `GET /login/` остаётся доступен без токена и возвращает `text/plain`. Все маршруты `/api/*` требуют заголовок `Authorization: Bearer <token>`. CRUD, фильтрация по `runId`, изоляция по владельцу и ошибки `400/401/404/503` покрыты тестами.

После проверки остановите контейнер в той же сессии:

```sh
docker stop "$pg"
```
