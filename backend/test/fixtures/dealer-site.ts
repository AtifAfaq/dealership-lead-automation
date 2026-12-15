/**
 * Local fake dealership websites used by the integration tests. Each variant
 * mimics a real-world pattern (JS-rendered inventory, modal lead form, iframe
 * form, CAPTCHA, bot wall) without contacting any real dealership.
 */
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

export type Variant = 'modal-success' | 'no-confirmation' | 'iframe-thank-you-page' | 'captcha' | 'bot-wall' | 'covered-footer-button' | 'captcha-error' | 'test-drive-first';

export interface FixtureSite {
  url: string;
  leads: Array<Record<string, string>>;
  close(): Promise<void>;
}

const VIN = '4T1C11AK5RU123456';
const USED_VIN = '1HGCV1F34LA654321';

function layout(title: string, body: string, extraHead = ''): string {
  return `<!doctype html><html><head><title>${title}</title>${extraHead}
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"AutoDealer","name":"Fixture Motors","address":{"@type":"PostalAddress","streetAddress":"1 Main St","addressLocality":"Springfield","addressRegion":"IL","postalCode":"62701"}}</script>
  <style>.modal{display:none;position:fixed;top:10%;left:20%;background:#fff;border:1px solid #000;padding:20px}.modal.open{display:block}.hp{position:absolute;left:-9999px}</style>
  </head><body>
  <header><nav><a href="/">Home</a> <a href="/used-vehicles/">Used Inventory</a> <a href="${title.includes('dealercom') ? '/new-inventory/index.htm' : '/new-vehicles/'}">${title.includes('dealercom') ? 'Shop New' : 'New Inventory'}</a> <a href="/service/">Service</a> <a href="/finance/">Finance</a></nav></header>
  <main>${body}</main>
  <footer>Fixture Motors, 1 Main St, Springfield, IL 62701</footer></body></html>`;
}

const leadForm = (mode: 'fetch-thanks' | 'fetch-silent') => `
<form id="lead" novalidate>
  <h3>Check Availability</h3>
  <div><label for="fn">First Name*</label><input id="fn" name="firstName" required></div>
  <div><label for="ln">Last Name*</label><input id="ln" name="lastName" required></div>
  <div><span class="label">Email*</span><input name="contact_email" type="email" required></div>
  <div><input name="phone_number" placeholder="Phone" type="tel"></div>
  <div><input name="postal" placeholder="Zip Code"></div>
  <div><textarea name="msg" placeholder="Questions or comments"></textarea></div>
  <input class="hp" name="website" tabindex="-1" autocomplete="off">
  <label><input type="checkbox" name="consent" required> I agree to be contacted</label>
  <button type="submit">Send Request</button>
</form>
<script>
  document.getElementById('lead').addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target).entries());
    const res = await fetch('/api/leads', { method: 'POST', headers: {'content-type':'application/json'}, body: JSON.stringify(data) });
    ${mode === 'fetch-thanks' ? "if (res.ok) { e.target.outerHTML = '<div class=\"success\"><h3>Thank you!</h3><p>Your request has been received. A sales consultant will contact you shortly.</p></div>'; }" : ''}
  });
</script>`;

/** Each fixture gets its own loopback IP so the duplicate-submission guard sees distinct sites. */
let nextHost = 2;

