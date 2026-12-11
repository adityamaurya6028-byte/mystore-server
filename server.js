const express=require('express');
const Database=require('better-sqlite3');
const jwt=require('jsonwebtoken');
const crypto=require('crypto');
const Razorpay=require('razorpay');
const cors=require('cors');

const app=express();
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

const db=new Database('store.db');
db.exec(`
CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY AUTOINCREMENT,title TEXT,price REAL,stock INTEGER,category TEXT,img TEXT,desc TEXT);
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT,email TEXT,phone TEXT,addr TEXT,items TEXT,total REAL,payment TEXT,status TEXT,fulfil TEXT DEFAULT 'Unfulfilled',date TEXT);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY,v TEXT);
CREATE TABLE IF NOT EXISTS discounts(id INTEGER PRIMARY KEY AUTOINCREMENT,code TEXT UNIQUE,type TEXT,value REAL,active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS staff(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT,role TEXT);
`);

const ADMIN_PASSWORD=process.env.ADMIN_PASSWORD||'change-me';
const JWT_SECRET=process.env.JWT_SECRET||'change-this-secret';
const rz=process.env.RAZORPAY_KEY_ID?new Razorpay({key_id:process.env.RAZORPAY_KEY_ID,key_secret:process.env.RAZORPAY_KEY_SECRET}):null;

function auth(req,res,next){
  try{jwt.verify((req.headers.authorization||'').replace('Bearer ',''),JWT_SECRET);next()}
  catch(e){res.status(401).json({error:'unauthorized'})}
}
function getCfg(){
  const r=db.prepare('SELECT v FROM settings WHERE k=?').get('cfg');
  return r?JSON.parse(r.v):{name:'My Store',currency:'₹',gst:18,shipFlat:50,freeShipAbove:999,theme:'#111827',accent:'#16a34a',upiId:'yourname@upi',cod:true,upi:true,razorpay:false};
}
function computeTotal(items,code){
  const cfg=getCfg();
  let sub=0;
  for(const i of items){
    const p=db.prepare('SELECT price,stock,title FROM products WHERE id=?').get(i.id);
    const qty=Math.floor(Number(i.qty));
    if(!p||!(qty>0)) throw new Error('Invalid item');
    if(p.stock<qty) throw new Error(p.title+' is out of stock');
    sub+=p.price*qty;
  }
  let disc=0;
  if(code){
    const d=db.prepare('SELECT type,value FROM discounts WHERE code=? AND active=1').get(String(code).toUpperCase());
    if(d) disc=d.type==='percent'?sub*d.value/100:d.value;
  }
  const taxable=Math.max(0,sub-disc);
  const tax=taxable*cfg.gst/100;
  const ship=sub===0?0:(sub>=cfg.freeShipAbove?0:cfg.shipFlat);
  return Math.round((taxable+tax+ship)*100)/100;
}

app.get('/api/products',(req,res)=>res.json(db.prepare('SELECT * FROM products').all()));
app.get('/api/config',(req,res)=>res.json(getCfg()));

app.post('/api/discount/check',(req,res)=>{
  const d=db.prepare('SELECT code,type,value FROM discounts WHERE code=? AND active=1').get(String(req.body.code||'').toUpperCase());
  if(!d) return res.status(404).json({error:'Invalid code'});
  res.json(d);
});

app.post('/api/razorpay/order',async(req,res)=>{
  if(!rz) return res.status(400).json({error:'Razorpay not configured'});
  try{
    const total=computeTotal(req.body.items||[],req.body.code);
    const o=await rz.orders.create({amount:Math.round(total*100),currency:'INR'});
    res.json({orderId:o.id,key:process.env.RAZORPAY_KEY_ID,total});
  }catch(e){res.status(400).json({error:e.message})}
});

