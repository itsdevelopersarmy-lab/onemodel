import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import mongoose from 'mongoose';
import session from 'express-session';
import MongoStore from 'connect-mongo';
import bcrypt from 'bcryptjs';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import axios from 'axios';
import http from 'http';
import https from 'https';

// Turbo Agents for persistent, low-latency connections
const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 100, timeout: 60000 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 100, timeout: 60000 });
import { v4 as uuidv4 } from 'uuid';
import crypto from 'crypto';
import multer from 'multer';
import fs from 'fs';

const ak = "0000000000";

// Ensure uploads directory exists
const uploadsDir = path.join(process.cwd(), 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir);
}

// Multer setup for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, 'uploads/');
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});
const upload = multer({ storage });

function generateEncryptedKey(base = ak) {
  const salt = uuidv4().replace(/-/g, '').substring(0, 12);
  const hash = crypto.createHmac('sha256', base)
    .update(salt)
    .digest('hex')
    .substring(0, 24);
  return `ak_${base}${hash}`;
}

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb+srv://itsnexverra_db_user:kUhTkKBwsN2EEeoo@cluster0.iaz9eus.mongodb.net/?appName=Cluster0';
const SESSION_SECRET = crypto.randomBytes(32).toString('hex');

// --- MongoDB Schemas ---
const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, unique: true, required: true },
  phone: { type: String, unique: true, required: true },
  password: { type: String, required: true },
  role: { type: String, default: 'user' },
  address: { type: String },
  cart: [{
    product_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    quantity: { type: Number, default: 1 }
  }]
});

const apiKeySchema = new mongoose.Schema({
  user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  key: { type: String, unique: true, required: true },
  name: { type: String },
  created_at: { type: Date, default: Date.now },
  revoked: { type: Boolean, default: false }
});

const clonedEndpointSchema = new mongoose.Schema({
  user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  original_url: { type: String, required: true },
  cloned_path: { type: String, unique: true, required: true },
  created_at: { type: Date, default: Date.now }
});

const productSchema = new mongoose.Schema({
  thumbnail: { type: String },
  title: { type: String, required: true },
  original_price: { type: Number, required: true },
  offer_price: { type: Number, required: true },
  discount_percentage: { type: Number },
  items: { type: Number },
  rating: { type: String, default: '9.5' },
  category: { type: String, default: 'AI Model' },
  type: { type: String, enum: ['API', 'Model', 'SOFTWARE'] },
  zip_url: { type: String },
  curl_templates: [{
    label: { type: String },
    code: { type: String },
    endpoint_url: { type: String },
    apikey: { type: String }
  }],
  published: { type: Boolean, default: false },
  created_at: { type: Date, default: Date.now }
});

const orderSchema = new mongoose.Schema({
  user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  full_name: { type: String },
  email: { type: String },
  phone: { type: String },
  address: { type: String },
  total_price: { type: Number },
  status: { type: String, default: 'pending' },
  transaction_id: { type: String },
  created_at: { type: Date, default: Date.now }
});

const orderItemSchema = new mongoose.Schema({
  order_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
  product_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
  price: { type: Number }
});

const modelPresetSchema = new mongoose.Schema({
  user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name: { type: String, required: true },
  data: { type: Map, of: String, required: true },
  created_at: { type: Date, default: Date.now }
});

const messageSchema = new mongoose.Schema({
  senderName: { type: String, required: true },
  senderEmail: { type: String },
  senderPhone: { type: String, required: true },
  senderAddress: { type: String },
  subject: { type: String, required: true },
  body: { type: String, required: true },
  items: [mongoose.Schema.Types.Mixed],
  status: { type: String, default: 'unread' },
  timestamp: { type: Date, default: Date.now }
});

const User = mongoose.model('User', userSchema);
const ApiKey = mongoose.model('ApiKey', apiKeySchema);
const ClonedEndpoint = mongoose.model('ClonedEndpoint', clonedEndpointSchema);
const Product = mongoose.model('Product', productSchema);
const Order = mongoose.model('Order', orderSchema);
const OrderItem = mongoose.model('OrderItem', orderItemSchema);
const ModelPreset = mongoose.model('ModelPreset', modelPresetSchema);
const Message = mongoose.model('Message', messageSchema);

