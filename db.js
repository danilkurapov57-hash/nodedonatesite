const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const config = require("./config");

function createPasswordHash(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

function verifyPassword(password, admin) {
  const attempt = crypto.scryptSync(password, admin.passwordSalt, 64);
  const expected = Buffer.from(admin.passwordHash, "hex");
  return expected.length === attempt.length && crypto.timingSafeEqual(expected, attempt);
}

function makeInitialStore() {
  const password = createPasswordHash(config.ADMIN_PASSWORD);
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    settings: {
      maintenance: {
        enabled: false,
        reason: "development",
        message: "Сайт скоро вернется. Команда уже работает над обновлением.",
        updatedAt: null,
        updatedBy: null
      }
    },
    admins: [
      {
        id: crypto.randomUUID(),
        username: config.ADMIN_USERNAME,
        passwordSalt: password.salt,
        passwordHash: password.hash,
        createdAt: new Date().toISOString()
      }
    ],
    users: [],
    orders: [],
    audit: [
      {
        id: crypto.randomUUID(),
        at: new Date().toISOString(),
        actor: "system",
        action: "store_created",
        details: {
          adminUsername: config.ADMIN_USERNAME
        }
      }
    ]
  };
}

let store = null;

function ensureStore() {
  fs.mkdirSync(config.DATA_DIR, { recursive: true });
  if (!fs.existsSync(config.STORE_PATH)) {
    store = makeInitialStore();
    save();
    return;
  }

  store = JSON.parse(fs.readFileSync(config.STORE_PATH, "utf8"));
  if (!Array.isArray(store.orders)) store.orders = [];
  if (!Array.isArray(store.users)) store.users = [];
  if (!Array.isArray(store.audit)) store.audit = [];
  if (!Array.isArray(store.admins) || store.admins.length === 0) {
    const password = createPasswordHash(config.ADMIN_PASSWORD);
    store.admins = [
      {
        id: crypto.randomUUID(),
        username: config.ADMIN_USERNAME,
        passwordSalt: password.salt,
        passwordHash: password.hash,
        createdAt: new Date().toISOString()
      }
    ];
    addAudit("system", "admin_created", { username: config.ADMIN_USERNAME });
    save();
  }
}

function save() {
  const tmp = `${config.STORE_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
  fs.renameSync(tmp, config.STORE_PATH);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function addAudit(actor, action, details = {}) {
  store.audit.unshift({
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    actor,
    action,
    details
  });
  store.audit = store.audit.slice(0, 1000);
  save();
}

function getSettings() {
  return clone(store.settings);
}

function updateMaintenance({ enabled, reason, message }, actor) {
  store.settings.maintenance = {
    enabled: Boolean(enabled),
    reason,
    message,
    updatedAt: new Date().toISOString(),
    updatedBy: actor
  };
  addAudit(actor, "maintenance_updated", store.settings.maintenance);
  return clone(store.settings.maintenance);
}

function createOrder(order) {
  store.orders.unshift(order);
  save();
  addAudit("public", "order_created", {
    orderId: order.id,
    player: order.player,
    productId: order.productId,
    amount: order.amount
  });
  return clone(order);
}

function updateOrder(orderId, patch, actor = "system", action = "order_updated") {
  const index = store.orders.findIndex((order) => order.id === orderId);
  if (index === -1) return null;
  store.orders[index] = {
    ...store.orders[index],
    ...patch,
    updatedAt: new Date().toISOString()
  };
  save();
  const safePatch = { ...patch };
  if (safePatch.paymentToken) safePatch.paymentToken = "[redacted]";
  if (safePatch.paymentRaw) safePatch.paymentRaw = "[provider_payload]";
  addAudit(actor, action, {
    orderId,
    patch: safePatch
  });
  return clone(store.orders[index]);
}

function findOrder(orderId) {
  const order = store.orders.find((item) => item.id === orderId);
  return order ? clone(order) : null;
}

function findOrderByProviderPaymentId(providerPaymentId) {
  const order = store.orders.find((item) => item.providerPaymentId === providerPaymentId);
  return order ? clone(order) : null;
}

function createUser(user, actor) {
  store.users.unshift(user);
  save();
  addAudit(actor, "user_created", {
    userId: user.id,
    player: user.player,
    productId: user.productId
  });
  return clone(user);
}

function updateUser(userId, patch, actor = "system", action = "user_updated") {
  const index = store.users.findIndex((user) => user.id === userId);
  if (index === -1) return null;
  store.users[index] = {
    ...store.users[index],
    ...patch,
    updatedAt: new Date().toISOString()
  };
  save();
  addAudit(actor, action, {
    userId,
    patch
  });
  return clone(store.users[index]);
}

function deleteUser(userId, actor) {
  const index = store.users.findIndex((user) => user.id === userId);
  if (index === -1) return null;
  const [removed] = store.users.splice(index, 1);
  save();
  addAudit(actor, "user_deleted", {
    userId,
    player: removed.player,
    productId: removed.productId
  });
  return clone(removed);
}

function findUser(userId) {
  const user = store.users.find((item) => item.id === userId);
  return user ? clone(user) : null;
}

function findUserByPlayer(player) {
  const lower = String(player || "").toLowerCase();
  const user = store.users.find((item) => item.player.toLowerCase() === lower);
  return user ? clone(user) : null;
}

function listUsers(limit = 200) {
  return clone(store.users.slice(0, limit));
}

function listOrders(limit = 200) {
  return clone(store.orders.slice(0, limit));
}

function listAudit(limit = 200) {
  return clone(store.audit.slice(0, limit));
}

function getAdminByUsername(username) {
  const admin = store.admins.find((item) => item.username === username);
  return admin ? clone(admin) : null;
}

function getAdminById(id) {
  const admin = store.admins.find((item) => item.id === id);
  return admin ? clone(admin) : null;
}

ensureStore();

module.exports = {
  addAudit,
  createOrder,
  createUser,
  deleteUser,
  findOrder,
  findOrderByProviderPaymentId,
  findUser,
  findUserByPlayer,
  getAdminById,
  getAdminByUsername,
  getSettings,
  listAudit,
  listOrders,
  listUsers,
  updateMaintenance,
  updateOrder,
  updateUser,
  verifyPassword
};
