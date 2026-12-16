import assert from 'node:assert/strict';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { INITIAL_PRODUCTS, INITIAL_COLLECTIONS } from '../src/data/seedData.ts';
import { DEFAULT_SETTINGS } from '../src/utils/pricingEngine.ts';

const {build}=await import(process.platform==='win32'?'esbuild-wasm':'esbuild');
const output=new URL('../node_modules/.cache/admin-ui.mjs',import.meta.url);
await mkdir(new URL('./',output),{recursive:true});
const bundle=await build({
  stdin:{contents:`import React from 'react'; import {GoldStoreProvider,useGoldStore} from './src/context/GoldStoreContext'; import {AdminDashboard} from './src/components/AdminDashboard'; function Probe(){globalThis.adminHarness=useGoldStore();return <AdminDashboard/>;} export function Harness(){return <GoldStoreProvider><Probe/></GoldStoreProvider>;}`,loader:'tsx',resolveDir:process.cwd()},
  bundle:true,platform:'node',format:'esm',packages:'external',write:false,
  plugins:[{name:'admin-auth-fixture',setup(api){
    api.onResolve({filter:/AuthContext$/},()=>({path:'auth',namespace:'fixture'}));
    api.onResolve({filter:/SystemLogsViewer$/},()=>({path:'logs',namespace:'fixture'}));
    api.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({loader:'tsx',resolveDir:process.cwd(),contents:path==='auth'
      ?`export function useAuth(){return {currentUser:{uid:'admin-fixture',email:'admin@local.test'},userProfile:{role:'admin'},isAdmin:true,loading:false,openAuthModal(){},logout(){}};}`
      :`export function SystemLogsViewer(){return null;}`}));
  }}],
});
await writeFile(output,bundle.outputFiles[0].contents);
const dom=new JSDOM('<div id="app"></div>',{url:'https://local.test/admin'});
for(const name of ['window','document','localStorage','sessionStorage','HTMLElement','HTMLInputElement','HTMLSelectElement']) Object.defineProperty(globalThis,name,{configurable:true,value:dom.window[name]});
Object.defineProperty(globalThis,'navigator',{configurable:true,value:dom.window.navigator});
let copiedQuotationText='', failClipboard=false;
Object.defineProperty(navigator,'clipboard',{configurable:true,value:{async writeText(text){if(failClipboard)throw new Error('Clipboard denied');copiedQuotationText=text;}}});
window.scrollTo=()=>{};
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
let products=structuredClone(INITIAL_PRODUCTS.filter(p=>p.pricingMode!=='fixed').sort((a,b)=>Number(b.id==='inana-letter-f')-Number(a.id==='inana-letter-f')).slice(0,2));
products[0].stock=5; products[0].images=['https://local.test/first.webp','https://local.test/second.webp'];
let settings={...DEFAULT_SETTINGS,profitPercent:0,globalMakingChargePercent:0,bankCardNumber:'1111222233334444',bankName:'بانک تست'};
let gold={pricePerGram:23932462,isManualOverride:false,otherMarkets:{},changePercent:0};
const order={id:'review',trackingCode:'REVIEW',customerName:'مشتری تست',customerPhone:'09120000123',customerAddress:'نشانی تست',items:[],totalPrice:100,totalWeight:0,status:'در انتظار بررسی',createdAt:new Date().toISOString()};
let orders=[order,{...order,id:'rejected',trackingCode:'REJECTED',status:'رد شده'}];
let failPricing=true,failProducts=false,failOrders=false,failStatus=true,failSettings=false,failArchive=true;
const mutations=[];
let collections = [...INITIAL_COLLECTIONS];
const bullionSourceId = '4c7c9275-37af-40c4-ac6b-1ad89bd06e6b';
const originalFetch=globalThis.fetch;
globalThis.fetch=async (url,options={})=>{
  const method=options.method||'GET'; const body=options.body?JSON.parse(options.body):undefined;
  if(method!=='GET') mutations.push({url,method,body});
  if(url==='/api/user/favorites') return Response.json({favorites:[]});
  if(url==='/api/products') return Response.json(products);
  if(url==='/api/collections') return Response.json(collections);
  if (url === '/api/admin/collections' && method === 'POST') {
    const collection = { ...body, id: 'tokeniko-fixture', sortOrder: collections.length };
    collections = [...collections, collection];
    return Response.json(collection);
  }
  if (url === '/api/admin/tokeniko/bars') {
    return Response.json([{
      id: bullionSourceId, title: 'شمش نقره آزمایشی', grams: 2.5, metal: 'silver',
      tokenikoQuote: { priceRial: 17930000, expiresAt: Date.now() + 30000 },
    }]);
  }
  if(url==='/api/settings') return Response.json(settings);
  if(url==='/api/gold-price') return Response.json(gold);
  if(url==='/api/admin/settings') {if(failSettings)return Response.json({error:'خطای ذخیره تنظیمات آزمایشی'},{status:400});settings={...settings,...body};return Response.json({settings});}
  if(url==='/api/admin/gold-price') {gold={...gold,...body};return Response.json({goldPrice:gold});}
  if(url==='/api/orders'&&method==='GET') return failOrders?Response.json({error:'خطای دریافت سفارش آزمایشی'},{status:503}):Response.json(orders);
  if(url==='/api/orders'&&method==='DELETE') {const deletedIds=body.ids;orders=orders.filter(o=>!deletedIds.includes(o.id));return Response.json({deletedIds,deletedCount:deletedIds.length});}
  if(url.startsWith('/api/admin/orders/')&&url.endsWith('/archive')) {
    if(failArchive)return Response.json({error:'خطای ذخیره آرشیو آزمایشی'},{status:409});
    const ids=body.ids || [url.split('/')[4]];
    orders=orders.map(order=>{
      if(!ids.includes(order.id))return order;
      const updated={...order};
      if(body.archived)updated.archivedAt='2026-10-02T10:00:00Z';else delete updated.archivedAt;
      return updated;
    });
    const selected=orders.filter(order=>ids.includes(order.id));
    return Response.json(body.ids?{orders:selected}:{order:selected[0]});
  }
  if(url.endsWith('/status')) {
    if(failStatus)return Response.json({error:'موجودی برای فعال‌سازی سفارش کافی نیست.'},{status:409});
    const id=url.split('/')[3];const updated={...orders.find(o=>o.id===id),status:body.status,reviewedAt:'2026-10-02T10:00:00Z',updatedAt:'2026-10-02T10:00:00Z',paymentReviewRequired:false};
    orders=orders.map(o=>o.id===id?updated:o);return Response.json({order:updated});
  }
  if(url.endsWith('/pricing')) {
    if(failPricing)return Response.json({error:'خطای ذخیره قیمت آزمایشی'},{status:400});
    const id=url.split('/')[4]; products=products.map(p=>p.id===id?{...p,...body}:p);return Response.json({product:products.find(p=>p.id===id)});
  }
  if(url==='/api/admin/products'&&method==='POST') {if(failProducts)return Response.json({error:'خطای ثبت محصول آزمایشی'},{status:400});return Response.json(body,{status:201});}
  if(url.startsWith('/api/admin/products/')&&method==='PUT') {
    if(failProducts)return Response.json({error:'خطای ویرایش محصول آزمایشی'},{status:409});
    const id=url.split('/')[4];products=products.map(p=>p.id===id?{...p,...body}:p);return Response.json(products.find(p=>p.id===id));
  }
  throw new Error(`Unexpected fixture request: ${method} ${url}`);
};
const React=await import('react');const {act}=React;const {createRoot}=await import('react-dom/client');const {Harness}=await import(output.href);
const root=createRoot(document.getElementById('app'));
const settle=()=>new Promise(resolve=>setTimeout(resolve,35));
async function update(fn){await act(async()=>{await fn();await settle();});}
const buttons=()=>[...document.querySelectorAll('button')];
const button=text=>buttons().find(b=>b.textContent.trim()===text||b.textContent.trim().includes(text));
async function click(node){assert.ok(node,'Expected button');await update(()=>node.click());}
async function input(node,value){assert.ok(node,'Expected input');await update(()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(node,String(value));node.dispatchEvent(new window.Event('input',{bubbles:true}));});}
async function submit(form){assert.ok(form);await update(()=>form.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})));}
const field=label=>document.querySelector(`input[type="number"][aria-label="${label}"]`);
try {
  await update(()=>root.render(React.createElement(Harness)));
  await input(field('اجرت اختصاصی'),12);
  products=products.map(p=>({...p,stock:4}));
  await update(()=>adminHarness.refreshProducts());
  assert.equal(field('اجرت اختصاصی').value,'12','Refreshing inventory must preserve pricing draft');
  await click(button('اعمال مستقیم اجرت'));
  assert.ok(document.body.textContent.includes('خطای ذخیره قیمت آزمایشی'));
  assert.equal(button('اعمال مستقیم اجرت').disabled,false,'Failed save releases button');
  assert.equal(field('اجرت اختصاصی').value,'12');
  failPricing=false;await click(button('اعمال مستقیم اجرت'));
  assert.equal(products[0].customMakingChargePercent,12);

  await click(button('مدیریت کل محصولات'));
  await click(document.querySelector('button[title="ویرایش کامل مشخصات"]'));
  await input(document.querySelector('input[aria-label="عنوان محصول"]'),'عنوان تازه از پنل');
  const firstImage=document.querySelector('input[aria-label="آدرس تصویر ۱"]');
  await input(firstImage,'https://local.test/new.webp');
  assert.equal(document.querySelector('input[aria-label="آدرس تصویر ۲"]').value,'https://local.test/second.webp');
  products[0].stock=3;await update(()=>adminHarness.refreshProducts());
  failProducts=true;await submit(document.querySelector('form'));
  assert.ok(document.body.textContent.includes('خطای ویرایش محصول آزمایشی'));
  assert.equal(document.querySelector('input[aria-label="عنوان محصول"]').value,'عنوان تازه از پنل');
  assert.equal(button('بروزرسانی کامل محصول').disabled,false);
  const patch=mutations.findLast(m=>m.method==='PUT'&&m.url.includes('/products/')).body;
  assert.equal(patch.stock,undefined,'Untouched stale stock is not sent');
  assert.equal(patch.images.length,2);
  failProducts=false;await submit(document.querySelector('form'));
  assert.equal(products[0].stock,3);
  await input(document.querySelector('input[aria-label="عنوان محصول"]'),'محصول با اجرت صفر');
  await input(field('اجرت محصول'),0);
  await submit(document.querySelector('form'));
  assert.equal(mutations.findLast(m=>m.method==='POST'&&m.url==='/api/admin/products').body.customMakingChargePercent,0);

  await click(button('نرخ پایه و فرمول'));
  assert.ok(document.body.textContent.includes('Servix'),'The gold rate is automatic');
  assert.equal(field('سود عمومی').value,'0');
  assert.equal(field('اجرت عمومی').value,'0');
  await input(document.querySelector('input[aria-label="شماره کارت بانکی"]'),'2222333344445555');
  settings={...settings,profitPercent:4};await update(()=>adminHarness.refreshProducts());
  assert.equal(document.querySelector('input[aria-label="شماره کارت بانکی"]').value,'2222333344445555','Refresh preserves bank draft');
  assert.equal(field('سود عمومی').value,'4','Pristine settings follow fresh data');
  const rateWrites=mutations.filter(m=>m.url==='/api/admin/gold-price').length;
  failSettings=true;await submit(document.querySelector('form'));
  assert.ok(document.body.textContent.includes('خطای ذخیره تنظیمات آزمایشی'));
  assert.equal(button('ذخیره تنظیمات مالی و بانکی').disabled,false);
  failSettings=false;await submit(document.querySelector('form'));
  assert.equal(mutations.filter(m=>m.url==='/api/admin/gold-price').length,rateWrites,'Bank save must not write rate');
  assert.equal(gold.isManualOverride,false);
  assert.equal(document.querySelector('input[aria-label="نرخ دستی طلا"]'),null);
  assert.ok(!document.body.textContent.includes('ذخیره نرخ دستی طلا'));
  assert.equal(gold.pricePerGram,23932462,'Read-only rate is preserved');

  await click(button('سفارش‌ها'));
  const row=()=>document.querySelector('[data-order-id="review"]');
  assert.ok(row());
  assert.equal(row().tagName, 'DETAILS', 'Order review starts from a compact summary');
  assert.equal(row().open, false);
  await click(row().querySelector('summary'));
  assert.equal(row().open, true, 'An order expands without changing its status');
  const orderSearch = document.querySelector('[aria-label="جست‌وجوی سفارش‌ها"]');
  await input(orderSearch, '۰۹۱۲۰۰۰۰۱۲۳');
  assert.ok(row(), 'Persian digits find the Latin phone stored on an order');
  await input(orderSearch, 'سفارش ناموجود');
  assert.equal(row(), null);
  await input(orderSearch, '');
  assert.ok(document.querySelector('#admin-mobile-nav [aria-label="رفتن به حسابداری و سود"]'), 'Daily admin tasks remain available from the mobile navigation');
  await click([...row().querySelectorAll('button')].find(b=>b.textContent.includes('تأیید فیش')));
  assert.ok(row().textContent.includes('موجودی برای فعال‌سازی سفارش کافی نیست.'));
  assert.equal([...row().querySelectorAll('button')].find(b=>b.textContent.includes('تأیید فیش')).disabled,false);
  failStatus=false;await click([...row().querySelectorAll('button')].find(b=>b.textContent.includes('تأیید فیش')));
  assert.equal(row().querySelector('select').value,'تأیید شده','Server order becomes the current row');
  const options=[...row().querySelectorAll('option')].map(o=>o.value);
  assert.ok(options.includes('در حال آماده‌سازی')&&options.includes('آماده تحویل')&&options.includes('ارسال شد'));
  assert.ok(!options.includes('تأیید شد و در حال ساخت'));
   const rejectedRow=()=>document.querySelector('[data-order-id="rejected"]');
   assert.equal(button('پاکسازی رد شده‌ها'),undefined,'Permanent cleanup is available only in archive');
   await click([...rejectedRow().querySelectorAll('button')].find(b=>b.textContent==='آرشیو سفارش'));
   assert.ok(rejectedRow(),'Failed archive keeps the order in the working queue');
   assert.ok(rejectedRow().textContent.includes('خطای ذخیره آرشیو آزمایشی'));
   failArchive=false;await click(button('آرشیو رد شده‌ها'));
   assert.equal(rejectedRow(),null,'Archived orders leave the working queue');
   assert.equal(mutations.findLast(m=>m.url==='/api/admin/orders/archive').body.expectedStatus,'رد شده');
   await click(button('آرشیو سفارش‌ها'));
   assert.ok(rejectedRow());assert.equal(row(),null,'Archive excludes working orders');
   assert.equal(rejectedRow().querySelector('select').disabled,true);
   await click(button('بازگرداندن از آرشیو'));
   assert.equal(rejectedRow(),null);
   await click(button('فهرست روزمره'));
   assert.ok(rejectedRow(),'Restored order returns to working queue');
   await click(button('آرشیو رد شده‌ها'));await click(button('آرشیو سفارش‌ها'));
   let confirmed=0;window.confirm=()=>{confirmed++;return false;};
  const deletes=()=>mutations.filter(m=>m.method==='DELETE').length;
  await click(button('پاکسازی رد شده‌ها'));assert.equal(confirmed,1);assert.equal(deletes(),0);
  window.confirm=()=>true;await click(button('پاکسازی رد شده‌ها'));
   assert.equal(mutations.findLast(m=>m.method==='DELETE').body.expectedStatus,'رد شده');
   assert.equal(mutations.findLast(m=>m.method==='DELETE').body.expectedArchived,true);
   await click(button('فهرست روزمره'));
  failOrders=true;await click(button('بروزرسانی زنده لیست'));
  assert.ok(document.body.textContent.includes('خطای دریافت سفارش آزمایشی'));
  assert.ok(row(),'Stale list remains available after refresh failure');
  await click(button('ماشین‌حساب ادمین'));
  gold={...gold,pricePerGram:26272862};await update(()=>adminHarness.refreshGoldPrice());
  await input(field('وزن طلا برای پیش‌فاکتور'),0.410);
  const makingInput=field('درصد اجرت ساخت پیش‌فاکتور');
  for(const value of ['', '1', '16', '16.5']) {
    await input(makingInput,value);
    assert.equal(makingInput.value,value,'Typing a percentage keeps the in-progress entry intact');
  }
  await input(makingInput,99);
  await update(()=>makingInput.dispatchEvent(new window.FocusEvent('focusout',{bubbles:true})));
  assert.equal(makingInput.value,'40','Bounds normalize when leaving the field');
  await input(makingInput,16.5);
  assert.equal(field('درصد اجرت ساخت پیش‌فاکتور').value,'16.5');
  const makingSlider=document.querySelector('input[type="range"][aria-label="تنظیم درصد اجرت ساخت پیش‌فاکتور"]');
  assert.equal(makingSlider.value,'16.5');assert.equal(makingSlider.step,'0.1');
  assert.ok(document.body.textContent.includes('اعتبار پیش‌فاکتور: تا یک ساعت'));
  await click(button('کپی پیش‌فاکتور'));
  assert.equal(copiedQuotationText,`✨ استعلام قیمت و پیش‌فاکتور گالری طلای اینانا

وزن طلا: ۰.۴۱۰ گرم
نرخ طلای ۱۸ عیار: ۲۶,۲۷۲,۸۶۲ تومان / گرم
اجرت ساخت: 16.5٪
سود طلافروش: 7٪ (مصوب رسمی اتحادیه)
مبلغ نهایی قابل پرداخت: ۱۳,۴۲۸,۰۰۰ تومان
اعتبار پیش‌فاکتور: تا یک ساعت`);
  await input(makingSlider,17.5);
  assert.equal(field('درصد اجرت ساخت پیش‌فاکتور').value,'17.5','Slider preserves fractional percentages');
  await click(button('متن پیش‌فاکتور کپی شد'));
  assert.ok(copiedQuotationText.includes('اجرت ساخت: 17.5٪'));
  const discountSlider=[...document.querySelectorAll('input[type="range"]')].find(el=>el!==makingSlider);
  await input(discountSlider,5);await click(button('متن پیش‌فاکتور کپی شد'));
  assert.ok(copiedQuotationText.includes('تخفیف ویژه اختصاصی: 5٪'));
  failClipboard=true;await click(button('متن پیش‌فاکتور کپی شد'));
  assert.ok(document.querySelector('[role="alert"]').textContent.includes('کپی پیش‌فاکتور انجام نشد'));
  assert.equal(button('کپی شد!'),undefined,'Clipboard failure is not reported as copied');
  failClipboard=false;await click(button('کپی پیش‌فاکتور'));
  assert.equal(document.querySelector('[role="alert"]'),null,'Retry clears copy error');

  await click(button('کالکشن‌ها'));
  await click(button('+ کالکشن شمش‌ها'));
  await click(button('ساخت کالکشن'));
  assert.equal(collections.at(-1).priceSource, 'tokeniko');
  await click(button('افزودن شمش'));
  // The bar list loads by itself, can be searched, and shows the selling price with the 7% margin.
  const barList = document.querySelector('[aria-label="شمش‌های توکنیکو"]');
  assert.ok(barList, 'The Tokeniko bar list is shown without an extra click');
  const barButton = [...barList.querySelectorAll('button')].find(b => b.textContent.includes('شمش نقره آزمایشی'));
  assert.ok(barButton && /(۱|1)[,٬](۹۱۹|919)[,٬](۰۰۰|000)/.test(barButton.textContent), 'Each bar shows the site price: 1,793,000 + 7% ≈ 1,919,000');
  await click(barButton);
  assert.equal(barButton.getAttribute('aria-pressed'), 'true');
  assert.equal(document.querySelector('[aria-label="عنوان محصول"]').value, 'شمش نقره آزمایشی');
  assert.equal(field('موجودی محصول').value, '1', 'A new bar starts with one in stock');
  assert.equal(document.querySelector('[aria-label="کالکشن محصول"]').value, 'INANA BULLION');
  assert.equal(field('اجرت محصول'), null, 'Bullion has no jewelry markup controls');
  const markupInput = document.querySelector('#tokeniko-markup');
  assert.equal(markupInput.value, '7');
  await input(markupInput, 12.5);
  assert.ok(document.body.textContent.includes('قیمت فروش در سایت'));
  await click(button('افزودن با آدرس تصویر'));
  await input(document.querySelector('input[aria-label="آدرس تصویر ۱"]'), 'https://local.test/silver.webp');
  await submit(document.querySelector('form'));
  assert.equal(mutations.findLast(m => m.method === 'POST' && m.url === '/api/admin/products').body.tokenikoMarkupPercent, 12.5);
   console.log('PASS: real admin UI, draft/save recovery, archive safety, decimal calculator, exact one-hour quotation text, discount preservation and clipboard retry.');
} finally {
  await act(async()=>root.unmount());globalThis.fetch=originalFetch;dom.window.close();await unlink(output);
}