async function startServer() {
  // Connect to MongoDB
  try {
    await mongoose.connect(MONGODB_URI);
    console.log('Connected to MongoDB');
  } catch (err) {
    console.error('MongoDB connection error:', err);
    process.exit(1);
  }

  const app = express();
  app.set('trust proxy', 1);
  const PORT = 3000;

  app.use(cors());
  app.use(express.json());
  app.use(cookieParser());
  app.use('/uploads', express.static(uploadsDir));

  // Session Setup
  app.use(session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    store: MongoStore.create({
      mongoUrl: MONGODB_URI,
      collectionName: 'sessions'
    }),
    cookie: {
      maxAge: 1000 * 60 * 60 * 24, // 24 hours
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      httpOnly: true
    }
  }));

  // Request logging
  app.use((req, res, next) => {
    console.log(`${req.method} ${req.url}`);
    next();
  });

  // Bootstrap Data
  const bootstrapData = async () => {
    // Admin User
    const adminEmail = 'itsdevelopersarmy@gmail.com';
    const adminPassword = '123@Rahul';
    const hashedPassword = await bcrypt.hash(adminPassword, 10);
    
    let existingAdmin = await User.findOne({ email: adminEmail });
    if (!existingAdmin) {
      console.log('Bootstrapping admin user...');
      existingAdmin = await User.create({
        name: 'Admin',
        email: adminEmail,
        phone: '0000000000',
        password: hashedPassword,
        role: 'admin'
      });
      
      const initialKey = generateEncryptedKey();
      await ApiKey.create({ user_id: existingAdmin._id, key: initialKey, name: 'Admin Key' });
    } else {
      console.log('Admin user exists. Updating password and role to ensure synchronization.');
      existingAdmin.password = hashedPassword;
      existingAdmin.role = 'admin';
      await existingAdmin.save();
    }

    // Demo User
    const demoEmail = 'demo@pixnora.ai';
    const demoPassword = 'demo123@password';
    const hashedDemoPassword = await bcrypt.hash(demoPassword, 10);
    
    let existingDemo = await User.findOne({ email: demoEmail });
    if (!existingDemo) {
      console.log('Bootstrapping demo user...');
      await User.create({
        name: 'Demo User',
        email: demoEmail,
        phone: '1234567890',
        password: hashedDemoPassword,
        role: 'admin'
      });
    } else {
      existingDemo.password = hashedDemoPassword;
      existingDemo.role = 'admin';
      await existingDemo.save();
    }

    // Products
    const initialProducts = [];

    for (const p of initialProducts) {
      const exists = await Product.findOne({ title: p.title });
      if (!exists) {
        console.log(`Bootstrapping product: ${p.title}`);
        await Product.create(p);
      } else if (!exists.curl_templates || exists.curl_templates.length === 0) {
        console.log(`Updating product templates for: ${p.title}`);
        exists.curl_templates = p.curl_templates;
        await exists.save();
      }
    }
  };
  await bootstrapData();

  const apiRouter = express.Router();

  apiRouter.get('/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  apiRouter.post('/upload', upload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const url = `${req.protocol}://${req.get('host')}/uploads/${req.file.filename}`;
    res.json({ url });
  });

  // Middleware to verify Session
  const authenticateToken = (req, res, next) => {
    if (!req.session.user) {
      console.log(`[Auth] Unauthorized access attempt to ${req.url}`);
      return res.status(401).json({ error: 'Unauthorized' });
    }
    req.user = req.session.user;
    console.log(`[Auth] Authenticated user: ${req.user.email} (${req.user.role})`);
    next();
  };
  
  const isAdmin = (req, res, next) => {
    if (req.user?.role !== 'admin') {
      console.log(`[Auth] Forbidden: Admin access required for ${req.url}. User role: ${req.user?.role}`);
      return res.status(403).json({ error: 'Admin access required' });
    }
    next();
  };

  // Auth Routes
  apiRouter.post('/auth/signup', async (req, res) => {
    const { name, email, phone, password } = req.body;
    console.log(`[Auth] Signup attempt: ${email}`);
    try {
      const hashedPassword = await bcrypt.hash(password, 10);
      const role = email === 'itsdevelopersarmy@gmail.com' ? 'admin' : 'user';
      
      const newUser = await User.create({ name, email, phone, password: hashedPassword, role });
      console.log(`[Auth] User created: ${newUser._id}`);

      // Automatically generate initial API key
      const initialKey = generateEncryptedKey();
      await ApiKey.create({ user_id: newUser._id, key: initialKey, name: 'Initial Key' });

      // Establish session
      req.session.user = { 
        id: newUser._id, 
        email: newUser.email, 
        name: newUser.name, 
        role: newUser.role, 
        phone: newUser.phone 
      };

      res.status(201).json({ 
        message: 'User created and logged in', 
        user: req.session.user 
      });
    } catch (error) {
      console.error('[Auth] Signup Error:', error);
      res.status(400).json({ error: 'User already exists or invalid data' });
    }
  });

  apiRouter.post('/auth/login', async (req, res) => {
    const { identifier, password } = req.body;
    console.log(`[Auth] Login attempt: ${identifier}`);
    try {
      const user = await User.findOne({ $or: [{ email: identifier }, { phone: identifier }] });
      
      if (!user) {
        console.warn(`[Auth] Login failed: User not found (${identifier})`);
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) {
        console.warn(`[Auth] Login failed: Incorrect password for ${identifier}`);
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      req.session.user = { 
        id: user._id, 
        email: user.email, 
        name: user.name, 
        role: user.role, 
        phone: user.phone, 
        address: user.address 
      };

      console.log(`[Auth] Login successful: ${user.email} (${user.role})`);
      res.json({ 
        message: 'Logged in', 
        user: req.session.user
      });
    } catch (error) {
      console.error('[Auth] Login processing error:', error);
      res.status(500).json({ error: 'Internal server error during login' });
    }
  });

  apiRouter.post('/auth/logout', (req, res) => {
    req.session.destroy((err) => {
      if (err) return res.status(500).json({ error: 'Could not log out' });
      res.clearCookie('connect.sid');
      res.json({ message: 'Logged out' });
    });
  });

  apiRouter.get('/auth/me', authenticateToken, async (req, res) => {
    try {
      const user = await User.findById(req.user.id).populate('cart.product_id');
      if (!user) return res.status(404).json({ error: 'User not found' });
      res.json({ user: { id: user._id, ...user.toObject() } });
    } catch (error) {
      res.status(500).json({ error: 'Server error' });
    }
  });

  apiRouter.get('/cart', authenticateToken, async (req, res) => {
    try {
      const user = await User.findById(req.user.id).populate('cart.product_id');
      res.json(user.cart);
    } catch (err) {
      res.status(500).json({ error: 'Server error' });
    }
  });

  apiRouter.post('/cart', authenticateToken, async (req, res) => {
    try {
      const { cart } = req.body; // Expecting array of { product_id, quantity }
      await User.findByIdAndUpdate(req.user.id, { cart });
      res.json({ message: 'Cart updated' });
    } catch (err) {
      res.status(500).json({ error: 'Server error' });
    }
  });

  apiRouter.patch('/auth/me', authenticateToken, async (req, res) => {
    const { name, phone, address } = req.body;
    await User.findByIdAndUpdate(req.user.id, { name, phone, address });
    res.json({ message: 'User updated' });
  });

  apiRouter.post('/auth/change-password', authenticateToken, async (req, res) => {
    const { currentPassword, newPassword } = req.body;
    try {
      const user = await User.findById(req.user.id);
      if (!user || !(await bcrypt.compare(currentPassword, user.password))) {
        return res.status(401).json({ error: 'Invalid current password' });
      }
      const hashedPassword = await bcrypt.hash(newPassword, 10);
      user.password = hashedPassword;
      await user.save();
      res.json({ message: 'Password updated successfully' });
    } catch (error) {
      res.status(500).json({ error: 'Server error' });
    }
  });

  // Product Management
  apiRouter.get('/products', async (req, res) => {
    try {
      const products = await Product.find();
      res.json(products.map(p => {
        const obj = p.toObject();
        return { ...obj, id: p._id.toString(), _id: p._id.toString() };
      }));
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch products' });
    }
  });

  apiRouter.get('/products/published', async (req, res) => {
    try {
      const products = await Product.find({ published: true });
      res.json(products.map(p => {
        const obj = p.toObject();
        return { ...obj, id: p._id.toString(), _id: p._id.toString() };
      }));
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch products' });
    }
  });

  apiRouter.get('/products/:id', async (req, res) => {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ error: 'Invalid specification ID format' });
      }
      const product = await Product.findById(id);
      if (!product) return res.status(404).json({ error: 'Entity not found in neural archive' });
      const obj = product.toObject();
      res.json({ ...obj, id: product._id.toString(), _id: product._id.toString() });
    } catch (err) {
      console.error('[API] Get product error:', err);
      res.status(500).json({ error: 'Internal system failure' });
    }
  });

  apiRouter.post('/products', authenticateToken, isAdmin, async (req, res) => {
    const { thumbnail, title, original_price, offer_price, items, type, zip_url, rating, category, curl_templates } = req.body;
    const discount_percentage = original_price > 0 ? ((original_price - offer_price) / original_price) * 100 : 0;
    const product = await Product.create({ 
      thumbnail, title, original_price, offer_price, discount_percentage, items, type, zip_url, rating, category, curl_templates 
    });
    res.json({ id: product._id });
  });

  apiRouter.put('/products/:id', authenticateToken, isAdmin, async (req, res) => {
    const { id } = req.params;
    const { thumbnail, title, original_price, offer_price, items, type, zip_url, rating, category, curl_templates } = req.body;
    const discount_percentage = original_price > 0 ? ((original_price - offer_price) / original_price) * 100 : 0;
    await Product.findByIdAndUpdate(id, { 
      thumbnail, title, original_price, offer_price, discount_percentage, items, type, zip_url, rating, category, curl_templates 
    });
    res.json({ message: 'Product updated' });
  });

  apiRouter.patch('/products/:id/publish', authenticateToken, isAdmin, async (req, res) => {
    const { id } = req.params;
    const { published } = req.body;
    await Product.findByIdAndUpdate(id, { published: !!published });
    res.json({ message: published ? 'Product published' : 'Product unpublished' });
  });

  apiRouter.delete('/products/:id', authenticateToken, isAdmin, async (req, res) => {
    const { id } = req.params;
    await Product.findByIdAndDelete(id);
    res.json({ message: 'Product deleted' });
  });

  // Orders & Payments
  apiRouter.post('/orders', authenticateToken, async (req, res) => {
    const { full_name, email, phone, address, total_price, items } = req.body;
    const order = await Order.create({
      user_id: req.user.id,
      full_name,
      email,
      phone,
      address,
      total_price
    });

    for (const item of items) {
      await OrderItem.create({
        order_id: order._id,
        product_id: item.id,
        price: item.offer_price
      });
    }

    res.json({ orderId: order._id });
  });

  apiRouter.patch('/orders/:id/payment', authenticateToken, async (req, res) => {
    const { id } = req.params;
    const { transaction_id, status } = req.body;
    await Order.findByIdAndUpdate(id, { transaction_id, status });
    res.json({ message: 'Payment updated' });
  });

  apiRouter.get('/payment/qr', async (req, res) => {
    const { amount, name, orderId } = req.query;
    
    const amountStr = typeof amount === 'string' ? amount : '';
    const nameStr = typeof name === 'string' ? name : 'PIXNORA AI';
    const orderIdStr = typeof orderId === 'string' ? orderId : `TXN${Date.now()}`;

    if (!amountStr || isNaN(parseFloat(amountStr))) {
      return res.status(400).json({ error: 'Invalid amount' });
    }

    const formattedAmount = parseFloat(amountStr).toFixed(2);
    const vpa = process.env.UPI_VPA || 'kumarprashant514-3@okaxis';
    const rapidApiKey = process.env.RAPIDAPI_KEY || '38b1b4b8c6msh396eb5620a023a9p16ba80jsn82125e96dd8e';

    try {
      const response = await axios.get('https://upi-qr-code-generator-with-amount-and-name3.p.rapidapi.com/', {
        params: {
          vpa,
          name: nameStr,
          amount: formattedAmount,
          type: 'data'
        },
        headers: {
          'x-rapidapi-host': 'upi-qr-code-generator-with-amount-and-name3.p.rapidapi.com',
          'x-rapidapi-key': rapidApiKey
        }
      });
      
      // If the API returns the base64 string directly or an object, we normalize it
      let qr_code = typeof response.data === 'string' ? response.data : (response.data.qr_code || response.data.data);
      
      // Ensure it has the base64 prefix
      if (qr_code && !qr_code.startsWith('data:')) {
        qr_code = `data:image/png;base64,${qr_code}`;
      }
      
      res.json({ qr_code, vpa, name: nameStr });
    } catch (error) {
      console.error('QR Gen failed:', error.response?.data || error.message);
      const apiError = error.response?.data?.message || error.response?.data?.error || error.message;
      res.status(500).json({ error: `QR Gen failed: ${apiError}` });
    }
  });

  apiRouter.get('/orders/:id/check-payment', authenticateToken, async (req, res) => {
    const { id } = req.params;
    const order = await Order.findOne({ _id: id, user_id: req.user.id });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    
    res.json({ status: order.status, transaction_id: order.transaction_id });
  });

  apiRouter.post('/orders/:id/simulate-success', authenticateToken, async (req, res) => {
    const { id } = req.params;
    const mockTxId = 'TXN' + Math.random().toString(36).substring(2, 10).toUpperCase();
    await Order.findByIdAndUpdate(id, { status: 'success', transaction_id: mockTxId });
    res.json({ status: 'success', transaction_id: mockTxId });
  });

  apiRouter.get('/orders', authenticateToken, async (req, res) => {
    try {
      const orders = await Order.find({ user_id: req.user.id }).sort({ created_at: -1 }).lean();
      const ordersWithItems = await Promise.all(orders.map(async (order) => {
        const items = await OrderItem.find({ order_id: order._id }).populate('product_id').lean();
        return { 
          ...order, 
          id: order._id, 
          items: items.map(i => ({ 
            ...(i.product_id || {}), 
            id: i.product_id?._id || i.product_id?.id,
            price: i.price 
          })) 
        };
      }));
      res.json(ordersWithItems);
    } catch (err) {
      console.error('[API] Order Fetch Error:', err);
      res.status(500).json({ error: 'Failed to fetch orders' });
    }
  });

  // API Key Management
  apiRouter.post('/proxy', authenticateToken, async (req, res) => {
    const { url, method, headers, data } = req.body;
    
    if (!url) {
      return res.status(400).json({ error: 'Proxy Request Failed: No target URL provided.' });
    }

    try {
      let finalUrl = url;
      // INTERNAL ROUTE PROTECTION: If the target is a /pixnora/ path on this same server,
      // force it to localhost:3000 to avoid external proxy loops.
      if (finalUrl.includes('/pixnora/') && (finalUrl.includes(req.get('host')) || finalUrl.includes('localhost'))) {
        const pixnoraPath = finalUrl.split('/pixnora/')[1];
        finalUrl = `http://localhost:3000/pixnora/${pixnoraPath}`;
        console.log(`[Proxy] Self-Loop detected. Rerouting through internal port: ${finalUrl}`);
      }

      console.log(`[Proxy] Forwarding ${method || 'GET'} to: ${finalUrl}`);
      
      const proxyHeaders = { ...headers };
      delete proxyHeaders['host'];
      delete proxyHeaders['connection'];
      delete proxyHeaders['x-auth-token'];

      const response = await axios({
        method: method || 'GET',
        url: finalUrl,
        headers: {
          'Accept-Encoding': 'identity',
          'User-Agent': 'Mozilla/5.0 (AI Studio Forge Engine; +https://ai.studio/build)',
          ...proxyHeaders
        },
        data: (method || 'GET').toUpperCase() !== 'GET' ? data : undefined,
        timeout: 90000,
        responseType: 'arraybuffer',
        httpAgent,
        httpsAgent
      });

      const contentType = response.headers['content-type'] || '';
      console.log(`[Proxy] Response from ${url}: Status ${response.status}, Content-Type: ${contentType}`);

      const responseData = response.data;

      if (contentType.includes('application/json')) {
        try {
          const json = JSON.parse(responseData.toString());
          res.status(response.status).json(json);
        } catch (e) {
          res.status(response.status).send(responseData);
        }
      } else if (contentType.includes('image/')) {
        const base64 = Buffer.from(responseData).toString('base64');
        res.status(response.status).json({ 
          image_url: `data:${contentType};base64,${base64}`,
          is_binary: true 
        });
      } else {
        res.status(response.status).send(responseData);
      }
    } catch (error) {
      console.error(`[Proxy Error] ${method || 'GET'} ${url}:`, error.response?.data || error.message);
      res.status(error.response?.status || 500).json(error.response?.data || { error: error.message });
    }
  });

  apiRouter.get('/keys', authenticateToken, async (req, res) => {
    try {
      const keys = await ApiKey.find({ user_id: req.user.id });
      res.json(keys.map(k => {
        const obj = k.toObject();
        return {
          ...obj,
          id: k._id.toString()
        };
      }));
    } catch (error) {
      console.error('[API Keys] Fetch Error:', error);
      res.status(500).json({ error: 'Failed to fetch keys' });
    }
  });

  apiRouter.post('/keys/generate', authenticateToken, async (req, res) => {
    console.log(`[API Keys] Generating key for user: ${req.user.id}`);
    try {
      const { name, baseKey, deactivateOthers } = req.body;
      console.log(`[API Keys] Params: name=${name}, baseKey=${baseKey}, deactivateOthers=${deactivateOthers}`);
      
      if (deactivateOthers) {
        const updateResult = await ApiKey.updateMany({ user_id: req.user.id, revoked: false }, { revoked: true });
        console.log(`[API Keys] Deactivated ${updateResult.modifiedCount} keys`);
      }

      const key = generateEncryptedKey(baseKey || ak);
      const newKey = await ApiKey.create({ user_id: req.user.id, key, name: name || 'Default Key' });
      console.log(`[API Keys] Created key: ${newKey._id}`);
      res.json({ key, id: newKey._id.toString() });
    } catch (error) {
      console.error('[API Keys] Generate Error:', error);
      res.status(500).json({ error: 'Failed to generate key', details: error.message });
    }
  });

  apiRouter.post('/keys/toggle', authenticateToken, async (req, res) => {
    const { keyId } = req.body;
    if (!keyId || !mongoose.Types.ObjectId.isValid(keyId)) {
      return res.status(400).json({ error: 'Invalid key ID' });
    }
    try {
      const key = await ApiKey.findOne({ _id: keyId, user_id: req.user.id });
      if (!key) return res.status(404).json({ error: 'Key not found' });
      
      key.revoked = !key.revoked;
      await key.save();
      res.json({ message: `Key ${key.revoked ? 'deactivated' : 'activated'}`, revoked: key.revoked });
    } catch (error) {
      console.error('[API Keys] Toggle Error:', error);
      res.status(500).json({ error: 'Failed to toggle key' });
    }
  });

  apiRouter.delete('/keys/:id', authenticateToken, async (req, res) => {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid key ID' });
    }
    try {
      const key = await ApiKey.findOneAndDelete({ _id: id, user_id: req.user.id });
      if (!key) return res.status(404).json({ error: 'Key not found' });
      res.json({ message: 'Key deleted successfully' });
    } catch (error) {
      console.error('[API Keys] Delete Error:', error);
      res.status(500).json({ error: 'Failed to delete key' });
    }
  });

  // Endpoint Cloning
  apiRouter.post('/endpoints/clone', authenticateToken, isAdmin, async (req, res) => {
    console.log(`[Endpoints] Cloning for user: ${req.user.id}`);
    let { originalUrl } = req.body;
    if (!originalUrl) return res.status(400).json({ error: 'Original URL is required' });
    
    originalUrl = originalUrl.trim();
    if (!originalUrl.startsWith('http://') && !originalUrl.startsWith('https://')) {
      originalUrl = 'https://' + originalUrl;
    }
    
    let clonedPath;
    try {
      const urlObj = new URL(originalUrl);
      clonedPath = urlObj.pathname.startsWith('/') ? urlObj.pathname.substring(1) : urlObj.pathname;
      if (!clonedPath) clonedPath = uuidv4().split('-')[0];
    } catch (e) {
      clonedPath = uuidv4().split('-')[0];
    }
    
    try {
      // Final normalization: remove any leading slashes and trim whitespace
      const normalizedPath = clonedPath.replace(/^\/+/, '').trim();
      console.log(`[Endpoints] Creating endpoint with path: ${normalizedPath}`);
      await ClonedEndpoint.create({ user_id: req.user.id, original_url: originalUrl, cloned_path: normalizedPath });
    } catch (err) {
      console.warn(`[Endpoints] Path conflict or error, retrying with suffix: ${err.message}`);
      const normalizedPath = clonedPath.replace(/^\/+/, '').trim();
      const suffixedPath = `${normalizedPath}-${uuidv4().split('-')[0]}`;
      await ClonedEndpoint.create({ user_id: req.user.id, original_url: originalUrl, cloned_path: suffixedPath });
    }
    
    const protocol = req.protocol;
    const host = req.get('host');
    const baseUrl = process.env.APP_URL || `${protocol}://${host}`;
    const finalClonedUrl = `${baseUrl}/pixnora/${clonedPath}`;
    console.log(`[Endpoints] Cloned URL generated: ${finalClonedUrl}`);
    res.json({ clonedUrl: finalClonedUrl });
  });

  apiRouter.get('/endpoints', authenticateToken, isAdmin, async (req, res) => {
    const endpoints = await ClonedEndpoint.find({ user_id: req.user.id });
    res.json(endpoints.map(e => ({ id: e._id, ...e.toObject() })));
  });

  apiRouter.delete('/endpoints/:id', authenticateToken, isAdmin, async (req, res) => {
    const { id } = req.params;
    await ClonedEndpoint.findOneAndDelete({ _id: id, user_id: req.user.id });
    res.json({ message: 'Endpoint deleted' });
  });

  // API Tester / cURL Runner
  apiRouter.post('/test/curl', authenticateToken, isAdmin, async (req, res) => {
    let { method, url, headers, body } = req.body;
    
    // Resolve model_preset if present
    if (body && body.model_preset) {
      try {
        const preset = await ModelPreset.findOne({ user_id: req.user.id, name: body.model_preset });
        if (preset) {
          const promptValue = preset.data.get(body.model_preset);
          if (promptValue) {
            body.prompt = promptValue;
          }
        }
      } catch (err) {
        console.error('Preset resolution error:', err);
      }
    }

    try {
      const response = await axios({
        method,
        url,
        headers,
        data: body,
        timeout: 300000,
        validateStatus: () => true
      });
      res.status(response.status).json(response.data);
    } catch (error) {
      res.status(error.response?.status || 500).json(error.response?.data || { error: 'Request failed' });
    }
  });

  // Model Presets
  apiRouter.get('/presets', authenticateToken, isAdmin, async (req, res) => {
    const presets = await ModelPreset.find({ user_id: req.user.id });
    res.json(presets.map(p => ({ id: p._id, ...p.toObject() })));
  });

  apiRouter.post('/presets', authenticateToken, isAdmin, async (req, res) => {
    const { name, data } = req.body;
    const preset = await ModelPreset.create({ user_id: req.user.id, name, data });
    res.json({ id: preset._id });
  });

  apiRouter.put('/presets/:id', authenticateToken, isAdmin, async (req, res) => {
    const { id } = req.params;
    const { name, data } = req.body;
    await ModelPreset.findOneAndUpdate({ _id: id, user_id: req.user.id }, { name, data });
    res.json({ message: 'Preset updated' });
  });

  apiRouter.delete('/presets/:id', authenticateToken, isAdmin, async (req, res) => {
    const { id } = req.params;
    await ModelPreset.findOneAndDelete({ _id: id, user_id: req.user.id });
    res.json({ message: 'Preset deleted' });
  });

  // Messages
  apiRouter.post('/messages', async (req, res) => {
    try {
      console.log('[API] Saving message:', req.body);
      const message = await Message.create(req.body);
      res.status(201).json({ id: message._id });
    } catch (err) {
      console.error('[API] Message save failed:', err);
      res.status(400).json({ error: err.message || 'Failed to save message' });
    }
  });

  apiRouter.post('/proxy', authenticateToken, async (req, res) => {
    const { method, url, headers, data } = req.body;
    try {
      const response = await axios({
        method: method || 'POST',
        url,
        headers: { ...headers, host: new URL(url).host },
        data,
        timeout: 300000,
        validateStatus: () => true
      });
      res.status(response.status).json(response.data);
    } catch (error) {
      res.status(500).json({ error: 'Proxy fail', message: error.message });
    }
  });

  apiRouter.get('/messages', authenticateToken, isAdmin, async (req, res) => {
    const messages = await Message.find().sort({ timestamp: -1 });
    res.json(messages);
  });

  apiRouter.post('/proxy', authenticateToken, async (req, res) => {
    const { url, method, headers, data } = req.body;
    if (!url) return res.status(400).json({ error: 'URL is required' });
    
    try {
      console.log(`[API Proxy] ${method || 'POST'} -> ${url}`);
      const response = await axios({
        method: method || 'POST',
        url,
        headers: {
          ...headers,
          host: undefined,
          connection: undefined
        },
        data: data || undefined,
        timeout: 300000,
        validateStatus: () => true
      });
      res.status(response.status).json(response.data);
    } catch (err) {
      console.error('[API Proxy] Error:', err.message);
      res.status(500).json({ error: 'Proxy request failed', details: err.message });
    }
  });

  // API Catch-all (Internal to apiRouter)
  apiRouter.all('*', (req, res) => {
    console.warn(`[API] Route not found: ${req.method} ${req.originalUrl}`);
    res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
  });

  app.use('/api', apiRouter);

  // Proxy / Cloned Endpoint Handler
  app.all('/pixnora/:path(*)', async (req, res) => {
    let clonedPath = req.params.path || req.params[0];
    // Normalize: remove leading slashes for consistent DB lookup
    clonedPath = clonedPath.replace(/^\/+/, '');
    
    const proxyKey = req.headers['apikey'];
    if (!proxyKey) return res.status(401).json({ error: 'API Key required (apikey)' });

    const validKey = await ApiKey.findOne({ key: proxyKey, revoked: false });
    if (!validKey) return res.status(403).json({ error: 'Invalid or revoked Proxy API Key' });

    console.log(`[Endpoints] Resolving request for path: ${clonedPath}`);

    let endpoint = await ClonedEndpoint.findOne({ cloned_path: clonedPath });
    
    // ADVANCED RESOLUTION: Handle neural suffixes and dynamic tracking IDs (e.g. path-abc12345)
    if (!endpoint) {
      console.log(`[Endpoints] Direct match failed for ${clonedPath}. Intelligent scanning...`);
      
      const suffixMatch = clonedPath.match(/-([a-z0-9]{8})$/i);
      if (suffixMatch) {
         const suffix = suffixMatch[1];
         const basePath = clonedPath.substring(0, clonedPath.lastIndexOf(`-${suffix}`));
         console.log(`[Endpoints] Suffix detected: ${suffix}. Checking base: ${basePath}`);
         endpoint = await ClonedEndpoint.findOne({ cloned_path: basePath });
      }

      // Greedy match: Find any registered path that is a substring/prefix of the requested path
      if (!endpoint) {
        const allEndpoints = await ClonedEndpoint.find().sort({ cloned_path: -1 });
        // Normalize registered paths too (remove leading slash in-memory check)
        endpoint = allEndpoints.find(ep => {
           const normalizedEp = ep.cloned_path.replace(/^\/+/, '');
           return clonedPath.startsWith(normalizedEp) || normalizedEp.startsWith(clonedPath.split('/')[0]);
        });
        if (endpoint) console.log(`[Endpoints] Overlap match success: ${endpoint.cloned_path}`);
      }

      // 3. Status-to-Async fallback: Map /status/ calls back to cloned /async endpoints
      if (!endpoint && clonedPath.includes('/status/')) {
        const preStatusPath = clonedPath.split('/status/')[0];
        console.log(`[Endpoints] Status-gate detected. Searching for base path match for: ${preStatusPath}`);
        const allEndpoints = await ClonedEndpoint.find().sort({ cloned_path: -1 });
        endpoint = allEndpoints.find(ep => ep.cloned_path.includes(preStatusPath) || preStatusPath.includes(ep.cloned_path.replace('async', '').replace(/^\/+/, '')));
        if (endpoint) console.log(`[Endpoints] Relational status match success: ${endpoint.cloned_path}`);
      }
    }

    if (!endpoint) {
       console.error(`[Endpoints] 404 - No registered endpoint found for: ${clonedPath}`);
       // Return a list of available endpoints to help the user debug
       const available = await ClonedEndpoint.find({}, { cloned_path: 1 }).limit(5);
       const paths = available.map(e => e.cloned_path).join(', ');
       return res.status(404).json({ 
         error: `Forge Endpoint Not Found: ${clonedPath}`,
         hint: `Ensure you have cloned this URL in the Settings tab. Available endpoints: ${paths || 'None'}` 
       });
    }

    // TARGET RECONSTRUCTION: Map status check paths back to original status endpoints if applicable
    let targetUrl = endpoint.original_url;
    if (clonedPath.includes('/status/')) {
       const idMatch = clonedPath.match(/\/status\/([^/]+)/i);
       if (idMatch) {
         const jobId = idMatch[1];
         console.log(`[Endpoints] Reconstructing status URL for Job ID: ${jobId}`);
         // Heuristic: swap /async with /status for standard Pixnora clusters
         targetUrl = targetUrl.replace(/\/async$/i, `/status/${jobId}`);
       }
    }

    console.log(`[Endpoints] Final target resolution: ${targetUrl}`);

    let body = req.body;
    // Resolve model_preset if present in body
    if (body && body.model_preset) {
      try {
        const preset = await ModelPreset.findOne({ user_id: validKey.user_id, name: body.model_preset });
        if (preset) {
          const promptValue = preset.data.get(body.model_preset);
          if (promptValue) {
            body.prompt = promptValue;
          }
        }
      } catch (err) {
        console.error('Proxy preset resolution error:', err);
      }
    }

    try {
      const forwardedHeaders = { ...req.headers };
      delete forwardedHeaders['host'];
      delete forwardedHeaders['connection'];
      delete forwardedHeaders['content-length'];
      delete forwardedHeaders['apikey'];

      if (!forwardedHeaders['apikey']) {
        forwardedHeaders['apikey'] = '0000000000';
      }

      const response = await axios({
        method: req.method,
        url: targetUrl || endpoint.original_url,
        data: (req.method !== 'GET' && Object.keys(body).length > 0) ? body : undefined,
        headers: forwardedHeaders,
        timeout: 300000,
        responseType: 'arraybuffer',
        validateStatus: () => true,
        httpAgent,
        httpsAgent
      });

      const contentType = response.headers['content-type'] || '';
      const responseData = response.data;

      if (contentType.includes('application/json')) {
        try {
          const json = JSON.parse(responseData.toString());
          res.status(response.status).json(json);
        } catch (e) {
          res.status(response.status).send(responseData);
        }
      } else if (contentType.includes('image/')) {
        const base64 = Buffer.from(responseData).toString('base64');
        res.status(response.status).json({ 
          image_url: `data:${contentType};base64,${base64}`,
          success: true
        });
      } else {
        res.status(response.status).set('Content-Type', contentType).send(responseData);
      }
    } catch (error) {
       console.error(`[Endpoints] Proxy call failed to ${targetUrl || endpoint.original_url}:`, error.message);
       res.status(500).json({ error: 'Neurolink Failure', message: error.message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
    
    // SPA Fallback for Dev
    app.get('*', async (req, res, next) => {
      if (req.originalUrl.startsWith('/api') || req.originalUrl.startsWith('/pixnora') || req.originalUrl.startsWith('/uploads')) {
        return next();
      }
      try {
        const template = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
        const html = await vite.transformIndexHtml(req.originalUrl, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (e) {
        vite.ssrFixStacktrace(e);
        next(e);
      }
    });
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
});
