# How transfers work

What happens to a file from the moment it's picked until it's deleted, what each browser can really do, and the
measurements behind the design. For the security side, see [Security](SECURITY.md).

## The life of a file

1. **Picked.** Drag and drop, "Browse files", "Add a folder" (computers), or the phone's own picker (photos,
   camera, files). Each file shows with its size; the total and count are always visible.
2. **Link created.** One call to the API checks the files (names, sizes, blocked types, at most 1,000 files) and
   starts an S3 multipart upload for each, side by side (up to 16 at once).
3. **Uploaded.** The browser sends 16 MiB parts **straight to S3** with presigned URLs. Files go up side by side,
   with one shared limit of 6 parts in flight (about what a browser allows per host), so a batch of photos keeps
   every connection busy, and one big video does too. Each part retries with backoff and a fresh URL. Progress,
   speed and time left are measured from real bytes. The screen stays awake on phones, and the page asks before
   it's closed mid-upload.
4. **Checked.** When every file is complete, the API confirms each one is in storage at exactly the declared size
   (side by side), then makes the link live. S3 also verifies every part's checksum as it arrives.
5. **Thumbnails.** After the link exists, the sender's browser makes two small JPEG previews of each photo and video
   (a 480 px thumbnail and a 2048 px view) in a background worker and uploads them next to the files. The link
   never waits for this, and the originals are never changed. A browser that can't read a format (RAW files, HEIC
   outside Safari, some video codecs) simply makes none: the recipient sees an icon for that file.
6. **Shared.** Copy the link, use the phone's share sheet, or email it (optional, Amazon SES).
7. **Opened.** The recipient sees who sent it, how many files, the total size and when it ends, then a gallery of
   photos and videos and a list of everything else. No account, ever.
8. **Downloaded.** See below: each browser gets the best path it supports.
9. **Expired.** The API refuses expired links at once; DynamoDB TTL deletes the records; S3 lifecycle rules delete
   the files and previews (they share the `d<days>/` prefix). No cleanup job.

## Downloads, browser by browser

Downloads always come **straight from S3 or CloudFront** with short-lived signed URLs (never past the link's own
expiry). The only bytes that pass through the server are the "Download all" zip, which it builds on the fly.

| Where | One file | Download all | Photos and videos |
|---|---|---|---|
| Computer, up to 1 GB | Downloaded in the page with real progress, speed and time left, then saved (one click, no dialog). Resumes from where it stopped if the connection drops. | The zip, the same way. | Viewer; Download |
| Chrome/Edge on a computer, over 1 GB | One Save dialog, then streamed **to disk** with progress and resume. No size limit, no memory used. | The same, or **Save to a folder** (every file into a folder you pick, 3 at a time). | Viewer; Download |
| Firefox/Safari on a computer, over 1 GB | Handed to the browser's own downloads; the page says so. | Same. | Viewer; Download |
| Android | In the page with progress (up to 400 MB), then one tap saves it. | The zip, the same way. | **Save to Photos** (single, or select several) |
| iPhone / iPad | Safari's own download (reliable for very large files); the page says to tap the download arrow in the address bar. | Safari's own download of the zip. | **Save to Photos** (single, or select several) |

All of this shows in one **activity panel**: a small pill while things run (bottom left on a computer, along the
bottom on a phone), which opens when something needs a tap or failed. States are explicit: preparing,
downloading (with %), connection dropped and retrying, ready to save, handed to the browser, done, cancelled,
failed (with Try again).

**What the page can't see:** once a download is handed to the browser's own downloads list, the page has no way
to watch it. It says so ("Your browser is downloading it: its downloads list shows the progress"), and never shows
a progress bar or "done" it can't measure. Downloads also don't survive closing the page: browsers stop a page's
network work when it's closed, and on an iPhone when the screen locks for long. Safari's own downloads (the
handed-off ones) do carry on.

### Save to Photos

A web page can't write to a phone's photo library directly. What it can do, on iPhone (iOS 15+) and Android, is
hand files to the **share sheet**, where "Save Image" / "Save Video" live. NitroDrp:

1. Shows **Save to Photos** only when the phone can share files (checked with a real test file, not assumed), and
   only for formats a photo library takes as they are: JPEG, PNG, HEIC/HEIF, GIF, WebP, MP4, MOV, M4V.
2. On the first tap, downloads the originals into the page with progress (up to 20 files and 400 MB at a time, so
   a phone isn't asked to hold more than it can).
3. When they're ready, shows **Save to Photos** again: the second tap opens the share sheet. Phones only open it
   straight from a tap, and a download takes longer than a tap stays fresh, so this two-step design is what works
   reliably.
4. Says "Done. If you chose Save Image or Save Video, they are in Photos": the page can't know which option was
   picked, so it never claims more.

Files are the untouched originals (same bytes, name, resolution and metadata). Nothing is converted.

**Verified in automated browsers only.** The flow is tested end to end in emulated iPhone and Android browsers with
the share sheet stood in for (the test checks the sheet receives the original bytes). The real share sheet and the
Photos app need a check on a physical iPhone and Android phone.

### Playing videos

MP4, MOV, M4V and WebM play in the viewer straight from storage, with seeking (range requests), so a long video
starts at once. Links with a download limit don't stream (watching would bypass the limit): their videos show a
preview frame and a Download button.

## Measurements

Local stack: the real API and web app, S3 and DynamoDB emulated (moto), Chromium, the same machine for before and
after. Before = `main` before this work. Numbers are from single representative runs unless noted; real S3 and real
networks will differ, so treat them as relative.

| What | Before | After |
|---|---|---|
| 200 photos (256 KB each), 40 ms added latency, through the page | 61.8 s (0.8 MB/s) | 10.3 s (5.1 MB/s) |
| One 200 MB file, through the page | 2.0 s (~106 MB/s) | 2.1 s (~100 MB/s), unchanged |
| Creating a 500-file link (API) | 1.47 s | 1.20 s (the emulator is single-threaded; real S3 gains more) |
| Zip of 200 files, storage 35 ms away (3 runs) | 8.2 to 8.6 s | 4.3 to 4.5 s |
| Zip of 200 files, no added latency (3 runs) | 0.85 to 0.93 s | 0.61 to 0.64 s |
| Main JavaScript bundle | 340 KB (108 KB gzipped) | 271 KB (87 KB gzipped); pages load on demand |
| Download, one file: time to first byte from storage | 121 ms | 136 ms (same path; noise) |

Not measured here: real-world speeds over the internet, phones on cellular networks, and memory on physical phones.

## Limits and settings

| Setting | Default | Meaning |
|---|---|---|
| `NitroDrp:Limits:MaxFiles` | 1000 | Files in one link |
| `NitroDrp:Limits:MaxFileBytes` / `MaxTotalBytes` | 20 GB / 50 GB | Per file / per link |
| `NitroDrp:S3:DownloadUrlMinutes` | 15 | Life of a download URL (never past the link's expiry) |
| `NitroDrp:Limits:MaxConcurrentZips` | 2 | Zips built at once |

The CDN needs one setting to let pages read files (progress, resume, Save to Photos): a CORS policy for your site,
which Terraform creates. Without it, downloads still work: they're handed to the browser. See
[Deploying](DEPLOY.md#cloudfront-optional).
