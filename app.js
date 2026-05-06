let csrfToken = "";
let selectedProduct = null;
let products = [];

const money = new Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: "RUB",
  maximumFractionDigits: 0
});

function qs(selector) {
  return document.querySelector(selector);
}

function create(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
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

function setSelected(productId) {
  selectedProduct = products.find((product) => product.id === productId) || products[0];
  document.querySelectorAll(".product-card").forEach((card) => {
    card.classList.toggle("active", card.dataset.productId === selectedProduct.id);
  });
  qs("#selectedName").textContent = selectedProduct.name;
  qs("#selectedPrice").textContent = money.format(selectedProduct.price);
}

function renderProducts() {
  const root = qs("#products");
  root.textContent = "";
  for (const product of products) {
    const card = create("button", "product-card");
    card.type = "button";
    card.dataset.productId = product.id;
    card.style.setProperty("--rank-color", product.color);

    const badge = create("span", "rank-badge", product.badge);
    const title = create("h3", "", product.name);
    const tagline = create("p", "", product.tagline);
    const list = create("ul", "perks");
    for (const perk of product.perks) {
      list.append(create("li", "", perk));
    }
    const bottom = create("div", "product-bottom");
    bottom.append(create("strong", "rank-price", money.format(product.price)));
    bottom.append(create("span", "status-pill", "Выбрать"));

    card.append(badge, title, tagline, list, bottom);
    card.addEventListener("click", () => setSelected(product.id));
    root.append(card);
  }
  setSelected(products[2] ? products[2].id : products[0].id);
}

function renderMaintenance(settings) {
  const banner = qs("#maintenanceBanner");
  const maintenance = settings.maintenance;
  if (!maintenance || !maintenance.enabled) {
    banner.hidden = true;
    qs("#payButton").disabled = false;
    return;
  }
  const titles = {
    development: "В разработке",
    maintenance: "Технические работы",
    update: "Обновление сервера",
    security: "Проверка безопасности"
  };
  qs("#maintenanceTitle").textContent = titles[maintenance.reason] || "Технические работы";
  qs("#maintenanceMessage").textContent = maintenance.message || "Сайт временно закрыт.";
  banner.hidden = false;
  qs("#payButton").disabled = true;
}

async function submitOrder(event) {
  event.preventDefault();
  const message = qs("#formMessage");
  message.textContent = "";
  qs("#payButton").disabled = true;

  try {
    const data = await api("/api/orders", {
      method: "POST",
      body: JSON.stringify({
        productId: selectedProduct.id,
        player: qs("#player").value.trim(),
        email: qs("#email").value.trim(),
        agreement: qs("#agreement").checked
      })
    });
    message.textContent = "Платеж создан. Перенаправляю...";
    window.location.href = data.confirmationUrl;
  } catch (error) {
    message.textContent = error.message;
    qs("#payButton").disabled = false;
  }
}

async function init() {
  const session = await api("/api/session", { headers: {} });
  csrfToken = session.csrfToken;
  const data = await api("/api/products", { headers: {} });
  products = data.products;
  renderProducts();
  renderMaintenance(data.settings);
  qs("#checkoutForm").addEventListener("submit", submitOrder);
}

init().catch((error) => {
  qs("#formMessage").textContent = error.message;
});
