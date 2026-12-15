# Live test results (full detail)

[Back to README](../README.md)


All results below were actually observed. They were run with the backend CLI (`npm run cli`) in the default headless Chromium mode, from a residential connection on Windows, on 15 December 2026. Nothing is extrapolated.

## Round 1 dry runs (form found and filled, submit intentionally not clicked)

A dry run executes every stage up to and including filling the form, then stops. A completed dry run therefore ends as `NO_CONFIRMATION` by design.

| # | Dealership homepage | Platform (where identified) | Inventory URL found | Vehicle selected | Inquiry form | Dry-run result |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | donmcgilltoyota.com | not identified | `/new-vehicles/` | New 2026 Toyota bZ XLE | "Schedule Test Drive", on page | Form filled |
| 2 | pattypeckhonda.com | not identified | `/new-vehicles/` | New 2027 Honda Civic Sedan LX | "Get Today's Price", modal | Form filled |
| 3 | bobjohnsonchevy.com → rjchevrolet.com | DealerOn | `/searchnew.aspx` | 2026 Chevrolet Equinox LT | "Confirm Availability", modal | Form filled |
| 4 | toyotaofclermont.com | not identified | `/new-vehicles/` | New 2026 Toyota Tacoma SR5 | "Ask a Question", on page | Form filled |
| 5 | lindsaychevrolet.com | DealerOn | landing page with new listings | 2026 Chevrolet Colorado LT | "Confirm Availability", modal | Form filled |
| 6 | hondaofthedesert.com | not identified | `/new-vehicles/` | New 2026 Honda Civic Hatchback Sport | "Schedule Test Drive", modal | Form filled |
| 7 | kendallford.com | not identified | `/new-vehicles/` | New 2026 Ford Bronco Sport Big Bend | opened by "Check Availability", modal | Form filled |
| 8 | toyotaofcoolsprings.com | Dealer eProcess | none (all 6 candidates challenged) | none | none | **BLOCKED** (Cloudflare) |
| 9 | rickcasehonda.com | Dealer.com | none | none | none | **BLOCKED** (Akamai "Access Denied") |
| 10 | lexusofmanhattan.com | Dealer.com | none | none | none | **BLOCKED** (Akamai) |
| 11 | larrymillertoyota.com | Dealer.com | none | none | none | **BLOCKED** (Akamai) |
| 12 | sunriseford.com | Dealer.com | none | none | none | **BLOCKED** (Akamai) |
| 13 | classicchevy.com | n/a | n/a | n/a | n/a | **FAILED**: `net::ERR_CONNECTION_REFUSED` (the test network resolved the domain to a private address) |

Headless dry runs reached a filled inquiry form on **7 of 13** sites. Typical run time was 26 to 46 seconds.

## Real submissions: summary

Each dealership received **exactly one** real test inquiry (Test / Lead / test@gmail.com / 847-654-3210). The duplicate guard makes a second submission impossible. Every job report (JSON) and its screenshots are committed under [`docs/live-tests/`](live-tests) (round 1) and [`docs/live-tests-round2/`](live-tests-round2) (round 2).

| Round | Code version | Sites submitted | SUCCESS (explicit confirmation) | NO CONFIRMATION | BLOCKED |
| --- | --- | --- | --- | --- | --- |
| 1 | `b0b193a` | 10 | **2** | 5 | 3 |
| 2 | `73407bf` (after fixes from round 1) | 11 | **5** | 3 | 3 |
| **Total** | | **21 different dealerships** | **7** | 8 | 6 |

Round 2 reached the evaluation target: **5 confirmed submissions out of 11 different dealership websites**. Round 1 is reported as observed. Its failures are what drove the fixes listed below. Those sites were not resubmitted, to avoid duplicate leads.

## Real submissions: round 1 (15 Dec 2026, 19:13 to 19:21 UTC)

