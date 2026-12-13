using System.Security.Cryptography;
using System.Text;
using System.Web;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using NitroDrp.Api;
using NitroDrp.Api.Domain;
using NitroDrp.Api.Services;
using NitroDrp.Api.Storage;

namespace NitroDrp.Tests;

public class MediaKindsTests
{
    [Theory]
    [InlineData("IMG_0001.JPG", "photo")]
    [InlineData("shot.heic", "photo")]
    [InlineData("frame.png", "photo")]
    [InlineData("DSC_9912.NEF", "raw")]
    [InlineData("a.cr3", "raw")]
    [InlineData("clip.MOV", "video")]
    [InlineData("clip.mp4", "video")]
    [InlineData("contract.pdf", "file")]
    [InlineData("gallery.zip", "file")]
    [InlineData("noext", "file")]
    public void Kinds_come_from_the_extension(string name, string kind) => Assert.Equal(kind, MediaKinds.Of(name));

    [Theory]
    [InlineData("clip.mp4", "video/mp4", true)]
    [InlineData("clip.mov", "video/quicktime", true)]
    [InlineData("clip.mp4", "text/html", false)]     // a playable name is not enough: the stored type must be video
    [InlineData("page.html", "video/mp4", false)]
    [InlineData("clip.mkv", "video/x-matroska", false)] // browsers can't play it
    public void Only_real_playable_videos_stream(string name, string type, bool ok) => Assert.Equal(ok, MediaKinds.CanStream(name, type));
}

public class PreviewTests
{
    private const int Part = 5 * 1024 * 1024;
    private readonly InMemoryShareStore _store = new();
    private readonly FakeStorage _storage = new();
    private readonly ManualClock _clock = new(new DateTimeOffset(2026, 11, 11, 12, 10, 0, TimeSpan.Zero));
    private readonly ShareService _svc;

    public PreviewTests()
    {
        var o = new NitroDrpOptions
        {
            SenderName = "Jaded Media",
            S3 = { PartSizeBytes = Part, DownloadUrlMinutes = 15 },
            Limits = { AllowedExpiryDays = [1, 7], BlockedExtensions = [], MaxFiles = 1000 },
        };
        _svc = new ShareService(_store, _storage, new S3DownloadLinkSigner(_storage), new NoEdgeCache(), new FakeEmailSender(),
            ZipLinks.FromApiKey("test-api-key-aaaaaaaa", _clock), Options.Create(o), _clock, NullLogger<ShareService>.Instance);
    }

    private async Task<CreateShareResponse> Publish(string? password = null, int? limit = null, int days = 7, params (string Name, string Type)[] files)
    {
        var c = await _svc.CreateAsync(new CreateShareRequest(files.Select(f => new NewFile(f.Name, 10, f.Type)).ToList(), days, password, limit), default);
        foreach (var f in c.Files)
        {
            _storage.DeclaredSizes[_store.Shares[c.Token].Files.Single(x => x.Id == f.Id).StorageKey] = 10;
            await _svc.CompleteFileAsync(c.Token, c.OwnerKey, f.Id, new CompleteFileRequest([new(1, "e")]), default);
        }
        await _svc.FinalizeAsync(c.Token, c.OwnerKey, default);
        return c;
    }

    private void PutPreviews(ShareFile f, long thumb = 30_000, long view = 300_000)
    {
        _storage.Objects[ShareService.PreviewKey(f, "t")] = thumb;
        _storage.Objects[ShareService.PreviewKey(f, "v")] = view;
    }

    private static async Task<string> CodeOf(Task t)
    {
        try { await t; return "ok"; }
        catch (ServiceException e) { return e.Code; }
    }

    [Fact]
    public async Task The_owner_gets_upload_urls_for_a_preview_beside_the_file()
    {
        var c = await Publish(files: ("IMG_1.jpg", "image/jpeg"));
        var f = _store.Shares[c.Token].Files[0];
        var r = await _svc.BeginPreviewAsync(c.Token, c.OwnerKey, f.Id, default);
        Assert.Contains($"d7/{c.Token}/p/{f.Id}.t.jpg", r.ThumbUrl);
        Assert.Contains($"d7/{c.Token}/p/{f.Id}.v.jpg", r.ViewUrl);
        Assert.Contains("put=image%2Fjpeg", r.ThumbUrl); // the upload must be a JPEG
    }

