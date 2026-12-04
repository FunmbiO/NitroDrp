using NitroDrp.Api.Email;

namespace NitroDrp.Tests;

public class ShareEmailComposerTests
{
    private static readonly DateTimeOffset Expires = new(2026, 11, 18, 12, 0, 0, TimeSpan.Zero);

    private static ShareEmailContext Ctx(
        string sender = "Amina", int files = 3, bool protectedLink = false, string? message = null, string[]? names = null) =>
        new(sender, "Jaded Media", "https://drop.example.com/d/abc123", files, 6_086_000_000, Expires, protectedLink,
            names ?? ["Gallery.zip", "Highlights.mp4", "Proofs.pdf"], message);

    [Fact]
    public void Subject_says_who_and_how_many()
    {
        Assert.Equal("Amina sent you 3 files", ShareEmailComposer.Compose(Ctx()).Subject);
        Assert.Equal("Amina sent you 1 file", ShareEmailComposer.Compose(Ctx(files: 1)).Subject);
    }

    [Fact]
    public void Both_versions_carry_the_link_size_and_expiry()
    {
        var e = ShareEmailComposer.Compose(Ctx());
        foreach (var body in new[] { e.Text, e.Html })
        {
            Assert.Contains("https://drop.example.com/d/abc123", body);
            Assert.Contains("6.1 GB", body);
            Assert.Contains("18 November 2026 (UTC)", body);
        }
    }

    [Fact]
    public void Everything_a_sender_types_is_html_encoded_never_executed()
    {
        var e = ShareEmailComposer.Compose(Ctx(
            sender: "<script>alert(1)</script>", message: "hi <b>there</b>\nsecond line & more", names: ["<img src=x onerror=alert(1)>.zip"]));
        Assert.DoesNotContain("<script", e.Html);
        Assert.DoesNotContain("<img src=x", e.Html);
        Assert.DoesNotContain("<b>there", e.Html);
        Assert.Contains("&lt;script&gt;", e.Html);
        Assert.Contains("hi &lt;b&gt;there&lt;/b&gt;<br>second line &amp; more", e.Html);
    }

    [Fact]
    public void Line_breaks_in_a_name_cannot_inject_headers_through_the_subject()
    {
        var e = ShareEmailComposer.Compose(Ctx(sender: "Evil\r\nBcc: victim@example.com"));
        Assert.DoesNotContain('\r', e.Subject);
        Assert.DoesNotContain('\n', e.Subject);
    }

    [Fact]
    public void A_password_protected_link_hides_file_names_and_says_the_password_comes_separately()
    {
        var e = ShareEmailComposer.Compose(Ctx(protectedLink: true));
        foreach (var body in new[] { e.Text, e.Html })
        {
            Assert.DoesNotContain("Gallery.zip", body);
            Assert.DoesNotContain("Proofs.pdf", body);
            Assert.Contains("separately", body);
        }
    }

    [Fact]
    public void An_open_link_lists_the_files_and_summarises_long_lists()
    {
        var many = Enumerable.Range(1, 14).Select(i => $"photo-{i}.jpg").ToArray();
        var e = ShareEmailComposer.Compose(Ctx(files: 14, names: many));
        Assert.Contains("photo-10.jpg", e.Text);
        Assert.DoesNotContain("photo-11.jpg", e.Text);
        Assert.Contains("and 4 more", e.Text);
        Assert.DoesNotContain("separately", e.Text);
    }

    [Fact]
    public void The_message_shows_only_when_there_is_one()
    {
        Assert.DoesNotContain("border-left:4px", ShareEmailComposer.Compose(Ctx(message: "  ")).Html);
        Assert.Contains("Here you go", ShareEmailComposer.Compose(Ctx(message: "Here you go")).Text);
    }

    [Theory]
    [InlineData(512, "512 B")]
    [InlineData(86_000_000, "86 MB")]
    [InlineData(1_800_000_000, "1.8 GB")]
    [InlineData(4_200_000_000, "4.2 GB")]
    public void Sizes_match_the_web_app(long bytes, string expected) =>
        Assert.Equal(expected, ShareEmailComposer.FormatBytes(bytes));

    [Fact]
    public void The_footer_names_the_brand_and_tells_people_they_can_ignore_it()
    {
        var e = ShareEmailComposer.Compose(Ctx());
        Assert.Contains("Jaded Media", e.Text);
        Assert.Contains("you can ignore it", e.Text);
    }
}

public class PicturesEmailTests
{
    private static readonly DateTimeOffset Expires = new(2026, 11, 18, 12, 0, 0, TimeSpan.Zero);

    private static ShareEmailContext Ctx(bool photos, string sender = "Funmbi", bool protectedLink = false, string? message = null, string brand = "Jaded Media") =>
        new(sender, brand, "https://drop.example.com/d/abc123", 48, 612_000_000, Expires, protectedLink, ["IMG_0001.jpg", "IMG_0002.jpg"], message, photos);