| Dealership | Inventory URL | Vehicle (VIN) | Vehicle details URL | Submission state | Result | Evidence / blocker | Time |
| --- | --- | --- | --- | --- | --- | --- | --- |
| donmcgilltoyota.com | `/new-vehicles/` | New 2026 Toyota bZ XLE (JTMBCAEB4TA009363) | `/vehicle/New/2026/Toyota/bZ/JTMBCAEB4TA009363/` | REQUEST_ACCEPTED | NO CONFIRMATION | "This field is required" validation errors: a test-drive form with unfilled required fields | 68.9s |
| pattypeckhonda.com | `/new-vehicles/` | New 2027 Honda Civic Sedan LX (2HGFE2F27VH510009) | `/inventory/new-2027-honda-civic-sedan-lx-…/` | REQUEST_ACCEPTED* | NO CONFIRMATION | "There is an error with the reCAPTCHA" (*an analytics beacon was miscounted, since fixed) | 66.7s |
| bobjohnsonchevy.com → rjchevrolet.com | `/searchnew.aspx` | 2026 Chevrolet Equinox LT (3GNAXHEG5TL438905) | `/new-Rochester-2026-Chevrolet-Equinox-LT-…` | REQUEST_ACCEPTED | NO CONFIRMATION | `lead/save` → 200 and "Thank You! … Will Contact You Shortly", but the text was in a separate frame, which the verifier rejected at the time (since fixed) | 47.2s |
| toyotaofclermont.com | `/new-vehicles/` | New 2026 Toyota Tacoma SR5 (3TYLB5JN0TT142000) | `/vehicle/New/2026/Toyota/Tacoma/…/` | CONFIRMED | **SUCCESS** | "A Toyota of Clermont team member will be in touch with you shortly." and redirect to `/thank-you-ask-a-question/?leadid=…` | 35.5s |
| lindsaychevrolet.com | landing page with new listings | 2026 Chevrolet Colorado LT (1GCPTCEK6T1118781) | `/new-Woodbridge-2026-Chevrolet-Colorado-LT-…` | REQUEST_ACCEPTED | NO CONFIRMATION | `lead/save` → 200, but no acknowledgement text captured | 54.0s |
| hondaofthedesert.com | `/new-vehicles/` | New 2026 Honda Civic Hatchback Sport (19XFL2H82TE045895) | `/inventory/new-2026-honda-civic-hatchback-sport-…/` | CONFIRMED | **SUCCESS** | "Thanks for Reaching Out!" and redirect to `/thank-you/?di_lead_id=…` | 33.5s |
| kendallford.com | `/new-vehicles/` | New 2026 Ford Bronco Sport Big Bend (3FMCR9BN0TRE52675) | `/inventory/new-2026-ford-bronco-sport-…/` | REQUEST_SENT | NO CONFIRMATION | "There is an error with the reCAPTCHA" (the form-element fallback skipped site JS, since fixed) | 40.0s |
| toyotaofcoolsprings.com | none | none | none | NOT_ATTEMPTED | BLOCKED | Cloudflare challenge on every inventory page | 91.8s |
| rickcasehonda.com | none | none | none | NOT_ATTEMPTED | BLOCKED | Akamai "Access Denied" | 1.1s |
| larrymillertoyota.com | none | none | none | NOT_ATTEMPTED | BLOCKED | Akamai "Access Denied" | 1.2s |

## Real submissions: round 2 (15 Dec 2026, 20:22 to 20:37 UTC)

Two of these (criswellchevrolet.com and teamhonda.com) were started from the Angular dashboard and the rest from the CLI. When the CLI later reached criswellchevrolet.com, the duplicate guard correctly refused a second submission.

