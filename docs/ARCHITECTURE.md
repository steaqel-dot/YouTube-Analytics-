# KAIRO ANALYTICS — техническая архитектура

> Статус: **проект архитектуры (v0.2)**. Создан пустой Supabase-проект `kairo-analytics`;
> миграции ещё не применялись. Проект `taufik` не изменялся.

## Принятые решения (12.12.2026)

| Вопрос | Решение |
|---|---|
| Supabase | **Отдельный проект** `kairo-analytics`, ref `mikqsmpzwvsvccciffpa`, eu-central-1, план Free. URL: `https://mikqsmpzwvsvccciffpa.supabase.co` |
| Хостинг Mini App | **GitHub Pages** из этого репозитория (репозиторий публичный → весь код открыт; поэтому в репозитории **никогда** нет секретов, Telegram ID, ID канала и данных аналитики). Адрес: `https://steaqel-dot.github.io/YouTube-Analytics-/`. Pages не умеет SPA-fallback → в приложении hash-роутинг (`#/video/...`) |
| Монетизация | Неизвестна → запрашиваем scope `yt-analytics-monetary.readonly` и **определяем автоматически** пробой: если доходные метрики отдают ошибку — раздел «Доход» показывает «Канал не монетизирован / данные недоступны» |
| Google-аккаунт | Личный (не бренд-аккаунт) |
| Бюджет | **Ноль затрат.** Платный LLM не используется. «AI-аналитик» v1 = детерминированный движок инсайтов (правила + статистика: аномалии, тренды, сравнение с медианой канала, прогнозы). Подключение LLM — опционально позже, отдельным решением |
| Часовой пояс | `Asia/Almaty` (UTC+5) для отчётов и UI; границы суток YouTube Analytics — тихоокеанское время, это указывается в UI |
| Комментарии | По умолчанию **не сохраняем тексты**, только счётчики. Включается переключателем в настройках позже |

### Бесплатные лимиты и риски (честно)
- **Supabase Free:** 500 МБ БД (по оценке — хватит на годы истории одного канала),
  500 тыс. вызовов Edge Functions/мес (cron каждые 5 мин ≈ 9 тыс.), **нет автоматических бэкапов**,
  **проект приостанавливается после ~7 дней неактивности**. Учитывается ли активность от собственного
  `pg_cron` — **[проверить]**. Страховка: бесплатный scheduled workflow GitHub Actions раз в сутки
  вызывает health-эндпоинт `api` (внешний трафик). Бэкап: еженедельная выгрузка ключевых таблиц
  в приватное хранилище — отдельная задача Фазы 11 (не в публичный репозиторий!).
- **Google APIs:** бесплатно в пределах квоты (10 000 ед./сутки Data API).
- **GitHub Pages / Actions:** бесплатно для публичного репозитория.
- **Telegram Bot API:** бесплатно.
> Все утверждения о возможностях YouTube API, помеченные **[проверить]**, должны быть
> подтверждены пробными запросами к реальному каналу на Фазе 0 — до того, как UI начнёт
> их показывать.

---

## 0. Результаты аудита существующей инфраструктуры

### Репозиторий `YouTube-Analytics-`
- Один коммит, один файл `README.md` (пустой заголовок). Кода нет — начинаем с нуля.

### Supabase
Найден **один** проект: `taufik` (ref `udbtwcflipovbilyodlz`, eu-central-1, Postgres 17).
Это **рабочий проект ресторанной системы**, не связанный с YouTube:

| Что есть | Детали |
|---|---|
| Таблицы `public.*` | bookings, orders, menu_*, payments, staff_*, telegram_settings, customer_*, push_* и др. (≈30 таблиц, с данными) |
| Схема `backup_20261207` | резервная копия от 07.12 |
| Edge Functions (9) | `telegram-webhook`, `tg-app`, `tg-setup`, `create-order`, `create-booking`, `order-status`, `booking-status`, `send-notifications`, `sms-send` |
| Расширения | `pg_cron`, `pg_net`, `pgcrypto`, `supabase_vault`, `uuid-ossp` |
| Миграции | 25 штук, последняя `fix_tg_role_perms_search_path` |
| Cron | 5 задач |
| Telegram | собственный бот ресторана (свой webhook) |

**Вывод и рекомендация:** KAIRO ANALYTICS **не размещать** в проекте `taufik`.
Причины: общий `service_role`-ключ и общие секреты Edge Functions (компрометация одного
продукта = компрометация другого), общий лимит ресурсов/cron, риск конфликта имён функций
и миграций, другой Telegram-бот. Рекомендую **создать отдельный Supabase-проект
`kairo-analytics`** (в той же организации; на бесплатном плане допускается 2 активных проекта).
Альтернатива (хуже): отдельная схема `kairo` в `taufik` — только если создание второго проекта
невозможно. **Это решение за вами** (см. раздел 10).

> Важно про Free-план: бесплатные проекты приостанавливаются при длительной неактивности.
> Для продукта с ежедневной фоновой синхронизацией и историей рекомендован Pro-план
> (ежедневные бэкапы, отсутствие автопаузы). На старте можно работать на Free.

---

## 1. Общая архитектура

