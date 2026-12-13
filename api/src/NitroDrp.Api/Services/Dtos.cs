namespace NitroDrp.Api.Services;

public sealed record NewFile(string Name, long Size, string? ContentType);
public sealed record CreateShareRequest(List<NewFile> Files, int ExpiresInDays, string? Password, int? DownloadLimit);

public sealed record CreatedFile(string Id, string Name, long Size, int PartCount);
public sealed record CreateShareResponse(
    string Token, string OwnerKey, DateTimeOffset ExpiresAt, int PartSize, List<CreatedFile> Files);

public sealed record PresignRequest(List<int> PartNumbers);
public sealed record PresignedPart(int PartNumber, string Url);
public sealed record PresignResponse(List<PresignedPart> Urls);

public sealed record UploadedPart(int PartNumber, string ETag);
public sealed record CompleteFileRequest(List<UploadedPart> Parts);

public sealed record PasswordRequest(string? Password);
public sealed record DownloadRequest(string? Password, string? FileId);

/// <param name="Kind">photo, raw, video or file (see MediaKinds).</param>
/// <param name="Thumb">A small JPEG preview, when the sender's browser made one.</param>
/// <param name="View">A screen-sized JPEG preview, for the full-screen viewer.</param>
/// <param name="Stream">The original video, for playing in the page (never for links with a download limit).</param>
public sealed record ShareFileView(string Id, string Name, long Size, string Kind = "file", string? Thumb = null, string? View = null, string? Stream = null);
public sealed record PreviewUploadResponse(string ThumbUrl, string ViewUrl);
public sealed record ShareView(
    string Token,
    string SenderName,
    DateTimeOffset ExpiresAt,
    bool PasswordRequired,
    int? DownloadsRemaining,
    long TotalSize,
    int FileCount,
    IReadOnlyList<ShareFileView>? Files);

public sealed record DownloadLink(string Id, string Name, long Size, string Url);
public sealed record DownloadResponse(IReadOnlyList<DownloadLink> Files);

public sealed record UploadFileStatus(string Id, string Name, long Size, int PartCount, bool Complete, IReadOnlyList<UploadedPart> Parts);
public sealed record UploadStatusResponse(
    string Token, DateTimeOffset ExpiresAt, int PartSize, bool Finalized, IReadOnlyList<UploadFileStatus> Files);

/// <param name="Style">null or "standard" for the usual email, "pictures" for the client version ("Here are your pictures...").</param>
public sealed record EmailShareRequest(List<string>? Recipients, string? Message, string? SenderName, string? SenderEmail, string? Style = null);
public sealed record EmailResult(string Email, bool Sent, string? Error);
public sealed record EmailShareResponse(List<EmailResult> Results, int Remaining);
/// <summary>The upload rules, published so the page can say "too big" or "can't send .exe files" before any upload starts.</summary>
public sealed record UploadLimits(int MaxFiles, long MaxFileBytes, long MaxTotalBytes, string[] BlockedExtensions, int[] ExpiryDays);
public sealed record ConfigResponse(bool EmailEnabled, int MaxRecipientsPerRequest, int MaxRecipientsPerShare, UploadLimits Limits, string BrandName);

public sealed record ZipLinkResponse(string Url);
public sealed record ZipEntryPlan(string Name, string StorageKey, long Size);
public sealed record ZipPlan(string FileName, IReadOnlyList<ZipEntryPlan> Entries);
