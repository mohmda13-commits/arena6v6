# ARENA 6v6: النسخة الأونلاين الكاملة

هذا المجلد فيه اللعبة كاملة: سيرفر اللعب الأونلاين وملفات الواجهة، يشتغلون مع بعض على منفذ (port) واحد. ما يحتاج `npm install` ولا أي مكتبات. يكفي **Node.js 18 أو أحدث**.

```
server.cjs     سيرفر اللعبة: يعرض ملفات اللعبة ويشغّل الأونلاين (WebSocket على /ws)
public/        ملفات اللعبة (الواجهة، الخرائط، الأسلحة)
package.json   أمر التشغيل: npm start
Dockerfile     للاستضافات اللي تدعم Docker
render.yaml    إعداد جاهز لاستضافة Render
Procfile       لاستضافات Heroku وما يشبهها
```

## مهم: نوع الاستضافة
اللعبة الأونلاين تحتاج **استضافة تشغّل Node.js وتدعم WebSocket**.
الاستضافات اللي ترفع ملفات بس ما يشتغل عليها الأونلاين، لأن ما فيها سيرفر يربط اللاعبين ببعض. من أمثلتها:
- استضافة HTML العادية
- GitHub Pages
- Netlify
- رفع الملفات بالـ FTP

## التشغيل على جهازك (للتجربة)
```
node server.cjs
```
افتح بعدها http://localhost:3000، ومن جهاز ثاني على نفس الشبكة افتح `http://IP-جهازك:3000`.

---

## الطريقة 1: Render (مجانية وأسهل شي، بدون أوامر)
1. سوِّ حساب على github.com وأنشئ مستودع جديد (New repository).
2. ارفع **محتويات هذا المجلد** للمستودع: Add file ثم Upload files. اسحب الملفات والمجلدات كلها.
3. سوِّ حساب على render.com بحساب GitHub.
4. اضغط **New ثم Blueprint**، واختر المستودع، ثم **Apply**. Render يقرأ `render.yaml` تلقائيًا.
   - بدال الـ Blueprint تقدر تختار **New ثم Web Service** وتحط: Runtime `Node`، Build Command `echo ok`، Start Command `node server.cjs`، Instance Type `Free`.
5. بعد دقيقة إلى دقيقتين يعطيك رابط مثل `https://arena6v6.onrender.com`. أرسله لأصحابك.

> ملاحظة: الخطة المجانية في Render تنام لما يمر 15 دقيقة بدون أي زائر. أول واحد يدخل بعدها ينتظر حوالي دقيقة لين تصحى، وبعدها تشتغل عادي. لو تبيها شغالة دائمًا، الخطة المدفوعة في Render أو الطريقة 3 أو 4.

## الطريقة 2: Railway أو Koyeb أو Fly.io أو أي استضافة Node أو Docker
- **أمر التشغيل:** `node server.cjs`. بعض الاستضافات تكتشفه لحالها من `package.json` أو `Procfile`.
- **Docker:** في `Dockerfile` جاهز.
- **المنفذ (PORT):** السيرفر يقرأ متغير `PORT` اللي تعطيه الاستضافة تلقائيًا.
- **فحص الصحة (Health check):** المسار `/health`.

## الطريقة 3: سيرفر خاص VPS (أكثر استقرارًا)
أي سيرفر Linux فيه Node 18 أو أحدث. من الخيارات المجانية الدائمة Oracle Cloud Always Free، ويطلب بطاقة للتحقق.
```
node server.cjs                                  # تجربة سريعة
npm i -g pm2 && pm2 start server.cjs --name arena && pm2 save && pm2 startup   # تشغيل دائم وإعادة تشغيل تلقائية
```
لرابط https، حط أمامه Caddy:
```
your-domain.com {
  reverse_proxy localhost:3000
}
```
Caddy يمرر WebSocket تلقائيًا. لو تستخدم Nginx، لازم تضيف `proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade";`.

## الطريقة 4: Cloudflare Workers (مجانية وثابتة، بدون نوم)
هذي تحتاج **الكود المصدري** (`arena6v6-source.zip`) مو هذا المجلد. داخل مجلد الكود المصدري شغّل:
```
npm install
npx wrangler login
npm run build
npx wrangler deploy
```
يعطيك رابط مثل `https://arena6v6.<اسمك>.workers.dev`.

## استضافة cPanel (Setup Node.js App)
- ارفع الملفات، وأنشئ تطبيق Node: Application startup file `server.cjs`، و Node 18 أو أحدث.
- بعض الاستضافات المشتركة تمنع WebSocket. لو انفتحت اللعبة بس ما انضممت للمباراة، فالاستضافة ما تدعمه. استخدم طريقة ثانية.

## لو الواجهة على استضافة والسيرفر على استضافة ثانية
افتح `public/index.html` وحط عنوان السيرفر هنا:
```html
<meta name="arena-server" content="wss://عنوان-السيرفر/ws" />
```
بعدها ارفع مجلد `public/` لأي استضافة ملفات. اترك القيمة فاضية لو السيرفر نفسه يعرض الصفحة، وهذا الوضع الافتراضي.

## إعدادات اختيارية (متغيرات البيئة)
| المتغير | الافتراضي | الوصف |
|---|---|---|
| `PORT` | 3000 | منفذ السيرفر |
| `MAX_ROOMS` | 100 | أقصى عدد غرف في نفس الوقت |
| `PUBLIC_DIR` | `./public` | مكان ملفات اللعبة |

## كيف تلعب أونلاين
- **اللعب الجماعي ثم ابدأ الآن:** غرفة عامة 6 ضد 6، والبوتات تملأ المقاعد الفاضية وتطلع لما يدخل لاعب حقيقي. الخريطة تتغير بعد كل مباراة.
- **غرفة خاصة:** اختر الخريطة وانسخ رابط الدعوة وأرسله لأصحابك.
- **فحص السيرفر:** افتح `/health` على رابطك، ويعرض عدد الغرف واللاعبين.