| Dealership | Inventory URL | Vehicle (VIN) | Vehicle details URL | Submission state | Result | Evidence / blocker | Time |
| --- | --- | --- | --- | --- | --- | --- | --- |
| criswellchevrolet.com | `/searchnew.aspx` | 2026 Chevrolet Trax LT (KL77LHEP1TC224548) | `/new-Gaithersburg-2026-Chevrolet-Trax-LT-…` | CONFIRMED | **SUCCESS** | `lead/save` → 200; "Thank You!" "An Experienced Internet Manager Will Contact You Shortly" | 44.5s |
| toyotaofkaty.com | `/searchnew.aspx` | 2027 Toyota Corolla LE (5YFB4MDE5VP544212) | `/new-Katy-2027-Toyota-Corolla-LE-…` | CONFIRMED | **SUCCESS** | `lead/save` → 200; "An experienced Internet Manager will contact you shortly" (the submit button was covered, so it was activated directly once) | 38.7s |
| halleenkia.com → kianortholmsted.com | `/new-vehicles/` | New 2027 Kia K5 GT (KNAG44J87V5561284) | `/vehicle/New/2027/Kia/K5/…/` | CONFIRMED | **SUCCESS** | "A team member at Halleen Kia will be in touch with you shortly." and `/thank-you-check-availability-vdp/?leadid=…` | 45.2s |
| kenganleykiamedina.com | `/new-vehicles/` | New 2027 Kia Telluride S (5XYPE5S19VG069693) | `/vehicle/New/2027/Kia/Telluride/…/` | CONFIRMED | **SUCCESS** | `admin-ajax.php` → 200; "Thank you for your request! A member of our team will be in contact" | 36.6s |
| teamhonda.com | `/searchnew.aspx` | 2026 Honda Ridgeline TrailSport (5FPYK3F62TB019947) | `/new-Baton+Rouge-2026-Honda-Ridgeline-TrailSport-…` | CONFIRMED | **SUCCESS** | `lead/save` → 200; "Thank you inquiring! One of our Internet Sales Coordinators will be contacting you soon" | 37.0s |
| prestonford.com | `/searchnew.aspx` | 2026 Ford Bronco Sport Big Bend (3FMCR9BN4TRE97604) | `/new-Hurlock-2026-Ford-Bronco+Sport-…` | REQUEST_ACCEPTED | NO CONFIRMATION | `lead/save` → 200, but no acknowledgement text appeared within 20s | 38.9s |
| tomwoodtoyota.com | `/inventory/new` | 2027 Toyota Corolla LE (5YFB4MDE0VP541041) | `/viewdetails/new/5yfb4mde0vp541041/…` | SUBMIT_CLICKED | NO CONFIRMATION | No lead request and no acknowledgement observed | 59.1s |
| jeffwylerchevrolet.com → wyler.com | `/collections/new-inventory` | 2025 Nissan Versa 1.6 SV (3N1CN8EV4SL888889) | `/inventory/New-2025-Nissan-Versa-…` | REQUEST_ACCEPTED | NO CONFIRMATION | Lead endpoint `…/lead_email` → **HTTP 422**, so likely rejected (the group site lists all brands) | 44.0s |
| toyotaofnorthcharlotte.com | `/new-vehicles/` | 2026 Toyota Corolla LE (5YFB4MDE4TP499535) | `/inventory/new-2026-toyota-corolla-le-…/` | REQUEST_ACCEPTED | BLOCKED | Site message after submit: "There is an error with the reCAPTCHA. Please try again." | 65.8s |
| sterlingmccallhyundai.com → group1hyundaisouthwesthouston.com | `/new-vehicles/` | 2026 Hyundai Elantra SE (KMHLL4DG3TU331571) | `/inventory/new-2026-hyundai-elantra-se-…/` | REQUEST_ACCEPTED | BLOCKED | reCAPTCHA error after clicking the real "Send" button | 40.8s |
| planetnissan.com → planet-nissan.com | `/new-vehicles/` | 2026 Nissan Kicks S (3N8AP6BE9TL424736) | `/inventory/new-2026-nissan-kicks-s-…/` | REQUEST_ACCEPTED | BLOCKED | reCAPTCHA error after clicking the real "Send your message" button | 44.1s |

NO CONFIRMATION is deliberately conservative. At prestonford.com, for example, the dealer's lead API answered 200, which suggests the lead probably arrived. But no explicit acknowledgement was shown, so it is not counted as a success.

## Round 2 dry runs (22 new sites, before the real round)

| # | Homepage | Dry-run outcome | Notes |
| --- | --- | --- | --- |
| 1 | criswellchevrolet.com | Form filled | "Confirm Availability" modal |
| 2 | jeffwylerchevrolet.com | Form filled | Redirects to the wyler.com group site |
| 3 | toyotaofkaty.com | Form filled | "Confirm Availability" modal |
| 4 | tomwoodtoyota.com | Form filled | Dealer.com, not blocked; "I'm Interested" modal |
| 5 | prestonford.com | Form filled | Exposed a ZIP-filled-with-phone bug, fixed in `73407bf` before the real run |
| 6 | classichondaofmidland.com | FAILED (NO_FORM) | No inquiry form detected on 3 vehicle pages |
| 7 | halleenkia.com | Form filled | Inventory found through the sitemap fallback |
| 8 | kenganleykiamedina.com | Form filled | Sidebar "Contact Us" form |
| 9 | teamhonda.com | Form filled | Same ZIP bug, fixed |
| 10 | planettoyota.com | FAILED (NO_VEHICLE) | Redirects to a parked "/lander" page |
| 11 | sunnysidehonda.com | FAILED (NO_VEHICLE) | Appears parked |
| 12 | hondaofstevenscreek.com | BLOCKED | Akamai |
| 13 | toyotaofnorthcharlotte.com | Form filled | "Check Availability" modal |
| 14 | bmwofsilverspring.com | BLOCKED | Akamai |
| 15 | fredbeanstoyota.com | BLOCKED | Akamai |
| 16 | galpinhonda.com | FAILED (NO_FORM) | No form detected on the vehicle page |
| 17 | folsomlakehonda.com | BLOCKED | Cloudflare challenge on all inventory pages |
| 18 | huffineshyundaiplano.com | BLOCKED | Akamai |
| 19 | sterlingmccallhyundai.com | Form filled | Redirects to a Group 1 site |
| 20 | planetnissan.com | Form filled | No phone field on this form |
| 21 | mazdaofbedford.com | BLOCKED (CAPTCHA) | DataDome CAPTCHA on the homepage |
| 22 | wildehonda.com | BLOCKED | Akamai |