    [Fact]
    public async Task Previews_need_the_owner_and_a_picture_or_video()
    {
        var c = await Publish(files: [("IMG_1.jpg", "image/jpeg"), ("notes.pdf", "application/pdf")]);
        var files = _store.Shares[c.Token].Files;
        Assert.Equal("bad_owner_key", await CodeOf(_svc.BeginPreviewAsync(c.Token, "wrong", files[0].Id, default)));
        Assert.Equal("no_preview", await CodeOf(_svc.BeginPreviewAsync(c.Token, c.OwnerKey, files[1].Id, default)));
        Assert.Equal("file_not_found", await CodeOf(_svc.BeginPreviewAsync(c.Token, c.OwnerKey, "0123456789abcdef", default)));
    }

    [Fact]
    public async Task A_missing_or_oversized_preview_is_refused_and_removed()
    {
        var c = await Publish(files: ("IMG_1.jpg", "image/jpeg"));
        var f = _store.Shares[c.Token].Files[0];
        Assert.Equal("bad_preview", await CodeOf(_svc.CompletePreviewAsync(c.Token, c.OwnerKey, f.Id, default)));

        PutPreviews(f, view: 50_000_000);
        Assert.Equal("bad_preview", await CodeOf(_svc.CompletePreviewAsync(c.Token, c.OwnerKey, f.Id, default)));
        Assert.False(_storage.Objects.ContainsKey(ShareService.PreviewKey(f, "v"))); // the big one is deleted
        Assert.False(f.HasPreview);
    }

    [Fact]
    public async Task Once_complete_the_recipient_sees_thumbnail_and_view_urls()
    {
        var c = await Publish(files: [("IMG_1.jpg", "image/jpeg"), ("notes.pdf", "application/pdf")]);
        var f = _store.Shares[c.Token].Files[0];
        PutPreviews(f);
        await _svc.CompletePreviewAsync(c.Token, c.OwnerKey, f.Id, default);

        var v = await _svc.GetViewAsync(c.Token, default);
        var photo = v.Files![0];
        Assert.Equal("photo", photo.Kind);
        Assert.Contains($"/p/{f.Id}.t.jpg?inline=", photo.Thumb);
        Assert.Contains($"/p/{f.Id}.v.jpg?inline=", photo.View);
        Assert.Null(photo.Stream);
        Assert.Equal("file", v.Files[1].Kind);
        Assert.Null(v.Files[1].Thumb);
    }

    [Fact]
    public async Task Preview_urls_are_stable_for_a_while_so_browsers_can_cache_them_and_never_outlive_the_link()
    {
        var c = await Publish(days: 1, files: ("IMG_1.jpg", "image/jpeg"));
        var f = _store.Shares[c.Token].Files[0];
        PutPreviews(f);
        await _svc.CompletePreviewAsync(c.Token, c.OwnerKey, f.Id, default);
        var a = (await _svc.GetViewAsync(c.Token, default)).Files![0].Thumb;
        _clock.Advance(TimeSpan.FromMinutes(20));
        Assert.Equal(a, (await _svc.GetViewAsync(c.Token, default)).Files![0].Thumb);

        _clock.Advance(TimeSpan.FromHours(23.5)); // 10 minutes left
        var late = (await _svc.GetViewAsync(c.Token, default)).Files![0].Thumb!;
        var exp = long.Parse(HttpUtility.ParseQueryString(new Uri(late).Query)["inline"]!);
        Assert.Equal(_store.Shares[c.Token].ExpiresAt.ToUnixTimeSeconds(), exp);
    }

    [Fact]
    public async Task Password_protected_links_show_no_previews_until_unlocked()
    {
        var c = await Publish(password: "pw", files: ("IMG_1.jpg", "image/jpeg"));
        var f = _store.Shares[c.Token].Files[0];
        PutPreviews(f);
        await _svc.CompletePreviewAsync(c.Token, c.OwnerKey, f.Id, default);
        Assert.Null((await _svc.GetViewAsync(c.Token, default)).Files);
        Assert.NotNull((await _svc.UnlockAsync(c.Token, "pw", default)).Files![0].Thumb);
    }

    [Fact]
    public async Task Videos_stream_in_the_page_but_not_on_links_with_a_download_limit()
    {
        var open = await Publish(files: [("clip.mp4", "video/mp4"), ("fake.mp4", "text/html")]);
        var v = (await _svc.GetViewAsync(open.Token, default)).Files!;
        Assert.Equal("video", v[0].Kind);
        Assert.Contains("?inline=", v[0].Stream);
        Assert.Null(v[1].Stream); // stored as text/html: never served for display

        var limited = await Publish(limit: 2, files: ("clip.mp4", "video/mp4"));
        Assert.Null((await _svc.GetViewAsync(limited.Token, default)).Files![0].Stream); // watching would bypass the limit
    }

