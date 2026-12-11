// ===== API HELPERS =====
const $=s=>document.querySelector(s);
async function api(path,opts={}){
  const headers={'Content-Type':'application/json'};
  const t=sessionStorage.getItem('tok'); if(t) headers.Authorization='Bearer '+t;
  const r=await fetch(path,{...opts,headers,body:opts.body?JSON.stringify(opts.body):undefined});
  if(r.status===401&&path.startsWith('/api/admin')&&!path.endsWith('login')){sessionStorage.removeItem('tok');adminRoute();throw new Error('unauthorized')}
  return r.json();
}
const Local={
  get(k,d){try{return JSON.parse(localStorage.getItem('st_'+k))??d}catch(e){return d}},
  set(k,v){localStorage.setItem('st_'+k,JSON.stringify(v))}
};
let cart=Local.get('cart',[]);
let PRODUCTS=[];
let CFG=Local.get('cfg',{name:'My Store',currency:'₹',gst:18,shipFlat:50,freeShipAbove:999,theme:'#111827',accent:'#16a34a',upiId:'yourname@upi',cod:true,upi:true,razorpay:false});
const money=n=>CFG.currency+Number(n).toFixed(0);

function applyTheme(){
  document.documentElement.style.setProperty('--brand',CFG.theme);
  document.documentElement.style.setProperty('--accent',CFG.accent);
  document.title=CFG.name;
}

// ===== ROUTER =====
async function route(){
  const h=location.hash;
  if(h.startsWith('#admin')) return adminRoute();
  if(!PRODUCTS.length){ try{PRODUCTS=await api('/api/products')}catch(e){PRODUCTS=[]} }
  renderStore(h);
}
window.addEventListener('hashchange',route);

