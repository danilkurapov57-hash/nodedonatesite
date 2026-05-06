let csrfToken = "";
let currentProducts = [];

function qs(selector) {
  return document.querySelector(selector);
}

function create(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}),
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Ошибка запроса");
  return data;
}

function showDashboard(show) {
  qs("#loginPanel").hidden = show;
  qs("#dashboard").hidden = !show;
  qs("#logoutButton").hidden = !show;
}

function formatDate(value) {
  if (!value) return "";
  return new Intl.DateTimeFormat("ru-RU", {
    dateStyle: "short",
    timeStyle: "short"
  }).format(new Date(value));
}

function statusText(order) {
  if (order.status === "paid") return "Оплачен";
  if (order.status === "pending") return "Ожидает";
  if (order.status === "payment_failed") return "Ошибка";
  return order.status;
}

function deliveryText(status) {
  if (status === "delivered") return "Выдано";
  if (status === "queued") return "В очереди";
  if (status === "failed") return "Ошибка";
  return "Не начата";
}

function deliveryClass(status) {
  if (status === "delivered") return "success";
  if (status === "failed") return "danger";
  if (status === "queued") return "warning";
  return "";
}

function renderStats(settings, orders, users) {
  const paidOrders = orders.filter((order) => order.status === "paid");
  const revenue = paidOrders.reduce((sum, order) => sum + Number(order.amount || 0), 0);
  const delivered = orders.filter((order) => order.deliveryStatus === "delivered").length;
  const stats = [
    ["Продажи", String(orders.length), "Всего заказов"],
    ["Выручка", `${revenue} RUB`, "Оплаченные заказы"],
    ["Выдача", String(delivered), "Успешно выдано"],
    ["Игроки", String(users.length), settings.maintenance.enabled ? "Сайт закрыт" : "Сайт открыт"]
  ];

  const root = qs("#stats");
  root.textContent = "";
  for (const [label, value, hint] of stats) {
    const card = create("div", "stat-card");
    card.append(create("span", "", label));
    card.append(create("strong", "", value));
    card.append(create("small", "", hint));
    root.append(card);
  }
}

function renderSettings(payload) {
  const maintenance = payload.settings.maintenance;
  currentProducts = payload.products;
  qs("#maintenanceEnabled").checked = maintenance.enabled;
  qs("#maintenanceMessageInput").value = maintenance.message || "";

  const reasonSelect = qs("#maintenanceReason");
  reasonSelect.textContent = "";
  for (const [value, label] of Object.entries(payload.reasons)) {
    const option = create("option", "", label);
    option.value = value;
    option.selected = maintenance.reason === value;
    reasonSelect.append(option);
  }

  const userProduct = qs("#userProduct");
  userProduct.textContent = "";
  for (const product of payload.products) {
    const option = create("option", "", `${product.name} · ${product.price} RUB`);
    option.value = product.id;
    userProduct.append(option);
  }

  const commands = qs("#commands");
  commands.textContent = "";
  for (const product of payload.products) {
    const item = create("div", "command-item");
    item.append(create("strong", "", product.name));
    item.append(create("code", "", product.command));
    commands.append(item);
  }

  renderAlertStatus(payload.alerts);
}

function renderAlertStatus(alerts) {
  const root = qs("#alertStatus");
  root.textContent = "";
  const rows = [
    ["Состояние", alerts.enabled ? "Включен" : "Выключен"],
    ["Провайдер", alerts.provider],
    ["Готовность", alerts.ready ? "Готов" : "Нужны настройки в .env"]
  ];
  for (const [label, value] of rows) {
    const row = create("div", "status-row compact-row");
    row.append(create("span", "", label));
    row.append(create("strong", alerts.ready ? "success" : "", value));
    root.append(row);
  }
}

function renderOrders(orders) {
  const root = qs("#ordersTable");
  root.textContent = "";
  if (!orders.length) {
    const tr = create("tr");
    const td = create("td", "muted", "Покупок пока нет");
    td.colSpan = 7;
    tr.append(td);
    root.append(tr);
    return;
  }

  for (const order of orders) {
    const tr = create("tr");
    tr.append(create("td", "", formatDate(order.createdAt)));
    tr.append(create("td", "", order.player));
    tr.append(create("td", "", order.productName));
    tr.append(create("td", "", `${order.amount} ${order.currency}`));
    tr.append(create("td", order.status === "paid" ? "success" : "", statusText(order)));
    tr.append(create("td", deliveryClass(order.deliveryStatus), deliveryText(order.deliveryStatus)));

    const action = create("td");
    if (order.status === "paid" && order.deliveryStatus !== "delivered") {
      const retry = create("button", "btn ghost compact", "Повтор");
      retry.type = "button";
      retry.addEventListener("click", async () => {
        retry.disabled = true;
        try {
          await api(`/api/admin/orders/${order.id}/retry-delivery`, { method: "POST" });
          await loadDashboard();
        } catch (error) {
          alert(error.message);
          retry.disabled = false;
        }
      });
      action.append(retry);
    }
    tr.append(action);
    root.append(tr);
  }
}

