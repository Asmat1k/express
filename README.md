# Список дел на Express

Список дел можно открыть в браузере, добавить задачу, переименовать её, отметить выполненной или удалить. Express обслуживает API и раздаёт HTML, CSS и JavaScript из каталога `public`. Маршрут `GET /login/` возвращает логин Moodle без авторизации. Для запросов к `/api/` нужен Bearer-токен. После входа на странице видны ФИО, логин и дела с `runId=manual`.

Сервер берёт логин и ФИО из переменных окружения. При добавлении задачи он задаёт UUID, время создания и статус «не выполнено». Express обращается к PostgreSQL через пул `pg` и передаёт значения параметрами SQL. Запросы к задачам учитывают логин владельца, а запрос списка — ещё и `runId`. При каждом запросе списка сервер читает данные из БД, поэтому правки через SQL видны после обновления страницы.

| Поле API | Столбец PostgreSQL | Тип |
| --- | --- | --- |
| `id` | `id` | `uuid`, первичный ключ |
| `ownerLogin` | `owner_login` | `text` |
| `title` | `title` | `text` |
| `done` | `done` | `boolean` |
| `runId` | `run_id` | `text` |
| `createdAt` | `created_at` | `timestamptz`, API возвращает UTC в ISO 8601 |

## Локальный запуск

Локальное окружение проверялось на Node.js 20.20.2, npm 10.8.2 и PostgreSQL 17.12.

Нужны Node.js, Docker и клиент `psql`. В macOS клиент доступен в пакете Homebrew `libpq`.

```sh
npm ci
cp .env.example .env
```

В `.env.example` заданы параметры для примера ниже. Если используете свою локальную базу, укажите её адрес в `.env`. Там же можно задать логин, ФИО и токен для локальной проверки.

### База данных и миграция

Запустите PostgreSQL в Docker и примените миграцию. Команды выполняются в одной сессии терминала. База `wave1` будет доступна на `127.0.0.1:55432`.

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

### Запуск и проверка

```sh
npm run start:local
```

Сервер слушает `0.0.0.0` на порту `3000`, если `PORT` не задан.

```sh
curl --fail --silent --show-error --include http://127.0.0.1:3000/login/
```

Ожидаются статус `200`, тип `text/plain` и тело `wave1_user`. После проверки остановите сервер через Ctrl-C и выполните следующую команду в терминале, где запускали контейнер.

```sh
docker stop "$pg"
```

## Интеграционные тесты

Для интеграционных тестов запустите отдельную временную БД и передайте адрес через `TEST_DATABASE_URL`.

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

Тесты покрывают CRUD, фильтрацию по `runId`, изоляцию по владельцу и ответы `400/401/404/503`. После прогона остановите контейнер.

```sh
docker stop "$pg"
```

## Развёртывание

Приложение запущено в Onreza Compute. Оно подключается к Supabase через Session pooler, который поддерживает IPv4. При деплое Onreza устанавливает зависимости, проверяет синтаксис серверного файла и запускает Express на порту из переменной `PORT`. В Production строка подключения `DATABASE_URL` и токен `API_TOKEN` хранятся как секреты. Логин и ФИО задаются в `MOODLE_LOGIN` и `MOODLE_FULL_NAME`.

```sh
npm ci
node --check src/server.js
npm start
```

В Supabase владелец один раз применяет миграцию, которая создаёт `public.tasks`. Для приложения и преподавателя выделены отдельные SQL-роли. Через `psql` проверены вход под ролью `todo_reviewer` и чтение таблицы. Для проверки записи создайте временное дело на сайте, найдите его по UUID в БД, измените заголовок через SQL и обновите список.

[Опубликованное приложение](https://express-final-dobrov.onreza.app/)

## Сравнение площадок PostgreSQL

Условия площадок сверены по документации 1 декабря 2026 года. Для Supabase проверено подключение к учебной БД. Оценка Timeweb Cloud и Onreza PostgreSQL основана на публичной документации.

| Площадка | Оплата и хранение | Внешнее подключение и результат проверки |
| --- | --- | --- |
| Supabase | Постоянный тариф Free, 500 МБ на БД проекта. Проект может приостанавливаться после недели бездействия | Session pooler по IPv4, порт 5432, отдельные SQL-логины. Подключение под ролью преподавателя и чтение таблицы подтверждены. [Тарифы](https://supabase.com/pricing) · [Подключение](https://supabase.com/docs/guides/database/connecting-to-postgres) |
| Timeweb Cloud | Российский платный DBaaS от 790 ₽ в месяц. Минимальный Premium NVMe включает 8 ГБ и одного пользователя | Для внешнего подключения нужен публичный адрес. Минимальная конфигурация ограничивает раздельный доступ приложения и преподавателя. Проверена документация. [Тариф](https://timeweb.cloud/services/postgresql) · [Ограничения](https://timeweb.cloud/docs/dbaas/dbaas-create) |
| Onreza PostgreSQL | Российский DBaaS. Hobby включает кредит на расход ресурсов, хранение учитывается по объёму и времени | Есть внешний адрес с TLS. Штатная роль владельца не может создавать отдельные SQL-логины. Проверена документация. [Тарифы](https://onreza.ru/) · [Подключение и роли](https://docs.onreza.ru/integrations/postgresql/) |
