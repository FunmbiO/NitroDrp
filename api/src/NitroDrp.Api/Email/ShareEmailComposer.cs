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
        var logo = Uri.TryCreate(c.Link, UriKind.Absolute, out var u) && u.Scheme is "https" or "http"
            ? $"{u!.GetLeftPart(UriPartial.Authority)}/icons/icon-192.png" : null;
        var preheader = c.Photos ? $"{thanks} Your pictures are ready." : $"{files}, {size}. Expires {expiresShort}.";

        var h = new StringBuilder();
        h.Append("<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">");
        h.Append("<meta name=\"color-scheme\" content=\"dark\"><meta name=\"supported-color-schemes\" content=\"dark\">");
        h.Append($"<title>{E(subject)}</title>");
        h.Append("<style>@media (max-width:640px){.px{padding-left:24px!important;padding-right:24px!important}.hl{font-size:32px!important;line-height:1.1!important}.stat{display:block!important;width:100%!important;padding-left:0!important;border-left:0!important;border-top:1px solid #2e2e2e!important}}</style>");
        h.Append($"</head><body bgcolor=\"{Bg}\" style=\"margin:0;padding:0;background:{Bg};color:{Ink};-webkit-text-size-adjust:100%\">");
        h.Append($"<div style=\"display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:{Bg}\">{E(preheader)}</div>");
        h.Append($"<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" bgcolor=\"{Bg}\"><tr><td align=\"center\" style=\"padding:32px 12px\">");
        h.Append($"<table role=\"presentation\" width=\"600\" cellpadding=\"0\" cellspacing=\"0\" bgcolor=\"{Card}\" style=\"width:100%;max-width:600px;background:{Card};border:1px solid {Line}\">");

        // racing stripe
        h.Append("<tr><td style=\"font-size:0;line-height:0\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\"><tr>");
        foreach (var (colour, width) in new[] { (Lime, 52), (Orange, 22), (Pink, 16), (Blue, 10) })
            h.Append($"<td width=\"{width}%\" height=\"6\" bgcolor=\"{colour}\" style=\"height:6px;font-size:0;line-height:0\">&nbsp;</td>");
        h.Append("</tr></table></td></tr>");

        // wordmark
        h.Append($"<tr><td class=\"px\" bgcolor=\"{Card}\" style=\"padding:28px 40px 0;background:{Card};background-image:linear-gradient(180deg,#1d2409 0%,{Card} 100%)\"><table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\"><tr>");
        if (logo is not null)
            h.Append($"<td style=\"padding-right:12px\" valign=\"middle\"><img src=\"{E(logo)}\" width=\"40\" height=\"40\" alt=\"\" style=\"display:block;border:0;border-radius:6px\"></td>");
        h.Append($"<td valign=\"middle\" style=\"font:bold 20px {Mono};letter-spacing:-0.5px;color:{Ink}\">NITRO<span style=\"background:{Lime};color:{Bg};padding:1px 6px;margin-left:3px\">DRP</span></td>");
        h.Append("</tr></table>");

        // headline
        h.Append("<div style=\"padding:44px 0 4px\">");
        h.Append($"<div style=\"font:bold 12px {Mono};letter-spacing:2px;color:{Lime};text-transform:uppercase\">{(c.Photos ? "Your gallery is ready" : "Files for you")}</div>");
        h.Append($"<h1 class=\"hl\" style=\"margin:14px 0 0;font:bold {(c.Photos ? 44 : 34)}px/1.08 {Sans};letter-spacing:-1px;color:{Ink}\">{E(headline)}</h1>");
        if (c.Photos)
            h.Append($"<p style=\"margin:16px 0 0;font:20px/1.4 {Sans};color:{Lime}\">{E(thanks)}</p>");
        if (fromLine is not null)
            h.Append($"<p style=\"margin:8px 0 0;font:14px {Mono};color:{Muted}\">{E(fromLine)}</p>");
        h.Append("</div></td></tr>");

        if (message is not null)
            h.Append($"<tr><td class=\"px\" style=\"padding:28px 40px 0\"><div style=\"padding:14px 18px;background:#1d1d1d;border-left:4px solid {Orange};font:16px/1.6 {Sans};color:{Ink}\">{E(message).Replace("\r\n", "\n").Replace("\n", "<br>")}</div></td></tr>");

        // the button: orange with a hard pink edge, like the app's
        h.Append($"<tr><td class=\"px\" style=\"padding:36px 40px 0\"><table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\"><tr><td bgcolor=\"{Orange}\" style=\"background:{Orange};border-bottom:4px solid {Pink};border-right:4px solid {Pink};border-radius:4px\">");
        h.Append($"<a href=\"{E(c.Link)}\" style=\"display:inline-block;padding:17px 34px;font:bold 17px {Mono};color:{Bg};text-decoration:none\">{E(button)} &rarr;</a>");
        h.Append("</td></tr></table></td></tr>");

        // the facts
        h.Append($"<tr><td class=\"px\" style=\"padding:36px 40px 0\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"border-top:1px solid {Line};border-bottom:1px solid {Line}\"><tr>");
        var stats = new[] { (c.Photos ? "Pictures" : "Files", c.FileCount.ToString(CultureInfo.InvariantCulture)), ("Size", size), ("Link ends", expiresShort) };
        for (var i = 0; i < stats.Length; i++)
            h.Append($"<td class=\"stat\" width=\"33%\" valign=\"top\" style=\"padding:16px 0 16px {(i == 0 ? 0 : 16)}px;{(i == 0 ? "" : $"border-left:1px solid {Line};")}\"><div style=\"font:bold 11px {Mono};letter-spacing:1.5px;color:{Muted};text-transform:uppercase\">{E(stats[i].Item1)}</div><div style=\"margin-top:4px;font:bold 18px {Sans};color:{Ink}\">{E(stats[i].Item2)}</div></td>");
        h.Append("</tr></table></td></tr>");

        if (c.PasswordProtected)
            h.Append($"<tr><td class=\"px\" style=\"padding:24px 40px 0\"><div style=\"padding:14px 18px;border:1px solid {Pink};font:14px/1.6 {Sans};color:{Ink}\"><strong style=\"color:{Pink}\">Password protected.</strong> {E(sender)} will give you the password separately; it isn't in this email.</div></td></tr>");

        if (names.Count > 0)
        {
            h.Append($"<tr><td class=\"px\" style=\"padding:24px 40px 0\"><div style=\"font:bold 11px {Mono};letter-spacing:1.5px;color:{Muted};text-transform:uppercase\">Files</div><ul style=\"margin:8px 0 0;padding-left:18px;font:14px/1.7 {Sans};color:{Ink}\">");
            foreach (var n in names) h.Append($"<li>{E(n)}</li>");
            if (more > 0) h.Append($"<li style=\"color:{Muted}\">and {more} more</li>");
            h.Append("</ul></td></tr>");
        }

        // the link as text, for clients that block buttons, and the small print
        h.Append($"<tr><td class=\"px\" style=\"padding:28px 40px 0\"><div style=\"font:12px/1.6 {Mono};color:{Muted}\">The link expires on {E(expires)}.<br>Button not working? Copy this link:<br><a href=\"{E(c.Link)}\" style=\"color:{Lime};word-break:break-all\">{E(c.Link)}</a></div></td></tr>");
        h.Append($"<tr><td class=\"px\" style=\"padding:32px 40px 36px\"><div style=\"padding-top:20px;border-top:1px solid {Line};font:12px/1.6 {Sans};color:#7d7d7d\">{E(footer)}</div></td></tr>");
        h.Append("</table></td></tr></table></body></html>");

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
