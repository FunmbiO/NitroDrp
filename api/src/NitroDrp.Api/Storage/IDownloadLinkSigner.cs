namespace NitroDrp.Api.Storage;

/// <summary>Turns a stored object into a short-lived, browser-usable URL.</summary>
public interface IDownloadLinkSigner
{
    /// <summary>A download: the browser saves it under its original name.</summary>
    string Sign(string storageKey, string fileName, TimeSpan ttl);

    /// <summary>One object shown in the page (a video playing), with its stored content type.</summary>
    string SignInline(string storageKey, DateTimeOffset expires);

    /// <summary>
    /// Signs many objects under one folder (the previews of a link) at once. CloudFront signs the folder a single
    /// time with a wildcard policy; S3 signs each URL, which is cheap there.
    /// </summary>
    Func<string, string> InlineSigner(string folder, DateTimeOffset expires);
}

/// <summary>Direct S3 presigned GET. Used locally (S3 emulator) and as the fallback when CloudFront isn't configured.</summary>
public sealed class S3DownloadLinkSigner(IFileStorage storage) : IDownloadLinkSigner
{
    public string Sign(string storageKey, string fileName, TimeSpan ttl) => storage.PresignDownload(storageKey, fileName, ttl);
    public string SignInline(string storageKey, DateTimeOffset expires) => storage.PresignInline(storageKey, expires);
    public Func<string, string> InlineSigner(string folder, DateTimeOffset expires) => key => storage.PresignInline(key, expires);
}
