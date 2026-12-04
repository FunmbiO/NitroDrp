using System.Globalization;
using System.Net;
using System.Text;

namespace NitroDrp.Api.Email;

/// <param name="SenderName">Who the files are from: the person's own name, or the brand if they gave none.</param>
/// <param name="BrandName">The configured name of this instance ("Jaded Media").</param>
/// <param name="FileNames">Left out of the email entirely when the link is password protected.</param>
/// <param name="Message">The sender's own words, plain text.</param>
/// <param name="Photos">The client-delivery version: "Here are your pictures. Thank you for booking {brand}."</param>
public sealed record ShareEmailContext(
    string SenderName, string BrandName, string Link, int FileCount, long TotalBytes, DateTimeOffset ExpiresAt,
    bool PasswordProtected, IReadOnlyList<string> FileNames, string? Message, bool Photos = false);

public sealed record ComposedEmail(string Subject, string Text, string Html);

/// <summary>
/// Builds the email as pure text, so it is easy to test. Everything a sender typed is HTML-encoded: it is only
/// ever shown as text. The password is never in the email (the sender tells people separately), and a protected
/// link doesn't reveal its file names either.
///
/// The look is the app's own: near-black, a lime, orange and pink racing stripe, mono labels, one big button.
/// Built from tables with inline styles because email clients ignore most CSS.
/// </summary>
public static class ShareEmailComposer
{
    private const int MaxNamesListed = 10;

    // The app's palette (web/src/styles.css), plus the blue of a NOS bottle.
    private const string Bg = "#0a0a0a", Card = "#151515", Ink = "#f5f5f5", Muted = "#a3a3a3", Line = "#2e2e2e";
    private const string Lime = "#c6f432", Orange = "#ff5a1f", Pink = "#ff2e93", Blue = "#2f7bff";
    private const string Mono = "'Courier New',Courier,monospace", Sans = "-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";

