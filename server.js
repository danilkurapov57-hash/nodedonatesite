const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");
const config = require("./config");
const db = require("./db");
const { alertStatus, notifyDeliveryError, sendAdminAlert } = require("./notifier");
const { createPayment, getYooKassaPayment } = require("./payments");
const { sendMinecraftCommand } = require("./rcon");

const sessions = new Map();
const rateBuckets = new Map();

const maintenanceReasons = {
  development: "В разработке",
  maintenance: "Технические работы",
  update: "Обновление сервера",
  security: "Проверка безопасности"
};

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon"
};

function now() {
  return new Date().toISOString();
}

function publicProducts() {
  return config.products.map(({ command, ...product }) => product);
}

function findProduct(productId) {
  return config.products.find((product) => product.id === productId);
}

function safeOrder(order, admin = false) {
  if (!order) return null;
  const copy = { ...order };
  delete copy.paymentToken;
  delete copy.paymentRaw;
  if (!admin) {
    delete copy.ip;
    delete copy.userAgent;
    delete copy.email;
    delete copy.deliveryCommand;
    delete copy.deliveryResponse;
    delete copy.deliveryError;
  }
  return copy;
}

function safeUser(user) {
  if (!user) return null;
  return { ...user };
}

function sign(value) {
  return crypto.createHmac("sha256", config.SESSION_SECRET).update(value).digest("base64url");
}

function verifySigned(value) {
  const index = value.lastIndexOf(".");
  if (index === -1) return null;
  const raw = value.slice(0, index);
  const signature = value.slice(index + 1);
  const expected = sign(raw);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return raw;
}

function parseCookies(req) {
  const cookies = {};
  const header = req.headers.cookie || "";
  for (const pair of header.split(";")) {
    const index = pair.indexOf("=");
    if (index === -1) continue;
    cookies[pair.slice(0, index).trim()] = decodeURIComponent(pair.slice(index + 1).trim());
  }
  return cookies;
}

function setSessionCookie(res, sid) {
  const secure = config.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `sid=${encodeURIComponent(`${sid}.${sign(sid)}`)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secure}`
  );
}

function createSession(res) {
  const sid = crypto.randomBytes(32).toString("base64url");
  const session = {
    id: sid,
    csrf: crypto.randomBytes(32).toString("base64url"),
    adminId: null,
    adminUsername: null,
    expiresAt: Date.now() + 8 * 60 * 60 * 1000
  };
  sessions.set(sid, session);
  setSessionCookie(res, sid);
  return session;
}

function getSession(req, res) {
  const cookies = parseCookies(req);
  const sid = cookies.sid ? verifySigned(cookies.sid) : null;
  const existing = sid ? sessions.get(sid) : null;
  if (existing && existing.expiresAt > Date.now()) {
    existing.expiresAt = Date.now() + 8 * 60 * 60 * 1000;
    return existing;
  }
  return createSession(res);
}