    [Fact]
    public void Pictures_version_says_what_the_client_asked_for()
    {
        var e = ShareEmailComposer.Compose(Ctx(photos: true));
        Assert.Equal("Your pictures from Jaded Media", e.Subject);
        foreach (var body in new[] { e.Text, e.Html })
        {
            Assert.Contains("Here are your pictures.", body);
            Assert.Contains("Thank you for booking Jaded Media.", body);
            Assert.Contains("https://drop.example.com/d/abc123", body);
        }
        Assert.Contains("View your pictures", e.Html);
        Assert.DoesNotContain("sent you", e.Subject);
    }

    [Fact]
    public void Pictures_version_hides_camera_file_names_but_keeps_the_facts()
    {
        var e = ShareEmailComposer.Compose(Ctx(photos: true));
        Assert.DoesNotContain("IMG_0001", e.Text + e.Html);
        Assert.Contains("612 MB", e.Html);
        Assert.Contains("48", e.Html);
        Assert.Contains("18 November 2026 (UTC)", e.Text);
    }

    [Fact]
    public void The_usual_version_is_unchanged_in_wording()
    {
        var e = ShareEmailComposer.Compose(Ctx(photos: false));
        Assert.Equal("Funmbi sent you 48 files", e.Subject);
        Assert.DoesNotContain("Here are your pictures", e.Text + e.Html);
        Assert.Contains("IMG_0001.jpg", e.Html);
    }

    [Fact]
    public void Pictures_version_still_encodes_everything_and_never_shows_a_password()
    {
        var e = ShareEmailComposer.Compose(Ctx(photos: true, sender: "<b>Eve</b>", protectedLink: true, message: "<script>x</script>", brand: "A&B <Studio>"));
        Assert.DoesNotContain("<script", e.Html);
        Assert.DoesNotContain("<b>Eve", e.Html);
        Assert.Contains("A&amp;B &lt;Studio&gt;", e.Html);
        Assert.Contains("separately", e.Html);
    }

    [Fact]
    public void Pictures_version_names_the_sender_only_when_it_is_a_person()
    {
        Assert.Contains("From Funmbi", ShareEmailComposer.Compose(Ctx(photos: true)).Text);
        Assert.DoesNotContain("From ", ShareEmailComposer.Compose(Ctx(photos: true, sender: "Jaded Media")).Text);
    }

    [Fact]
    public void The_logo_comes_from_the_sites_own_address_and_nothing_loads_from_elsewhere()
    {
        var html = ShareEmailComposer.Compose(Ctx(photos: true)).Html;
        Assert.Contains("src=\"https://drop.example.com/icons/icon-192.png\"", html);
        Assert.DoesNotContain("http://", html);
        Assert.Single(System.Text.RegularExpressions.Regex.Matches(html, "<img "));
        Assert.DoesNotContain("<script", html);
    }

    [Fact]
    public void Previews_can_be_written_for_looking_at()
    {
        var dir = Environment.GetEnvironmentVariable("EMAIL_PREVIEW_DIR");
        if (string.IsNullOrEmpty(dir)) return; // only when asked: EMAIL_PREVIEW_DIR=/some/folder dotnet test --filter Previews
        Directory.CreateDirectory(dir);
        File.WriteAllText(Path.Combine(dir, "pictures.html"), ShareEmailComposer.Compose(Ctx(true, message: "It was an honour to shoot your day. Enjoy!")).Html);
        File.WriteAllText(Path.Combine(dir, "standard.html"), ShareEmailComposer.Compose(Ctx(false, sender: "Amina", message: "Here you go")).Html);
        File.WriteAllText(Path.Combine(dir, "protected.html"), ShareEmailComposer.Compose(Ctx(false, sender: "Amina", protectedLink: true)).Html);
    }
}

public class EmailBackgroundTests
{
    [Fact]
    public void Nothing_is_painted_behind_the_card()
    {
        var html = ShareEmailComposer.Compose(new("Amina", "Jaded Media", "https://drop.example.com/d/abc123", 3, 1000, DateTimeOffset.UtcNow.AddDays(1), false, ["a.zip"], null)).Html;
        var body = html[html.IndexOf("<body", StringComparison.Ordinal)..];
        Assert.DoesNotContain("background", body[..body.IndexOf('>')]); // the page itself has no colour
        Assert.DoesNotContain("color-scheme", html);
        var outer = body[body.IndexOf("<table", StringComparison.Ordinal)..];
        Assert.DoesNotContain("bgcolor", outer[..outer.IndexOf('>')]); // nor does the table around the card
        Assert.Contains("bgcolor=\"#151515\"", html); // the card keeps its own colour
    }
}
