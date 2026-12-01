# Список дел на Express

Приложение позволяет добавлять, переименовывать, отмечать выполненными и удалять дела. Express раздаёт интерфейс из каталога `public` и обслуживает API. Интерфейс на HTML, CSS и JavaScript обращается к тому же серверу. Публичный маршрут `GET /login/` возвращает логин Moodle. Для маршрутов `/api/` требуется Bearer-токен. После входа интерфейс отображает имя автора и список дел с идентификатором запуска `manual`.

Сервер берёт логин и ФИО из окружения. При создании дела он назначает UUID, время создания и исходный статус. Запросы к PostgreSQL выполняются через пул `pg` с параметрами. Сервер ограничивает выборку задач логином автора, а список дополнительно фильтрует по `runId`. Данные списка читаются из PostgreSQL при каждом запросе, поэтому изменения, внесённые через SQL, должны появляться при следующей загрузке списка.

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

В `.env.example` указаны только локальные тестовые реквизиты подключения, логин, ФИО и токен. При другом локальном окружении измените значения в `.env`. Этот файл исключён из Git.

### База данных и миграция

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

### Запуск и проверка

```sh
npm run start:local
```

Сервер слушает `0.0.0.0` на порту `3000`, если `PORT` не задан.

```sh
curl --fail --silent --show-error --include http://127.0.0.1:3000/login/
```

Ожидаются статус `200`, тип `text/plain` и тело `wave1_user`. Остановите сервер через Ctrl-C, затем удалите тестовый контейнер в первой shell-сессии:

```sh
docker stop "$pg"
```

## Интеграционные тесты

Тесты проверяют HTTP-контракт с отдельной временной БД. Строка подключения передаётся через `TEST_DATABASE_URL`.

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

Тесты покрывают CRUD, фильтрацию по `runId`, изоляцию по владельцу и ответы `400/401/404/503`.


```sh
docker stop "$pg"
```

## Развёртывание

Опубликованное приложение работает в Onreza Compute и подключается к PostgreSQL в Supabase через Session pooler. Этот режим даёт IPv4-адрес для внешнего подключения. В Onreza устанавливаются зависимости, проверяется синтаксис серверного файла и запускается Express. Сервер принимает назначенный платформой порт из окружения. Строка подключения и токен хранятся в секретах Production. Логин и ФИО задаются в переменных `MOODLE_LOGIN` и `MOODLE_FULL_NAME`.

```sh
npm ci
node --check src/server.js
npm start
```

Миграция создаёт учебную таблицу `public.tasks`. В Supabase она применяется один раз от имени владельца. Для приложения и преподавателя выделены отдельные SQL-роли. Вход преподавателя и чтение таблицы проверены через `psql` под ролью `todo_reviewer`. При проверке записи временную задачу следует создать через сайт, найти по UUID в SQL, изменить напрямую и сверить результат после обновления списка. Реквизиты преподавателю передаются лично.

[Опубликованное приложение](https://express-final-dobrov.onreza.app/)

## Сравнение площадок PostgreSQL

Условия и документация проверены 1 декабря 2026 года. Для Supabase дополнительно подтверждено подключение к учебной базе. Для альтернатив проверены публичные условия, пробные экземпляры не создавались.

| Площадка | Оплата и хранение | Внешнее подключение и результат проверки |
| --- | --- | --- |
| Supabase | Постоянный тариф Free, 500 МБ на БД проекта. Проект может приостанавливаться после недели бездействия | Session pooler по IPv4, порт 5432, отдельные SQL-логины. Подключение под ролью преподавателя и чтение таблицы подтверждены. [Тарифы](https://supabase.com/pricing) · [Подключение](https://supabase.com/docs/guides/database/connecting-to-postgres) |
| Timeweb Cloud | Российский платный DBaaS от 790 ₽ в месяц. Минимальный Premium NVMe включает 8 ГБ и одного пользователя | Для внешнего подключения нужен публичный адрес. Минимальная конфигурация ограничивает раздельный доступ приложения и преподавателя. Проверена документация. [Тариф](https://timeweb.cloud/services/postgresql) · [Ограничения](https://timeweb.cloud/docs/dbaas/dbaas-create) |
| Onreza PostgreSQL | Российский DBaaS. Hobby включает кредит на расход ресурсов, хранение учитывается по объёму и времени | Есть внешний адрес с TLS. Штатная роль владельца не может создавать отдельные SQL-логины. Проверена документация. [Тарифы](https://onreza.ru/) · [Подключение и роли](https://docs.onreza.ru/integrations/postgresql/) |

В материалах ИТМО для Helios указан PostgreSQL. Личный доступ, текущие квоты, условия оплаты и возможность подключения из Onreza не подтверждены. Для развёртывания выбран Supabase, поскольку он позволяет выделить преподавателю собственный SQL-логин с правами на учебную таблицу и подключиться к ней извне. [Материалы ИТМО по Helios](https://se.ifmo.ru/documents/10180/1708895/prog2-04-24-se.pdf/3da4d8d1-d231-8759-a2a4-b29d9ae4de8c#page=15)
