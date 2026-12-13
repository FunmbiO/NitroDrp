# Security and input handling

Every place a person can type, paste or send something to NitroDrp, what's checked, and where. The rule throughout:
**the server is the real gate**; the page checks the same things only so the message appears next to the box
before anything is sent.

## Every input

| Input | Limits and checks | Where |
|---|---|---|
| **Files** (name, size, type) | Names reduced to a plain name: path pieces, control characters and direction-flipping or zero-width characters removed (`photo‮gpj.exe` can't pose as an image). Empty, oversized, too many and blocked types (`.exe`, `.bat`, ...) are refused, and the page says so on the file itself, using the limits the server publishes at `/api/config`. The name is never part of the storage path: that's a random id. | page + server |
| **Expiry** | Only the server's fixed choices (1, 7, 30 days). | server |
| **Download limit** | A whole number from 1 to 10,000, or empty for no limit. Letters, signs, decimals, exponents and `0` are refused with a message. | page + server |
| **Link password** | Up to 256 characters, stored only as a salted PBKDF2 hash, never logged, never emailed. | page + server |
| **Unlock password** (recipient) | Up to 256 characters. Anything longer is refused without running the slow hash, so it can't be used to burn CPU. Wrong guesses are rate limited. | page + server |
| **Access key** | Up to 256 characters, compared in constant time. | page + server |
| **Email recipients** | Plain `name@domain.tld` only: no `Name <a@b>`, lists, quotes or line breaks (so no extra recipients or headers can be smuggled in). 10 per send, 20 per link. | page + server |
| **Your name, your email, message** | Name: 60 characters, one line. Reply-to: a plain address, 254 characters. Message: 1,000 characters; line breaks kept, other control and direction characters removed. In the email everything is HTML-encoded, and the subject is a single line. | page + server |
| **Device name** (passkey) | 40 characters, one line. | page + server |
| **Push subscription** (device) | Its address must be https, no port or credentials, on the exact push services of Apple, Google, Mozilla or Microsoft (or a subdomain), else refused. Its keys must decode to a 65-byte P-256 point and a 16-byte secret. Name: 40 characters, one line. At most 10 devices. Owner only. | server |
| **Previews** (thumbnails) | Uploaded by the link's owner only, as JPEG through presigned URLs; then checked in storage (thumbnail at most 512 KB, view at most 4 MB) or deleted. Only photos and videos get them. Stored in the link's folder, so they expire and are deleted with it. Hidden until a password-protected link is unlocked. | server |
| **Pasted link** | Only a link's code is extracted; the app then goes to its own `/d/<code>` page. It never navigates to a pasted address. | page |
| **Link code, file id, passkey id** (in the address) | Must be shaped like ours (letters and digits, 8 to 32 characters, and so on). Anything else gets "not found" before the database is touched. | server |
| **Request bodies** | At most 1 MB, strict JSON (a number must be a number, not `"7"`), nesting limited. Malformed input is a clean `400`, or `413` when too large, never a `500`. | server |
| **Headers** | Keys are hashed before comparing, so length can't be abused; the framework's header size limit applies. | server |

## What the page shows is a courtesy; the server is the gate

Hiding or showing screens in the browser protects nothing on its own, because anyone can change what their own browser
does. So every request is judged by the server, whatever the page showed:

- Creating links, listing them, adding or removing devices, and every action on a link need a valid sign-in, the access
  key, or that link's own owner key. Recipients' download links are the only open door, by design.
- `AnonymousAccessTests` takes **every route the API has** and tries it as nobody, with a wrong access key, a wrong
  owner key, and a forged sign-in cookie. Only the short public list may answer with success (health, the page's
  public settings, "am I signed in", starting a sign-in and signing out). A route added without a check fails the test.
- Anyone who isn't signed in sees a friendly welcome page with a link to the demo, never the app or a sign-in form.
  That is for tidiness: it hides nothing the server wasn't already protecting. The owner signs in at `/owner`.
- The sign-in screen's "use the access key" option asks the server to check the key before the app opens, and a
  browser-side flag can't open it. The browser test sets such flags by hand to prove it.

## Injection and abuse, one by one

| Attack | Why it doesn't work here |
|---|---|
| **XSS** (script in a name or message) | React escapes everything it shows; the code never uses `innerHTML`, `eval` or a link built from typed text. The email's HTML part encodes every dynamic value. Downloads are forced to `attachment`, from the storage or CDN domain, not this site. |
| **SQL / NoSQL injection** | There's no SQL. DynamoDB requests use fixed expression text with typed parameter values: typed text is never joined into an expression. |
| **Email header injection** | Recipients and reply-to must be plain addresses; subject and names are single-line; names are encoded for the headers. |
| **Path traversal / zip slip** | Names are reduced to a plain name, storage keys come from random ids, and zip entry names are made unique. |
| **CSRF** | The sign-in cookie is `SameSite=Strict` and anything that changes state also needs a custom header another site can't send. |
| **Brute force** | Per-visitor rate limits (stricter on passwords and sign-in), and 71-bit unguessable link codes. |
| **Denial of service by size** | 1 MB request cap, zip concurrency limit, bounded passwords, rate limits. |
| **Log injection / leaking personal data** | Logs never contain typed text or addresses, only counts and error types. |
| **SSRF / open redirect** | The server fetches only its own signed storage URLs and the push services a registered device names, and those must be one of a fixed list of real push-service hosts over https (`169.254.169.254`, `localhost`, other sites and look-alike hosts are refused, with tests). The app never redirects to a typed address. |
| **ReDoS** | The patterns that read pasted text are linear, and tested against 100,000-character input. |

## Showing files in the page

- **What's shown is never the original's own type.** Thumbnails are JPEGs the sender's browser made. Videos play
  inline only when the name is a playable format *and* storage holds them as `video/*`, so a file that claims to
  be a web page can't be shown as one; everything else always downloads as an attachment.
- **From the storage domain, not this site.** Previews and videos load from S3 or CloudFront, never from the app's
  own origin, so nothing in a file can run as the app.
- **Preview URLs can't reach originals.** On CloudFront they share one wildcard signature scoped to the link's
  `p/` folder; the signer refuses any other key.
- **Watching doesn't bypass a download limit.** Links with a limit don't stream video in the page.
- **Pages may read files, only from this site.** The CDN's CORS policy allows `GET` from your own origins; access
  to any file still needs its signed URL. Download URLs never outlive the link (capped at its expiry).

## How this is checked

- `HostileInputTests` (API): about 45 hostile requests (broken JSON, wrong types, `null`s, 3 MB bodies, 5,000-level
  nesting, giant tokens and passwords, header injection, script and CRLF in every text field, bad passkey
  payloads) against the real HTTP pipeline. Each must get a clean 4xx, and mail must carry no injected content.
- `TextSafetyTests`: the cleaning rules, including that emoji built from several parts survive.
- `validate.test.ts` and `link.test.ts` (web): the page's rules, including `1e3`, `0x10`, `NaN` and 100,000-character input.
- `e2e/demo.mjs` (browser): every box refuses bad input with a visible reason, limits are enforced, and hostile
  names, messages and passwords are shown as text and run nothing.
- `dev/` scripts and CI run all of this on every change.

## Reporting a problem

Found something? Please open a private security advisory on the repository (Security tab, "Report a vulnerability")
rather than a public issue.