    public static ComposedEmail Compose(ShareEmailContext c)
    {
        var sender = OneLine(c.SenderName, 60);
        var brand = OneLine(c.BrandName, 60);
        var files = c.FileCount == 1 ? "1 file" : $"{c.FileCount} files";
        var size = FormatBytes(c.TotalBytes);
        var expires = c.ExpiresAt.UtcDateTime.ToString("d MMMM yyyy", CultureInfo.InvariantCulture) + " (UTC)";
        var expiresShort = c.ExpiresAt.UtcDateTime.ToString("d MMM yyyy", CultureInfo.InvariantCulture);
        var subject = c.Photos ? $"Your pictures from {brand}" : $"{sender} sent you {files}";
        var message = string.IsNullOrWhiteSpace(c.Message) ? null : c.Message.Trim();
        // Pictures mode is for clients: a tidy page with no file names (they're just camera numbers).
        var names = c.PasswordProtected || c.Photos ? [] : c.FileNames.Take(MaxNamesListed).Select(n => OneLine(n, 120)).ToList();
        var more = c.PasswordProtected || c.Photos ? 0 : Math.Max(0, c.FileNames.Count - MaxNamesListed);
        var passwordNote = $"This link is protected by a password. {sender} will give it to you separately; it isn't in this email.";
        var footer = $"Sent through {brand} at {sender}'s request. If you weren't expecting this you can ignore it: nothing is downloaded unless you open the link.";
        var headline = c.Photos ? "Here are your pictures." : $"{sender} sent you {files}";
        var thanks = $"Thank you for booking {brand}.";
        var button = c.Photos ? "View your pictures" : "Download your files";
        var fromLine = c.Photos && !string.Equals(sender, brand, StringComparison.OrdinalIgnoreCase) ? $"From {sender}" : null;

        // plain text
        var t = new StringBuilder();
        if (c.Photos)
        {
            t.AppendLine("Here are your pictures.").AppendLine(thanks);
            if (fromLine is not null) t.AppendLine(fromLine);
            t.AppendLine().AppendLine($"{files}, {size}.").AppendLine();
        }
        else t.AppendLine($"{sender} sent you {files} ({size}).").AppendLine();
        if (message is not null) t.AppendLine(message).AppendLine();
        t.AppendLine($"{(c.Photos ? "View your pictures" : "Download")}: {c.Link}").AppendLine();
        t.AppendLine($"The link expires on {expires}.");
        if (c.PasswordProtected) t.AppendLine().AppendLine(passwordNote);
        if (names.Count > 0)
        {
            t.AppendLine().AppendLine("Files:");
            foreach (var n in names) t.AppendLine($"  - {n}");
            if (more > 0) t.AppendLine($"  - and {more} more");
        }
        t.AppendLine().AppendLine("--").AppendLine(footer);

        // html: every dynamic value is encoded
        string E(string s) => WebUtility.HtmlEncode(s);
        var origin = Uri.TryCreate(c.Link, UriKind.Absolute, out var u) && u.Scheme is "https" or "http" ? u!.GetLeftPart(UriPartial.Authority) : null;
        var preheader = c.Photos ? $"{thanks} Your pictures are ready." : $"{files}, {size}. Expires {expiresShort}.";
        var command = c.Photos ? "nitrodrp deliver --gallery" : "nitrodrp send --private";
        var mark = $"background:{Lime};color:{Bg};padding:0 8px";
        // The headline, with the key words highlighted like the app's own titles.
        var headlineHtml = c.Photos ? $"Here are your <span style=\"{mark}\">pictures</span>." : $"{E(sender)} sent you <span style=\"{mark}\">{E(files)}</span>";

        string Row(string key, string valueHtml) =>
            $$"""<tr><td width="92" valign="top" style="padding:3px 0;font:13px/1.5 {{Mono}};color:{{Muted}}">{{key}}</td><td valign="top" style="padding:3px 0;font:13px/1.5 {{Mono}};color:{{Ink}};word-break:break-word">{{valueHtml}}</td></tr>""";
        string Label(string text) => $$"""<div style="font:bold 11px {{Mono}};letter-spacing:1.5px;color:{{Muted}};text-transform:uppercase">{{text}}</div>""";

        var h = new StringBuilder();
        h.Append($$"""
<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"><title>{{E(subject)}}</title>
<style>
:root{color-scheme:dark;supported-color-schemes:dark}
a{color:{{Lime}}}
@media (max-width:640px){
.outer{padding:16px 8px 28px!important}
.px{padding-left:20px!important;padding-right:20px!important}
.hl{font-size:32px!important;line-height:1.12!important}
.sub{font-size:18px!important}
.btn a{display:block!important;text-align:center!important;padding:19px 12px!important}
.term{font-size:12px!important}
.card{box-shadow:4px 4px 0 #3a3a3a!important}
}
</style></head>
<body bgcolor="{{Bg}}" style="margin:0;padding:0;background:{{Bg}};color:{{Ink}};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:{{Bg}}">{{E(preheader)}}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{{Bg}}" background="{{(origin is null ? "" : E(origin + "/email/dots.png"))}}" style="background:{{Bg}}{{(origin is null ? "" : $" url({E(origin + "/email/dots.png")})")}};background-size:22px 22px"><tr><td class="outer" align="center" style="padding:36px 12px 44px">
<table role="presentation" class="card" width="600" cellpadding="0" cellspacing="0" bgcolor="{{Card}}" style="width:100%;max-width:600px;background:{{Card}};border:2px solid {{Ink}};box-shadow:6px 6px 0 #3a3a3a">
""");

        // terminal title bar
        h.Append($$"""
<tr><td style="padding:12px 18px;border-bottom:1px solid {{Line}};background:#0e0e0e;font:12px {{Mono}};color:{{Muted}}"><span style="color:{{Pink}}">&#9679;</span>&nbsp;<span style="color:{{Orange}}">&#9679;</span>&nbsp;<span style="color:{{Lime}}">&#9679;</span>&nbsp;&nbsp;&nbsp;{{E(brand.ToLowerInvariant())}} &mdash; {{E(command)}}</td></tr>
""");

        // hero picture and the racing stripe
        if (origin is not null)
            h.Append($$"""
<tr><td style="font-size:0;line-height:0;background:#0a0a0a"><img src="{{E(origin + "/email/hero.png")}}" width="600" alt="Pixel art: a race car on a NOS boost at sunset" style="display:block;width:100%;max-width:600px;height:auto;border:0"></td></tr>
""");
        h.Append("<tr><td style=\"font-size:0;line-height:0\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\"><tr>");
        foreach (var (colour, width) in new[] { (Lime, 52), (Orange, 22), (Pink, 16), (Blue, 10) })
            h.Append($"<td width=\"{width}%\" height=\"6\" bgcolor=\"{colour}\" style=\"height:6px;font-size:0;line-height:0\">&nbsp;</td>");
        h.Append("</tr></table></td></tr>");

        // wordmark and status
        h.Append($$"""
<tr><td class="px" style="padding:26px 36px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td valign="middle" style="font:bold 20px {{Mono}};letter-spacing:-0.5px;color:{{Ink}}">NITRO<span style="background:{{Lime}};color:{{Bg}};padding:1px 6px;margin-left:3px">DRP</span></td>
<td align="right" valign="middle" style="font:bold 11px {{Mono}};letter-spacing:1.5px;color:{{Lime}};text-transform:uppercase"><span style="border:1px solid {{Lime}};padding:4px 9px">&#9679; ready</span></td>
</tr></table></td></tr>
""");

        // prompt and headline
        h.Append($$"""
<tr><td class="px" style="padding:34px 36px 0">
<div style="font:14px {{Mono}};color:{{Muted}}"><span style="color:{{Lime}}">$</span> {{E(command)}}<span style="color:{{Lime}}">&nbsp;&#9608;</span></div>
<h1 class="hl" style="margin:16px 0 0;font:bold {{(c.Photos ? 46 : 38)}}px/1.1 {{Sans}};letter-spacing:-1.5px;color:{{Ink}}">{{headlineHtml}}</h1>
""");
        if (c.Photos) h.Append($$"""<p class="sub" style="margin:18px 0 0;font:21px/1.4 {{Sans}};color:{{Lime}}">{{E(thanks)}}</p>""");
        if (fromLine is not null) h.Append($$"""<p style="margin:10px 0 0;font:13px {{Mono}};color:{{Muted}}">// {{E(fromLine.ToLowerInvariant())}}</p>""");
        h.Append("</td></tr>");

        if (message is not null)
            h.Append($$"""
<tr><td class="px" style="padding:28px 36px 0"><div style="font:12px {{Mono}};color:{{Muted}};margin-bottom:8px">// a note for you</div><div style="padding:14px 18px;background:#1d1d1d;border-left:4px solid {{Orange}};font:16px/1.6 {{Sans}};color:{{Ink}}">{{E(message).Replace("\r\n", "\n").Replace("\n", "<br>")}}</div></td></tr>
""");

        // the button: orange with a hard pink edge, like the app's
        h.Append($$"""
<tr><td class="px" style="padding:34px 36px 0"><table role="presentation" class="btn" width="100%" cellpadding="0" cellspacing="0"><tr><td bgcolor="{{Orange}}" style="background:{{Orange}};border:2px solid {{Ink}};box-shadow:4px 4px 0 {{Pink}}"><a href="{{E(c.Link)}}" style="display:block;padding:20px 24px;text-align:center;font:bold 18px {{Mono}};color:{{Bg}};text-decoration:none">{{E(button)}} &rarr;</a></td></tr></table></td></tr>
""");

        // the facts, as terminal output
        var access = c.PasswordProtected ? $"<span style=\"color:{Pink}\">password required</span>" : "open link";
        h.Append($$"""
<tr><td class="px" style="padding:36px 36px 0"><table role="presentation" class="term" width="100%" cellpadding="0" cellspacing="0" bgcolor="#0d0d0d" style="background:#0d0d0d;border:1px solid {{Line}}"><tr><td style="padding:16px 18px">
<div style="font:13px {{Mono}};color:{{Muted}};margin-bottom:8px"><span style="color:{{Lime}}">$</span> nitrodrp inspect</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
{{Row(c.Photos ? "pictures" : "files", E(c.FileCount.ToString(CultureInfo.InvariantCulture)))}}
{{Row("size", E(size))}}
{{Row("expires", E(expires))}}
{{Row("access", access)}}
{{Row("status", $"<span style=\"color:{Lime}\">ready</span><span style=\"color:{Lime}\">&nbsp;&#9608;</span>")}}
</table></td></tr></table></td></tr>
""");

        if (c.PasswordProtected)
            h.Append($$"""
<tr><td class="px" style="padding:20px 36px 0"><div style="padding:14px 18px;border:1px solid {{Pink}};font:14px/1.6 {{Sans}};color:{{Ink}}"><strong style="font:bold 12px {{Mono}};letter-spacing:1.5px;color:{{Pink}};text-transform:uppercase">&#9888; Password protected</strong><br>{{E(sender)}} will give you the password separately; it isn't in this email.</div></td></tr>
""");

        if (names.Count > 0)
        {
            h.Append($$"""<tr><td class="px" style="padding:24px 36px 0"><div style="font:13px {{Mono}};color:{{Muted}}"><span style="color:{{Lime}}">$</span> ls files/</div><div style="margin-top:8px;font:13px/1.8 {{Mono}};color:{{Ink}}">""");
            foreach (var n in names) h.Append($"{E(n)}<br>");
            if (more > 0) h.Append($"<span style=\"color:{Muted}\">&hellip; and {more} more</span>");
            h.Append("</div></td></tr>");
        }

        // the link as text, for clients that block buttons, and the small print
        h.Append($$"""
<tr><td class="px" style="padding:28px 36px 0"><div style="font:12px/1.7 {{Mono}};color:{{Muted}}">// button not working? copy this link:</div><div style="margin-top:6px;padding:10px 12px;background:#0d0d0d;border:1px solid {{Line}};font:12px/1.6 {{Mono}};word-break:break-all"><a href="{{E(c.Link)}}" style="color:{{Lime}};text-decoration:none">{{E(c.Link)}}</a></div><div style="margin-top:10px;font:12px {{Mono}};color:{{Muted}}">The link expires on {{E(expires)}}.</div></td></tr>
<tr><td class="px" style="padding:30px 36px 34px"><div style="padding-top:18px;border-top:1px dashed {{Line}};font:12px/1.7 {{Mono}};color:#7d7d7d">// {{E(footer)}}</div></td></tr>
""");
        // closing stripe
        h.Append("<tr><td style=\"font-size:0;line-height:0\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\"><tr>");
        foreach (var (colour, width) in new[] { (Blue, 10), (Pink, 16), (Orange, 22), (Lime, 52) })
            h.Append($"<td width=\"{width}%\" height=\"6\" bgcolor=\"{colour}\" style=\"height:6px;font-size:0;line-height:0\">&nbsp;</td>");
        h.Append("</tr></table></td></tr></table></td></tr></table></body></html>");

        return new ComposedEmail(subject, t.ToString(), h.ToString());
    }

/// <summary>One line, no control characters (so nothing can break a header), trimmed and capped.</summary>
    public static string OneLine(string s, int max)
    {
        var clean = Services.TextSafety.SingleLine(s);
        return clean.Length <= max ? clean : clean[..max].TrimEnd() + "…";
    }

    /// <summary>Matches the web app: 1.8 GB, 86 MB.</summary>
    public static string FormatBytes(long n)
    {
        if (n < 1000) return $"{n} B";
        string[] units = ["KB", "MB", "GB", "TB"];
        var v = n / 1000.0;
        var i = 0;
        while (v >= 1000 && i < units.Length - 1) { v /= 1000; i++; }
        var rounded = v >= 100 ? Math.Round(v) : Math.Round(v, 1);
        return $"{rounded.ToString(CultureInfo.InvariantCulture)} {units[i]}";
    }
}
