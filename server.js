require('dotenv').config();
const express = require('express'), cors = require('cors'), bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken'), { Pool } = require('pg'), fs = require('fs');

const url = process.env.DATABASE_URL;
const pool = new Pool({ connectionString: url, ssl: url && !/localhost|127\.0\.0\.1/.test(url) ? { rejectUnauthorized: false } : false });
const SECRET = process.env.JWT_SECRET || 'dev-secret';
const app = express();
app.use(cors({ origin: process.env.FRONTEND_URL || true }));
app.use(express.json());

const q = (sql, p) => pool.query(sql, p).then(r => r.rows);
const h = fn => (req, res) => fn(req, res).catch(e => { console.error(e); res.status(500).json({ error: 'Server error' }); });
const sign = u => jwt.sign({ id: u.id, role: u.role }, SECRET, { expiresIn: '7d' });
const pub = ({ password_hash, ...u }) => u;
const auth = roles => (req, res, next) => {
  try { req.user = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), SECRET); }
  catch { return res.status(401).json({ error: 'Please log in first' }); }
  if (roles && !roles.includes(req.user.role)) return res.status(403).json({ error: 'You are not allowed to do that' });
  next();
};

// ---- Accounts ----
app.post('/api/auth/register', h(async (req, res) => {
  const { name, email, password, role, region } = req.body;
  if (!name || !email || !password || password.length < 6 || !['farmer', 'buyer'].includes(role))
    return res.status(400).json({ error: 'Name, email, a 6+ character password and a role (farmer or buyer) are required' });
  if ((await q('SELECT 1 FROM users WHERE email=$1', [email.toLowerCase()])).length)
    return res.status(409).json({ error: 'That email is already registered' });
  const [u] = await q('INSERT INTO users(name,email,password_hash,role,region) VALUES($1,$2,$3,$4,$5) RETURNING *',
    [name, email.toLowerCase(), await bcrypt.hash(password, 10), role, region || null]);
  res.status(201).json({ token: sign(u), user: pub(u) });
}));
app.post('/api/auth/login', h(async (req, res) => {
  const [u] = await q('SELECT * FROM users WHERE email=$1', [(req.body.email || '').toLowerCase()]);
  if (!u || !(await bcrypt.compare(req.body.password || '', u.password_hash)))
    return res.status(401).json({ error: 'Wrong email or password' });
  res.json({ token: sign(u), user: pub(u) });
}));
app.get('/api/me', auth(), h(async (req, res) => res.json(pub((await q('SELECT * FROM users WHERE id=$1', [req.user.id]))[0]))));
app.put('/api/me', auth(), h(async (req, res) => {
  const { name, region, contact, preferred_market } = req.body;
  if (!name) return res.status(400).json({ error: 'Name is required' });
  const [u] = await q('UPDATE users SET name=$1,region=$2,contact=$3,preferred_market=$4 WHERE id=$5 RETURNING *',
    [name, region || null, contact || null, preferred_market || null, req.user.id]);
  res.json(pub(u));
}));