```
┌──────────────────────────── iPhone / Telegram ────────────────────────────┐
│  Telegram-бот @KairoAnalyticsBot  ──►  Mini App (WebView, HTTPS SPA)       │
│        ▲ отчёты, алерты                    │ initData в каждом запросе      │
└────────┼───────────────────────────────────┼──────────────────────────────┘
         │                                   ▼
         │                    ┌──────────────────────────────┐
         │                    │ Supabase Edge Function `api` │  ← единая точка входа
         │                    │  1) HMAC-проверка initData   │     фронтенда
         │                    │  2) user.id == OWNER_TG_ID   │
         │                    │  3) роутинг /overview, ...   │
         │                    └──────────────┬───────────────┘
         │                                   │ service_role (только сервер)
         │   ┌───────────────────────────────▼────────────────────────────────┐
         │   │ Postgres (схема kairo, RLS ON, никаких политик для anon/auth) │
         │   │  справочники · снапшоты · дневные метрики · разрезы · очереди │
         │   └──────▲──────────────────▲──────────────────▲───────────────────┘
         │          │                  │                  │
┌────────┴───────┐ ┌┴────────────────┐ ┌┴───────────────┐ ┌┴──────────────────┐
│ `tg-bot`       │ │ `sync-worker`   │ │ `oauth-google` │ │ `ai-analyst`      │
│ webhook бота,  │ │ очередь задач,  │ │ start/callback │ │ Claude API +      │
│ отправка       │ │ YouTube APIs,   │ │ PKCE, state,   │ │ инструменты-SQL   │
│ отчётов/алертов│ │ ретраи, квоты   │ │ шифрование     │ │ по своей БД       │
└────────────────┘ └──────▲──────────┘ └───────▲────────┘ └───────────────────┘
                          │ pg_cron + pg_net   │ редирект из Safari
                   ┌──────┴─────────┐   ┌──────┴──────────┐
                   │ YouTube Data   │   │ Google OAuth 2.0│
                   │ API v3         │   │ (accounts.      │
                   │ YouTube        │   │  google.com)    │
                   │ Analytics API  │   └─────────────────┘
                   │ YouTube        │
                   │ Reporting API  │
                   └────────────────┘
```

Ключевые принципы:
1. **Фронтенд никогда не обращается к БД напрямую** и не держит никаких ключей, кроме
   публичного URL функции `api`. Supabase anon key фронтенду не нужен.
2. **Все секреты** — только в Supabase Edge Function Secrets.
3. **Каждый запрос** к `api` проверяет подпись Telegram `initData` и сверяет `user.id`
   с `OWNER_TELEGRAM_ID`. Чужой Telegram ID → `403` + запись в `audit_log`.
4. **Данные только из реальных источников.** Каждая цифра в UI хранит: источник
   (Data API / Analytics API / Reporting API / расчёт), время получения, статус финальности.
   Если метрика недоступна — UI показывает «Недоступно» и причину из `metric_availability`.
5. **История**: всё, что YouTube не отдаёт задним числом, снимается регулярными снапшотами
   с первого дня подключения.

---

## 2. Технологический стек

| Слой | Выбор | Почему |
|---|---|---|
| Frontend | Vite + React 19 + TypeScript | быстрый билд, статический SPA для WebView |
| UI | Tailwind CSS + собственная дизайн-система (тёмная тема, токены, адаптация к `themeParams` Telegram) | премиальный вид без тяжёлых UI-китов |
| Графики | Apache ECharts (tree-shaken) | линии, области, heatmap, воронки, кривые удержания |
| Данные на клиенте | TanStack Query | кеш, ретраи, фоновые обновления |
| Telegram SDK | `@telegram-apps/sdk-react` (или `window.Telegram.WebApp`) | BackButton, haptics, safe area, theme, `openLink` |
| Хостинг фронтенда | GitHub Pages, деплой GitHub Actions (`actions/deploy-pages`) | бесплатно, HTTPS |
| Backend | Supabase Edge Functions (Deno, TypeScript) | рядом с БД, секреты на сервере |
| БД | Supabase Postgres 17, схема `kairo` | |
| Планировщик | `pg_cron` + `pg_net` → вызов `sync-worker` с секретным заголовком | уже знакомый паттерн |
| «AI»-аналитик v1 | Детерминированный движок инсайтов в Edge Function (без LLM, бесплатно) | LLM — опционально позже |
| CI/CD | GitHub Actions: lint/typecheck/test; деплой Edge Functions через Supabase CLI | разработка полностью с iPhone через Claude Code |

> Почему фронтенд не отдаётся из Edge Function: Supabase на стандартных доменах
> `*.supabase.co` отдаёт HTML из Edge Functions как `text/plain` **[проверить на
> текущей версии]**, а статический хостинг даёт CDN, preview-деплои и проще кешируется.

---

## 3. Структура репозитория

