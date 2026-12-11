# Smart School AI – Mobile app (Ionic Angular + Capacitor)

One app for Super Admin, School Admin, Teacher, Parent and Student. Menus follow the user's role and the school's subscription plan.

## Features
- Login (School / Super Admin), session saved on the phone
- Home dashboard with the modules your plan includes
- Attendance marking (class → students → P / A / L → save)
- Announcements, homework, daily activities, leave (apply, approve, reject), timetable, exams, fees, events, meetings, transport, portfolio, students, teachers, parents, classes, admissions, inventory, certificates
- Super Admin: dashboard, schools (activate / suspend), plans, subscriptions

## Backend address
Change `src/app/core/config.ts` → `API_URL`.

## Run on your computer
```
npm install
npm start          # opens http://localhost:4200
```

## Web version on Cloudflare
Build command `npm run build`, deploy command `npx wrangler deploy`.

## Android APK
Push to `main` → GitHub Actions builds the APK → download it from **Releases**.
To build locally you need Node 24, Java 21 and Android Studio:
```
npm run build
npx cap add android
npx cap sync android
npx cap open android
```

## Branding
- Logos used in the app: `public/brand/logo-techqivik.png`, `public/brand/logo-tq.png`
- Android icon & splash source images: `assets/` (icon-only.png, icon-foreground.png, icon-background.png, splash.png, splash-dark.png).
  Replace these files to change the app icon; the GitHub build regenerates all sizes.
- Colours: `src/styles.scss` (`--tq-*` variables).
