const statusTitles = {
  pending: "Ожидает оплаты",
  paid: "Оплачен",
  payment_failed: "Ошибка оплаты"
};

const deliveryTitles = {
  not_started: "Не начата",
  queued: "В очереди",
  failed: "Ошибка выдачи",
  delivered: "Выдано"
};

function qs(selector) {
  return document.querySelector(selector);
}

function row(label, value, className = "") {
  const item = document.createElement("div");
  item.className = "status-row";
  const left = document.createElement("span");
  left.textContent = label;
  const right = document.createElement("strong");
  right.className = className;
  right.textContent = value;
  item.append(left, right);
  return item;
}

async function loadOrder(orderId) {
  const root = qs("#orderStatus");
  root.textContent = "";
  if (!orderId) {
    root.append(row("Статус", "Введите ID заказа"));
    return;
  }

  try {
    const response = await fetch(`/api/orders/${encodeURIComponent(orderId)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Заказ не найден");
    const order = data.order;
    qs("#orderInput").value = order.id;
    root.append(row("Игрок", order.player));
    root.append(row("Донат", order.productName));
    root.append(row("Оплата", statusTitles[order.status] || order.status, order.status === "paid" ? "success" : ""));
    root.append(
      row(
        "Выдача",
        deliveryTitles[order.deliveryStatus] || order.deliveryStatus,
        order.deliveryStatus === "delivered" ? "success" : order.deliveryStatus === "failed" ? "danger" : ""
      )
    );
    root.append(row("ID", order.id));
  } catch (error) {
    root.append(row("Ошибка", error.message, "danger"));
  }
}

function init() {
  const url = new URL(window.location.href);
  const orderId = url.searchParams.get("order") || "";
  qs("#orderInput").value = orderId;
  qs("#lookupButton").addEventListener("click", () => {
    const id = qs("#orderInput").value.trim();
    history.replaceState(null, "", id ? `/thanks.html?order=${encodeURIComponent(id)}` : "/thanks.html");
    loadOrder(id);
  });
  loadOrder(orderId);
}

init();
