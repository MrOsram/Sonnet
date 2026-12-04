# LaLaMoz Crusader

بازی استراتژیک سه‌بعدی قلعه‌سازی، اقتصاد و محاصره در صحرا (با الهام از Stronghold Crusader) — **۱۰۰٪ استاتیک، آفلاین (PWA)، فارسی RTL، تمام‌صفحه و افقی**، یکپارچه‌شده در پوسته **LaLaMoz**.

- **دموی زنده (GitHub Pages):** https://mrosram.github.io/Sonnet/
- **ورود مستقیم به بازی:** https://mrosram.github.io/Sonnet/#crusader

## اجرا و ساخت محلی

```bash
npm ci
npm run dev      # سرور توسعه
npm run build    # خروجی استاتیک در dist/
```

تست شبیه‌سازی headless:
```bash
npx esbuild tools/sim-test.ts --bundle --platform=node --outfile=/tmp/simtest.cjs && node /tmp/simtest.cjs
```

## تمام‌صفحه بدون نوار مرورگر
- هنگام ورود به بازی یا با دکمه **⛶** (یا کلید `F`) حالت تمام‌صفحه واقعی و قفل افقی فعال می‌شود.
- روی موبایل و دسکتاپ می‌توانید بازی را به عنوان **PWA** نصب کنید تا همیشه در حالت `display: fullscreen` و `orientation: landscape` بدون نوار بالای Chrome اجرا شود.

## مستندات و مجوز
- گزارش کامل فنی، دارایی‌ها و تست‌ها: `docs/CRUSADER-REPORT.md`
- مجوز پروژه: **AGPL-3.0** (`LICENSE`) — سازگار با دارایی‌های متن‌باز `halvar20000/fiefdom` (AGPL-3.0-only) و مدل‌های محاصره ساخته‌شده با `wrong-nebula/forma` (GPL-3.0).