```
/
├── apps/
│   └── miniapp/                      # Telegram Mini App (SPA)
│       ├── index.html
│       ├── src/
│       │   ├── main.tsx
│       │   ├── app/                  # роутер, провайдеры, AuthGate
│       │   ├── lib/
│       │   │   ├── telegram.ts       # initData, theme, haptics, openLink
│       │   │   ├── api.ts            # fetch-клиент к Edge `api` (+ заголовок initData)
│       │   │   └── format.ts         # числа, длительности, проценты, даты (ru)
│       │   ├── design/               # токены, Card, KPI, Badge, Skeleton, EmptyState
│       │   ├── components/
│       │   │   ├── charts/           # LineChart, AreaCompare, Heatmap, Retention, Donut
│       │   │   ├── MetricValue.tsx   # значение + источник + свежесть + «Недоступно»
│       │   │   └── PeriodPicker.tsx
│       │   └── screens/
│       │       ├── Connect/          # подключение YouTube, статус OAuth
│       │       ├── Overview/         # сводка канала, KPI, сравнение периодов
│       │       ├── Content/          # список видео / Shorts / эфиры, сортировки
│       │       ├── Video/            # карточка видео: динамика, удержание, источники
│       │       ├── Audience/         # гео, возраст/пол, устройства, подписчики vs нет
│       │       ├── Traffic/          # источники трафика, поиск, внешние сайты
│       │       ├── Revenue/          # доход (только если доступно)
│       │       ├── Forecasts/        # прогнозы с интервалами
│       │       ├── Analyst/          # чат с AI-аналитиком
│       │       ├── Reports/          # архив автоотчётов
│       │       └── Settings/         # синхронизация, квоты, здоровье данных, доступность метрик
│       ├── vite.config.ts
│       └── package.json
│
├── supabase/
│   ├── config.toml
│   ├── migrations/                   # только аддитивные миграции схемы kairo
│   │   └── 2026XXXXXXXXXX_kairo_init.sql
│   ├── functions/
│   │   ├── _shared/
│   │   │   ├── telegram-auth.ts      # проверка initData (HMAC-SHA256), owner check
│   │   │   ├── crypto.ts             # AES-256-GCM для токенов
│   │   │   ├── google-oauth.ts       # обмен кода, refresh, single-flight
│   │   │   ├── youtube-data.ts       # клиент Data API v3 + учёт квоты
│   │   │   ├── youtube-analytics.ts  # клиент Analytics API v2
│   │   │   ├── youtube-reporting.ts  # клиент Reporting API
│   │   │   ├── http-retry.ts         # backoff + jitter, классификация ошибок
│   │   │   ├── db.ts                 # supabase-js с service_role
│   │   │   ├── telegram-bot.ts       # sendMessage/sendDocument
│   │   │   └── errors.ts             # типизированные ошибки, коды ответа
│   │   ├── api/                      # единый API для Mini App
│   │   ├── oauth-google/             # /start, /callback
│   │   ├── sync-worker/              # выполнение задач из очереди
│   │   ├── ai-analyst/               # чат + генерация инсайтов
│   │   ├── reports/                  # сбор и отправка отчётов
│   │   └── tg-bot/                   # webhook бота KAIRO
│   └── tests/                        # deno test: auth, crypto, retry, парсеры
│
├── packages/
│   └── shared/                       # общие TS-типы DTO и словарь метрик
│
├── docs/
│   ├── ARCHITECTURE.md               # этот документ
│   ├── SETUP_GOOGLE.md               # пошагово, с iPhone
│   ├── SETUP_TELEGRAM.md
│   └── METRICS.md                    # словарь метрик: источник, задержка, доступность
│
└── .github/workflows/
    ├── ci.yml                        # typecheck, lint, тесты
    └── deploy-functions.yml          # supabase functions deploy (по ручному запуску)
```

---

## 4. Backend: Edge Functions

### 4.1 `api` — единый API для Mini App
- `verify_jwt = false` (у нас своя аутентификация через Telegram), CORS только для домена Mini App.
- Заголовок `X-Telegram-Init-Data` в каждом запросе.
- Алгоритм проверки (официальный для Mini Apps):
  1. Разобрать `initData` как query string, извлечь `hash`.
  2. `data_check_string` = остальные пары `key=value`, отсортированные по ключу, через `\n`.
  3. `secret_key = HMAC_SHA256(key="WebAppData", msg=BOT_TOKEN)`.
  4. Сравнить `HMAC_SHA256(secret_key, data_check_string)` в hex с `hash` (constant-time).
  5. `auth_date` не старше `INITDATA_MAX_AGE` (например, 24 ч; иначе — «переоткройте приложение»).
  6. `user.id === OWNER_TELEGRAM_ID` → иначе `403`, запись в `audit_log` (без PII сверх id).
- Rate limit на уровне функции (простая таблица/счётчик) для защиты от перебора.
- Маршруты (черновик):
  `GET /me`, `GET /connection`, `POST /connection/start` (возвращает URL для `openLink`),
  `POST /connection/disconnect`, `GET /overview?from&to&compare`, `GET /videos?...`,
  `GET /videos/:id`, `GET /videos/:id/retention`, `GET /audience`, `GET /traffic`,
  `GET /revenue`, `GET /forecasts`, `GET /reports`, `GET /reports/:id`,
  `GET /sync/status`, `POST /sync/run` (ручной запуск), `GET /metrics/availability`,
  `POST /analyst/chat` (стрим), `GET/PUT /settings`.

### 4.2 `oauth-google` — подключение YouTube
**Критично для iPhone:** Google блокирует OAuth во встроенных WebView
(`disallowed_useragent`). Поэтому:
1. Mini App вызывает `POST /connection/start` → сервер создаёт `state` (32 байта случайно,
   хранится **хеш**), PKCE `code_verifier` (хранится зашифрованным), TTL 10 минут,
   привязка к Telegram ID владельца.
2. Mini App открывает URL через `Telegram.WebApp.openLink(url)` → Safari.
3. Пользователь входит в Google и **выбирает аккаунт/бренд-аккаунт, которому принадлежит
   канал KAIRO WORLD**.
4. Google редиректит на `https://<ref>.supabase.co/functions/v1/oauth-google/callback`.
5. Callback: проверяет `state` (одноразовый, не истёк), меняет `code` на токены с PKCE,
   проверяет, что выданы все обязательные scopes, вызывает `channels.list?mine=true`,
   убеждается, что канал ровно один и (если задан) совпадает с `EXPECTED_CHANNEL_ID`,
   шифрует `refresh_token` AES-256-GCM и сохраняет. Показывает страницу
   «Готово — вернитесь в Telegram» со ссылкой `https://t.me/<bot>/<app>`.
