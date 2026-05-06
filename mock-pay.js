let csrfToken = "";

function qs(selector) {
  return document.querySelector(selector);
}

function row(label, value) {
  const item = document.createElement("div");
  item.className = "status-row";
  const left = document.createElement("span");
  left.textContent = label;
  const right = document.createElement("strong");
  right.textContent = value;
  item.append(left, right);
  return item;
}

async function jsonFetch(path, options = {}) {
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

async function init() {
  const params = new URL(window.location.href).searchParams;
  const orderId = params.get("order");
  const token = params.get("token");
  const details = qs("#paymentDetails");
  const button = qs("#confirmPayment");

  const session = await jsonFetch("/api/session", { headers: {} });
  csrfToken = session.csrfToken;

  if (!orderId || !token) {
    details.append(row("Ошибка", "Некорректная ссылка оплаты"));
    button.disabled = true;
    return;
  }

  const data = await jsonFetch(`/api/orders/${encodeURIComponent(orderId)}`, { headers: {} });
  details.append(row("Игрок", data.order.player));
  details.append(row("Донат", data.order.productName));
  details.append(row("Сумма", `${data.order.amount} ₽`));

  button.addEventListener("click", async () => {
    button.disabled = true;
    qs("#payMessage").textContent = "Подтверждаю оплату...";
    try {
      await jsonFetch("/api/payments/mock/confirm", {
        method: "POST",
        body: JSON.stringify({ orderId, token })
      });
      window.location.href = `/thanks.html?order=${encodeURIComponent(orderId)}`;
    } catch (error) {
      qs("#payMessage").textContent = error.message;
      button.disabled = false;
    }
  });
}

init().catch((error) => {
  qs("#payMessage").textContent = error.message;
});
