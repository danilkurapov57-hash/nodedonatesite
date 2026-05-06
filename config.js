const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");

function loadDotEnv() {
  const envPath = path.join(ROOT, ".env");
  if (!fs.existsSync(envPath)) return;

  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index === -1) continue;

    const key = trimmed.slice(0, index).trim();
    let value = trimmed.slice(index + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

loadDotEnv();

const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || "data");

function boolEnv(name, fallback = false) {
  const value = process.env[name];
  if (value === undefined || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.toLowerCase());
}

function intEnv(name, fallback) {
  const parsed = Number.parseInt(process.env[name] || "", 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const rankCommandTemplate = process.env.DONATE_COMMAND_TEMPLATE || "";

const products = [
  {
    id: "lord",
    rank: "lord",
    name: "Lord",
    price: 149,
    color: "#59e383",
    badge: "L",
    command: "lp user {player} parent add lord",
    tagline: "Стартовый ранг для уверенного входа на сервер",
    perks: ["Цветной ник", "Набор /kit lord", "3 приватных региона", "Доступ к /hat"]
  },
  {
    id: "angel",
    rank: "angel",
    name: "Angel",
    price: 299,
    color: "#73dcff",
    badge: "A",
    command: "lp user {player} parent add angel",
    tagline: "Легкий премиум с удобными командами",
    perks: ["Все из Lord", "Полет в лобби", "Набор /kit angel", "6 приватных регионов"]
  },
  {
    id: "god",
    rank: "god",
    name: "God",
    price: 599,
    color: "#ffd166",
    badge: "G",
    command: "lp user {player} parent add god",
    tagline: "Золотой ранг для игроков, которые живут на сервере и хотят максимум удобства каждый день",
    perks: [
      "Все возможности Angel",
      "Премиальный набор /kit god с редкими ресурсами",
      "Команды /heal и /feed для быстрых рейдов",
      "12 приватных регионов для баз, ферм и магазинов",
      "Золотой префикс God в чате и табе",
      "Приоритетная помощь администрации"
    ]
  },
  {
    id: "divinity",
    rank: "divinity",
    name: "Divinity",
    price: 999,
    color: "#ff7aa8",
    badge: "D",
    command: "lp user {player} parent add divinity",
    tagline: "Максимальный ранг и самый яркий профиль",
    perks: ["Все из God", "Уникальный префикс", "Команда /feed", "25 приватных регионов"]
  }
].map((product) => ({
  ...product,
  command: rankCommandTemplate || product.command
}));

const config = {
  ROOT,
  DATA_DIR,
  STORE_PATH: path.join(DATA_DIR, "store.json"),
  PUBLIC_DIR: path.join(ROOT, "public"),
  PORT: intEnv("PORT", 3000),
  BASE_URL: process.env.BASE_URL || "http://localhost:3000",
  NODE_ENV: process.env.NODE_ENV || "development",
  SESSION_SECRET:
    process.env.SESSION_SECRET ||
    "local-development-secret-change-me-before-production",
  ADMIN_USERNAME: process.env.ADMIN_USERNAME || "admin",
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || "ChangeMe123!",
  PAYMENT_PROVIDER: (process.env.PAYMENT_PROVIDER || "mock").toLowerCase(),
  YOOKASSA_SHOP_ID: process.env.YOOKASSA_SHOP_ID || "",
  YOOKASSA_SECRET_KEY: process.env.YOOKASSA_SECRET_KEY || "",
  YOOKASSA_VERIFY_PAYMENT: boolEnv("YOOKASSA_VERIFY_PAYMENT", true),
  YOOKASSA_IP_ALLOWLIST: boolEnv("YOOKASSA_IP_ALLOWLIST", false),
  YOOKASSA_RECEIPTS_ENABLED: boolEnv("YOOKASSA_RECEIPTS_ENABLED", false),
  YOOKASSA_VAT_CODE: intEnv("YOOKASSA_VAT_CODE", 1),
  RCON_ENABLED: boolEnv("RCON_ENABLED", false),
  RCON_HOST: process.env.RCON_HOST || "127.0.0.1",
  RCON_PORT: intEnv("RCON_PORT", 25575),
  RCON_PASSWORD: process.env.RCON_PASSWORD || "",
  RCON_TIMEOUT_MS: intEnv("RCON_TIMEOUT_MS", 7000),
  ADMIN_ALERTS_ENABLED: boolEnv("ADMIN_ALERTS_ENABLED", false),
  ADMIN_ALERT_PROVIDER: (process.env.ADMIN_ALERT_PROVIDER || "telegram").toLowerCase(),
  TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN || "",
  TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID || "",
  DISCORD_WEBHOOK_URL: process.env.DISCORD_WEBHOOK_URL || "",
  ADMIN_ALERT_WEBHOOK_URL: process.env.ADMIN_ALERT_WEBHOOK_URL || "",
  TRUST_PROXY: boolEnv("TRUST_PROXY", false),
  products
};

module.exports = config;