6. Параметры авторизации: `access_type=offline`, `prompt=consent`,
   `include_granted_scopes=true`, `code_challenge_method=S256`.

### 4.3 Безопасное обновление токенов
- `access_token` живёт ~1 ч; храним зашифрованно вместе с `expires_at`, обновляем за
  5 минут до истечения.
- **Single-flight:** обновление под `pg_advisory_xact_lock(hash('google_refresh'))`,
  чтобы параллельные воркеры не обновляли токен одновременно.
- `invalid_grant` (отзыв доступа, смена пароля, истечение) → `connection.status='revoked'`,
  все задачи синхронизации ставятся на паузу, владельцу уходит сообщение в Telegram
  «Требуется переподключение YouTube». Повторных попыток с тем же токеном не делаем.
- Ключ шифрования `TOKEN_ENCRYPTION_KEY` (32 байта, base64) — только в секретах функций,
  **не в БД**: дамп БД без ключа бесполезен. Предусмотрена ротация ключа (поле `key_version`).
- Отключение: `POST /connection/disconnect` → `https://oauth2.googleapis.com/revoke`,
  удаление токенов; по политике YouTube API — удаление авторизованных данных по запросу.

### 4.4 `sync-worker` — синхронизация
- Запускается `pg_cron` каждые 5 минут (и вручную из Mini App) через `pg_net` с заголовком
  `X-Cron-Secret`. Берёт до N задач: `select ... for update skip locked` (RPC `kairo.claim_jobs`).
- Укладывается в лимиты времени Edge Functions: каждая задача — короткий шаг
  (одна страница API / один отчёт), большие бэкфиллы дробятся на много задач.
- Идемпотентность: все записи — `upsert` по естественным ключам; у задачи `dedupe_key`.

**Типы задач и расписание (по умолчанию):**

| Задача | Частота | API | Стоимость квоты |
|---|---|---|---|
| `channel_snapshot` (подписчики, просмотры, кол-во видео) | каждый час | Data `channels.list` | 1 ед. |
| `video_inventory` (все загрузки через uploads-плейлист) | раз в 6 ч | Data `playlistItems.list` + `videos.list` | ~2 ед. на 50 видео |
| `video_snapshot_hot` (видео < 7 дней) | каждые 15–60 мин | Data `videos.list` (до 50 id за запрос) | 1 ед./50 видео |
| `video_snapshot_all` | раз в сутки | Data `videos.list` | 1 ед./50 видео |
| `analytics_channel_daily` (последние 7 дней — перезапись, т.к. данные дозреват) | раз в сутки + каждые 6 ч | Analytics `reports.query` | своя квота Analytics |
| `analytics_video_daily` | раз в сутки | Analytics | |
| `analytics_breakdowns` (гео, устройства, трафик, возраст/пол, тип контента) | раз в сутки | Analytics | |
| `analytics_retention` (по видео) | для новых видео — ежедневно 30 дней, далее еженедельно | Analytics | |
| `analytics_revenue` (только если подтверждена монетизация) | раз в сутки, перезапись 30 дней | Analytics | |
| `reporting_download` (охват: показы, CTR) | раз в сутки | Reporting API | |
| `backfill_*` | однократно после подключения | Analytics | дробится по месяцам |
| `comments_sync` (опционально, для AI-анализа тональности) | раз в 6 ч | Data `commentThreads.list` | 1 ед./страница |

**Квоты:** Data API по умолчанию — 10 000 ед./сутки, сброс в полночь по тихоокеанскому времени.
План выше расходует порядка сотен единиц в сутки. `search.list` (100 ед.) **не используется** —
список видео берётся из uploads-плейлиста. Каждый вызов пишется в `api_call_log` с
`quota_cost`; при достижении 80% дневного бюджета некритичные задачи откладываются.

### 4.5 Обработка ошибок и ретраи (`_shared/http-retry.ts`)

| Ответ | Действие |
|---|---|
| 401 | одно принудительное обновление токена → повтор; снова 401 → ошибка подключения |
| 400 `invalid_grant` (token endpoint) | `revoked`, пауза, уведомление владельца |
| 403 `quotaExceeded` / `dailyLimitExceeded` | все Data-задачи → `next_run_at` = ближайшая полночь PT |
| 403 `rateLimitExceeded` / `userRateLimitExceeded`, 429 | экспоненциальный backoff с jitter (1с·2ⁿ, максимум 15 мин), учёт `Retry-After` |
| 5xx, сетевые ошибки, таймаут | backoff, до `max_attempts` (по умолчанию 6) → `failed` + алерт |
| 400 от Analytics (неподдерживаемая метрика/комбинация измерений) | **не ретраить**; записать в `metric_availability` как `unsupported` с текстом ошибки |
| 403 `forbidden` на доходных метриках | `metric_availability = requires_monetization/scope` |

### 4.6 `ai-analyst`

> **v1 (бесплатно):** движок инсайтов без LLM — правила и статистика поверх таблиц `kairo`,
> результат пишется в `ai_insights` с доказательствами (`evidence`). Описание ниже — вариант
> с LLM на будущее, включается только по отдельному решению владельца.

