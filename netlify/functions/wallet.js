const { getStore, connectLambda } = require("@netlify/blobs");

function norm(ph) {
  let s = String(ph || "").replace("+", "").replace(/\s/g, "").trim();
  if (s.startsWith("0")) s = "254" + s.slice(1);
  return s;
}

exports.handler = async (event) => {
  const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
  if (event.httpMethod === "OPTIONS") return { statusCode: 200, headers: cors, body: "" };

  try {
    connectLambda(event);
    const store = getStore("wallets");

    if (event.httpMethod === "GET") {
      const phone = norm(event.queryStringParameters?.phone);
      if (!phone) return { statusCode: 400, headers: cors, body: JSON.stringify({ error: "Missing phone" }) };
      let wallet = await store.get(phone, { type: "json" });
      if (!wallet) {
        wallet = { coins: 100, earningCoins: 0 };
        await store.setJSON(phone, wallet);
      }
      return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify(wallet) };
    }

    if (event.httpMethod === "POST") {
      const body = JSON.parse(event.body || "{}");
      const phone = norm(body.phone);
      if (!phone) return { statusCode: 400, headers: cors, body: JSON.stringify({ error: "Missing phone" }) };
      const existing = (await store.get(phone, { type: "json" })) || { coins: 100, earningCoins: 0 };
      if (body.coins !== undefined) existing.coins = Number(body.coins);
      await store.setJSON(phone, existing);
      return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify(existing) };
    }

    return { statusCode: 405, headers: cors, body: "Method Not Allowed" };
  } catch (e) {
    return { statusCode: 500, headers: cors, body: JSON.stringify({ error: e.message }) };
  }
};