// ---- Listings ----
const FRESH = ['Fresh Harvest', 'Sell Soon / Perishable', 'Sold Out'];
app.get('/api/listings', h(async (req, res) => {
  const { q: s, produce, location, status } = req.query, w = [], p = [];
  const add = (cond, v) => { p.push(v); w.push(cond.replaceAll('?', '$' + p.length)); };
  if (s) add('(l.produce ILIKE ? OR l.variety ILIKE ?)', `%${s}%`);
  if (produce) add('l.produce ILIKE ?', `%${produce}%`);
  if (location) add('(l.market ILIKE ? OR l.location ILIKE ?)', `%${location}%`);
  if (status) add('l.freshness = ?', status);
  res.json(await q(`SELECT l.*, u.name seller_name, u.contact seller_contact FROM listings l JOIN users u ON u.id=l.seller_id
    ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY (l.freshness='Sold Out'), l.created_at DESC`, p));
}));
const listingVals = b => {
  const { produce, variety, quantity, unit, unit_price, market, location, freshness, available_from, available_until, note } = b;
  if (!produce || !market || !(quantity >= 0) || !(unit_price >= 0) || quantity === '' || unit_price === '') return null;
  return [produce, variety || null, quantity, unit || 'kg', unit_price, market, location || null,
    FRESH.includes(freshness) ? freshness : 'Fresh Harvest', available_from || null, available_until || null, note || null];
};
app.post('/api/listings', auth(['farmer']), h(async (req, res) => {
  const v = listingVals(req.body);
  if (!v) return res.status(400).json({ error: 'Produce, quantity, unit price and market are required' });
  const [l] = await q(`INSERT INTO listings(produce,variety,quantity,unit,unit_price,market,location,freshness,available_from,available_until,note,seller_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`, [...v, req.user.id]);
  res.status(201).json(l);
}));
app.put('/api/listings/:id', auth(['farmer', 'admin']), h(async (req, res) => {
  const v = listingVals(req.body);
  if (!v) return res.status(400).json({ error: 'Produce, quantity, unit price and market are required' });
  const [l] = await q(`UPDATE listings SET produce=$1,variety=$2,quantity=$3,unit=$4,unit_price=$5,market=$6,location=$7,freshness=$8,available_from=$9,available_until=$10,note=$11
    WHERE id=$12 AND ($13='admin' OR seller_id=$14) RETURNING *`, [...v, req.params.id, req.user.role, req.user.id]);
  l ? res.json(l) : res.status(404).json({ error: 'Listing not found or not yours' });
}));
app.delete('/api/listings/:id', auth(['farmer', 'admin']), h(async (req, res) => {
  const r = await pool.query("DELETE FROM listings WHERE id=$1 AND ($2='admin' OR seller_id=$3)", [req.params.id, req.user.role, req.user.id]);
  r.rowCount ? res.json({ ok: true }) : res.status(404).json({ error: 'Listing not found or not yours' });
}));

// ---- Inquiries ----
app.post('/api/listings/:id/inquiries', auth(['buyer']), h(async (req, res) => {
  const [l] = await q('SELECT * FROM listings WHERE id=$1', [req.params.id]);
  if (!l) return res.status(404).json({ error: 'Listing not found' });
  if (l.freshness === 'Sold Out') return res.status(400).json({ error: 'This produce is sold out' });
  const [i] = await q('INSERT INTO inquiries(listing_id,buyer_id,quantity,message) VALUES($1,$2,$3,$4) RETURNING *',
    [l.id, req.user.id, req.body.quantity || null, req.body.message || null]);
  res.status(201).json(i);
}));
app.get('/api/inquiries', auth(['buyer', 'farmer']), h(async (req, res) => {
  const buyer = req.user.role === 'buyer';
  res.json(await q(`SELECT i.*, l.produce, l.unit_price, l.unit, l.market, b.name buyer_name, b.contact buyer_contact, s.name seller_name, s.contact seller_contact
    FROM inquiries i JOIN listings l ON l.id=i.listing_id JOIN users b ON b.id=i.buyer_id JOIN users s ON s.id=l.seller_id
    WHERE ${buyer ? 'i.buyer_id' : 'l.seller_id'}=$1 ORDER BY i.created_at DESC`, [req.user.id]));
}));
app.put('/api/inquiries/:id', auth(['farmer']), h(async (req, res) => {
  if (!['Accepted', 'Declined'].includes(req.body.status)) return res.status(400).json({ error: 'Status must be Accepted or Declined' });
  const [i] = await q(`UPDATE inquiries i SET status=$1 FROM listings l WHERE i.id=$2 AND l.id=i.listing_id AND l.seller_id=$3 RETURNING i.*`,
    [req.body.status, req.params.id, req.user.id]);
  i ? res.json(i) : res.status(404).json({ error: 'Inquiry not found' });
}));