- Claude API, модель `claude-opus-5-5`, адаптивное мышление, стриминг ответа в Mini App.
- **Модель не получает «сырых» доступов и не придумывает числа:** ей даются только
  инструменты-функции, выполняющие заранее написанные параметризованные запросы к схеме `kairo`
  (`get_channel_summary(from,to)`, `compare_periods`, `get_top_videos(metric,from,to,limit)`,
  `get_video_timeseries(video_id)`, `get_breakdown(dimension,from,to)`, `get_retention(video_id)`,
  `get_forecast(metric)`, `get_metric_availability()`).
- Системная инструкция: каждое число в ответе — только из результатов инструментов; если
  данных нет — сказать прямо; указывать период и источник.
- Журнал: `ai_conversations`, `ai_messages` (вкл. вызовы инструментов и расход токенов).
- Включается серверный fallback-механизм на случай отказа модели (`fallbacks: "default"`).
- Почему Messages API + свой цикл, а не Managed Agents: инструменты — это запросы к нашей БД
  внутри Edge Function, нужен полный контроль и журналирование; хостить контейнер не требуется.
- Ключ `ANTHROPIC_API_KEY` — только в секретах функций. Тарифицируется отдельно от подписки Claude.

### 4.7 `reports` и `tg-bot`
- Отчёты: ежедневный (кратко), еженедельный, ежемесячный. Генерируются из БД
  детерминированно (цифры), AI добавляет только интерпретацию поверх готовых чисел.
- Отправка через Bot API `sendMessage` (HTML-разметка) + кнопка «Открыть в KAIRO»
  (`web_app` button). Позже — PDF/PNG-графики.
- Алерты: аномалии (например, просмотры видео за час > прогноз + 3σ), отзыв OAuth,
  провал синхронизации > N часов, превышение квоты.
- `tg-bot` webhook проверяет заголовок `X-Telegram-Bot-Api-Secret-Token`, отвечает **только**
  владельцу; остальным — молчание/вежливый отказ, событие в `audit_log`.

---

## 5. Данные YouTube: что доступно, а что нет

### 5.1 API и OAuth scopes

| API | Назначение |
|---|---|
| **YouTube Data API v3** | метаданные канала/видео/плейлистов, публичные счётчики (просмотры, лайки, комментарии, подписчики), комментарии |
| **YouTube Analytics API v2** (`youtubeAnalytics.reports.query`) | дневные метрики канала/видео, разрезы (гео, устройства, трафик, демография, тип контента), удержание, доход |
| **YouTube Reporting API v1** | массовые ежедневные CSV-отчёты, в т.ч. отчёты охвата (показы значков и CTR) **[проверить доступность для канала]** |

| Scope | Обязательность | Зачем |
|---|---|---|
| `https://www.googleapis.com/auth/youtube.readonly` | обязательно | Data API для своего канала |
| `https://www.googleapis.com/auth/yt-analytics.readonly` | обязательно | Analytics API и Reporting API |
| `https://www.googleapis.com/auth/yt-analytics-monetary.readonly` | только если канал в Партнёрской программе | доходные метрики |
| `openid`, `email` | опционально | показать, каким Google-аккаунтом выполнено подключение |

Никаких scopes на запись (`youtube`, `youtube.force-ssl`) не запрашиваем.

### 5.2 Честная карта метрик (заполняется пробой на Фазе 0)

| Метрика | Источник | Особенности |
|---|---|---|
| Просмотры, время просмотра, средняя длительность и % просмотра | Analytics | задержка обычно 1–3 дня; последние дни дозревают → перезапись |
| Подписки получено/потеряно | Analytics | точные значения по дням |
| Подписчики (текущее число) | Data API `channels.list` | **округлено** до 3 значащих цифр; точная динамика — через gained/lost |
| Лайки, дизлайки, комментарии, репосты, добавления в плейлисты | Analytics (по дням) / Data (текущие лайки и комментарии) | публичный счётчик дизлайков в Data API недоступен; в Analytics владельцу — доступен **[проверить]** |
| Гео, устройства, ОС, источники трафика, детали трафика, место воспроизведения | Analytics | часть комбинаций измерений не поддерживается |
| Возраст/пол | Analytics | возвращается в % от просмотров; при малом объёме данные скрываются |
| Shorts vs видео vs эфиры | Analytics, измерение `creatorContentType` **[проверить]** | |
| Удержание аудитории (кривая) | Analytics: `elapsedVideoTimeRatio` + `audienceWatchRatio`, `relativeRetentionPerformance` | по одному видео за запрос |
| Показы значков и CTR | **Не в Analytics API.** Reporting API, отчёты охвата **[проверить]** | если недоступно — UI честно показывает «Недоступно через API» |
| Доход, RPM, CPM | Analytics + monetary scope | только для монетизированного канала |
| Реальное время (последние 48 ч / 60 мин из Studio) | **Недоступно в API** | заменяем собственными почасовыми снапшотами публичных счётчиков (это реальные данные, но другой природы — так и подписываем) |
| Уникальные зрители, «вернувшиеся зрители», «когда зрители на YouTube» | **Недоступно в публичном API** **[проверить]** | помечается как недоступное |

Каждая метрика в UI отображается через компонент `MetricValue`, который знает источник,
время обновления, «предварительные данные» (не финализированы) и статус недоступности.

### 5.3 Политики YouTube API
- Хранение данных собственного канала, полученных по авторизации владельца, допустимо, пока
  авторизация действует; при отзыве — удаление по запросу. Регулярно освежаем данные.
- Для увеличения квоты потребуется аудит соответствия YouTube API Services — на старте не нужен.

---

## 6. Схема базы данных (схема `kairo`)

