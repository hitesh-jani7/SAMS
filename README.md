# SAMS – Smart Attendance Management System

QR-based classroom attendance for MBBS teaching. Faculty use it on the classroom computer and students use it on their phones.
It needs no institute server, no institute Wi-Fi and no paid cloud.

| Part | What it is | Cost |
|---|---|---|
| App (faculty dashboard + student app) | Static web pages hosted on **GitHub Pages** | Free |
| Database, logic and security rules | **Supabase** free plan (PostgreSQL) | Free |
| Student phones | Any phone browser (Android/iPhone). Can be added to the home screen like an app | Free |
| Internet | Students' own mobile data, plus the classroom computer's internet | – |

---

## 1. Create the free database (about 10 minutes, one time)

1. Go to **https://supabase.com**, sign up (a Google login works) and click **New project**.
   - Name: `sams`. Region: **Mumbai (ap-south-1)**. Choose a strong database password and keep it safe.
2. When the project is ready, open **SQL Editor → New query**. Paste the whole of `supabase/schema.sql` and click **Run**.
   You should see "Success. No rows returned".
3. Open **Authentication → Sign In / Providers → Email** and turn **OFF "Confirm email"**.
   Faculty accounts then work immediately. Students do not use email login at all.
4. Open **Project Settings → API**. Copy:
   - **Project URL** (looks like `https://abcd1234.supabase.co`)
   - The **anon public** key (newer projects call it the **publishable** key)
5. Open `js/config.js` in Notepad and paste both values. Save the file.

> These two values are designed to be public. The data is protected by the security rules in `schema.sql`.
> Never put the `service_role` / secret key in the app.

## 2. Put the app online free (GitHub Pages)

1. On GitHub, create a new repository named `sams`. It can be public.
2. **Add file → Upload files**. Drag in *everything inside* the SAMS folder (index.html, student.html, css, js, icons …) and click **Commit**.
3. Open **Settings → Pages**. Under "Build and deployment", choose **Deploy from a branch → main → / (root) → Save**.
4. After about a minute your app is live at:
   - Faculty: `https://<your-github-username>.github.io/sams/`
   - Students: `https://<your-github-username>.github.io/sams/student.html`

(You can also use any other free static host, such as a Render "Static Site" or Netlify. HTTPS is required for the camera.)

## 3. First login and setup

1. Open the faculty link and click **Create a faculty account**.
   **The first account becomes the Administrator.**
2. Under **Administration**:
   - Add **departments** and set the eligibility thresholds. The defaults are Theory 75% and Practical 80%. You can set them per department.
   - Add **MBBS batches** (for example `MBBS 2025-26`).
   - Check **Settings**: institution name, QR refresh time (default 10 s), and which session types count as Theory or Practical.
     By default, Theory + Tutorial + SDL + AETCOM count as theory, and Practical + ECE count as practical.
3. Under **Students & devices**, click **Import template**, fill it in Excel (Roll No, Name, Mobile, Email), then click **Import Excel**.
4. Other faculty create their accounts from the same login page. Approve them under **Administration → Faculty accounts**.

## 4. Desktop icon on the teacher's computer

Use either option:
- **Option A:** Open the faculty link in Edge or Chrome, then click the **"Install SAMS"** icon in the address bar (or ⋯ → Apps → Install). This creates a SAMS desktop and Start-menu icon.
- **Option B:** Double-click `desktop/Create-SAMS-Desktop-Icon.bat` and paste your SAMS link. This puts a **SAMS** icon on the desktop that opens in its own window.

## 5. Student registration (one time per student)

Share the student link, for example on WhatsApp or as a QR poster. Each student:
1. Opens the link on **their own phone**. iPhone users should first choose **Share → Add to Home Screen** and open SAMS from the new icon.
2. Taps **New registration** and enters their batch, roll number, the mobile number or email in college records, and a password.
3. That phone becomes the student's **registered device**. Attendance can be marked only from that phone, and one phone can be registered to only one student.

## 6. Daily use in class

1. **Take attendance**: choose department, batch, session type (Theory / Practical / Tutorial / SDL / ECE / AETCOM), topic and date, then click **Start**.
2. Project the QR code. Use **Full screen** for a large hall.
3. Students tap **Scan QR to mark attendance**. They see "PRESENT" on their phone and get an in-app notification, and your counter increases.
4. **Random physical check**: SAMS picks 5 random marked students. Call their names, and anyone not in class is changed to absent with an audit entry.
5. **Alternative entry**: for students with no smartphone, a dead battery or another technical problem. Choose the student and a reason.
6. **Close attendance**: everyone not marked becomes absent. You can download the class Excel file at that moment.
   Shortage alerts are sent to students automatically, at most once a week per student.

## 7. Reports

Under **Reports**, choose department, batch and period (a month, cumulative, or a custom range). You get:
- Each student's percentage per session type, theory-group %, practical-group %, and Eligible / **Shortage** status
- **Excel**: Summary sheet, day-wise Register (P/A) sheet and Sessions sheet
- **PDF**: the full summary or a **shortage list** with a signature line
- **Send shortage alerts** to students' apps

**Sessions & corrections** lets you open any class roster and change a record. A reason is mandatory.
**Audit trail** shows every manual change and alternative entry. These records cannot be edited or deleted.

## 8. Phone change / forgotten password

- **New phone:** the student logs in on the new phone, and a request appears at the top of **Students & devices**. Approve it after meeting the student. The old phone stops working.
- **Forgotten password / lost phone:** click **Reset login/phone** for that student. They register again from the phone they want to use.
  Attendance history is kept.

## 9. Good to know

- **Supabase free projects pause after 1 week with no activity**, for example in vacations. Open the Supabase dashboard and click **Restore project**. Data is not lost.
- The free plan allows 500 MB of database, which is enough for many years of attendance for several batches.
- The free plan has **no automatic backups**. Download the cumulative Excel report every month and keep it.
- Notifications appear inside the student app, and as phone pop-ups if the student taps "Enable notifications" while SAMS is open or recently used.
  Fully closed-app push notifications are not included.
- How the QR stops proxy: the code changes every 10 s and is accepted only for its own window and the previous one. A forwarded WhatsApp photo is useless after about 10–20 s.
  For phones, a teacher must approve any new device. Use the random physical check regularly. It is what catches a student who carries a friend's registered phone.
- If students clear their browser data or use a different browser, SAMS treats it as a new phone and asks for teacher approval.

## Files

```
index.html                 Faculty dashboard
student.html               Student app
css/app.css                Design
js/config.js               ← your Supabase URL + key go here
js/common.js, teacher.js, student.js
js/vendor/                 Libraries (Supabase, QR, Excel, PDF), included so nothing loads from outside
supabase/schema.sql        Database, security rules and server logic (run once)
icons/                     SAMS icon (PNG + ICO)
desktop/                   Windows desktop-icon creator
manifest-*.webmanifest, sw.js   Installable-app support
```
