namespace NitroDrp.Api.Services;

/// <summary>
/// What kind of thing a file is, from its name. Decides what the recipient page offers (a thumbnail, a player,
/// "Save to Photos"), never how the file is stored or delivered: the original always downloads byte for byte.
/// </summary>
public static class MediaKinds
{
    public const string Photo = "photo";   // shows in a browser
    public const string Raw = "raw";       // a camera's raw file: an image, but browsers can't show it
    public const string Video = "video";
    public const string File = "file";

    private static readonly HashSet<string> Photos = new(StringComparer.OrdinalIgnoreCase) { "jpg", "jpeg", "png", "gif", "webp", "avif", "heic", "heif", "bmp", "tif", "tiff" };
    private static readonly HashSet<string> Raws = new(StringComparer.OrdinalIgnoreCase) { "cr2", "cr3", "nef", "arw", "dng", "raf", "orf", "rw2", "srw", "pef", "3fr", "iiq", "x3f" };
    private static readonly HashSet<string> Videos = new(StringComparer.OrdinalIgnoreCase) { "mp4", "mov", "m4v", "webm", "avi", "mkv", "mts", "m2ts", "3gp", "hevc" };

    /// <summary>Formats a browser can play straight from storage, with seeking (range requests).</summary>
    private static readonly HashSet<string> Streamable = new(StringComparer.OrdinalIgnoreCase) { "mp4", "mov", "m4v", "webm" };

    public static string Of(string fileName)
    {
        var ext = Path.GetExtension(fileName).TrimStart('.');
        if (Photos.Contains(ext)) return Photo;
        if (Raws.Contains(ext)) return Raw;
        if (Videos.Contains(ext)) return Video;
        return File;
    }

    /// <summary>Worth a thumbnail: anything that is a picture or a video.</summary>
    public static bool HasVisual(string fileName) => Of(fileName) is Photo or Raw or Video;

    /// <summary>
    /// The original may be played inline. Needs a playable extension AND a stored video/* type, so nothing an uploader
    /// labelled text/html (say) is ever served for display, even from the storage domain.
    /// </summary>
    public static bool CanStream(string fileName, string contentType) =>
        Streamable.Contains(Path.GetExtension(fileName).TrimStart('.')) && contentType.StartsWith("video/", StringComparison.OrdinalIgnoreCase);
}