app.post('/api/orders',(req,res)=>{
  const b=req.body;
  if(!b.name||!b.phone||!b.addr) return res.status(400).json({error:'Details missing'});
  let total;
  try{total=computeTotal(b.items||[],b.code)}catch(e){return res.status(400).json({error:e.message})}
  if(b.payment==='razorpay'){
    const sig=crypto.createHmac('sha256',process.env.RAZORPAY_KEY_SECRET).update(b.rzOrderId+'|'+b.rzPaymentId).digest('hex');
    if(sig!==b.rzSignature) return res.status(400).json({error:'payment verification failed'});
  }
  const status=b.payment==='razorpay'?'Paid':(b.payment==='upi'?'Pending UPI':'COD');
  const place=db.transaction(()=>{
    const r=db.prepare('INSERT INTO orders(name,email,phone,addr,items,total,payment,status,date) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(b.name,b.email,b.phone,b.addr,JSON.stringify(b.items),total,b.payment,status,new Date().toISOString());
    b.items.forEach(i=>db.prepare('UPDATE products SET stock=stock-? WHERE id=?').run(Math.floor(Number(i.qty)),i.id));
    return r.lastInsertRowid;
  });
  const id=place();
  res.json({id:1000+id,total});
});

app.post('/api/admin/login',(req,res)=>{
  if(req.body.password!==ADMIN_PASSWORD) return res.status(401).json({error:'wrong password'});
  res.json({token:jwt.sign({admin:true},JWT_SECRET,{expiresIn:'12h'})});
});
app.get('/api/admin/orders',auth,(req,res)=>res.json(db.prepare('SELECT * FROM orders ORDER BY id DESC').all()));
app.patch('/api/admin/orders/:id',auth,(req,res)=>{
  db.prepare('UPDATE orders SET fulfil=? WHERE id=?').run(req.body.fulfil,req.params.id);res.json({ok:true});
});
app.post('/api/admin/products',auth,(req,res)=>{
  const p=req.body;
  db.prepare('INSERT INTO products(title,price,stock,category,img,desc) VALUES(?,?,?,?,?,?)').run(p.title,p.price,p.stock,p.category,p.img,p.desc);
  res.json({ok:true});
});
app.put('/api/admin/products/:id',auth,(req,res)=>{
  const p=req.body;
  db.prepare('UPDATE products SET title=?,price=?,stock=?,category=?,img=?,desc=? WHERE id=?').run(p.title,p.price,p.stock,p.category,p.img,p.desc,req.params.id);
  res.json({ok:true});
});
app.delete('/api/admin/products/:id',auth,(req,res)=>{
  db.prepare('DELETE FROM products WHERE id=?').run(req.params.id);res.json({ok:true});
});
app.get('/api/admin/discounts',auth,(req,res)=>res.json(db.prepare('SELECT * FROM discounts').all()));
app.post('/api/admin/discounts',auth,(req,res)=>{
  try{db.prepare('INSERT INTO discounts(code,type,value) VALUES(?,?,?)').run(String(req.body.code).toUpperCase(),req.body.type,req.body.value);res.json({ok:true})}
  catch(e){res.status(400).json({error:'Code already exists'})}
});
app.delete('/api/admin/discounts/:id',auth,(req,res)=>{db.prepare('DELETE FROM discounts WHERE id=?').run(req.params.id);res.json({ok:true})});
app.get('/api/admin/staff',auth,(req,res)=>res.json(db.prepare('SELECT * FROM staff').all()));
app.post('/api/admin/staff',auth,(req,res)=>{db.prepare('INSERT INTO staff(name,role) VALUES(?,?)').run(req.body.name,req.body.role);res.json({ok:true})});
app.delete('/api/admin/staff/:id',auth,(req,res)=>{db.prepare('DELETE FROM staff WHERE id=?').run(req.params.id);res.json({ok:true})});
app.put('/api/admin/config',auth,(req,res)=>{
  db.prepare('INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run('cfg',JSON.stringify(req.body));
  res.json({ok:true});
});

app.listen(process.env.PORT||3000,()=>console.log('Store running'));
