const crypto = require("crypto");
const config = require("./config");

function money(value) {
  return Number(value).toFixed(2);
}

function publicOrderUrl(orderId) {
  return `${config.BASE_URL.replace(/\/$/, "")}/thanks.html?order=${encodeURIComponent(orderId)}`;
}

function productName(product) {
  return `Донат ${product.name}`;
}

function buildReceipt(order, product) {
  if (!config.YOOKASSA_RECEIPTS_ENABLED || !order.email) return undefined;
  return {
    customer: {
      email: order.email
    },
    items: [
      {
        description: productName(product),
        quantity: "1.00",
        amount: {
          value: money(product.price),
          currency: "RUB"
        },
        vat_code: config.YOOKASSA_VAT_CODE,
        payment_mode: "full_payment",
        payment_subject: "service"
      }
    ]
  };
}

async function createMockPayment(order) {
  const token = crypto.randomBytes(24).toString("hex");
  return {
    provider: "mock",
    providerPaymentId: `mock_${order.id}`,
    paymentToken: token,
    confirmationUrl: `/mock-pay.html?order=${encodeURIComponent(order.id)}&token=${encodeURIComponent(token)}`
  };
}

async function createYooKassaPayment(order, product) {
  if (!config.YOOKASSA_SHOP_ID || !config.YOOKASSA_SECRET_KEY) {
    throw new Error("YOOKASSA_SHOP_ID and YOOKASSA_SECRET_KEY are required");
  }

  const auth = Buffer.from(
    `${config.YOOKASSA_SHOP_ID}:${config.YOOKASSA_SECRET_KEY}`
  ).toString("base64");

  const body = {
    amount: {
      value: money(product.price),
      currency: "RUB"
    },
    capture: true,
    confirmation: {
      type: "redirect",
      return_url: publicOrderUrl(order.id)
    },
    description: `${productName(product)} для ${order.player}`,
    metadata: {
      orderId: order.id,
      player: order.player,
      productId: product.id
    }
  };

  const receipt = buildReceipt(order, product);
  if (receipt) body.receipt = receipt;

  const response = await fetch("https://api.yookassa.ru/v3/payments", {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/json",
      "Idempotence-Key": order.id
    },
    body: JSON.stringify(body)
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.description || data.message || "YooKassa payment failed");
  }

  return {
    provider: "yookassa",
    providerPaymentId: data.id,
    confirmationUrl: data.confirmation && data.confirmation.confirmation_url,
    raw: data
  };
}

async function createPayment(order, product) {
  if (config.PAYMENT_PROVIDER === "mock") return createMockPayment(order, product);
  if (config.PAYMENT_PROVIDER === "yookassa") return createYooKassaPayment(order, product);
  throw new Error(`Unknown PAYMENT_PROVIDER: ${config.PAYMENT_PROVIDER}`);
}

async function getYooKassaPayment(paymentId) {
  if (!config.YOOKASSA_SHOP_ID || !config.YOOKASSA_SECRET_KEY) {
    throw new Error("YooKassa credentials are required for payment verification");
  }

  const auth = Buffer.from(
    `${config.YOOKASSA_SHOP_ID}:${config.YOOKASSA_SECRET_KEY}`
  ).toString("base64");
  const response = await fetch(`https://api.yookassa.ru/v3/payments/${paymentId}`, {
    headers: {
      Authorization: `Basic ${auth}`
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.description || data.message || "YooKassa verification failed");
  }
  return data;
}

module.exports = {
  createPayment,
  getYooKassaPayment
};
