# 🍺 Beer Tracker

บันทึกการดื่มเบียร์ ค่าใช้จ่าย และหารค่าเบียร์กับเพื่อน — ใช้บนมือถือ

- **หน้าเว็บ**: ไฟล์ในโฟลเดอร์ `public/` โฮสต์ฟรีบน Cloudflare (ดึงจาก GitHub อัตโนมัติทุกครั้งที่แก้)
- **ฐานข้อมูล**: Google Sheets เดิม (แท็บ `Beer_Logs`) ผ่าน Apps Script ใน `apps-script/Code.gs`

```
GitHub (repo นี้) ──► Cloudflare (หน้าเว็บ) ──fetch──► Apps Script ──► Google Sheets
```

## ติดตั้ง (ทำครั้งเดียว ~10 นาที)

### 1) Apps Script: เปลี่ยนเป็น API

1. เปิด Google Sheets เดิม → **ส่วนขยาย (Extensions) → Apps Script**
2. แทนที่โค้ดใน `Code.gs` ทั้งหมดด้วยไฟล์ [`apps-script/Code.gs`](apps-script/Code.gs)
3. ลบไฟล์ `index.html` ในโปรเจกต์ Apps Script (ไม่ใช้แล้ว หน้าเว็บย้ายไป Cloudflare)
4. เลือกฟังก์ชัน **`setupApiToken`** ที่แถบด้านบน แล้วกด **Run** (ครั้งแรกจะขอสิทธิ์ ให้กดอนุญาต)
5. ดู **Execution log** ด้านล่าง จะเห็น `รหัสเข้าใช้ใหม่: xxxxxxxxxxxx` — **จดรหัสนี้ไว้** (ใช้ล็อกอินบนมือถือ)

### 2) Apps Script: Deploy เป็น Web app

1. กด **Deploy → New deployment** → ไอคอนเฟือง → **Web app**
   - Execute as: **Me**
   - Who has access: **Anyone**
2. กด Deploy แล้วคัดลอก **Web app URL** (ลงท้ายด้วย `/exec`)
3. ทดสอบ: เปิด URL นั้นในเบราว์เซอร์ ต้องเห็น `{"ok":true,"app":"beer-tracker",...}`

> ถ้าเคย Deploy ไว้แล้ว ใช้ **Deploy → Manage deployments → ✏️ Edit → Version: New version** และเปลี่ยน access เป็น **Anyone** — URL เดิมใช้ต่อได้

> "Anyone" หมายถึงใครก็เรียก URL ได้ แต่ทุกคำสั่งต้องมี **รหัสเข้าใช้** ที่ถูกต้อง ไม่งั้นจะถูกปฏิเสธ

### 3) ใส่ URL ใน `public/config.js`

แก้ไฟล์บน GitHub ได้เลย (กดไอคอนดินสอ ✏️):

```js
window.BEER_CONFIG = {
  API_URL: 'https://script.google.com/macros/s/xxxxxxxx/exec'
};
```

### 4) Cloudflare: เชื่อมกับ GitHub

1. เข้า [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages → Create**
2. เลือก **Import a repository** → เชื่อม GitHub → เลือก repo นี้
3. ตั้งค่า:
   - Build command: **เว้นว่าง**
   - Deploy command: `npx wrangler deploy` (ค่าเริ่มต้น — อ่าน `wrangler.jsonc` ที่เตรียมไว้ให้แล้ว)
4. กด **Deploy** → ได้ลิงก์ประมาณ `https://beer-tracker.<ชื่อคุณ>.workers.dev`

> ถ้าเลือกแบบ **Pages** แทน: Framework preset = **None**, Build command = เว้นว่าง, Build output directory = **`public`**
> (Pages อาจแจ้งเตือนเรื่อง `wrangler.jsonc` แล้วข้ามไป ถ้า build ไม่ผ่านเพราะไฟล์นี้ ให้ลบ `wrangler.jsonc` ออก)

หลังจากนี้ แก้ไฟล์ใน GitHub เมื่อไหร่ Cloudflare จะอัปเดตเว็บให้เองภายใน ~1 นาที

### 5) ใช้บนมือถือ

1. เปิดลิงก์ Cloudflare → ใส่ **รหัสเข้าใช้** จากข้อ 1 (ใส่ครั้งเดียวต่อเครื่อง)
2. เพิ่มลงหน้าจอโฮม:
   - iPhone (Safari): ปุ่มแชร์ → **เพิ่มไปยังหน้าจอโฮม**
   - Android (Chrome): เมนู ⋮ → **เพิ่มลงในหน้าจอหลัก**

## การใช้งานประจำวัน

| แท็บ | ใช้ทำอะไร |
|---|---|
| 🍺 บันทึก | เลือกยี่ห้อ → แตะภาชนะ = บันทึกทันที (มี ×2 ×3 และ "ดื่มซ้ำ") |
| 👥 กลุ่ม | ดื่มกับเพื่อน ไม่รู้ว่ากินไปเท่าไหร่ → ใส่จำนวนคน + ของทั้งโต๊ะ ระบบหารให้ |
| 📊 สรุป | วันนี้ / เมื่อวาน / 7 วัน / เดือนนี้ + กราฟ, บันทึกรูป, ส่ง LINE |
| 🎯 เป้า | เป้าดื่มมาตรฐาน/สัปดาห์, งบ/เดือน, ปฏิทินความถี่ |
| 📝 รายการ | ประวัติ แก้ไข/ลบ, ส่งออก CSV |

## ความปลอดภัย

- **แนะนำให้ตั้ง repo เป็น Private** (ถึงจะ Public ก็ยังต้องมีรหัสเข้าใช้)
- รหัสหลุด / เปลี่ยนเครื่อง: รัน `setupApiToken` ใหม่ → รหัสเก่าใช้ไม่ได้ทันที → ใส่รหัสใหม่ในทุกเครื่อง
- ปุ่ม 🔑 มุมขวาบน = ออกจากระบบ (ลืมรหัสในเครื่องนั้น)

## แก้ปัญหา

| อาการ | วิธีแก้ |
|---|---|
| ขึ้นแถบ "โหมดทดลอง" | ยังไม่ได้ใส่ `API_URL` ใน `public/config.js` หรือ URL ไม่ได้ลงท้ายด้วย `/exec` |
| "เซิร์ฟเวอร์ตอบกลับผิดรูปแบบ" | Deploy ยังไม่ได้ตั้ง **Who has access: Anyone** |
| "ยังไม่ได้ตั้งรหัสเข้าใช้" | ยังไม่ได้รัน `setupApiToken` |
| แก้ `Code.gs` แล้วไม่เปลี่ยน | ต้อง **Manage deployments → Edit → New version** ทุกครั้ง |

## ทดลองในเครื่อง (ไม่ต้องมี Google)

เปิด `public/index.html` ด้วยเบราว์เซอร์ได้เลย ถ้า `API_URL` ว่าง ข้อมูลจะเก็บในเบราว์เซอร์นั้นเท่านั้น