function destroySession(req, res) {
  const cookies = parseCookies(req);
  const sid = cookies.sid ? verifySigned(cookies.sid) : null;
  if (sid) sessions.delete(sid);
  res.setHeader("Set-Cookie", "sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
}

function send(res, status, body, headers = {}) {
  applySecurityHeaders(res);
  res.writeHead(status, headers);
  res.end(body);
}

function json(res, status, payload) {
  send(res, status, JSON.stringify(payload), {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
}

function applySecurityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data:; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'self'"
  );
  if (config.NODE_ENV === "production") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("Request body is too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function clientIp(req) {
  if (config.TRUST_PROXY && req.headers["x-forwarded-for"]) {
    return req.headers["x-forwarded-for"].split(",")[0].trim();
  }
  return (req.socket.remoteAddress || "").replace(/^::ffff:/, "");
}

function rateLimit(req, res, scope, limit, windowMs) {
  const key = `${scope}:${clientIp(req)}`;
  const current = rateBuckets.get(key);
  const time = Date.now();
  if (!current || current.resetAt < time) {
    rateBuckets.set(key, { count: 1, resetAt: time + windowMs });
    return true;
  }
  current.count += 1;
  if (current.count > limit) {
    json(res, 429, { error: "Слишком много запросов. Попробуйте позже." });
    return false;
  }
  return true;
}

function requireCsrf(req, res, session) {
  const token = req.headers["x-csrf-token"];
  if (!token || token !== session.csrf) {
    json(res, 403, { error: "CSRF token mismatch" });
    return false;
  }
  return true;
}

function requireAdmin(req, res, session) {
  if (!session.adminId || !db.getAdminById(session.adminId)) {
    json(res, 401, { error: "Требуется вход администратора" });
    return false;
  }
  return true;
}

function isPlayerName(value) {
  return typeof value === "string" && /^[A-Za-z0-9_]{3,16}$/.test(value);
}

function isEmail(value) {
  return (
    !value ||
    (typeof value === "string" && value.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
  );
}

function cleanText(value, maxLength) {
  return String(value || "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, maxLength);
}

function commandFor(product, player) {
  return product.command
    .replaceAll("{player}", player)
    .replaceAll("{rank}", product.rank)
    .replaceAll("{product}", product.id);
}

async function deliverOrder(order, actor = "system") {
  const fresh = db.findOrder(order.id);
  if (!fresh || fresh.deliveryStatus === "delivered") return fresh;
  const product = findProduct(fresh.productId);
  if (!product) throw new Error("Unknown product for delivery");

  const command = commandFor(product, fresh.player);
  if (!config.RCON_ENABLED) {
    return db.updateOrder(
      fresh.id,
      {
        deliveryStatus: "queued",
        deliveryCommand: command,
        deliveryError: "RCON выключен. Включите RCON и нажмите повтор выдачи в админке."
      },
      actor,
      "delivery_queued"
    );
  }

  try {
    const result = await sendMinecraftCommand(command);
    return db.updateOrder(
      fresh.id,
      {
        deliveryStatus: result.skipped ? "queued" : "delivered",
        deliveryCommand: command,
        deliveryResponse: result.response,
        deliveryError: null,
        deliveredAt: result.skipped ? null : now()
      },
      actor,
      result.skipped ? "delivery_queued" : "delivery_delivered"
    );
  } catch (error) {
    const updated = db.updateOrder(
      fresh.id,
      {
        deliveryStatus: "failed",
        deliveryCommand: command,
        deliveryError: error.message
      },
      actor,
      "delivery_failed"
    );
    const alert = await notifyDeliveryError({
      kind: "paid_order",
      id: fresh.id,
      player: fresh.player,
      productName: fresh.productName,
      command,
      error: error.message
    });
    if (alertStatus().enabled) {
      db.addAudit(actor, "admin_alert_delivery_error", {
        orderId: fresh.id,
        alert
      });
    }
    return updated;
  }
}

async function deliverUserRank(user, actor = "system") {
  const fresh = db.findUser(user.id);
  if (!fresh || fresh.deliveryStatus === "delivered") return fresh;
  const product = findProduct(fresh.productId);
  if (!product) throw new Error("Unknown product for user delivery");

  const command = commandFor(product, fresh.player);
  if (!config.RCON_ENABLED) {
    return db.updateUser(
      fresh.id,
      {
        deliveryStatus: "queued",
        deliveryCommand: command,
        deliveryError: "RCON выключен. Включите RCON и нажмите повтор выдачи."
      },
      actor,
      "user_delivery_queued"
    );
  }

  try {
    const result = await sendMinecraftCommand(command);
    return db.updateUser(
      fresh.id,
      {
        deliveryStatus: result.skipped ? "queued" : "delivered",
        deliveryCommand: command,
        deliveryResponse: result.response,
        deliveryError: null,
        deliveredAt: result.skipped ? null : now()
      },
      actor,
      result.skipped ? "user_delivery_queued" : "user_delivery_delivered"
    );
  } catch (error) {
    const updated = db.updateUser(
      fresh.id,
      {
        deliveryStatus: "failed",
        deliveryCommand: command,
        deliveryError: error.message
      },
      actor,
      "user_delivery_failed"
    );
    const alert = await notifyDeliveryError({
      kind: "manual_user",
      id: fresh.id,
      player: fresh.player,
      productName: fresh.productName,
      command,
      error: error.message
    });
    if (alertStatus().enabled) {
      db.addAudit(actor, "admin_alert_delivery_error", {
        userId: fresh.id,
        alert
      });
    }
    return updated;
  }
}

async function markPaymentSucceeded(order, providerPaymentId, actor) {
  if (!order) return null;
  const alreadyPaid = ["paid", "delivered"].includes(order.status);
  const paidOrder = alreadyPaid
    ? order
    : db.updateOrder(
        order.id,
        {
          status: "paid",
          paidAt: now(),
          providerPaymentId: providerPaymentId || order.providerPaymentId
        },
        actor,
        "payment_succeeded"
      );
  return deliverOrder(paidOrder, actor);
}

function ipv4ToLong(ip) {
  const parts = ip.split(".").map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return null;
  }
  return parts.reduce((acc, part) => (acc << 8) + part, 0) >>> 0;
}

function ipInCidr(ip, cidr) {
  if (cidr.includes(":")) {
    if (cidr === "2a02:5180::/32") return ip.toLowerCase().startsWith("2a02:5180:");
    return ip === cidr;
  }

  if (!cidr.includes("/")) return ip === cidr;
  const [range, bitsRaw] = cidr.split("/");
  const bits = Number.parseInt(bitsRaw, 10);
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  const ipLong = ipv4ToLong(ip);
  const rangeLong = ipv4ToLong(range);
  if (ipLong === null || rangeLong === null) return false;
  return (ipLong & mask) === (rangeLong & mask);
}

function isYooKassaIpAllowed(ip) {
  const ranges = [
    "185.71.76.0/27",
    "185.71.77.0/27",
    "77.75.153.0/25",
    "77.75.156.11",
    "77.75.156.35",
    "77.75.154.128/25",
    "2a02:5180::/32"
  ];
  return ranges.some((range) => ipInCidr(ip, range));
}

async function handleApi(req, res, url) {
  const session = getSession(req, res);

  if (req.method === "GET" && url.pathname === "/api/session") {
    return json(res, 200, {
      csrfToken: session.csrf,
      admin: session.adminId ? { username: session.adminUsername } : null
    });
  }

  if (req.method === "GET" && url.pathname === "/api/products") {
    return json(res, 200, {
      products: publicProducts(),
      settings: db.getSettings(),
      paymentProvider: config.PAYMENT_PROVIDER
    });
  }

  if (req.method === "GET" && url.pathname === "/api/status") {
    return json(res, 200, {
      settings: db.getSettings(),
      reasons: maintenanceReasons
    });
  }

  if (req.method === "GET" && /^\/api\/orders\/[-a-f0-9]+$/i.test(url.pathname)) {
    const orderId = url.pathname.split("/").pop();
    const order = db.findOrder(orderId);
    if (!order) return json(res, 404, { error: "Заказ не найден" });
    return json(res, 200, { order: safeOrder(order) });
  }

  if (req.method === "POST" && url.pathname === "/api/orders") {
    if (!rateLimit(req, res, "orders", 20, 10 * 60 * 1000)) return;
    if (!requireCsrf(req, res, session)) return;

    const maintenance = db.getSettings().maintenance;
    if (maintenance.enabled) {
      return json(res, 503, {
        error: maintenanceReasons[maintenance.reason] || "Сайт временно закрыт",
        maintenance
      });
    }

    const body = await readBody(req);
    const player = cleanText(body.player, 16);
    const email = cleanText(body.email, 120);
    const product = findProduct(body.productId);

    if (!product) return json(res, 400, { error: "Выберите корректный донат" });
    if (!isPlayerName(player)) {
      return json(res, 400, { error: "Ник должен быть как в Minecraft: 3-16 символов, латиница, цифры или _" });
    }
    if (!isEmail(email)) return json(res, 400, { error: "Проверьте email для чека" });
    if (body.agreement !== true) return json(res, 400, { error: "Нужно подтвердить правила покупки" });

    const order = db.createOrder({
      id: crypto.randomUUID(),
      player,
      email,
      productId: product.id,
      productName: product.name,
      amount: product.price,
      currency: "RUB",
      status: "pending",
      provider: config.PAYMENT_PROVIDER,
      providerPaymentId: null,
      paymentUrl: null,
      paymentToken: null,
      deliveryStatus: "not_started",
      deliveryCommand: null,
      deliveryResponse: null,
      deliveryError: null,
      ip: clientIp(req),
      userAgent: cleanText(req.headers["user-agent"], 240),
      createdAt: now(),
      updatedAt: now()
    });

    try {
      const payment = await createPayment(order, product);
      const updated = db.updateOrder(
        order.id,
        {
          provider: payment.provider,
          providerPaymentId: payment.providerPaymentId,
          paymentToken: payment.paymentToken || null,
          paymentUrl: payment.confirmationUrl,
          paymentRaw: payment.raw || null
        },
        "system",
        "payment_created"
      );
      return json(res, 201, {
        order: safeOrder(updated),
        confirmationUrl: payment.confirmationUrl
      });
    } catch (error) {
      db.updateOrder(
        order.id,
        {
          status: "payment_failed",
          paymentError: error.message
        },
        "system",
        "payment_failed"
      );
      return json(res, 502, { error: error.message });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/payments/mock/confirm") {
    if (!rateLimit(req, res, "mock_payment", 30, 10 * 60 * 1000)) return;
    if (!requireCsrf(req, res, session)) return;

    const body = await readBody(req);
    const order = db.findOrder(cleanText(body.orderId, 80));
    if (!order || order.provider !== "mock") return json(res, 404, { error: "Тестовый платеж не найден" });
    if (order.paymentToken !== body.token) return json(res, 403, { error: "Неверный токен платежа" });
    const delivered = await markPaymentSucceeded(order, order.providerPaymentId, "mock_payment");
    return json(res, 200, { order: safeOrder(delivered) });
  }

  if (req.method === "POST" && url.pathname === "/api/webhooks/yookassa") {
    if (!rateLimit(req, res, "yookassa_webhook", 300, 10 * 60 * 1000)) return;
    const ip = clientIp(req);
    if (config.YOOKASSA_IP_ALLOWLIST && !isYooKassaIpAllowed(ip)) {
      db.addAudit("webhook", "yookassa_ip_blocked", { ip });
      return json(res, 403, { error: "Forbidden webhook source" });
    }

    try {
      const body = await readBody(req, 128 * 1024);
      if (body.event !== "payment.succeeded" || !body.object) {
        db.addAudit("webhook", "yookassa_event_ignored", {
          event: body.event || null,
          ip
        });
        return json(res, 200, { ok: true });
      }

      const webhookPayment = body.object;
      const payment = config.YOOKASSA_VERIFY_PAYMENT
        ? await getYooKassaPayment(webhookPayment.id)
        : webhookPayment;

      const orderId =
        (payment.metadata && (payment.metadata.orderId || payment.metadata.order_id)) ||
        (webhookPayment.metadata && (webhookPayment.metadata.orderId || webhookPayment.metadata.order_id));
      const order = orderId ? db.findOrder(orderId) : db.findOrderByProviderPaymentId(payment.id);
      if (!order) {
        db.addAudit("webhook", "yookassa_unknown_order", {
          paymentId: payment.id,
          orderId: orderId || null
        });
        return json(res, 200, { ok: true });
      }

      if (payment.status !== "succeeded" || payment.paid !== true) {
        db.addAudit("webhook", "yookassa_payment_not_paid", {
          paymentId: payment.id,
          status: payment.status,
          paid: payment.paid
        });
        return json(res, 200, { ok: true });
      }

      const delivered = await markPaymentSucceeded(order, payment.id, "yookassa_webhook");
      return json(res, 200, { ok: true, order: safeOrder(delivered) });
    } catch (error) {
      db.addAudit("webhook", "yookassa_webhook_failed", { error: error.message });
      return json(res, 500, { error: "Webhook processing failed" });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/admin/login") {
    if (!rateLimit(req, res, "admin_login", 10, 10 * 60 * 1000)) return;
    if (!requireCsrf(req, res, session)) return;
    const body = await readBody(req);
    const username = cleanText(body.username, 80);
    const admin = db.getAdminByUsername(username);
    if (!admin || !db.verifyPassword(String(body.password || ""), admin)) {
      db.addAudit(username || "unknown", "admin_login_failed", { ip: clientIp(req) });
      return json(res, 401, { error: "Неверный логин или пароль" });
    }

    const newSession = createSession(res);
    newSession.adminId = admin.id;
    newSession.adminUsername = admin.username;
    db.addAudit(admin.username, "admin_login", { ip: clientIp(req) });
    return json(res, 200, {
      csrfToken: newSession.csrf,
      admin: { username: admin.username }
    });
  }

  if (url.pathname.startsWith("/api/admin/")) {
    if (!requireAdmin(req, res, session)) return;

    if (req.method !== "GET" && !requireCsrf(req, res, session)) return;

    if (req.method === "POST" && url.pathname === "/api/admin/logout") {
      db.addAudit(session.adminUsername, "admin_logout", { ip: clientIp(req) });
      destroySession(req, res);
      return json(res, 200, { ok: true });
    }

    if (req.method === "GET" && url.pathname === "/api/admin/me") {
      return json(res, 200, {
        admin: { username: session.adminUsername },
        csrfToken: session.csrf
      });
    }

    if (req.method === "GET" && url.pathname === "/api/admin/orders") {
      return json(res, 200, {
        orders: db.listOrders(300).map((order) => safeOrder(order, true))
      });
    }

    if (req.method === "GET" && url.pathname === "/api/admin/users") {
      return json(res, 200, {
        users: db.listUsers(300).map(safeUser)
      });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/users") {
      const body = await readBody(req);
      const player = cleanText(body.player, 16);
      const product = findProduct(body.productId);
      const note = cleanText(body.note, 180);
      const grantNow = body.grantNow === true;

      if (!isPlayerName(player)) {
        return json(res, 400, { error: "Ник должен быть 3-16 символов: латиница, цифры или _" });
      }
      if (!product) return json(res, 400, { error: "Выберите корректный ранг" });
      if (db.findUserByPlayer(player)) {
        return json(res, 409, { error: "Этот игрок уже добавлен в список пользователей" });
      }

      const user = db.createUser(
        {
          id: crypto.randomUUID(),
          player,
          productId: product.id,
          productName: product.name,
          note,
          deliveryStatus: "not_started",
          deliveryCommand: null,
          deliveryResponse: null,
          deliveryError: null,
          createdAt: now(),
          updatedAt: now()
        },
        session.adminUsername
      );

      const result = grantNow ? await deliverUserRank(user, session.adminUsername) : user;
      return json(res, 201, { user: safeUser(result) });
    }

    if (req.method === "GET" && url.pathname === "/api/admin/audit") {
      return json(res, 200, {
        audit: db.listAudit(300)
      });
    }

    if (req.method === "GET" && url.pathname === "/api/admin/settings") {
      return json(res, 200, {
        settings: db.getSettings(),
        reasons: maintenanceReasons,
        products: config.products.map((product) => ({
          id: product.id,
          name: product.name,
          price: product.price,
          command: product.command
        })),
        alerts: alertStatus()
      });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/alerts/test") {
      try {
        const result = await sendAdminAlert(
          [
            "Тестовое уведомление MineRise",
            `Администратор: ${session.adminUsername}`,
            `Время: ${now()}`
          ].join("\n"),
          {
            test: true,
            actor: session.adminUsername
          }
        );
        db.addAudit(session.adminUsername, "admin_alert_test", result);
        return json(res, 200, { result, alerts: alertStatus() });
      } catch (error) {
        db.addAudit(session.adminUsername, "admin_alert_test_failed", { error: error.message });
        return json(res, 400, { error: error.message, alerts: alertStatus() });
      }
    }

    if (req.method === "POST" && url.pathname === "/api/admin/settings/maintenance") {
      const body = await readBody(req);
      const reason = maintenanceReasons[body.reason] ? body.reason : "maintenance";
      const message =
        cleanText(body.message, 180) ||
        (reason === "development"
          ? "Сайт в разработке. Скоро здесь появятся новые возможности."
          : "Сайт временно на технических работах.");

      const maintenance = db.updateMaintenance(
        {
          enabled: body.enabled === true,
          reason,
          message
        },
        session.adminUsername
      );
      return json(res, 200, { maintenance });
    }

    const retryMatch = url.pathname.match(/^\/api\/admin\/orders\/([-a-f0-9]+)\/retry-delivery$/i);
    if (req.method === "POST" && retryMatch) {
      const order = db.findOrder(retryMatch[1]);
      if (!order) return json(res, 404, { error: "Заказ не найден" });
      if (order.status !== "paid") return json(res, 400, { error: "Заказ еще не оплачен" });
      const delivered = await deliverOrder(order, session.adminUsername);
      return json(res, 200, { order: safeOrder(delivered, true) });
    }

    const userGrantMatch = url.pathname.match(/^\/api\/admin\/users\/([-a-f0-9]+)\/grant$/i);
    if (req.method === "POST" && userGrantMatch) {
      const user = db.findUser(userGrantMatch[1]);
      if (!user) return json(res, 404, { error: "Пользователь не найден" });
      const delivered = await deliverUserRank(user, session.adminUsername);
      return json(res, 200, { user: safeUser(delivered) });
    }

    const userDeleteMatch = url.pathname.match(/^\/api\/admin\/users\/([-a-f0-9]+)$/i);
    if (req.method === "DELETE" && userDeleteMatch) {
      const removed = db.deleteUser(userDeleteMatch[1], session.adminUsername);
      if (!removed) return json(res, 404, { error: "Пользователь не найден" });
      return json(res, 200, { ok: true });
    }
  }

  return json(res, 404, { error: "API route not found" });
}

function serveStatic(req, res, url) {
  if (!["GET", "HEAD"].includes(req.method)) {
    return send(res, 405, "Method Not Allowed", {
      "Content-Type": "text/plain; charset=utf-8"
    });
  }

  let pathname = decodeURIComponent(url.pathname);
  if (pathname === "/") pathname = "/index.html";
  if (pathname === "/admin") pathname = "/admin.html";
  if (pathname === "/thanks") pathname = "/thanks.html";

  const filePath = path.normalize(path.join(config.PUBLIC_DIR, pathname));
  if (!filePath.startsWith(config.PUBLIC_DIR)) {
    return send(res, 403, "Forbidden", { "Content-Type": "text/plain; charset=utf-8" });
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      return send(res, 404, "Not Found", { "Content-Type": "text/plain; charset=utf-8" });
    }
    const ext = path.extname(filePath).toLowerCase();
    const cacheControl =
      config.NODE_ENV === "development" || ext === ".html" ? "no-store" : "public, max-age=3600";
    send(res, 200, req.method === "HEAD" ? "" : content, {
      "Content-Type": mimeTypes[ext] || "application/octet-stream",
      "Cache-Control": cacheControl
    });
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, config.BASE_URL);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }
    serveStatic(req, res, url);
  } catch (error) {
    console.error(error);
    json(res, 500, { error: "Внутренняя ошибка сервера" });
  }
});

server.listen(config.PORT, () => {
  const warnings = [];
  if (config.SESSION_SECRET.length < 32) warnings.push("SESSION_SECRET is too short");
  if (config.PAYMENT_PROVIDER === "mock") warnings.push("PAYMENT_PROVIDER=mock, real payments are disabled");
  if (!config.RCON_ENABLED) warnings.push("RCON is disabled, paid orders will wait in queue");

  console.log(`Minecraft Donate Site: ${config.BASE_URL}`);
  console.log(`Admin panel: ${config.BASE_URL.replace(/\/$/, "")}/admin`);
  if (warnings.length) console.log(`Warnings: ${warnings.join("; ")}`);
});

const autoShutdownMs = Number.parseInt(process.env.AUTO_SHUTDOWN_MS || "", 10);
if (Number.isFinite(autoShutdownMs) && autoShutdownMs > 0) {
  setTimeout(() => {
    server.close(() => process.exit(0));
  }, autoShutdownMs).unref();
}