Принципы: отдельная схема, RLS включён на всех таблицах, **политик для `anon`/`authenticated`
нет** (доступ только через `service_role` из Edge Functions), отзыв `usage` на схему у `anon`
и `authenticated`. Миграции только аддитивные. Временные ряды — с индексами по
`(сущность, дата)`; объёмы одного канала невелики, партиционирование не требуется
(вернуться к вопросу при > 50 млн строк).

### 6.1 Доступ, подключение, безопасность

```sql
kairo.app_settings (                -- одна строка
  id smallint primary key default 1 check (id = 1),
  timezone text not null default 'Asia/Almaty',
  report_daily_enabled bool default true,  report_daily_time time default '09:00',
  report_weekly_enabled bool default true, report_weekly_dow smallint default 1,
  report_monthly_enabled bool default true,
  alert_rules jsonb not null default '{}',
  updated_at timestamptz not null default now()
)

kairo.google_connections (
  id uuid pk, status text check (status in ('active','revoked','error')),
  google_sub text, google_email text,
  granted_scopes text[] not null,
  refresh_token_enc bytea not null, refresh_token_iv bytea not null,
  access_token_enc bytea, access_token_iv bytea, access_token_expires_at timestamptz,
  key_version smallint not null default 1,
  last_refreshed_at timestamptz, last_error text,
  created_at timestamptz, revoked_at timestamptz
)
-- частичный уникальный индекс: не более одного active-подключения

kairo.oauth_states (
  state_hash bytea pk, code_verifier_enc bytea, code_verifier_iv bytea,
  telegram_user_id bigint not null, expires_at timestamptz not null, used_at timestamptz
)

kairo.audit_log (
  id bigserial pk, at timestamptz default now(),
  event text not null,              -- auth_denied, oauth_connected, oauth_revoked, sync_failed, ...
  telegram_user_id bigint, details jsonb
)
```

### 6.2 Справочники YouTube

```sql
kairo.channels (
  channel_id text pk,               -- UC...
  connection_id uuid references kairo.google_connections,
  title text, handle text, custom_url text, description text,
  published_at timestamptz, country text, default_language text,
  uploads_playlist_id text, thumbnails jsonb,
  monetization_status text,         -- unknown | monetized | not_monetized (по факту ответов API)
  raw jsonb, updated_at timestamptz
)

kairo.videos (
  video_id text pk, channel_id text references kairo.channels,
  title text, description text, published_at timestamptz,
  duration_seconds int, content_type text,   -- video | short | live | premiere | unknown
  content_type_source text,                  -- analytics | heuristic
  privacy_status text, tags text[], category_id text, default_language text,
  thumbnails jsonb, live_details jsonb, raw jsonb,
  first_seen_at timestamptz, updated_at timestamptz, removed_at timestamptz
)
```

### 6.3 История (снапшоты публичных счётчиков — Data API, не восстанавливаются задним числом)

```sql
kairo.channel_snapshots (
  channel_id text, captured_at timestamptz,
  subscriber_count bigint, view_count bigint, video_count int, hidden_subscriber_count bool,
  primary key (channel_id, captured_at)
)

kairo.video_snapshots (
  video_id text, captured_at timestamptz,
  view_count bigint, like_count bigint, comment_count bigint,
  primary key (video_id, captured_at)
)
-- + BRIN-индекс по captured_at; политика прореживания: почасовые точки старше 90 дней
--   агрегируются в дневные (не удаляются без отдельного решения владельца)
```

### 6.4 Аналитика (Analytics API — восстанавливается задним числом, перезаписывается при дозревании)

```sql
kairo.channel_daily (
  channel_id text, date date,
  views bigint, engaged_views bigint,
  estimated_minutes_watched numeric, average_view_duration numeric, average_view_percentage numeric,
  subscribers_gained int, subscribers_lost int,
  likes int, dislikes int, comments int, shares int,
  videos_added_to_playlists int, videos_removed_from_playlists int,
  -- доход: NULL = недоступно (не ноль!)
  estimated_revenue numeric, estimated_ad_revenue numeric, gross_revenue numeric,
  cpm numeric, playback_based_cpm numeric, monetized_playbacks bigint,
  fetched_at timestamptz not null, is_final bool not null default false,
  primary key (channel_id, date)
)

kairo.video_daily (          -- те же столбцы метрик
  video_id text, date date, ...,
  fetched_at timestamptz, is_final bool,
  primary key (video_id, date)
)

kairo.breakdowns (           -- универсальная таблица разрезов
  id bigserial pk,
  scope text check (scope in ('channel','video')), scope_id text,
  dimension text,            -- country | deviceType | operatingSystem | insightTrafficSourceType
                             -- | insightTrafficSourceDetail | ageGroup_gender | subscribedStatus
                             -- | creatorContentType | playbackLocationType | sharingService ...
  dimension_value text,
  period_start date, period_end date,     -- для дневных разрезов start = end
  metrics jsonb not null,                 -- {"views":..., "estimatedMinutesWatched":...}
  fetched_at timestamptz,
  unique (scope, scope_id, dimension, dimension_value, period_start, period_end)
)

kairo.video_retention (
  video_id text, period_start date, period_end date,
  elapsed_ratio numeric,                  -- 0.00..1.00 (шаг 0.01)
  audience_watch_ratio numeric, relative_retention_performance numeric,
  fetched_at timestamptz,
  primary key (video_id, period_start, period_end, elapsed_ratio)
)

kairo.reach_daily (          -- из Reporting API, если доступно
  video_id text, date date,
  impressions bigint, impressions_ctr numeric,
  source_report text, fetched_at timestamptz,
  primary key (video_id, date)
)

kairo.reporting_jobs (       -- задания Reporting API и скачанные файлы
  report_type_id text pk, job_id text, created_at timestamptz,
  last_downloaded_report_id text, last_downloaded_at timestamptz
)

kairo.comments (             -- опционально, для AI-анализа
  comment_id text pk, video_id text, parent_id text,
  author_channel_id text, author_display_name text,
  text text, like_count int, published_at timestamptz, updated_at timestamptz, fetched_at timestamptz
)
```