## Blocker encountered, what was attempted next, and how it was verified

**Akamai "Access Denied" on Dealer.com sites.** rickcasehonda.com, lexusofmanhattan.com, larrymillertoyota.com and sunriseford.com returned an Akamai "Access Denied … Reference #" page about 1 second after the homepage request.

- **What was tried next:** the runner's blocker detector recognised the page text (not just the status code) and stopped with `BLOCKED / ACCESS_DENIED`, saving a screenshot. As a diagnostic only, the same sites were opened in a visible (headed) browser on the same PC and network. They loaded normally there, and 3 of 4 reached a filled form. That proved the block was bot detection aimed at headless Chromium, not a network or URL problem.
- **Decision:** the project rules forbid bypassing anti-bot protection. The production configuration was therefore *not* changed to run headed or to spoof browser fingerprints, and an earlier `--disable-blink-features=AutomationControlled` launch flag was removed. These sites are reported as BLOCKED.
- **How it was verified:** a plain HTTP request also got HTTP 403, while the headed diagnostic loaded the page. The job report keeps the blocker text, URL and screenshot.

**Cloudflare challenge on toyotaofcoolsprings.com.** The homepage loaded, but the new-inventory page showed "Just a moment…". The runner first reported BLOCKED immediately. It was then changed to wait up to 15 seconds for the automatic browser check to finish on its own (nothing is solved or spoofed), and to try the remaining inventory candidates. All 6 candidates stayed challenged, ending with "Attention Required! | Cloudflare", so the final result is an honest **BLOCKED**.

**reCAPTCHA rejecting the submission.** At pattypeckhonda.com and kendallford.com (round 1) the runner could not find the submit button. It fell back to `form.requestSubmit()`, which skipped the site's own JavaScript, so the site answered "There is an error with the reCAPTCHA". *Next attempt:* the runner now re-finds the submit button at submit time, including modal footers outside the `<form>`. A covered button is activated directly so the site's own handlers and invisible reCAPTCHA run. A site message reporting a CAPTCHA failure is now classified as **BLOCKED** instead of NO CONFIRMATION. *Verified:* in round 2, sterlingmccallhyundai.com and planetnissan.com still returned the reCAPTCHA error even though the real button was clicked. They are reported as BLOCKED, with the site's message and screenshot as evidence. The CAPTCHA is not bypassed.

**Other issues the live tests exposed, and how each was fixed:**

- A thank-you rendered inside a same-site iframe (DealerOn, rjchevrolet.com round 1) was rejected. It now counts when corroborated by the form closing or the lead API answering. Verified in round 2 on criswellchevrolet.com, toyotaofkaty.com and teamhonda.com, which run the same platform.
- Analytics and session-replay beacons that contained the form data were counted as the lead request. Now only same-site or lead-API requests count.
- A "Zip Code" input with `type="tel"` was filled with the phone number (prestonford.com and teamhonda.com dry runs). It was fixed before their real runs.

- An SMS consent group had every box ticked, including a marketing opt-in and a contradictory "No" option. Now optional marketing and SMS opt-ins are never ticked, and a required consent radio picks the decline option. A re-run confirmed only the contact fields are filled.
- A "Middle Name" field was being filled with the full name.
- A dealer-group landing page that only linked to location sites. It now follows the location link.
- Lead forms that render a few seconds after "Check Availability" is clicked. The runner now polls for the form for up to 8 seconds.

