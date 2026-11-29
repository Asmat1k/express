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
npm start
```

Сервер слушает `0.0.0.0` на порту `3000`, если `PORT` не задан. Не останавливая сервер, в другой shell-сессии выполните запрос без токена:

```sh
curl --fail --silent --show-error --include http://127.0.0.1:3000/login/
```

Ожидаются статус `200`, тип `text/plain` и тело `wave1_user`. Остановите сервер через Ctrl-C, затем удалите тестовый контейнер в первой shell-сессии:

```sh
docker stop "$pg"
```