### 6.5 Честность и эксплуатация

```sql
kairo.metric_availability (
  metric_key text pk,                    -- 'impressions_ctr', 'estimated_revenue', ...
  status text check (status in ('available','unavailable','requires_monetization',
                                'requires_scope','not_in_api','unsupported','unverified')),
  source text, reason text, last_checked_at timestamptz
)

kairo.sync_jobs (
  id bigserial pk, job_type text not null, params jsonb not null default '{}',
  dedupe_key text unique,
  status text check (status in ('queued','running','succeeded','failed','paused')),
  priority smallint default 5, attempts int default 0, max_attempts int default 6,
  next_run_at timestamptz default now(), locked_at timestamptz, locked_by text,
  last_error text, created_at timestamptz, finished_at timestamptz
)

kairo.api_call_log (
  id bigserial pk, called_at timestamptz default now(),
  api text,  endpoint text, quota_cost int, http_status int,
  error_reason text, duration_ms int, job_id bigint
)
-- + view kairo.quota_usage_today (сумма quota_cost за текущие сутки по America/Los_Angeles)

kairo.data_freshness (view)  -- последнее обновление по каждому типу данных, для экрана «Здоровье данных»
```

### 6.6 AI, прогнозы, отчёты

```sql
kairo.forecasts (
  id bigserial pk, target_scope text, target_id text, metric text,
  model text,                -- 'ets_weekly', 'linear_trend', ...
  generated_at timestamptz, training_from date, training_to date,
  horizon_days int, points jsonb,   -- [{date, yhat, lo80, hi80, lo95, hi95}]
  backtest_mape numeric             -- качество прогноза на отложенной выборке
)

kairo.ai_conversations (id uuid pk, title text, created_at timestamptz)
kairo.ai_messages (
  id bigserial pk, conversation_id uuid, role text,
  content jsonb, model text, input_tokens int, output_tokens int, created_at timestamptz
)
kairo.ai_insights (
  id bigserial pk, kind text, period_start date, period_end date,
  body text, evidence jsonb,        -- на какие запросы/цифры опирается
  created_at timestamptz
)

kairo.reports (
  id bigserial pk, kind text check (kind in ('daily','weekly','monthly','custom')),
  period_start date, period_end date,
  data jsonb not null,              -- детерминированные цифры
  narrative text,                   -- текст AI поверх цифр
  status text, generated_at timestamptz,
  delivered_at timestamptz, telegram_message_id bigint, error text
)
```

### 6.7 Функции БД (RPC, `security definer`, `search_path` зафиксирован)
- `kairo.claim_jobs(worker text, max int)` — выдача задач с `skip locked`.
- `kairo.enqueue_job(type, params, dedupe_key, run_at)`.
- `kairo.period_summary(from, to)` / `kairo.compare_periods(...)` — агрегаты для Overview.
- Выполнение разрешено только роли `service_role`.

---

## 7. Прогнозы и аналитика поверх данных
- Прогнозы считаются в `sync-worker` (TypeScript) по дневной истории из `channel_daily` /
  `video_daily`: экспоненциальное сглаживание с недельной сезонностью (Holt-Winters) +
  интервалы; для молодых видео — кривая накопления по аналогам с канала.
- Минимум истории для прогноза (например, 28 дней) — иначе UI пишет «Недостаточно данных».
- Каждый прогноз хранит качество на бэктесте (MAPE) и явно маркируется как оценка.
- Аномалии: отклонение факта от прогнозного интервала → `alert`.

---

## 8. Настройки Google Cloud (пошагово, всё делается в Safari на iPhone)

1. **console.cloud.google.com** → создать проект `kairo-analytics`.
2. **APIs & Services → Library** → включить:
   - YouTube Data API v3
   - YouTube Analytics API
   - YouTube Reporting API
3. **Google Auth Platform → Branding / Audience (OAuth consent screen):**
   - User type: **External**; название `KAIRO Analytics`, support email, developer email.
   - **Data access (Scopes):** добавить `youtube.readonly`, `yt-analytics.readonly`,
     `yt-analytics-monetary.readonly` (монетизация определится автоматически).
   - **Test users:** добавить Google-аккаунт владельца канала.
   - **Важно:** в статусе *Testing* refresh-токены для внешних приложений истекают через
     **7 дней** → постоянная синхронизация сломается. Для личного использования переведите
     приложение в **In production** («Publish app»). Без верификации Google покажет экран
     «Приложение не проверено» → «Дополнительно» → «Перейти». Это допустимо для личного
     приложения (лимит 100 пользователей неверифицированного приложения нас не касается).
4. **Clients (Credentials) → Create OAuth client ID** → тип **Web application**:
   - Authorized redirect URI: `https://<SUPABASE_REF>.supabase.co/functions/v1/oauth-google/callback`
   - JavaScript origins не нужны.
5. Client ID и Client Secret **не присылайте в чат** — внесите их в
   Supabase Dashboard → Edge Functions → Secrets (см. раздел 9).
