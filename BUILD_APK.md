# ساخت APK ماشین‌حساب

این پروژه از Capacitor برای تبدیل calculator.html به یک اپلیکیشن اندروید استفاده می‌کند.

## روش ۱: ساخت خودکار با GitHub Actions (پیشنهادی)

هر بار که به شاخه main پوش می‌کنید، فایل APK به‌صورت خودکار ساخته می‌شود.

1. به تب Actions در مخزن گیت‌هاب بروید.
2. ورک‌فلوی Build Android APK را انتخاب کنید.
3. روی آخرین اجرا (آخرین commit) کلیک کنید.
4. در بخش Artifacts پایین صفحه، فایل calculator-debug-apk را دانلود کنید.
5. فایل ZIP را باز کنید تا app-debug.apk را ببینید.

## روش ۲: ساخت دستی روی سیستم خودتان

پیش‌نیازها:

- Node.js 20 یا بالاتر
- Java JDK 17
- Android SDK (از طریق Android Studio)

مراحل (در ترمینال اجرا کنید):

    npm install
    mkdir -p www && cp calculator.html www/index.html
    npx cap add android
    npx cap sync android
    cd android && ./gradlew assembleDebug

فایل خروجی در مسیر زیر قرار می‌گیرد:

    android/app/build/outputs/apk/debug/app-debug.apk

## نصب روی گوشی

1. فایل app-debug.apk را به گوشی منتقل کنید (کابل USB، بلوتوث یا تلگرام).
2. در تنظیمات گوشی، نصب از منابع ناشناس (Install from unknown sources) را برای فایل‌منیجر فعال کنید.
3. روی فایل APK بزنید و نصب کنید.

## نکات مهم

- این APK در حالت debug ساخته می‌شود و برای تست شخصی مناسب است.
- برای انتشار در Google Play باید APK را با کلید امضا (signed release) بسازید:

      cd android
      ./gradlew assembleRelease

  و سپس با apksigner یا Android Studio آن را امضا کنید.
- اگر می‌خواهید نام اپ یا شناسه (appId) را تغییر دهید، فایل capacitor.config.json را ویرایش کنید.
- برای تغییر آیکون اپ، پس از اجرای npx cap add android، فایل‌های آیکون را در مسیر android/app/src/main/res/mipmap-* جایگزین کنید.