// ===== STOREFRONT =====
function header(){
  return `<header class="top"><h1 onclick="location.hash=''">${CFG.name}</h1>
  <input id="q" placeholder="Search" style="width:140px;margin:0" oninput="search(this.value)">
  <button class="btn" onclick="location.hash='#cart'">Cart (${cart.reduce((a,b)=>a+b.qty,0)})</button></header>`;
}
function renderStore(h){
  let body='';
  if(h==='#cart') body=cartView();
  else if(h==='#checkout') body=checkoutView();
  else if(h.startsWith('#p/')) body=productView(+h.slice(3));
  else body=homeView();
  $('#app').innerHTML=header()+`<div class="wrap">${body}</div>`;
}
let filter={q:'',cat:''};
let appliedCode=null;
function search(v){filter.q=v;$('#grid').innerHTML=gridHTML()}
function gridHTML(){
  return PRODUCTS.filter(p=>p.title.toLowerCase().includes(filter.q.toLowerCase())&&(!filter.cat||p.category===filter.cat))
  .map(p=>`<div class="card" onclick="location.hash='#p/${p.id}'"><img src="${p.img}"><h3>${p.title}</h3><div class="price">${money(p.price)}</div>${p.stock<1?'<small>Out of stock</small>':''}</div>`).join('');
}
function homeView(){
  const cats=[...new Set(PRODUCTS.map(p=>p.category))];
  return `<select onchange="filter.cat=this.value;$('#grid').innerHTML=gridHTML()"><option value="">All categories</option>${cats.map(c=>`<option>${c}</option>`).join('')}</select><div class="grid" id="grid">${gridHTML()}</div>`;
}
function productView(id){
  const p=PRODUCTS.find(x=>x.id===id); if(!p) return 'Not found';
  return `<div class="card"><img src="${p.img}" style="max-width:320px"><h2>${p.title}</h2><p>${p.desc||''}</p><h3>${money(p.price)}</h3>
  <button class="btn" ${p.stock<1?'disabled':''} onclick="addCart(${p.id})">Add to cart</button></div>`;
}
function addCart(id){
  const it=cart.find(c=>c.id===id); if(it) it.qty++; else cart.push({id,qty:1});
  Local.set('cart',cart); location.hash='#cart'; route();
}
function totals(){
  const sub=cart.reduce((a,c)=>a+(PRODUCTS.find(p=>p.id===c.id)?.price||0)*c.qty,0);
  let disc=0;
  if(appliedCode) disc=appliedCode.type==='percent'?sub*appliedCode.value/100:appliedCode.value;
  const taxable=Math.max(0,sub-disc), tax=taxable*CFG.gst/100;
  const ship=sub===0?0:(sub>=CFG.freeShipAbove?0:CFG.shipFlat);
  return {sub,disc,tax,ship,total:taxable+tax+ship};
}
async function applyCode(){
  const r=await api('/api/discount/check',{method:'POST',body:{code:$('#dc').value}});
  if(r.error) return alert(r.error);
  appliedCode=r; route();
}
function cartView(){
  if(!cart.length) return '<p>Cart is empty.</p>';
  const t=totals();
  return cart.map(c=>{const p=PRODUCTS.find(x=>x.id===c.id);if(!p)return '';return `<div class="card" style="margin-bottom:8px">${p.title} x ${c.qty} = ${money(p.price*c.qty)}
  <button class="btn red" onclick="cart=cart.filter(x=>x.id!==${c.id});Local.set('cart',cart);route()">Remove</button></div>`}).join('')+
  `<input id="dc" placeholder="Discount code"><button class="btn alt" onclick="applyCode()">Apply</button>
  <p>Subtotal: ${money(t.sub)}<br>Discount: -${money(t.disc)}<br>GST: ${money(t.tax)}<br>Shipping: ${money(t.ship)}<br><b>Total: ${money(t.total)}</b></p>
  <button class="btn" onclick="location.hash='#checkout'">Checkout</button>`;
}
function checkoutView(){
  const t=totals();
  return `<div class="card"><h2>Checkout</h2>
  <input id="cn" placeholder="Full name"><input id="ce" placeholder="Email"><input id="cp" placeholder="Phone"><textarea id="ca" placeholder="Address"></textarea>
  <select id="pm">${CFG.cod?'<option value="cod">Cash on Delivery</option>':''}${CFG.upi?'<option value="upi">UPI</option>':''}${CFG.razorpay?'<option value="razorpay">Card / Netbanking (Razorpay)</option>':''}</select>
  <p><b>Pay: ${money(t.total)}</b></p><button class="btn" onclick="placeOrder()">Place order</button></div>`;
}
async function submitOrder(extra){
  const t=totals();
  const body={name:$('#cn').value,email:$('#ce').value,phone:$('#cp').value,addr:$('#ca').value,payment:$('#pm').value,items:cart,total:t.total,code:appliedCode?appliedCode.code:null,...extra};
  const r=await api('/api/orders',{method:'POST',body});
  if(r.error) return alert(r.error);
  cart=[];Local.set('cart',cart);PRODUCTS=[];appliedCode=null;
  $('#app').innerHTML=header()+`<div class="wrap"><div class="card"><h2>Order #${r.id} placed!</h2><p>Thank you, ${body.name}.</p></div></div>`;
}
async function placeOrder(){
  if(!$('#cn').value||!$('#cp').value||!$('#ca').value) return alert('Fill all details');
  const pm=$('#pm').value, t=totals();
  if(pm==='upi'){ location.href=`upi://pay?pa=${CFG.upiId}&pn=${encodeURIComponent(CFG.name)}&am=${t.total.toFixed(2)}&cu=INR`; return submitOrder({}); }
  if(pm==='razorpay'){
    const o=await api('/api/razorpay/order',{method:'POST',body:{items:cart,code:appliedCode?appliedCode.code:null}});
    if(o.error) return alert(o.error);
    const s=document.createElement('script'); s.src='https://checkout.razorpay.com/v1/checkout.js';
    s.onload=()=>new Razorpay({key:o.key,amount:Math.round(o.total*100),currency:'INR',name:CFG.name,order_id:o.orderId,
      handler:resp=>submitOrder({rzOrderId:resp.razorpay_order_id,rzPaymentId:resp.razorpay_payment_id,rzSignature:resp.razorpay_signature})}).open();
    document.body.appendChild(s); return;
  }
  submitOrder({});
}

