# MineRise Donate

Красивый сайт доната для Minecraft: витрина рангов Lord, Angel, God, Divinity, оплата через mock-режим или ЮKassa, логи покупок, админ-панель, режим техработ и автоматическая выдача через Minecraft RCON.

## Что внутри

- Публичная витрина доната: `http://localhost:3000`
- Админ-панель: `http://localhost:3000/admin`
- Покупки и аудит: `data/store.json`
- Реальная касса: `PAYMENT_PROVIDER=yookassa`
- Локальная тестовая оплата: `PAYMENT_PROVIDER=mock`
- Автовыдача: RCON-команды LuckPerms вида `lp user {player} parent add {rank}`
- Защита: HTTP security headers, SameSite HttpOnly cookies, CSRF, лимиты запросов, scrypt-хеш пароля, проверка платежа перед выдачей

## Локальный запуск на Windows

1. Открой PowerShell в папке проекта:

   ```powershell
   cd C:\Users\danil\Documents\minecraft-donate-site
   ```

2. Скопируй пример настроек:

   ```powershell
   Copy-Item .env.example .env
   ```

3. Открой `.env` и поменяй минимум:

   ```env
   SESSION_SECRET=очень-длинная-случайная-строка
   ADMIN_USERNAME=admin
   ADMIN_PASSWORD=твой-сложный-пароль
   PAYMENT_PROVIDER=mock
   ```

4. Запусти сайт:

   ```powershell
   npm.cmd start
   ```

5. Открой:

   - Сайт: `http://localhost:3000`
   - Админка: `http://localhost:3000/admin`

В mock-режиме после нажатия "Перейти к оплате" откроется тестовая страница оплаты. Она не списывает деньги, но полностью проверяет создание заказа, логирование и выдачу.

## Подключение Minecraft RCON

1. В `server.properties` Minecraft-сервера включи RCON:

   ```properties
   enable-rcon=true
   rcon.port=25575
   rcon.password=СЛОЖНЫЙ_ПАРОЛЬ
   ```

2. Установи LuckPerms или поменяй команды выдачи в `src/config.js`.

3. В `.env` сайта включи RCON:

   ```env
   RCON_ENABLED=true
   RCON_HOST=127.0.0.1
   RCON_PORT=25575
   RCON_PASSWORD=СЛОЖНЫЙ_ПАРОЛЬ
   ```

Если RCON выключен, оплаченные заказы попадут в очередь. В админке можно нажать "Повтор" после настройки RCON.

## Подключение ЮKassa

1. В `.env` поставь:

   ```env
   PAYMENT_PROVIDER=yookassa
   BASE_URL=https://your-domain.ru
   YOOKASSA_SHOP_ID=идентификатор_магазина
   YOOKASSA_SECRET_KEY=секретный_ключ
   YOOKASSA_VERIFY_PAYMENT=true
   ```

2. В личном кабинете ЮKassa добавь HTTP-уведомление:

   ```text
   https://your-domain.ru/api/webhooks/yookassa
   ```

3. Событие для выдачи доната:

   ```text
   payment.succeeded
   ```

4. Для чеков 54-ФЗ можно включить:

   ```env
   YOOKASSA_RECEIPTS_ENABLED=true
   YOOKASSA_VAT_CODE=1
   ```

По документации ЮKassa платеж создается через `/v3/payments` с `Idempotence-Key`, `capture: true`, `confirmation.type: redirect` и `metadata.orderId`. Вебхук `payment.succeeded` обрабатывается только после проверки текущего статуса платежа у ЮKassa. Ссылки: [процесс платежа](https://yookassa.ru/developers/payment-acceptance/getting-started/payment-process), [входящие уведомления](https://yookassa.ru/developers/using-api/webhooks).

## Режим техработ

1. Зайди в `/admin`.
2. Включи переключатель "Режим техработ".
3. Выбери причину:
   - В разработке
   - Технические работы
   - Обновление сервера
   - Проверка безопасности
4. Напиши сообщение и нажми "Сохранить".

Когда режим включен, новые покупки блокируются, а на сайте появляется баннер с причиной.

## Добавление игроков вручную

В админке есть блок "Добавить пользователя":

1. Введи ник Minecraft.
2. Выбери ранг: Lord, Angel, God или Divinity.
3. При необходимости напиши комментарий.
4. Если RCON уже настроен, включи "Сразу отправить команду выдачи через RCON".
5. Нажми "Добавить".

Если RCON выключен, игрок попадет в очередь. После включения RCON нажми "Выдать" в списке игроков.

## Бот для ошибок выдачи прав

Сайт умеет пинговать администрацию, если RCON-команда выдачи прав упала с ошибкой. Очередь при выключенном RCON не считается ошибкой.

Telegram:

```env
ADMIN_ALERTS_ENABLED=true
ADMIN_ALERT_PROVIDER=telegram
TELEGRAM_BOT_TOKEN=123456:token
TELEGRAM_CHAT_ID=123456789
```

Discord webhook:

```env
ADMIN_ALERTS_ENABLED=true
ADMIN_ALERT_PROVIDER=discord
DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/...
```

Любой свой webhook:

```env
ADMIN_ALERTS_ENABLED=true
ADMIN_ALERT_PROVIDER=webhook
ADMIN_ALERT_WEBHOOK_URL=https://example.com/admin-alert
```

После настройки перезапусти сайт и нажми в админке "Проверить бота". При ошибке выдачи бот отправит ник, донат, ID заказа или пользователя, RCON-команду и текст ошибки.

## Запуск на Linux-сервере

1. Установи Node.js 20 или новее.

2. Скопируй проект на сервер:

   ```bash
   scp -r minecraft-donate-site user@server:/var/www/minecraft-donate-site
   ```

3. На сервере:

   ```bash
   cd /var/www/minecraft-donate-site
   cp .env.example .env
   nano .env
   npm start
   ```

4. Для постоянного запуска через systemd создай файл:

   ```ini
   [Unit]
   Description=MineRise Donate
   After=network.target

   [Service]
   WorkingDirectory=/var/www/minecraft-donate-site
   ExecStart=/usr/bin/node src/server.js
   Restart=always
   Environment=NODE_ENV=production

   [Install]
   WantedBy=multi-user.target
   ```

5. Сохрани его как `/etc/systemd/system/minerise-donate.service`, затем:

   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now minerise-donate
   sudo systemctl status minerise-donate
   ```

## Nginx reverse proxy

```nginx
server {
    listen 80;
    server_name your-domain.ru;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

После выпуска HTTPS-сертификата поставь в `.env`:

```env
NODE_ENV=production
BASE_URL=https://your-domain.ru
TRUST_PROXY=true
```

## Важные правила безопасности

- Не выкладывай `.env` и `data/store.json` в публичный репозиторий.
- Меняй `SESSION_SECRET` и `ADMIN_PASSWORD` перед реальным запуском.
- Для ЮKassa оставляй `YOOKASSA_VERIFY_PAYMENT=true`.
- Для дополнительной защиты вебхука можно включить `YOOKASSA_IP_ALLOWLIST=true`, если сайт видит реальный IP ЮKassa, а не IP прокси.
- RCON-порт не должен быть открыт в интернет. Держи его только на localhost или во внутренней сети.
- Перед приемом реальных платежей проверь юридические настройки кассы, чеки, оферту и правила возврата.
