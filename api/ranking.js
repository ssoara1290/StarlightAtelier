// 별빛 공방 랭킹 서버 (Vercel 서버 함수). 주소: /api/ranking
// 환경 변수 MONGODB_URI가 필요해요. 연결 주소는 코드에 적지 않아요.
const { MongoClient } = require('mongodb');

// 게임이 올라가 있는 주소. 다른 주소를 쓰면 환경 변수 ALLOWED_ORIGINS에 쉼표로 적어요.
const ORIGINS = (process.env.ALLOWED_ORIGINS || 'https://ssoara1290.github.io').split(',');
const MIN_SECONDS = 30 * 60; // 플레이+자리비움이 이보다 짧은 기록은 받지 않음
const MAX_SECONDS = 60 * 60 * 24 * 365;

let ready;
function records() {
  if (!ready) {
    ready = (async () => {
      const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
      await client.connect();
      const col = client.db('StarlightAtelier').collection('Rank');
      await col.createIndex({ run: 1 }, { unique: true }); // 한 도전은 한 번만 등록
      await col.createIndex({ seconds: 1, offline: 1, createdAt: 1 });
      return col;
    })().catch(e => { ready = null; throw e; });
  }
  return ready;
}

const isId = v => typeof v === 'string' && /^[a-z0-9-]{8,40}$/.test(v);
const isTime = v => Number.isInteger(v) && v >= 0 && v <= MAX_SECONDS;
const cleanName = v => typeof v === 'string'
  ? v.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim()
  : '';

module.exports = async (req, res) => {
  const origin = req.headers.origin;
  const allowed = !origin || ORIGINS.includes(origin) || origin === `https://${req.headers.host}`;
  if (origin && allowed) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();

  try {
    if (req.method === 'GET') {
      const device = req.query.device;
      const col = await records();
      const rows = await col
        .find({}, { projection: { _id: 0, name: 1, seconds: 1, offline: 1, device: 1 } })
        .sort({ seconds: 1, offline: 1, createdAt: 1 })
        .limit(50)
        .toArray();
      // 기기 식별값은 내보내지 않고, 내 기록인지만 알려줌
      return res.status(200).json({
        records: rows.map(({ device: d, ...r }) => ({ ...r, mine: isId(device) && d === device }))
      });
    }

    if (req.method === 'POST') {
      if (!allowed) return res.status(403).json({ error: 'origin' });
      const b = req.body || {};
      const name = cleanName(b.name);
      if (!name || [...name].length > 12 || !isId(b.device) || !isId(b.run) || !isTime(b.seconds) || !isTime(b.offline)) {
        return res.status(400).json({ error: 'invalid' });
      }
      if (b.seconds + b.offline < MIN_SECONDS) return res.status(400).json({ error: 'too_fast' });

      const col = await records();
      try {
        await col.insertOne({ name, device: b.device, run: b.run, seconds: b.seconds, offline: b.offline, createdAt: new Date() });
      } catch (e) {
        if (e.code !== 11000) throw e; // 이미 등록된 도전이면 그 순위를 돌려줌
      }
      const me = await col.findOne({ run: b.run });
      const rank = 1 + await col.countDocuments({
        $or: [
          { seconds: { $lt: me.seconds } },
          { seconds: me.seconds, offline: { $lt: me.offline } },
          { seconds: me.seconds, offline: me.offline, createdAt: { $lt: me.createdAt } }
        ]
      });
      return res.status(200).json({ rank });
    }

    return res.status(405).json({ error: 'method' });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server' });
  }
};