    [Fact]
    public async Task Deleting_a_link_deletes_its_previews_too()
    {
        var c = await Publish(files: ("IMG_1.jpg", "image/jpeg"));
        var f = _store.Shares[c.Token].Files[0];
        PutPreviews(f);
        await _svc.CompletePreviewAsync(c.Token, c.OwnerKey, f.Id, default);
        await _svc.DeleteAsync(c.Token, c.OwnerKey, default);
        Assert.False(_storage.Objects.ContainsKey(ShareService.PreviewKey(f, "t")));
        Assert.False(_storage.Objects.ContainsKey(ShareService.PreviewKey(f, "v")));
    }

    [Fact]
    public async Task Download_urls_never_outlive_the_link()
    {
        var c = await Publish(days: 1, files: ("IMG_1.jpg", "image/jpeg"));
        var ttl = (string url) => int.Parse(HttpUtility.ParseQueryString(new Uri(url).Query)["ttl"]!);
        Assert.Equal(15 * 60, ttl((await _svc.DownloadAsync(c.Token, new DownloadRequest(null, null), default)).Files[0].Url));
        _clock.Advance(TimeSpan.FromHours(24) - TimeSpan.FromMinutes(4));
        Assert.Equal(4 * 60, ttl((await _svc.DownloadAsync(c.Token, new DownloadRequest(null, null), default)).Files[0].Url));
    }

    [Fact]
    public async Task Hundreds_of_files_start_their_uploads_side_by_side()
    {
        var names = Enumerable.Range(0, 600).Select(i => ($"IMG_{i}.jpg", "image/jpeg")).ToArray();
        var c = await _svc.CreateAsync(new CreateShareRequest(names.Select(n => new NewFile(n.Item1, 10, n.Item2)).ToList(), 7, null, null), default);
        Assert.Equal(600, c.Files.Count);
        Assert.All(_store.Shares[c.Token].Files, f => Assert.NotNull(f.UploadId));
        Assert.Equal(600, _storage.OpenUploads.Count);
    }
}

public class CloudFrontInlineSignerTests
{
    private readonly RSA _key = RSA.Create(2048);
    private CloudFrontDownloadLinkSigner Signer() => new("cdn.example.com", "K123", _key, new ManualClock(DateTimeOffset.UnixEpoch));

    [Fact]
    public void One_signature_covers_the_preview_folder_only()
    {
        var sign = Signer().InlineSigner("d7/tok/p/", DateTimeOffset.FromUnixTimeSeconds(2_000_000_000));
        var a = new Uri(sign("d7/tok/p/f1.t.jpg"));
        var b = new Uri(sign("d7/tok/p/f2.v.jpg"));
        Assert.Equal(a.Query, b.Query); // the same signature for every preview
        var q = HttpUtility.ParseQueryString(a.Query);
        var policy = Encoding.UTF8.GetString(CloudFrontDownloadLinkSigner.FromCloudFrontBase64(q["Policy"]!));
        Assert.Contains("\"Resource\":\"https://cdn.example.com/d7/tok/p/*\"", policy);
        Assert.Contains("2000000000", policy);
        Assert.True(_key.VerifyData(Encoding.UTF8.GetBytes(policy), CloudFrontDownloadLinkSigner.FromCloudFrontBase64(q["Signature"]!), HashAlgorithmName.SHA1, RSASignaturePadding.Pkcs1));
        Assert.Throws<ArgumentException>(() => sign("d7/tok/f1")); // an original can never ride on the folder signature
    }

    [Fact]
    public void Inline_urls_carry_no_download_header_and_verify()
    {
        var url = new Uri(Signer().SignInline("d7/tok/f1", DateTimeOffset.FromUnixTimeSeconds(2_000_000_000)));
        var q = HttpUtility.ParseQueryString(url.Query);
        Assert.Null(q["response-content-disposition"]);
        var policy = "{\"Statement\":[{\"Resource\":\"https://cdn.example.com/d7/tok/f1\",\"Condition\":{\"DateLessThan\":{\"AWS:EpochTime\":2000000000}}}]}";
        Assert.True(_key.VerifyData(Encoding.UTF8.GetBytes(policy), CloudFrontDownloadLinkSigner.FromCloudFrontBase64(q["Signature"]!), HashAlgorithmName.SHA1, RSASignaturePadding.Pkcs1));
    }
}
