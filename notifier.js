const config = require("./config");

function providerReady() {
  if (!config.ADMIN_ALERTS_ENABLED) return false;
  if (config.ADMIN_ALERT_PROVIDER === "telegram") {
    return Boolean(config.TELEGRAM_BOT_TOKEN && config.TELEGRAM_CHAT_ID);
  }
  if (config.ADMIN_ALERT_PROVIDER === "discord") {
    return Boolean(config.DISCORD_WEBHOOK_URL);
  }
  if (config.ADMIN_ALERT_PROVIDER === "webhook") {
    return Boolean(config.ADMIN_ALERT_WEBHOOK_URL);
  }
  return false;
}

function alertStatus() {
  return {
    enabled: config.ADMIN_ALERTS_ENABLED,
    provider: config.ADMIN_ALERT_PROVIDER,
    ready: providerReady()
  };
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
  const data = await response.text();
  if (!response.ok) {
    throw new Error(data || `Alert request failed with ${response.status}`);
  }
  return data;
}

async function sendAdminAlert(text, details = {}) {
  if (!config.ADMIN_ALERTS_ENABLED) {
    return { sent: false, reason: "alerts_disabled" };
  }
  if (!providerReady()) {
    throw new Error("Admin alerts are enabled, but provider credentials are incomplete");
  }

  if (config.ADMIN_ALERT_PROVIDER === "telegram") {
    const url = `https://api.telegram.org/bot${config.TELEGRAM_BOT_TOKEN}/sendMessage`;
    await postJson(url, {
      chat_id: config.TELEGRAM_CHAT_ID,
      text: text.slice(0, 3900),
      disable_web_page_preview: true
    });
    return { sent: true, provider: "telegram" };
  }

  if (config.ADMIN_ALERT_PROVIDER === "discord") {
    await postJson(config.DISCORD_WEBHOOK_URL, {
      content: text.slice(0, 1900)
    });
    return { sent: true, provider: "discord" };
  }

  if (config.ADMIN_ALERT_PROVIDER === "webhook") {
    await postJson(config.ADMIN_ALERT_WEBHOOK_URL, {
      text,
      severity: "error",
      source: "minecraft-donate-site",
      details
    });
    return { sent: true, provider: "webhook" };
  }

  throw new Error(`Unknown ADMIN_ALERT_PROVIDER: ${config.ADMIN_ALERT_PROVIDER}`);
}

function deliveryErrorText(details) {
  return [
    "Ошибка выдачи прав на Minecraft сервере",
    `Игрок: ${details.player}`,
    `Донат: ${details.productName}`,
    `Источник: ${details.kind}`,
    `ID: ${details.id}`,
    `Команда: ${details.command}`,
    `Ошибка: ${details.error}`,
    `Время: ${details.at}`
  ].join("\n");
}

async function notifyDeliveryError(details) {
  const payload = {
    ...details,
    at: new Date().toISOString()
  };
  const text = deliveryErrorText(payload);
  try {
    return await sendAdminAlert(text, payload);
  } catch (error) {
    console.error(`Admin alert failed: ${error.message}`);
    return { sent: false, reason: error.message };
  }
}

module.exports = {
  alertStatus,
  notifyDeliveryError,
  sendAdminAlert
};