export async function startFixture(variant: Variant): Promise<FixtureSite> {
  const host = `127.0.0.${nextHost++}`;
  const app = express();
  const leads: Array<Record<string, string>> = [];
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  const tag = variant === 'iframe-thank-you-page' ? 'dealercom' : 'inspire';

  app.get('/', (_req, res) => {
    if (variant === 'bot-wall') {
      res.status(403).send('<html><head><title>Just a moment...</title></head><body>Checking if the site connection is secure</body></html>');
      return;
    }
    res.send(layout(`Fixture Motors ${tag}`, `<h1>Welcome to Fixture Motors</h1><p>Thank you for visiting!</p><a href="/specials/">New Specials</a>`));
  });

  const inventoryPage = () =>
    layout(
      `New Inventory ${tag}`,
      `<h1>New Vehicles for Sale</h1><a href="/new-vehicles/?model=Camry">Camry</a><div id="results">Loading...</div>
      <script>
        setTimeout(() => {
          document.getElementById('results').innerHTML = \`
            <div class="vehicle-card"><span>Certified Pre-Owned 2020 Honda Accord</span><a href="/inventory/used-2020-honda-accord-${USED_VIN}/">View details</a></div>
            <div class="vehicle-card"><a href="/inventory/new-2025-toyota-camry-le-${VIN}/">2025 Toyota Camry LE</a><p>MSRP $29,495</p><a href="/inventory/new-2025-toyota-camry-le-${VIN}/">View Details</a></div>
            <div class="vehicle-card"><a href="/inventory/new-2025-toyota-rav4-xle-2T3P1RFV5SW000001/">2025 Toyota RAV4 XLE</a><p>MSRP $33,210</p></div>\`;
        }, 800);
      </script>`,
    );
  app.get(['/new-vehicles/', '/new-inventory/index.htm'], (_req, res) => res.send(inventoryPage()));

  app.get('/inventory/:slug/', (req, res) => {
    const slug = req.params.slug;
    const title = slug.includes('rav4') ? '2025 Toyota RAV4 XLE' : '2025 Toyota Camry LE';
    let formBlock = '';
    if (variant === 'modal-success') {
      formBlock = `<button id="cta" onclick="document.getElementById('m').classList.add('open')">Check Availability</button><div id="m" class="modal" role="dialog">${leadForm('fetch-thanks')}</div>`;
    } else if (variant === 'no-confirmation') {
      formBlock = `<section>${leadForm('fetch-silent')}</section>`;
    } else if (variant === 'iframe-thank-you-page') {
      formBlock = `<iframe src="/lead-frame?vin=${VIN}" width="500" height="600"></iframe>`;
    } else if (variant === 'covered-footer-button' || variant === 'captcha-error') {
      // DealerOn/Gravity-style modal: the submit button sits in the modal footer outside the <form>,
      // a sticky chat bubble covers it, and the thank-you is rendered inside a same-site iframe.
      const onClick = variant === 'captcha-error'
        ? "document.getElementById('msg').textContent = 'There is an error with the reCAPTCHA. Please try again.';"
        : "fetch('/api/leads', {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify(Object.fromEntries(new FormData(document.getElementById('lf')).entries()))}).then(() => { document.getElementById('lf').style.display='none'; document.getElementById('ty').style.display='block'; });";
      formBlock = `<button onclick="document.getElementById('m2').classList.add('open')">Confirm Availability</button>
        <div id="m2" class="modal" role="dialog"><h2 class="modal-title">Confirm Availability</h2>
          <form id="lf"><input name="first" placeholder="First Name"><input name="last" placeholder="Last Name">
          <input name="email" placeholder="Email Address"><input name="phone" placeholder="Phone Number"></form>
          <p id="msg"></p><iframe id="ty" style="display:none" width="400" height="120" src="/thanks-frame"></iframe>
          <div class="modal-footer" style="position:relative"><button id="send" type="button" onclick="${onClick.replace(/"/g, '&quot;')}">Send</button>
          <div class="chat-bubble" style="position:absolute;inset:-4px;z-index:5"></div></div>
        </div>`;
    } else if (variant === 'test-drive-first') {
      formBlock = `<form><h3>Schedule Test Drive</h3><input name="fn" placeholder="First Name"><input name="ln" placeholder="Last Name">
        <input name="em" placeholder="Email"><input name="ph" placeholder="Phone"><input name="date" type="date" required>
        <button type="submit">Schedule</button></form>
        <button onclick="document.getElementById('m3').classList.add('open')">Ask a Question</button>
        <div id="m3" class="modal" role="dialog">${leadForm('fetch-thanks')}</div>`;
    } else if (variant === 'captcha') {
      formBlock = `<form action="/lead-post" method="post"><h3>Request More Info</h3>
        <input name="first_name" placeholder="First Name"><input name="last_name" placeholder="Last Name">
        <input name="email" placeholder="Email"><input name="phone" placeholder="Phone">
        <iframe src="/recaptcha/api2/anchor?k=test" width="304" height="78"></iframe>
        <button type="submit">Submit</button></form>`;
    }
    res.send(layout(`${title} ${tag}`, `<h1>${title}</h1><p>VIN: ${VIN}</p><p>Stock #: T12345</p><p>$29,495</p>
      <button>Value Your Trade</button>${formBlock}<p>Thank you for shopping with us.</p>`));
  });

  app.get('/thanks-frame', (_req, res) => res.send('<html><body><h3>Thank You!</h3><p>An Experienced Internet Manager Will Contact You Shortly</p></body></html>'));
  app.get('/recaptcha/api2/anchor', (_req, res) => res.send('<div>I\'m not a robot</div>'));

  app.get('/lead-frame', (_req, res) => {
    res.send(`<html><body><form action="/lead-post" method="post"><legend>Get ePrice</legend>
      <label>Name <input name="fullname" required></label>
      <label>E-mail Address <input name="mail" required></label>
      <label>Phone <input name="tel"></label>
      <label>Preferred contact <select name="pref"><option value="">Select</option><option value="phone">Phone</option><option value="email">Email</option></select></label>
      <input type="submit" value="Get My ePrice"></form></body></html>`);
  });

  app.post('/lead-post', (req, res) => {
    leads.push(req.body as Record<string, string>);
    res.redirect(303, '/thank-you');
  });
  app.get('/thank-you', (_req, res) => res.send('<html><body><h1>Thank You</h1><p>Your inquiry has been submitted successfully. We will be in touch soon.</p></body></html>'));

  app.post('/api/leads', (req, res) => {
    leads.push(req.body as Record<string, string>);
    res.json({ ok: true });
  });

  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, host, () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://${host}:${port}/`,
    leads,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
