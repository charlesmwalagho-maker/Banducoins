const { getStore, connectLambda } = require("@netlify/blobs");

function norm(ph) {
  let s = String(ph || "").replace("+", "").replace(/\s/g, "").trim();
  if (s.startsWith("0")) s = "254" + s.slice(1);
  return s;
}

exports.handler = async (event) => {
  try {
    connectLambda(event);
    const body = JSON.parse(event.body || "{}");
    const phone = norm(body.phone);
    if (!phone) return { statusCode: 400, body: JSON.stringify({ error: "Phone required" }) };

    if (process.env.ADMIN_PASS && body.adminPass !== process.env.ADMIN_PASS) {
      return { statusCode: 401, body: JSON.stringify({ error: "Wrong admin password" }) };
    }

    const coins = Number(body.coins || body.amount || 0);
    if (!coins) return { statusCode: 400, body: JSON.stringify({ error: "Coins required" }) };

    const store = getStore("wallets");
    const user = (await store.get(phone, { type: "json" })) || { coins: 100, earningCoins: 0 };
    user.coins = (user.coins || 0) + coins;
    await store.setJSON(phone, user);

    return { statusCode: 200, body: JSON.stringify({ success: true, newBalance: user.coins }) };
  } catch (e) {
    return { statusCode: 500, body: JSON.stringify({ error: e.message }) };
  }
};