// ---- Guides ----
app.get('/api/guides', h(async (req, res) => {
  const { q: s, crop, topic } = req.query, w = [], p = [];
  const add = (cond, v) => { p.push(v); w.push(cond.replaceAll('?', '$' + p.length)); };
  if (s) add('(title ILIKE ? OR content ILIKE ?)', `%${s}%`);
  if (crop) add('crop = ?', crop);
  if (topic) add('topic = ?', topic);
  res.json(await q(`SELECT * FROM guides ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY created_at DESC`, p));
}));
const guideVals = b => (b.title && b.topic && b.content) ? [b.title, b.crop || 'General', b.topic, b.content] : null;
app.post('/api/guides', auth(['admin']), h(async (req, res) => {
  const v = guideVals(req.body);
  if (!v) return res.status(400).json({ error: 'Title, topic and content are required' });
  res.status(201).json((await q('INSERT INTO guides(title,crop,topic,content) VALUES($1,$2,$3,$4) RETURNING *', v))[0]);
}));
app.put('/api/guides/:id', auth(['admin']), h(async (req, res) => {
  const v = guideVals(req.body);
  if (!v) return res.status(400).json({ error: 'Title, topic and content are required' });
  const [g] = await q('UPDATE guides SET title=$1,crop=$2,topic=$3,content=$4 WHERE id=$5 RETURNING *', [...v, req.params.id]);
  g ? res.json(g) : res.status(404).json({ error: 'Guide not found' });
}));
app.delete('/api/guides/:id', auth(['admin']), h(async (req, res) => {
  await q('DELETE FROM guides WHERE id=$1', [req.params.id]); res.json({ ok: true });
}));

// ---- Admin summary ----
app.get('/api/admin/summary', auth(['admin']), h(async (req, res) => {
  const [a] = await q("SELECT COUNT(*) FROM listings WHERE freshness<>'Sold Out'");
  const [i] = await q('SELECT COUNT(*) FROM inquiries');
  const roles = await q('SELECT role, COUNT(*) FROM users GROUP BY role');
  res.json({ activeListings: +a.count, inquiries: +i.count, usersByRole: Object.fromEntries(roles.map(r => [r.role, +r.count])) });
}));

// ---- Startup: schema + demo data ----
async function init() {
  await pool.query(fs.readFileSync(__dirname + '/schema.sql', 'utf8'));
  if ((await q('SELECT 1 FROM users LIMIT 1')).length) return;
  const hash = await bcrypt.hash('password123', 10);
  const ins = (n, e, r, reg) => q('INSERT INTO users(name,email,password_hash,role,region,contact) VALUES($1,$2,$3,$4,$5,$6) RETURNING id', [n, e, hash, r, reg, '024 000 0000']);
  await ins('Admin', 'admin@example.com', 'admin', 'Greater Accra');
  const [f] = await ins('Ama Mensah', 'farmer@example.com', 'farmer', 'Ashanti');
  await ins('Kofi Trader', 'buyer@example.com', 'buyer', 'Greater Accra');
  const L = [['Tomatoes', 'Pectomech', 120, 'crate', 450, 'Kumasi Central Market', 'Kumasi', 'Sell Soon / Perishable'],
    ['Maize', 'Obatanpa', 800, 'kg', 6.5, 'Techiman Market', 'Techiman', 'Fresh Harvest'],
    ['Plantain', 'Apem', 60, 'bunch', 55, 'Makola Market', 'Accra', 'Fresh Harvest']];
  for (const l of L) await q('INSERT INTO listings(produce,variety,quantity,unit,unit_price,market,location,freshness,seller_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)', [...l, f.id]);
  const G = [['Drying maize to 13% moisture', 'Maize', 'Drying', 'Spread cobs or shelled grain thinly on tarpaulin, never bare ground. Turn every 2 hours. Grain is dry when a tooth bite makes a sharp crack. Store only once it is cool.'],
    ['Handling tomatoes in crates', 'Tomato', 'Crate Handling', 'Use ventilated plastic crates instead of baskets or sacks. Do not fill above the rim and never stack crates without a gap. Sort bruised fruit out before loading.'],
    ['Storing cassava after harvest', 'Cassava', 'Storage', 'Fresh cassava spoils in 2 to 3 days. Process into gari or chips quickly, or keep roots shaded and damp. Avoid cuts when digging.'],
    ['Ripening and storing plantain', 'Plantain', 'Storage', 'Harvest at the right maturity, keep bunches in shade and off the ground, and separate green from ripening fruit to slow spoilage.'],
    ['Cutting losses on the road', 'General', 'Reducing Spoilage', 'Travel in the cool of early morning or night, cover loads with wet cloth or tarpaulin, avoid overloading, and agree prices before arrival so produce does not sit.']];
  for (const g of G) await q('INSERT INTO guides(title,crop,topic,content) VALUES($1,$2,$3,$4)', [g[0], g[1], g[2], g[3]]);
}
init().then(() => app.listen(process.env.PORT || 3000, () => console.log('API running'))).catch(e => { console.error(e); process.exit(1); });