// ===== ADMIN (API) =====
const PAGES=['Home','Orders','Products','Inventory','Customers','Discounts','Payments','Staff','Settings'];
let adminPage='Home';
async function adminRoute(){
  if(!sessionStorage.getItem('tok')){
    $('#app').innerHTML=`<div class="wrap"><div class="card"><h2>Admin login</h2><input id="pw" type="password" placeholder="Password"><button class="btn" onclick="adminLogin()">Login</button></div></div>`;
    return;
  }
  renderAdmin();
}
async function adminLogin(){
  const r=await api('/api/admin/login',{method:'POST',body:{password:$('#pw').value}});
  if(r.token){sessionStorage.setItem('tok',r.token);renderAdmin()} else alert('Wrong password');
}
async function renderAdmin(){
  const nav=PAGES.map(p=>`<a class="${p===adminPage?'on':''}" onclick="adminPage='${p}';renderAdmin()">${p}</a>`).join('')+`<a onclick="location.hash=''">View store</a><a onclick="sessionStorage.clear();adminRoute()">Logout</a>`;
  $('#app').innerHTML=`<div class="admin"><div class="side"><b style="display:block;padding:10px">${CFG.name} Admin</b>${nav}</div><div class="main" id="adm">Loading...</div></div>`;
  $('#adm').innerHTML=await AP[adminPage]();
}
const AP={
  async Home(){
    const o=await api('/api/admin/orders'); const rev=o.reduce((a,b)=>a+b.total,0);
    const cust=new Set(o.map(x=>x.phone)).size;
    return `<h2>Dashboard</h2><div class="stats"><div class="stat">Sales<b>${money(rev)}</b></div><div class="stat">Orders<b>${o.length}</b></div><div class="stat">Customers<b>${cust}</b></div><div class="stat">Avg order<b>${money(o.length?rev/o.length:0)}</b></div></div>`;
  },
  async Orders(){
    const o=await api('/api/admin/orders');
    return `<h2>Orders</h2><table><tr><th>#</th><th>Customer</th><th>Total</th><th>Payment</th><th>Status</th><th>Fulfilment</th></tr>${o.map(x=>`<tr><td>${1000+x.id}</td><td>${x.name}<br>${x.phone}<br>${x.addr}</td><td>${money(x.total)}</td><td>${x.payment}</td><td>${x.status}</td><td><select onchange="setFulfil(${x.id},this.value)">${['Unfulfilled','Shipped','Delivered','Cancelled'].map(s=>`<option ${s===x.fulfil?'selected':''}>${s}</option>`).join('')}</select></td></tr>`).join('')}</table>`;
  },
  async Products(){
    const p=await api('/api/products');
    return `<h2>Products</h2><div class="card"><input id="pt" placeholder="Title"><input id="pp" type="number" placeholder="Price"><input id="ps" type="number" placeholder="Stock"><input id="pc" placeholder="Category"><input id="pi" placeholder="Image URL"><textarea id="pd" placeholder="Description"></textarea><button class="btn" onclick="addProduct()">Add product</button></div><br><table><tr><th>Title</th><th>Price</th><th>Stock</th><th></th></tr>${p.map(x=>`<tr><td>${x.title}</td><td>${money(x.price)}</td><td>${x.stock}</td><td><button class="btn red" onclick="delProduct(${x.id})">Delete</button></td></tr>`).join('')}</table>`;
  },
  async Inventory(){
    const p=await api('/api/products');
    return `<h2>Inventory</h2><table><tr><th>Product</th><th>In stock</th><th>Update</th></tr>${p.map(x=>`<tr><td>${x.title}</td><td>${x.stock}${x.stock<5?' (low)':''}</td><td><input type="number" value="${x.stock}" style="width:80px;margin:0" onchange="setStock(${x.id},this.value)"></td></tr>`).join('')}</table>`;
  },
  async Customers(){
    const o=await api('/api/admin/orders'); const seen={};
    o.forEach(x=>{ if(!seen[x.phone]) seen[x.phone]={name:x.name,email:x.email,phone:x.phone,addr:x.addr,orders:0,spent:0}; seen[x.phone].orders++; seen[x.phone].spent+=x.total; });
    return `<h2>Customers</h2><table><tr><th>Name</th><th>Phone</th><th>Email</th><th>Orders</th><th>Spent</th></tr>${Object.values(seen).map(x=>`<tr><td>${x.name}</td><td>${x.phone}</td><td>${x.email}</td><td>${x.orders}</td><td>${money(x.spent)}</td></tr>`).join('')}</table>`;
  },
  async Discounts(){
    const d=await api('/api/admin/discounts');
    return `<h2>Discounts</h2><div class="card"><input id="dcode" placeholder="CODE"><select id="dtype"><option value="percent">Percent</option><option value="flat">Flat amount</option></select><input id="dval" type="number" placeholder="Value"><button class="btn" onclick="addDiscount()">Create</button></div><br><table><tr><th>Code</th><th>Type</th><th>Value</th><th></th></tr>${d.map(x=>`<tr><td>${x.code}</td><td>${x.type}</td><td>${x.value}</td><td><button class="btn red" onclick="delDiscount(${x.id})">Delete</button></td></tr>`).join('')}</table>`;
  },
  async Payments(){
    return `<h2>Payments</h2><div class="card"><p>Razorpay keys server ke environment variables mein hain. Yahan se sirf ye options on/off karo.</p><label><input type="checkbox" id="p_cod" ${CFG.cod?'checked':''} style="width:auto"> Cash on Delivery</label><br><label><input type="checkbox" id="p_upi" ${CFG.upi?'checked':''} style="width:auto"> UPI</label><input id="p_upiid" value="${CFG.upiId}" placeholder="UPI ID"><label><input type="checkbox" id="p_rz" ${CFG.razorpay?'checked':''} style="width:auto"> Razorpay</label><button class="btn" onclick="savePayments()">Save</button></div>`;
  },
  async Staff(){
    const s=await api('/api/admin/staff');
    return `<h2>Staff</h2><div class="card"><input id="sn" placeholder="Name"><input id="sr" placeholder="Role"><button class="btn" onclick="addStaff()">Add</button></div><br><table><tr><th>Name</th><th>Role</th><th></th></tr>${s.map(x=>`<tr><td>${x.name}</td><td>${x.role}</td><td><button class="btn red" onclick="delStaff(${x.id})">Remove</button></td></tr>`).join('')}</table>`;
  },
  async Settings(){
    return `<h2>Store settings</h2><div class="card">Store name<input id="s1" value="${CFG.name}">Currency symbol<input id="s2" value="${CFG.currency}">GST %<input id="s3" type="number" value="${CFG.gst}">Flat shipping<input id="s4" type="number" value="${CFG.shipFlat}">Free shipping above<input id="s5" type="number" value="${CFG.freeShipAbove}">Header colour<input id="s6" type="color" value="${CFG.theme}">Button colour<input id="s7" type="color" value="${CFG.accent}"><button class="btn" onclick="saveSettings()">Save</button></div>`;
  }
};
// ===== ADMIN ACTIONS =====
async function setFulfil(id,v){await api('/api/admin/orders/'+id,{method:'PATCH',body:{fulfil:v}})}
async function addProduct(){
  await api('/api/admin/products',{method:'POST',body:{title:$('#pt').value,price:+$('#pp').value,stock:+$('#ps').value,category:$('#pc').value||'General',img:$('#pi').value||'https://picsum.photos/seed/'+Date.now()+'/400',desc:$('#pd').value}});
  PRODUCTS=[];renderAdmin();
}
async function delProduct(id){await api('/api/admin/products/'+id,{method:'DELETE'});PRODUCTS=[];renderAdmin()}
async function setStock(id,v){
  const p=(await api('/api/products')).find(x=>x.id===id);
  await api('/api/admin/products/'+id,{method:'PUT',body:{...p,stock:+v}});PRODUCTS=[];renderAdmin();
}
async function addDiscount(){
  const r=await api('/api/admin/discounts',{method:'POST',body:{code:$('#dcode').value,type:$('#dtype').value,value:+$('#dval').value}});
  if(r.error) alert(r.error); renderAdmin();
}
async function delDiscount(id){await api('/api/admin/discounts/'+id,{method:'DELETE'});renderAdmin()}
async function addStaff(){await api('/api/admin/staff',{method:'POST',body:{name:$('#sn').value,role:$('#sr').value}});renderAdmin()}
async function delStaff(id){await api('/api/admin/staff/'+id,{method:'DELETE'});renderAdmin()}
async function savePayments(){
  CFG.cod=$('#p_cod').checked;CFG.upi=$('#p_upi').checked;CFG.upiId=$('#p_upiid').value;CFG.razorpay=$('#p_rz').checked;
  await api('/api/admin/config',{method:'PUT',body:CFG});Local.set('cfg',CFG);alert('Saved');
}
async function saveSettings(){
  CFG.name=$('#s1').value;CFG.currency=$('#s2').value;CFG.gst=+$('#s3').value;CFG.shipFlat=+$('#s4').value;CFG.freeShipAbove=+$('#s5').value;CFG.theme=$('#s6').value;CFG.accent=$('#s7').value;
  await api('/api/admin/config',{method:'PUT',body:CFG});Local.set('cfg',CFG);applyTheme();alert('Saved');renderAdmin();
}

// ===== START =====
(async()=>{
  try{const c=await api('/api/config'); if(c&&c.name){CFG=c;Local.set('cfg',CFG)}}catch(e){}
  applyTheme(); route();
  if('serviceWorker' in navigator){navigator.serviceWorker.register('sw.js').catch(()=>{})}
})();
