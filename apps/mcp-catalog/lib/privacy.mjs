// Privacy notice served by the connector itself at GET /privacy, so the address a listing points at
// (https://mcp.medshub.tech/privacy) always describes the code that is actually running.
//
// Keep this in step with the site page apps/web/src/pages/mcp-privacy.tsx: same facts, same date.
// If either one changes what the connector collects, change both.

export const PRIVACY_UPDATED = "20 December 2026";

export const PRIVACY_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>MedS Hub catalogue connector - privacy notice</title>
<meta name="description" content="What the MedS Hub catalogue connector (mcp.medshub.tech) receives, what it stores, and what it never collects.">
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 2.5rem 1.25rem 4rem;
    font: 16px/1.65 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    color: #111827;
    background: #ffffff;
  }
  @media (prefers-color-scheme: dark) {
    body { color: #e5e7eb; background: #0b0f14; }
    .card { background: #111821; border-color: #1f2a37; }
    a { color: #34d399; }
    code { background: #111821; }
  }
  main { max-width: 46rem; margin: 0 auto; }
  .eyebrow { color: #059669; font-weight: 600; font-size: .8rem; letter-spacing: .04em; text-transform: uppercase; }
  h1 { font-size: 1.75rem; line-height: 1.25; margin: .5rem 0 .25rem; }
  h2 { font-size: 1.05rem; margin: 2rem 0 .5rem; }
  p, li { margin: .5rem 0; }
  ul { padding-inline-start: 1.25rem; }
  .meta { color: #6b7280; font-size: .875rem; }
  .card { border: 1px solid #e5e7eb; background: #f9fafb; border-radius: .75rem; padding: 1rem 1.25rem; margin: 1.5rem 0; }
  .card h2 { margin-top: 0; }
  code { background: #f3f4f6; padding: .1rem .35rem; border-radius: .25rem; font-size: .9em; }
  a { color: #047857; }
  footer { margin-top: 3rem; border-top: 1px solid #e5e7eb; padding-top: 1rem; }
  [dir="rtl"] { text-align: right; }
  .ar { margin-top: 2.5rem; border-top: 1px solid #e5e7eb; padding-top: 1.5rem; }
</style>
</head>
<body>
<main>
  <div class="eyebrow">MedS Hub</div>
  <h1>Catalogue connector - privacy notice</h1>
  <p class="meta">Connector address: <code>https://mcp.medshub.tech</code> &middot; Last updated: ${PRIVACY_UPDATED}</p>

  <div class="card">
    <h2>In one paragraph</h2>
    <p>The MedS Hub catalogue connector lets an AI assistant search a public catalogue of medicines sold in Egypt.
    It is read-only. It has no accounts, no sign-in, no cookies, no advertising, no ordering and no way to reach a
    pharmacy, a pharmacy account or any MedS Hub account. It does not collect patient data or prescriptions.</p>
  </div>

  <h2>What the connector receives</h2>
  <p>When an assistant calls the connector, it sends one search request: the words you asked about (a brand name, an
  Arabic name, an active ingredient or a barcode), a result limit, and the standard request headers. That is the whole
  input. The connector returns catalogue matches with indicative prices, active ingredients and the companies behind
  the products.</p>

  <h2>What it does not collect</h2>
  <ul>
    <li>No name, email address, phone number or any other contact detail.</li>
    <li>No account, no login, no API key from you, no cookies set on your device.</li>
    <li>No prescriptions, no patient records, no health information about you.</li>
    <li>No location, device identifiers or advertising identifiers.</li>
    <li>No payment details. The connector cannot order, reserve or pay for anything.</li>
  </ul>

  <h2>What is stored, and for how long</h2>
  <ul>
    <li><strong>Rate-limit counters, in memory.</strong> Your IP address and a count of requests per minute and per
    day are kept in the memory of the serverless instance handling the request, so that one client cannot exhaust the
    service. They are discarded when that instance is recycled, and they are not written to a database.</li>
    <li><strong>Response cache, in memory.</strong> An identical search repeated within five minutes is answered from
    memory instead of querying the catalogue again.</li>
    <li><strong>AWS invocation logs.</strong> AWS Lambda writes the standard invocation record for each request:
    request ID, timestamp, duration and status. Search text is not written to those logs.</li>
  </ul>

  <h2>Where it runs</h2>
  <p>The connector runs on AWS Lambda in the United States (<code>us-east-1</code>), in MedS Hub's own AWS account,
  and reads the catalogue from MedS Hub's catalogue API. Amazon Web Services is the only processor involved.
  MedS Hub does not sell, rent or share connector data with anyone.</p>

  <h2>Your assistant is not MedS Hub</h2>
  <p>Your conversation with an AI assistant is governed by that provider's own privacy policy and terms. MedS Hub sees
  only the tool call described above, never the surrounding conversation, your account with that provider, or anything
  else the assistant knows about you.</p>

  <h2>Prices and medical advice</h2>
  <p>Prices in the catalogue are indicative Egyptian pound prices recorded by MedS Hub, not a pharmacy's shelf price and
  not a quote. The connector is a product-information tool. It does not give medical advice, does not check
  interactions for you, and is not a substitute for a pharmacist or a doctor.</p>

  <h2>Children</h2>
  <p>The connector is not directed at children and collects nothing from anyone, including children.</p>

  <h2>Changes</h2>
  <p>This page describes how the connector behaves today. If that changes in a way that affects the points above, this
  page is updated and the date at the top changes.</p>

  <h2>Contact</h2>
  <p>Support: <a href="mailto:ms@medicinesupport.app">ms@medicinesupport.app</a><br>
  Privacy contact (the address named in the main policy):
  <a href="mailto:minasamitawfiksaad@gmail.com">minasamitawfiksaad@gmail.com</a></p>
  <p>The main MedS Hub privacy policy, which covers the website and the mobile app, is at
  <a href="https://medshub.tech/privacy-policy">medshub.tech/privacy-policy</a>.</p>

  <section class="ar" dir="rtl" lang="ar">
    <h1>موصل كتالوج MedS Hub - إشعار الخصوصية</h1>
    <p class="meta">العنوان: <code>https://mcp.medshub.tech</code> &middot; آخر تحديث: ٢٠ ديسمبر ٢٠٢٦</p>
    <p>هذا الموصل يتيح للمساعد الذكي البحث في كتالوج عام للأدوية المتاحة في مصر. وهو للقراءة فقط: لا حسابات، ولا
    تسجيل دخول، ولا ملفات تعريف ارتباط، ولا إعلانات، ولا طلبات شراء، ولا أي وصول إلى صيدلية أو حساب على المنصة.</p>
    <h2>ما يستقبله الموصل</h2>
    <p>نص البحث الذي يرسله المساعد فقط (اسم تجاري أو اسم عربي أو مادة فعالة أو باركود) مع حد النتائج. لا يجمع الموصل
    أي بيانات شخصية، ولا روشتات، ولا بيانات مرضى، ولا بيانات موقع أو جهاز.</p>
    <h2>ما يتم تخزينه</h2>
    <ul>
      <li>عدّادات تحديد المعدل في ذاكرة الخادم فقط: عنوان IP وعدد الطلبات في الدقيقة واليوم، وتُفقد عند إعادة تشغيل الخادم.</li>
      <li>ذاكرة مؤقتة للنتائج المتطابقة لمدة خمس دقائق.</li>
      <li>سجلات AWS القياسية لكل طلب (المعرّف والوقت والمدة والحالة)، ولا يُكتب نص البحث فيها.</li>
    </ul>
    <h2>أين يعمل</h2>
    <p>على AWS Lambda في الولايات المتحدة (us-east-1) داخل حساب MedS Hub، ولا تُشارك البيانات مع أي طرف آخر.</p>
    <h2>الأسعار والاستشارة الطبية</h2>
    <p>الأسعار إرشادية من كتالوج MedS Hub وليست سعر رف صيدلية ولا عرض سعر. والموصل أداة معلومات عن المنتجات، ولا يقدم
    استشارة طبية ولا يغني عن الصيدلي أو الطبيب.</p>
    <h2>التواصل</h2>
    <p>الدعم: <a href="mailto:ms@medicinesupport.app">ms@medicinesupport.app</a></p>
  </section>

  <footer class="meta">
    <p>MedS Hub &middot; <a href="https://medshub.tech">medshub.tech</a> &middot;
    <a href="https://medshub.tech/privacy-policy">Privacy policy</a></p>
  </footer>
</main>
</body>
</html>
`;