function renderUsers(users) {
  const root = qs("#usersList");
  root.textContent = "";
  if (!users.length) {
    root.append(create("p", "muted", "Пользователей пока нет. Добавь игрока вручную или дождись покупки."));
    return;
  }

  for (const user of users) {
    const item = create("article", "user-row");
    const info = create("div", "user-main");
    info.append(create("strong", "", user.player));
    info.append(create("span", "muted", `${user.productName} · ${formatDate(user.createdAt)}`));
    if (user.note) info.append(create("small", "muted", user.note));

    const status = create("span", `status-pill ${deliveryClass(user.deliveryStatus)}`, deliveryText(user.deliveryStatus));
    const actions = create("div", "user-actions");

    if (user.deliveryStatus !== "delivered") {
      const grant = create("button", "btn ghost compact", "Выдать");
      grant.type = "button";
      grant.addEventListener("click", async () => {
        grant.disabled = true;
        try {
          await api(`/api/admin/users/${user.id}/grant`, { method: "POST" });
          await loadDashboard();
        } catch (error) {
          alert(error.message);
          grant.disabled = false;
        }
      });
      actions.append(grant);
    }

    const remove = create("button", "btn danger-button compact", "Удалить");
    remove.type = "button";
    remove.addEventListener("click", async () => {
      if (!confirm(`Удалить ${user.player} из списка пользователей?`)) return;
      remove.disabled = true;
      try {
        await api(`/api/admin/users/${user.id}`, { method: "DELETE" });
        await loadDashboard();
      } catch (error) {
        alert(error.message);
        remove.disabled = false;
      }
    });
    actions.append(remove);

    item.append(info, status, actions);
    root.append(item);
  }
}

function renderAudit(items) {
  const root = qs("#auditList");
  root.textContent = "";
  if (!items.length) {
    root.append(create("p", "muted", "Событий пока нет"));
    return;
  }
  for (const item of items.slice(0, 80)) {
    const line = create("div", "audit-item");
    line.append(create("strong", "", item.action));
    line.append(create("span", "muted", `${formatDate(item.at)} · ${item.actor}`));
    line.append(create("code", "", JSON.stringify(item.details)));
    root.append(line);
  }
}

async function loadDashboard() {
  const [settings, orders, users, audit] = await Promise.all([
    api("/api/admin/settings"),
    api("/api/admin/orders"),
    api("/api/admin/users"),
    api("/api/admin/audit")
  ]);
  renderSettings(settings);
  renderStats(settings.settings, orders.orders, users.users);
  renderOrders(orders.orders);
  renderUsers(users.users);
  renderAudit(audit.audit);
}

async function login(event) {
  event.preventDefault();
  qs("#loginMessage").textContent = "";
  try {
    const data = await api("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({
        username: qs("#adminUsername").value.trim(),
        password: qs("#adminPassword").value
      })
    });
    csrfToken = data.csrfToken;
    showDashboard(true);
    await loadDashboard();
  } catch (error) {
    qs("#loginMessage").textContent = error.message;
  }
}

async function saveMaintenance(event) {
  event.preventDefault();
  const button = qs("#maintenanceSaveButton");
  const message = qs("#maintenanceStatus");
  button.disabled = true;
  message.textContent = "Сохраняю...";

  try {
    await api("/api/admin/settings/maintenance", {
      method: "POST",
      body: JSON.stringify({
        enabled: qs("#maintenanceEnabled").checked,
        reason: qs("#maintenanceReason").value,
        message: qs("#maintenanceMessageInput").value.trim()
      })
    });
    message.textContent = "Сохранено";
    await loadDashboard();
  } catch (error) {
    message.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

async function addUser(event) {
  event.preventDefault();
  const button = qs("#userSaveButton");
  const message = qs("#userStatus");
  button.disabled = true;
  message.textContent = "Добавляю...";

  try {
    await api("/api/admin/users", {
      method: "POST",
      body: JSON.stringify({
        player: qs("#userPlayer").value.trim(),
        productId: qs("#userProduct").value,
        note: qs("#userNote").value.trim(),
        grantNow: qs("#grantNow").checked
      })
    });
    qs("#userForm").reset();
    if (currentProducts[0]) qs("#userProduct").value = currentProducts[0].id;
    message.textContent = "Пользователь добавлен";
    await loadDashboard();
  } catch (error) {
    message.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

async function testAlertBot() {
  const button = qs("#alertTestButton");
  const message = qs("#alertMessage");
  button.disabled = true;
  message.textContent = "Проверяю...";

  try {
    const data = await api("/api/admin/alerts/test", { method: "POST" });
    message.textContent = data.result.sent
      ? "Тестовый пинг отправлен"
      : "Бот выключен в .env";
    await loadDashboard();
  } catch (error) {
    message.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

async function logout() {
  await api("/api/admin/logout", { method: "POST" });
  csrfToken = "";
  showDashboard(false);
}

async function init() {
  const session = await api("/api/session", { headers: {} });
  csrfToken = session.csrfToken;

  qs("#loginForm").addEventListener("submit", login);
  qs("#maintenanceForm").addEventListener("submit", saveMaintenance);
  qs("#userForm").addEventListener("submit", addUser);
  qs("#alertTestButton").addEventListener("click", testAlertBot);
  qs("#refreshButton").addEventListener("click", loadDashboard);
  qs("#logoutButton").addEventListener("click", logout);

  try {
    const me = await api("/api/admin/me");
    csrfToken = me.csrfToken || csrfToken;
    showDashboard(true);
    await loadDashboard();
  } catch {
    showDashboard(false);
  }
}

init().catch((error) => {
  qs("#loginMessage").textContent = error.message;
});