6. **Quotas:** убедиться, что у YouTube Data API v3 лимит 10 000 ед./сутки.
7. Канал на личном аккаунте — при подключении выбрать этот аккаунт. Backend проверит
   `channel_id` и откажет, если подключён не тот канал.

## 9. Настройки Telegram

1. **@BotFather → /newbot** → новый бот (например, `KairoAnalyticsBot`). Не использовать
   бот ресторана. Токен — сразу в секреты Supabase, не в чат.
2. **@BotFather → /mybots → бот → Bot Settings → Configure Mini App → Enable** →
   URL фронтенда `https://steaqel-dot.github.io/YouTube-Analytics-/`. Опционально **/newapp** для ссылки вида `t.me/<bot>/<app>`.
3. **Menu Button** → «KAIRO» → тот же URL.
4. `/setprivacy` — оставить включённым; `/setjoingroups` → Disable (бот только для лички).
5. Узнать свой Telegram ID (например, бот после первого деплоя в dev-режиме отвечает на
   `/start` вашим ID; либо @userinfobot) → секрет `OWNER_TELEGRAM_ID`.
6. Нажать `/start` у бота — иначе бот не сможет присылать вам отчёты.
7. Webhook ставится автоматически функцией настройки: `setWebhook` с `secret_token`,
   `allowed_updates=["message","callback_query"]`.

### Секреты Edge Functions (Supabase → Project → Edge Functions → Secrets)

| Секрет | Откуда |
|---|---|
| `TELEGRAM_BOT_TOKEN` | @BotFather |
| `TELEGRAM_WEBHOOK_SECRET` | случайная строка (генерируется) |
| `OWNER_TELEGRAM_ID` | ваш числовой ID |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google Cloud |
| `GOOGLE_REDIRECT_URI` | URL callback |
| `EXPECTED_CHANNEL_ID` | ID канала KAIRO WORLD (`UC...`) |
| `TOKEN_ENCRYPTION_KEY` | 32 случайных байта, base64 |
| `CRON_SECRET` | случайная строка |
| `MINIAPP_ORIGIN` | домен фронтенда, для CORS |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | выставляются Supabase автоматически |

---

## 10. Пошаговый план разработки

Каждая фаза закрывается только после **проверки на реальных данных**, с явным списком
«проверено / не проверено». Миграции применяются только после вашего подтверждения.

| Фаза | Содержание | Критерий готовности |
|---|---|---|
| **0. Решения и окружение** | Отдельный Supabase-проект; Google Cloud; бот; GitHub Pages; секреты; GitHub Actions | все секреты заданы; бот отвечает |
| **1. Фундамент** | Миграция схемы `kairo` (аддитивная), `_shared` (auth, crypto, retry), функция `api` с `/me`, каркас Mini App + AuthGate, дизайн-токены | Mini App открывается из бота; поддельный/чужой `initData` → 403 (тесты) |
| **2. OAuth** | `oauth-google` start/callback, PKCE, шифрование, refresh single-flight, disconnect, экран «Подключение» | реальный канал подключён; токен обновляется; отзыв доступа корректно обработан |
| **3. Проба доступности** | Скрипт-проба всех метрик/измерений на вашем канале → `metric_availability` + `docs/METRICS.md` | таблица доступности заполнена реальными ответами API |
| **4. Синхронизация** | Очередь, `sync-worker`, cron, справочники, снапшоты, учёт квоты, экран «Синхронизация/здоровье данных» | 48 ч стабильной работы, квота в норме, ошибки видны |
| **5. Analytics + бэкфилл** | Дневные метрики канала/видео, разрезы, удержание, бэкфилл всей истории | суммы сверены с YouTube Studio за 3 периода (расхождения задокументированы) |
| **6. Дашборд v1** | Overview, Content, Video detail, сравнение периодов | все цифры с источником и свежестью |
| **7. Дашборд v2** | Audience, Traffic, Revenue (если доступно), Reporting API (показы/CTR — если доступно) | недоступное явно помечено |
| **8. Прогнозы и алерты** | Holt-Winters, бэктест, аномалии, уведомления в бот | MAPE на бэктесте показан в UI |
| **9. Аналитик-инсайты** | Движок правил и статистики (без LLM), экран инсайтов с доказательствами | каждый инсайт ссылается на конкретные строки данных |
| **10. Автоотчёты** | Ежедневный/еженедельный/ежемесячный отчёт в Telegram, архив | 2 недели доставки по расписанию |
| **11. Укрепление** | Security review, advisors Supabase, бэкапы, ротация ключа, нагрузочные сценарии | чек-лист безопасности закрыт |

### Как это разрабатывается с iPhone
- Вы ставите задачи Claude Code (облачные сессии) → код коммитится в GitHub в ветку
  `claude/...` → GitHub Actions проверяют типы и тесты.
- Фронтенд: GitHub Actions собирает и публикует на GitHub Pages после слияния в `main`
  (preview-окружений у Pages нет; для проверки до слияния — ручной запуск workflow).
- Edge Functions: деплой через Supabase MCP-инструменты из сессии Claude или через
  workflow `deploy-functions.yml` (нужен `SUPABASE_ACCESS_TOKEN` в GitHub Secrets).
- Миграции БД: только после вашего явного «да», только аддитивные; перед любой
  нетривиальной миграцией — снимок схемы.

---

## 11. Открытые решения

Все решения первого круга приняты (см. начало документа). Осталось:
1. Разрешение применить первую миграцию `supabase/migrations/20261212190000_kairo_init.sql`
   в проекте `kairo-analytics`.
