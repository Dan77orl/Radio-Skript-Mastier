# Деплой Radioscripter на свой сервер (VPS)

Схема рассчитана на то, что на одном сервере живёт несколько проектов
(Radioscripter, park-rest, RentalAssist, Ruwave, Stay Property):
каждый проект — свой `docker compose` со своим Postgres, а наружу всех
выпускает один общий реверс-прокси **Caddy** (автоматический HTTPS).

## 1. Разовая подготовка сервера (Ubuntu/Debian)

```bash
# Docker + compose
curl -fsSL https://get.docker.com | sh

# Caddy (общий реверс-прокси для всех проектов)
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install -y caddy
```

`/etc/caddy/Caddyfile` — по блоку на проект, например:

```
radioscripter.example.com {
    reverse_proxy 127.0.0.1:5100
}
parkrest.example.com {
    reverse_proxy 127.0.0.1:5101
}
rentalassist.example.com {
    reverse_proxy 127.0.0.1:5102
}
```

После правок: `sudo systemctl reload caddy`. DNS-запись домена (A-запись)
должна указывать на IP сервера — HTTPS-сертификат Caddy получит сам.

## 2. Первый деплой Radioscripter

```bash
cd /opt && sudo mkdir -p apps && sudo chown $USER apps && cd apps
git clone https://github.com/Dan77orl/Radio-Skript-Mastier.git radioscripter
cd radioscripter
cp .env.example .env
nano .env        # POSTGRES_PASSWORD, SESSION_SECRET (openssl rand -hex 32), ADMIN_EMAILS, APP_PORT
docker compose build app
# накатить схему БД (drizzle-kit push — миграции в проекте не используются)
docker compose run --rm app npx drizzle-kit push
docker compose up -d
```

Проверка: `curl -I http://127.0.0.1:5100` → должен ответить сервер.

## 3. Перенос данных с Replit (production-база)

На Replit **две** базы: dev (Shell) и prod (деплой radio-skript-mastier.replit.app).
Нужен `DATABASE_URL` именно **production**-базы (Replit → Database → Production →
connection string).

```bash
# на сервере (клиент postgres 16 есть внутри контейнера db)
docker compose exec db pg_dump "<REPLIT_PROD_DATABASE_URL>" \
  --no-owner --no-privileges -Fc -f /tmp/replit-prod.dump
docker compose exec db pg_restore -U radioscripter -d radioscripter \
  --no-owner --no-privileges --clean --if-exists /tmp/replit-prod.dump
docker compose restart app
```

Таблица `session` пересоздастся сама (`createTableIfMissing`), старые сессии
не переносятся — пользователи просто залогинятся заново.

Файлы аудио у приложения хранятся в облаке (Яндекс.Диск / Google Drive,
настройки per-user), поэтому с диска Replit переносить нечего, кроме
`public/uploads`, если там что-то есть.

## 4. Обновление версии

Схему накатываем ДО того, как поднять новый контейнер: `run --rm` запускает
новый образ разово, пока старый продолжает работать. Новые колонки старому
коду не мешают, а новый код стартует уже на готовой схеме — без минуты
ошибок «column … does not exist».

```bash
cd /opt/apps/radioscripter
# код на сервер — rsync с машины разработчика (git на сервере нет):
#   rsync -az --checksum --exclude node_modules --exclude dist --exclude .git \
#     --exclude .env --exclude '.env.*' --exclude data --exclude public/audio \
#     --exclude public/uploads --exclude seed-prod.dump --exclude attached_assets \
#     --exclude .claude --exclude .agents ./ root@<сервер>:/opt/apps/radioscripter/
docker compose build app
docker compose run --rm app npx drizzle-kit push   # если менялась схема
docker compose up -d app
```

`drizzle-kit` лежит в обычных зависимостях (не dev) именно для этого: образ
ставит только `--omit=dev`, и dev-пакета в нём не было бы. Если push
спрашивает подтверждение про потерю данных — прочитать, что именно он хочет
удалить, прежде чем соглашаться.

## Заметки

- Приложение слушает порт 5000 внутри контейнера; наружу он проброшен только
  на `127.0.0.1:$APP_PORT` — в интернет его выпускает Caddy.
- ffmpeg/ffprobe установлены в образ (нужны для склейки многоголосых роликов).
- API-ключи (Anthropic, ElevenLabs, Gemini и т.д.) задаются per-user в админке
  и хранятся в БД — переедут вместе с дампом. Переменные в `.env` — только
  серверные фолбэки, можно оставить пустыми.
- Реплитовский AI-гейтвей (`AI_INTEGRATIONS_*_BASE_URL`) на своём сервере не
  существует — эти `*_BASE_URL` переменные задавать НЕ нужно, тогда SDK ходят
  напрямую в Google/OpenAI/Anthropic со своими ключами.
