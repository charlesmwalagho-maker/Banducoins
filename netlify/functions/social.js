const crypto = require("crypto");
const { getStore, connectLambda } = require("@netlify/blobs");

function normWallet(ph) {
  let s = String(ph || "").replace("+", "").replace(/\s/g, "").trim();
  if (s.startsWith("0")) s = "254" + s.slice(1);
  return s;
}

function b64u(obj) {
  return Buffer.from(JSON.stringify(obj)).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function makeLiveKitToken(apiKey, apiSecret, opts) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64u({ alg: "HS256", typ: "JWT" });
  const payload = b64u({
    iss: apiKey, sub: opts.identity, name: opts.name || opts.identity,
    iat: now, nbf: now - 10, exp: now + 14400,
    video: { room: opts.room, roomJoin: true, canPublish: !!opts.canPublish, canSubscribe: true, canPublishData: true }
  });
  const sig = crypto.createHmac("sha256", apiSecret).update(header + "." + payload).digest("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  return header + "." + payload + "." + sig;
}

function checkBanError(u) {
  if (!u) return "";
  if (u.bannedPermanent) return "🚫 This account has been permanently banned (3 strikes).";
  if (u.blockedUntil && Date.now() < Number(u.blockedUntil)) {
    return "⏳ Account blocked for 7 days until " + new Date(u.blockedUntil).toLocaleDateString();
  }
  return "";
}

exports.handler = async (event) => {
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
  };
  if (event.httpMethod === "OPTIONS") return { statusCode: 200, headers: cors, body: "" };

  try {
    connectLambda(event);
    const usersStore = getStore("users");
    const postsStore = getStore("posts");
    const mediaStore = getStore("media");
    const chatsStore = getStore("chats");
    const walletsStore = getStore("wallets");
    const notifsStore = getStore("notifs");
    const livesStore = getStore("lives");
    const payoutsStore = getStore("payouts");
    const songsStore = getStore("songs");
    const channelsStore = getStore("channels");

    if (event.httpMethod === "GET") {
      const q = event.queryStringParameters || {};
      const action = q.action || "";

      if (action === "turn") {
        const app = (process.env.METERED_APP_NAME || "").trim().replace(/^https?:\/\//, "").replace(/\.metered\.live.*$/, "");
        const key = (process.env.METERED_API_KEY || "").trim();
        let ice = [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }];
        if (app && key) {
          try {
            const tr = await fetch("https://" + app + ".metered.live/api/v1/turn/credentials?apiKey=" + encodeURIComponent(key));
            const td = await tr.json();
            if (Array.isArray(td) && td.length) ice = td;
          } catch (e) {}
        }
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify(ice) };
      }

      if (action === "media" && q.id) {
        const item = await mediaStore.get(q.id, { type: "json" });
        if (!item || !item.data) return { statusCode: 404, body: "Not found" };
        return {
          statusCode: 200,
          headers: { "Content-Type": item.mime || "application/octet-stream", "Cache-Control": "public, max-age=31536000", "Access-Control-Allow-Origin": "*" },
          body: item.data,
          isBase64Encoded: true
        };
      }

      if (action === "users") {
        const list = (await usersStore.get("all_users", { type: "json" })) || [];
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify(list.map((u) => { const c = { ...u }; delete c.passHash; return c; })) };
      }

      if (action === "posts") {
        const posts = (await postsStore.get("feed", { type: "json" })) || [];
        const now = Date.now();
        const clean = posts.map((p) => (p.createdAt && (now - p.createdAt) >= 86400000 && Array.isArray(p.viewedBy) && p.viewedBy.length) ? { ...p, viewedBy: [] } : p);
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify(clean) };
      }

      if (action === "artistSongs") {
        const songs = (await songsStore.get("catalog", { type: "json" })) || [];
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify(songs) };
      }

      if (action === "top30") {
        const songs = (await songsStore.get("catalog", { type: "json" })) || [];
        const ranked = songs.slice().sort((a, b) => {
          const sa = (a.reuses || 0) * 5 + (a.downloads || 0) * 4 + (a.plays || 0) * 2 + (a.likes || 0);
          const sb = (b.reuses || 0) * 5 + (b.downloads || 0) * 4 + (b.plays || 0) * 2 + (b.likes || 0);
          return sb - sa;
        }).slice(0, 30);
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify(ranked) };
      }

      if (action === "channels") {
        const chs = (await channelsStore.get("list", { type: "json" })) || [];
        const cposts = (await channelsStore.get("posts", { type: "json" })) || [];
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ channels: chs, channelPosts: cposts }) };
      }

      if (action === "chat" && q.key) {
        const msgs = (await chatsStore.get(q.key, { type: "json" })) || [];
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify(msgs) };
      }

      if (action === "notifs" && q.phone) {
        const items = (await notifsStore.get(normWallet(q.phone), { type: "json" })) || [];
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify(items) };
      }

      if (action === "liveList") {
        const now = Date.now();
        let lives = (await livesStore.get("active", { type: "json" })) || [];
        lives = lives.filter((l) => (now - (l.updatedAt || l.startedAt || 0)) < 7200000);
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify(lives) };
      }

      if (action === "payouts") {
        const list = (await payoutsStore.get("queue", { type: "json" })) || [];
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify(list) };
      }

      if (action === "adminOverview") {
        const allUsers = (await usersStore.get("all_users", { type: "json" })) || [];
        const posts = (await postsStore.get("feed", { type: "json" })) || [];
        const payouts = (await payoutsStore.get("queue", { type: "json" })) || [];
        const chs = (await channelsStore.get("list", { type: "json" })) || [];
        const pendingArtists = allUsers.filter((u) => u.artistStatus === "pending").map((u) => { const c = { ...u }; delete c.passHash; return c; });
        return {
          statusCode: 200,
          headers: { ...cors, "Content-Type": "application/json" },
          body: JSON.stringify({
            pendingArtists,
            usersCount: allUsers.length,
            postsCount: posts.length,
            channelsCount: chs.length,
            payoutsCount: payouts.filter((p) => p.status === "pending").length,
            users: allUsers.map((u) => { const c = { ...u }; delete c.passHash; return c; }),
            posts: posts.slice(0, 60)
          })
        };
      }

      return { statusCode: 400, headers: cors, body: JSON.stringify({ error: "Unknown action" }) };
    }

    if (event.httpMethod === "POST") {
      const body = JSON.parse(event.body || "{}");
      const action = body.action || "";

      if (action === "livekitToken") {
        const apiKey = (process.env.LIVEKIT_API_KEY || "").trim();
        const apiSecret = (process.env.LIVEKIT_API_SECRET || "").trim();
        if (!apiKey || !apiSecret) return { statusCode: 500, headers: cors, body: JSON.stringify({ error: "LIVEKIT_API_KEY or LIVEKIT_API_SECRET not set" }) };
        const token = makeLiveKitToken(apiKey, apiSecret, {
          room: String(body.room || "bandu_live"),
          identity: String(body.identity || "guest_" + Date.now()),
          name: String(body.name || "User"),
          canPublish: !!body.canPublish
        });
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ token, url: "wss://banducoins-kem3ed00.livekit.cloud" }) };
      }

      if (action === "signup") {
        const phone = String(body.phone || "").trim();
        const name = String(body.name || "").trim();
        const usernameLower = name.toLowerCase();
        const refCode = String(body.refCode || "").trim().toUpperCase();
        if (!phone || !name || !body.passHash) return { statusCode: 400, headers: cors, body: JSON.stringify({ error: "Missing fields" }) };

        const allUsers = (await usersStore.get("all_users", { type: "json" })) || [];
        if (allUsers.find((u) => u.phone === phone)) return { statusCode: 409, headers: cors, body: JSON.stringify({ error: "This phone already has an account. LOGIN instead." }) };
        if (allUsers.find((u) => (u.usernameLower || "") === usernameLower)) return { statusCode: 409, headers: cors, body: JSON.stringify({ error: "Username " + name + " is already taken!" }) };

        const newUser = {
          phone, name, usernameLower, passHash: body.passHash,
          bio: "", avatar: "", cover: "", location: "Eldoret, Kenya",
          website: "banducoins.com", type: body.type || "Fan", isPrivate: false,
          artistStatus: "none", nationalId: "", idPhoto: "", audiomackLink: "", audiomackProof: "",
          agreementSigned: false, signatureName: "", strikes: 0, blockedUntil: 0, bannedPermanent: false,
          termsAcceptedAt: Date.now(), followers: [], following: [], followRequests: [], watchedVideos: [],
          refCode: "BANDU" + phone.slice(-4), createdAt: Date.now()
        };

        let startCoins = 100;
        let referrerUser = null;
        if (refCode) {
          referrerUser = allUsers.find((u) => (u.refCode || ("BANDU" + u.phone.slice(-4))).toUpperCase() === refCode && u.phone !== phone);
          if (referrerUser) {
            startCoins = 200;
            const refKey = normWallet(referrerUser.phone);
            const refWallet = (await walletsStore.get(refKey, { type: "json" })) || { coins: 100, earningCoins: 0 };
            refWallet.coins = (refWallet.coins || 0) + 100;
            await walletsStore.setJSON(refKey, refWallet);
            const refNotifs = (await notifsStore.get(refKey, { type: "json" })) || [];
            refNotifs.unshift({ from: phone, text: "🎁 Referral Bonus: +100 coins! " + name + " joined using your code.", type: "ref", time: new Date().toLocaleString(), read: false });
            await notifsStore.setJSON(refKey, refNotifs.slice(0, 50));
          }
        }

        allUsers.push(newUser);
        await usersStore.setJSON("all_users", allUsers);
        await walletsStore.setJSON(normWallet(phone), { coins: startCoins, earningCoins: 0 });
        const safeUser = { ...newUser }; delete safeUser.passHash;
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ ok: true, user: safeUser, coins: startCoins, referralAwardedTo: referrerUser ? referrerUser.name : null }) };
      }

      if (action === "login") {
        const phone = String(body.phone || "").trim();
        const allUsers = (await usersStore.get("all_users", { type: "json" })) || [];
        const found = allUsers.find((u) => u.phone === phone);
        if (!found || found.passHash !== body.passHash) return { statusCode: 401, headers: cors, body: JSON.stringify({ error: "Wrong phone or password" }) };
        const banMsg = checkBanError(found);
        if (banMsg) return { statusCode: 403, headers: cors, body: JSON.stringify({ error: banMsg }) };
        const safeUser = { ...found }; delete safeUser.passHash;
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ ok: true, user: safeUser }) };
      }

      if (action === "updateProfile") {
        const phone = String(body.phone || "").trim();
        const allUsers = (await usersStore.get("all_users", { type: "json" })) || [];
        let idx = allUsers.findIndex((u) => u.phone === phone);
        if (idx < 0) {
          allUsers.push({ phone, isPrivate: false, artistStatus: "none", strikes: 0, followers: [], following: [], followRequests: [], watchedVideos: [], refCode: "BANDU" + phone.slice(-4), createdAt: Date.now() });
          idx = allUsers.length - 1;
        }
        if (body.name) {
          const ul = body.name.toLowerCase();
          if (allUsers.find((u, i) => i !== idx && (u.usernameLower || "") === ul)) return { statusCode: 409, headers: cors, body: JSON.stringify({ error: "Username already taken!" }) };
          allUsers[idx].name = body.name; allUsers[idx].usernameLower = ul;
        }
        ["bio", "avatar", "cover", "location", "website", "type", "isPrivate"].forEach((k) => { if (body[k] !== undefined) allUsers[idx][k] = body[k]; });
        await usersStore.setJSON("all_users", allUsers);
        const safeUser = { ...allUsers[idx] }; delete safeUser.passHash;
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ ok: true, user: safeUser }) };
      }

      if (action === "submitArtistKyc") {
        const phone = String(body.phone || "").trim();
        const allUsers = (await usersStore.get("all_users", { type: "json" })) || [];
        const u = allUsers.find((x) => x.phone === phone);
        if (!u) return { statusCode: 404, headers: cors, body: JSON.stringify({ error: "User not found" }) };
        if (!body.nationalId || !body.idPhoto || !body.agreementSigned || !body.signatureName) {
          return { statusCode: 400, headers: cors, body: JSON.stringify({ error: "National ID, ID Photo & Signed Agreement required" }) };
        }
        u.type = "Artist";
        u.nationalId = String(body.nationalId).trim();
        u.idPhoto = body.idPhoto;
        u.audiomackLink = String(body.audiomackLink || "").trim();
        u.audiomackProof = body.audiomackProof || "";
        u.agreementSigned = true;
        u.signatureName = String(body.signatureName).trim();
        u.artistStatus = "pending";
        u.kycSubmittedAt = Date.now();
        await usersStore.setJSON("all_users", allUsers);
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ ok: true, artistStatus: "pending" }) };
      }

      if (action === "adminApproveArtist") {
        if (process.env.ADMIN_PASS && body.adminPass && body.adminPass !== process.env.ADMIN_PASS) return { statusCode: 401, headers: cors, body: JSON.stringify({ error: "Wrong admin password" }) };
        const allUsers = (await usersStore.get("all_users", { type: "json" })) || [];
        const u = allUsers.find((x) => x.phone === body.phone);
        if (!u) return { statusCode: 404, headers: cors, body: JSON.stringify({ error: "User not found" }) };
        u.artistStatus = body.approve ? "approved" : "rejected";
        await usersStore.setJSON("all_users", allUsers);
        const nt = (await notifsStore.get(normWallet(u.phone), { type: "json" })) || [];
        nt.unshift({ from: "admin", text: body.approve ? "✅ Your Artist Verification & Agreement were APPROVED!" : "❌ Your Artist Verification was rejected.", type: "kyc", time: new Date().toLocaleString(), read: false });
        await notifsStore.setJSON(normWallet(u.phone), nt.slice(0, 50));
        return { statusCode: 200, headers: cors, body: JSON.stringify({ ok: true, artistStatus: u.artistStatus }) };
      }

      if (action === "adminStrike") {
        if (process.env.ADMIN_PASS && body.adminPass && body.adminPass !== process.env.ADMIN_PASS) return { statusCode: 401, headers: cors, body: JSON.stringify({ error: "Wrong admin password" }) };
        const targetPhone = String(body.phone || "").trim();
        const reason = String(body.reason || "Copyright / DStv / Watermark / Stolen Upload");
        const allUsers = (await usersStore.get("all_users", { type: "json" })) || [];
        const u = allUsers.find((x) => x.phone === targetPhone);
        let posts = (await postsStore.get("feed", { type: "json" })) || [];
        if (body.createdAt) posts = posts.filter((x) => !(x.createdAt === body.createdAt && x.phone === targetPhone));
        let msg = "Post deleted.";
        if (u) {
          u.strikes = Math.min(3, (u.strikes || 0) + 1);
          if (u.strikes === 1) msg = "⚠️ Strike 1/3: Post deleted (" + reason + ").";
          else if (u.strikes === 2) { u.blockedUntil = Date.now() + 7 * 86400000; msg = "⏳ Strike 2/3: Account BLOCKED for 7 days (" + reason + ")."; }
          else { u.bannedPermanent = true; posts = posts.filter((x) => x.phone !== targetPhone); msg = "🚫 Strike 3/3: Account BANNED FOREVER (" + reason + ")."; }
          await usersStore.setJSON("all_users", allUsers);
          const nt = (await notifsStore.get(normWallet(targetPhone), { type: "json" })) || [];
          nt.unshift({ from: "admin", text: msg, type: "strike", time: new Date().toLocaleString(), read: false });
          await notifsStore.setJSON(normWallet(targetPhone), nt.slice(0, 50));
        }
        await postsStore.setJSON("feed", posts);
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ ok: true, strikes: u ? u.strikes : 1, message: msg }) };
      }

      if (action === "adminUnban") {
        if (process.env.ADMIN_PASS && body.adminPass && body.adminPass !== process.env.ADMIN_PASS) return { statusCode: 401, headers: cors, body: JSON.stringify({ error: "Wrong admin password" }) };
        const allUsers = (await usersStore.get("all_users", { type: "json" })) || [];
        const u = allUsers.find((x) => x.phone === body.phone);
        if (u) { u.strikes = 0; u.blockedUntil = 0; u.bannedPermanent = false; await usersStore.setJSON("all_users", allUsers); }
        return { statusCode: 200, headers: cors, body: JSON.stringify({ ok: true }) };
      }

      if (action === "resetPass") {
        const phone = String(body.phone || "").trim();
        const allUsers = (await usersStore.get("all_users", { type: "json" })) || [];
        const u = allUsers.find((x) => x.phone === phone);
        if (!u) return { statusCode: 404, headers: cors, body: JSON.stringify({ error: "Account not found" }) };
        u.passHash = body.passHash;
        await usersStore.setJSON("all_users", allUsers);
        return { statusCode: 200, headers: cors, body: JSON.stringify({ ok: true }) };
      }

      if (action === "artistSong") {
        const song = body.song || {};
        const allUsers = (await usersStore.get("all_users", { type: "json" })) || [];
        const artist = allUsers.find((u) => u.phone === song.artistPhone);
        if (!artist || artist.artistStatus !== "approved") {
          return { statusCode: 403, headers: cors, body: JSON.stringify({ error: "Artist KYC & Agreement must be approved by Admin before uploading songs." }) };
        }
        song.fee = 0; song.plays = 0; song.reuses = 0; song.downloads = 0; song.likes = 0;
        const songs = (await songsStore.get("catalog", { type: "json" })) || [];
        songs.unshift(song);
        await songsStore.setJSON("catalog", songs.slice(0, 200));
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ ok: true, song }) };
      }

      if (action === "songStat") {
        const songs = (await songsStore.get("catalog", { type: "json" })) || [];
        const s = songs.find((x) => x.id === body.songId || x.name === body.songName);
        if (s) {
          if (body.op === "play") s.plays = (s.plays || 0) + 1;
          else if (body.op === "reuse") s.reuses = (s.reuses || 0) + 1;
          else if (body.op === "download") s.downloads = (s.downloads || 0) + 1;
          else if (body.op === "like") s.likes = (s.likes || 0) + 1;
          await songsStore.setJSON("catalog", songs);
        }
        return { statusCode: 200, headers: cors, body: JSON.stringify({ ok: true }) };
      }

      if (action === "createChannel") {
        const ch = body.channel || {};
        ch.price = 0;
        if (ch.channelType === "artist") {
          const allUsers = (await usersStore.get("all_users", { type: "json" })) || [];
          const u = allUsers.find((x) => x.phone === ch.owner);
          if (!u || u.artistStatus !== "approved") {
            return { statusCode: 403, headers: cors, body: JSON.stringify({ error: "Artist Agreement must be signed & approved by Admin first." }) };
          }
        }
        const chs = (await channelsStore.get("list", { type: "json" })) || [];
        chs.unshift(ch);
        await channelsStore.setJSON("list", chs.slice(0, 100));
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ ok: true, channel: ch }) };
      }

      if (action === "updateChannelSettings") {
        const chs = (await channelsStore.get("list", { type: "json" })) || [];
        const ch = chs.find((c) => c.id === body.channelId && c.owner === body.phone);
        if (ch) {
          ["name", "desc", "avatar", "cover", "category", "allowDownload", "isPublic"].forEach((k) => {
            if (body[k] !== undefined) ch[k] = body[k];
          });
          await channelsStore.setJSON("list", chs);
        }
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ ok: true, channel: ch || null }) };
      }

      if (action === "subscribeChannel") {
        const chs = (await channelsStore.get("list", { type: "json" })) || [];
        const ch = chs.find((c) => c.id === body.channelId);
        if (ch) {
          if (!Array.isArray(ch.subscribers)) ch.subscribers = [];
          if (body.unsub) ch.subscribers = ch.subscribers.filter((x) => x !== body.phone);
          else if (!ch.subscribers.includes(body.phone)) ch.subscribers.push(body.phone);
          await channelsStore.setJSON("list", chs);
        }
        return { statusCode: 200, headers: cors, body: JSON.stringify({ ok: true }) };
      }

      if (action === "channelPost") {
        const cp = body.post || {};
        cp.views = 0; cp.paidViews = 0; cp.coinsSpent = 0;
        const cposts = (await channelsStore.get("posts", { type: "json" })) || [];
        cposts.unshift(cp);
        await channelsStore.setJSON("posts", cposts.slice(0, 200));
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ ok: true, post: cp }) };
      }

      if (action === "deleteChannelPost") {
        const cposts = (await channelsStore.get("posts", { type: "json" })) || [];
        await channelsStore.setJSON("posts", cposts.filter((x) => !(x.createdAt === body.createdAt && x.channelId === body.channelId && x.phone === body.phone)));
        return { statusCode: 200, headers: cors, body: JSON.stringify({ ok: true }) };
      }

      if (action === "channelWatch") {
        const ownerPhone = String(body.ownerPhone || "").trim();
        const cost = Number(body.cost || 1);
        const channelType = body.channelType || "updates";
        const paid = !!body.paid;
        if (body.channelId && body.createdAt) {
          const cposts = (await channelsStore.get("posts", { type: "json" })) || [];
          const cp = cposts.find((x) => x.channelId === body.channelId && x.createdAt === body.createdAt);
          if (cp) {
            cp.views = (cp.views || 0) + 1;
            if (paid) { cp.paidViews = (cp.paidViews || 0) + 1; cp.coinsSpent = (cp.coinsSpent || 0) + cost; }
            await channelsStore.setJSON("posts", cposts);
          }
        }
        if (paid && channelType === "artist" && ownerPhone && cost > 0 && ownerPhone !== body.viewerPhone) {
          const earn = Math.max(1, Math.round(cost * 0.70));
          const okKey = normWallet(ownerPhone);
          const ow = (await walletsStore.get(okKey, { type: "json" })) || { coins: 100, earningCoins: 0 };
          ow.earningCoins = (ow.earningCoins || 0) + earn;
          await walletsStore.setJSON(okKey, ow);
        }
        return { statusCode: 200, headers: cors, body: JSON.stringify({ ok: true }) };
      }

      if (action === "channelReact") {
        const cposts = (await channelsStore.get("posts", { type: "json" })) || [];
        const cp = cposts.find((x) => x.createdAt === body.createdAt && x.channelId === body.channelId);
        if (cp && body.phone && body.emoji) {
          if (!cp.reactions) cp.reactions = {};
          if (!cp.userReactions) cp.userReactions = {};
          const prev = cp.userReactions[body.phone];
          if (prev === body.emoji) { cp.reactions[prev] = Math.max(0, (cp.reactions[prev] || 1) - 1); delete cp.userReactions[body.phone]; }
          else { if (prev) cp.reactions[prev] = Math.max(0, (cp.reactions[prev] || 1) - 1); cp.userReactions[body.phone] = body.emoji; cp.reactions[body.emoji] = (cp.reactions[body.emoji] || 0) + 1; }
          await channelsStore.setJSON("posts", cposts);
        }
        return { statusCode: 200, headers: cors, body: JSON.stringify({ ok: true }) };
      }

      if (action === "post") {
        const post = body.post || {};
        const allUsers = (await usersStore.get("all_users", { type: "json" })) || [];
        const u = allUsers.find((x) => x.phone === post.phone);
        const banMsg = checkBanError(u);
        if (banMsg) return { statusCode: 403, headers: cors, body: JSON.stringify({ error: banMsg }) };
        post.stage = 1; post.paidViews = 0; post.coinsSpent = 0;
        const posts = (await postsStore.get("feed", { type: "json" })) || [];
        posts.unshift(post);
        await postsStore.setJSON("feed", posts.slice(0, 150));
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ ok: true, post }) };
      }

      if (action === "postAction") {
        const posts = (await postsStore.get("feed", { type: "json" })) || [];
        if (body.op === "delete") {
          await postsStore.setJSON("feed", posts.filter((x) => !(x.createdAt === body.createdAt && x.phone === body.phone)));
          return { statusCode: 200, headers: cors, body: JSON.stringify({ ok: true }) };
        }
        const p = posts.find((x) => x.createdAt === body.createdAt && x.phone === body.phone);
        if (p) {
          if (body.op === "like") { p.likes = body.likes; p.likedBy = body.likedBy; if (Array.isArray(body.likedByUsers)) p.likedByUsers = body.likedByUsers; }
          else if (body.op === "comment") p.comments = body.comments;
          else if (body.op === "share") p.shares = body.shares;
          else if (body.op === "view") {
            p.views = (p.views || 0) + 1;
            if (body.paid) {
              p.paidViews = (p.paidViews || 0) + 1;
              p.coinsSpent = (p.coinsSpent || 0) + Number(body.coins || 1);
            }
            const now = Date.now();
            if (p.createdAt && (now - p.createdAt) < 86400000 && body.viewerPhone) {
              if (!Array.isArray(p.viewedBy)) p.viewedBy = [];
              if (!p.viewedBy.find((v) => v.phone === body.viewerPhone)) {
                p.viewedBy.unshift({ phone: body.viewerPhone, name: body.viewerName || body.viewerPhone, avatar: body.viewerAvatar || "", at: now });
                p.viewedBy = p.viewedBy.slice(0, 200);
              }
            }
          }
          const eng = (p.likes || 0) + (p.shares || 0) * 2;
          if ((p.views || 0) >= 40 && eng >= 15) p.stage = 3;
          else if ((p.views || 0) >= 12 && eng >= 4) p.stage = Math.max(p.stage || 1, 2);
          await postsStore.setJSON("feed", posts);
        }
        return { statusCode: 200, headers: cors, body: JSON.stringify({ ok: true }) };
      }

      if (action === "follow") {
        const allUsers = (await usersStore.get("all_users", { type: "json" })) || [];
        const me = allUsers.find((u) => u.phone === body.followerPhone);
        const target = allUsers.find((u) => u.phone === body.targetPhone);
        let requested = false;
        if (target) {
          if (!Array.isArray(target.followers)) target.followers = [];
          if (!Array.isArray(target.followRequests)) target.followRequests = [];
          if (body.follow) {
            if (target.isPrivate && !target.followers.includes(body.followerPhone)) {
              if (!target.followRequests.includes(body.followerPhone)) target.followRequests.push(body.followerPhone);
              requested = true;
              const tNotifs = (await notifsStore.get(normWallet(target.phone), { type: "json" })) || [];
              tNotifs.unshift({ from: body.followerPhone, text: "🔒 " + (me ? me.name : body.followerPhone) + " requested to follow you", type: "req", time: new Date().toLocaleString(), read: false });
              await notifsStore.setJSON(normWallet(target.phone), tNotifs.slice(0, 50));
            } else {
              if (!target.followers.includes(body.followerPhone)) target.followers.push(body.followerPhone);
              if (me) { if (!Array.isArray(me.following)) me.following = []; if (!me.following.includes(body.targetPhone)) me.following.push(body.targetPhone); }
            }
          } else {
            target.followers = target.followers.filter((x) => x !== body.followerPhone);
            target.followRequests = target.followRequests.filter((x) => x !== body.followerPhone);
            if (me && Array.isArray(me.following)) me.following = me.following.filter((x) => x !== body.targetPhone);
          }
        }
        await usersStore.setJSON("all_users", allUsers);
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ ok: true, requested }) };
      }

      if (action === "respondFollowRequest") {
        const allUsers = (await usersStore.get("all_users", { type: "json" })) || [];
        const owner = allUsers.find((u) => u.phone === body.ownerPhone);
        const reqUser = allUsers.find((u) => u.phone === body.requesterPhone);
        if (owner) {
          if (!Array.isArray(owner.followRequests)) owner.followRequests = [];
          if (!Array.isArray(owner.followers)) owner.followers = [];
          owner.followRequests = owner.followRequests.filter((x) => x !== body.requesterPhone);
          if (body.accept && !owner.followers.includes(body.requesterPhone)) owner.followers.push(body.requesterPhone);
        }
        if (reqUser && body.accept) {
          if (!Array.isArray(reqUser.following)) reqUser.following = [];
          if (!reqUser.following.includes(body.ownerPhone)) reqUser.following.push(body.ownerPhone);
          const rNotifs = (await notifsStore.get(normWallet(reqUser.phone), { type: "json" })) || [];
          rNotifs.unshift({ from: body.ownerPhone, text: "✅ " + (owner ? owner.name : body.ownerPhone) + " accepted your follow request!", type: "follow", time: new Date().toLocaleString(), read: false });
          await notifsStore.setJSON(normWallet(reqUser.phone), rNotifs.slice(0, 50));
        }
        await usersStore.setJSON("all_users", allUsers);
        return { statusCode: 200, headers: cors, body: JSON.stringify({ ok: true }) };
      }

      if (action === "watched") {
        const allUsers = (await usersStore.get("all_users", { type: "json" })) || [];
        const me = allUsers.find((u) => u.phone === body.phone);
        if (me) {
          if (!Array.isArray(me.watchedVideos)) me.watchedVideos = [];
          if (!me.watchedVideos.includes(body.videoKey)) { me.watchedVideos.push(body.videoKey); if (me.watchedVideos.length > 500) me.watchedVideos = me.watchedVideos.slice(-500); await usersStore.setJSON("all_users", allUsers); }
        }
        return { statusCode: 200, headers: cors, body: JSON.stringify({ ok: true }) };
      }

      if (action === "chat") {
        const msgs = (await chatsStore.get(body.key, { type: "json" })) || [];
        msgs.push(body.msg);
        await chatsStore.setJSON(body.key, msgs.slice(-200));
        return { statusCode: 200, headers: cors, body: JSON.stringify({ ok: true }) };
      }

      if (action === "liveStart") {
        let lives = (await livesStore.get("active", { type: "json" })) || [];
        lives = lives.filter((l) => l.phone !== body.phone);
        lives.unshift({
          phone: body.phone, name: body.name || body.phone, avatar: body.avatar || "",
          guestLimit: Number(body.guestLimit || 0), startedAt: Date.now(), updatedAt: Date.now(), likes: 0,
          viewers: [], invitedGuests: [], guestRequests: [], activeGuests: [], lastGift: null,
          comments: [{ user: "BANDU LIVE", text: "We're notifying your followers that you're LIVE!" }],
          snapshot: body.snapshot || ""
        });
        await livesStore.setJSON("active", lives.slice(0, 50));
        return { statusCode: 200, headers: cors, body: JSON.stringify({ ok: true }) };
      }

      if (action === "livePing") {
        const lives = (await livesStore.get("active", { type: "json" })) || [];
        const l = lives.find((x) => x.phone === body.phone);
        if (l) { l.updatedAt = Date.now(); if (body.snapshot) l.snapshot = body.snapshot; if (body.guestLimit !== undefined) l.guestLimit = Number(body.guestLimit); await livesStore.setJSON("active", lives); }
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ live: l || null }) };
      }

      if (action === "liveEnd") {
        let lives = (await livesStore.get("active", { type: "json" })) || [];
        await livesStore.setJSON("active", lives.filter((l) => l.phone !== body.phone));
        return { statusCode: 200, headers: cors, body: JSON.stringify({ ok: true }) };
      }

      if (action === "liveInteract") {
        const lives = (await livesStore.get("active", { type: "json" })) || [];
        const l = lives.find((x) => x.phone === body.hostPhone);
        if (l) {
          if (!Array.isArray(l.viewers)) l.viewers = [];
          if (!Array.isArray(l.comments)) l.comments = [];
          if (!Array.isArray(l.invitedGuests)) l.invitedGuests = [];
          if (!Array.isArray(l.guestRequests)) l.guestRequests = [];
          if (!Array.isArray(l.activeGuests)) l.activeGuests = [];

          if (body.op === "setGuestLimit") l.guestLimit = Number(body.guestLimit || 0);
          else if (body.op === "join" && body.viewerPhone && body.viewerPhone !== body.hostPhone) {
            if (!l.viewers.find((v) => v.phone === body.viewerPhone)) {
              l.viewers.unshift({ phone: body.viewerPhone, name: body.viewerName || body.viewerPhone, avatar: body.viewerAvatar || "" });
              l.comments.push({ user: "👋", text: (body.viewerName || body.viewerPhone) + " joined" });
              l.comments = l.comments.slice(-60);
            }
          } else if (body.op === "leave" && body.viewerPhone) {
            l.viewers = l.viewers.filter((v) => v.phone !== body.viewerPhone);
            l.activeGuests = l.activeGuests.filter((g) => g.phone !== body.viewerPhone);
          } else if (body.op === "inviteGuest" && body.guestPhone) {
            if (!l.invitedGuests.find((g) => g.phone === body.guestPhone)) l.invitedGuests.push({ phone: body.guestPhone, name: body.guestName || body.guestPhone });
            l.comments.push({ user: "🎙️", text: "Invited " + (body.guestName || body.guestPhone) + " to join LIVE!" });
            l.comments = l.comments.slice(-60);
            const gNotifs = (await notifsStore.get(normWallet(body.guestPhone), { type: "json" })) || [];
            gNotifs.unshift({ from: body.hostPhone, text: "🔴 " + (l.name || body.hostPhone) + " invited you to join their LIVE!", type: "live_inv", time: new Date().toLocaleString(), read: false });
            await notifsStore.setJSON(normWallet(body.guestPhone), gNotifs.slice(0, 50));
          } else if (body.op === "acceptInvite" && body.guestPhone) {
            l.invitedGuests = l.invitedGuests.filter((g) => g.phone !== body.guestPhone);
            if (!l.activeGuests.find((g) => g.phone === body.guestPhone)) l.activeGuests.push({ phone: body.guestPhone, name: body.guestName || body.guestPhone, avatar: body.guestAvatar || "" });
            if (!l.viewers.find((v) => v.phone === body.guestPhone)) l.viewers.unshift({ phone: body.guestPhone, name: body.guestName || body.guestPhone, avatar: body.guestAvatar || "" });
            l.comments.push({ user: "🎙️", text: (body.guestName || body.guestPhone) + " joined on camera!" });
            l.comments = l.comments.slice(-60);
          } else if (body.op === "declineInvite" && body.guestPhone) {
            l.invitedGuests = l.invitedGuests.filter((g) => g.phone !== body.guestPhone);
          } else if (body.op === "requestGuest" && body.guestPhone) {
            if (!l.guestRequests.find((g) => g.phone === body.guestPhone)) l.guestRequests.push({ phone: body.guestPhone, name: body.guestName || body.guestPhone });
            l.comments.push({ user: "✋", text: (body.guestName || body.guestPhone) + " requested to join LIVE" });
            l.comments = l.comments.slice(-60);
          } else if (body.op === "approveGuest" && body.guestPhone) {
            l.guestRequests = l.guestRequests.filter((g) => g.phone !== body.guestPhone);
            if (!l.activeGuests.find((g) => g.phone === body.guestPhone)) l.activeGuests.push({ phone: body.guestPhone, name: body.guestName || body.guestPhone });
            l.comments.push({ user: "🎙️", text: (body.guestName || body.guestPhone) + " approved on camera!" });
            l.comments = l.comments.slice(-60);
          } else if (body.op === "like") l.likes = (l.likes || 0) + 1;
          else if (body.op === "comment" && body.comment) { l.comments.push(body.comment); l.comments = l.comments.slice(-60); }
          else if (body.op === "gift" && body.amount > 0) {
            const amt = Number(body.amount);
            const share = Math.round(amt * 0.75);
            const targetPhone = body.recipientPhone || body.hostPhone;
            const targetName = body.recipientName || l.name || targetPhone;
            const tKey = normWallet(targetPhone);
            const tw = (await walletsStore.get(tKey, { type: "json" })) || { coins: 100, earningCoins: 0 };
            tw.earningCoins = (tw.earningCoins || 0) + share;
            await walletsStore.setJSON(tKey, tw);
            l.lastGift = { id: Date.now(), emoji: body.emoji || "🎁", label: body.label, sender: body.senderName || "Fan", to: targetName, type: body.giftType || "float" };
            l.comments.push({ user: body.senderName || "Fan", text: "🎁 sent " + body.label + " to " + targetName + " (" + amt + " coins)!" });
            l.comments = l.comments.slice(-60);
          }
          l.updatedAt = Date.now();
          await livesStore.setJSON("active", lives);
        }
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ ok: true, live: l || null }) };
      }

      if (action === "withdrawRequest") {
        const phone = String(body.phone || "").trim();
        const coinsAmt = Number(body.coins || 0);
        const ksh = Number(body.ksh || 0);
        if (!phone || coinsAmt <= 0) return { statusCode: 400, headers: cors, body: JSON.stringify({ error: "Enter valid coin amount" }) };
        const wKey = normWallet(phone);
        const w = (await walletsStore.get(wKey, { type: "json" })) || { coins: 100, earningCoins: 0 };
        w.earningCoins = Math.max(0, Number(w.earningCoins || 0) - coinsAmt);
        await walletsStore.setJSON(wKey, w);
        const queue = (await payoutsStore.get("queue", { type: "json" })) || [];
        queue.unshift({ id: "pay_" + Date.now(), phone, coins: coinsAmt, ksh, status: "pending", at: new Date().toLocaleString() });
        await payoutsStore.setJSON("queue", queue.slice(0, 200));
        return { statusCode: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({ ok: true }) };
      }

      if (action === "markPayoutPaid") {
        if (process.env.ADMIN_PASS && body.adminPass !== process.env.ADMIN_PASS) return { statusCode: 401, headers: cors, body: JSON.stringify({ error: "Wrong admin password" }) };
        const queue = (await payoutsStore.get("queue", { type: "json" })) || [];
        const item = queue.find((x) => x.id === body.id);
        if (item) { item.status = "paid"; item.paidAt = new Date().toLocaleString(); await payoutsStore.setJSON("queue", queue); }
        return { statusCode: 200, headers: cors, body: JSON.stringify({ ok: true }) };
      }
    }

    return { statusCode: 405, headers: cors, body: "Method Not Allowed" };
  } catch (e) {
    return { statusCode: 500, headers: cors, body: JSON.stringify({ error: e.message }) };
  }
};
