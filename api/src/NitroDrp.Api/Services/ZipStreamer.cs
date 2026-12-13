using System.IO.Compression;

namespace NitroDrp.Api.Services;

public sealed record ZipSource(string Name, Func<CancellationToken, Task<Stream>> Open);

/// <summary>
/// Streams a store-only (no compression) zip to a forward-only stream such as an HTTP response.
/// Memory stays flat however big the files are: bytes flow source -> entry -> output in small chunks.
/// Photos and video are already compressed, so storing them costs nothing and saves CPU.
/// </summary>
public static class ZipStreamer
{
    public static async Task WriteAsync(Stream output, IEnumerable<ZipSource> sources, CancellationToken ct)
    {
        var tolerant = new SyncTolerantStream(output);
        await using (var zip = await ZipArchive.CreateAsync(tolerant, ZipArchiveMode.Create, leaveOpen: true, entryNameEncoding: null, ct))
        {
            // Opening a file in storage costs a round trip before its first byte. The next file is opened while the
            // current one streams, so a zip of hundreds of photos doesn't pause between every one of them.
            var list = sources.ToList();
            Task<Stream>? next = list.Count > 0 ? list[0].Open(ct) : null;
            try
            {
                for (var i = 0; i < list.Count; i++)
                {
                    var current = next!;
                    next = i + 1 < list.Count ? list[i + 1].Open(ct) : null;
                    var entry = zip.CreateEntry(list[i].Name, CompressionLevel.NoCompression);
                    await using var dest = await entry.OpenAsync(ct);
                    await using var src = await current;
                    await src.CopyToAsync(dest, 256 * 1024, ct);
                }
            }
            finally
            {
                // A failure part way through must not leave the opened-ahead file's connection hanging.
                if (next is not null) _ = next.ContinueWith(t => t.Result.Dispose(), TaskContinuationOptions.OnlyOnRanToCompletion);
            }
        }
        await tolerant.FlushAsync(ct); // central directory
    }

    /// <summary>
    /// The exact size of the zip WriteAsync would produce for entries of these sizes. Browsers (iPhones especially) cope
    /// far better with a download whose size is known up front: it gets a real progress bar and is not cut off as
    /// "unknown length". Sizes are all that matter, so zeros stand in for the contents; nothing is read from storage.
    /// </summary>
    public static async Task<long> MeasureAsync(IEnumerable<(string Name, long Size)> entries, CancellationToken ct)
    {
        var counter = new CountingStream();
        await WriteAsync(counter, entries.Select(e => new ZipSource(e.Name, _ => Task.FromResult<Stream>(new ZeroStream(e.Size)))), ct);
        return counter.Length;
    }

    private sealed class CountingStream : Stream
    {
        private long _count;
        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => _count;
        public override long Position { get => _count; set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override Task FlushAsync(CancellationToken ct) => Task.CompletedTask;
        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => _count += count;
        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken ct = default) { _count += buffer.Length; return ValueTask.CompletedTask; }
    }

    private sealed class ZeroStream(long length) : Stream
    {
        private long _left = length;
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => length;
        public override long Position { get => length - _left; set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override int Read(byte[] buffer, int offset, int count) => Take(buffer.AsSpan(offset, count));
        public override int Read(Span<byte> buffer) => Take(buffer);
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken ct = default) => ValueTask.FromResult(Take(buffer.Span));
        private int Take(Span<byte> buffer)
        {
            var n = (int)Math.Min(buffer.Length, _left);
            buffer[..n].Clear();
            _left -= n;
            return n;
        }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    /// <summary>
    /// ZipArchive still writes its small headers and data descriptors synchronously, which Kestrel forbids
    /// on the response body (and blocking threads would be wrong anyway). Those few bytes are buffered and
    /// flushed asynchronously ahead of the next async write, so byte order is preserved and file data,
    /// which arrives via WriteAsync, never sits in memory.
    /// </summary>
    private sealed class SyncTolerantStream(Stream inner) : Stream
    {
        private readonly MemoryStream _pending = new();

        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();

        public override void Write(byte[] buffer, int offset, int count) => _pending.Write(buffer, offset, count);
        public override void Write(ReadOnlySpan<byte> buffer) => _pending.Write(buffer);
        public override void Flush() { }

        public override async ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken ct = default)
        {
            await DrainAsync(ct);
            await inner.WriteAsync(buffer, ct);
        }

        public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken ct) =>
            WriteAsync(buffer.AsMemory(offset, count), ct).AsTask();

        public override async Task FlushAsync(CancellationToken ct)
        {
            await DrainAsync(ct);
            await inner.FlushAsync(ct);
        }

        private async Task DrainAsync(CancellationToken ct)
        {
            if (_pending.Length == 0) return;
            var bytes = _pending.ToArray();
            _pending.SetLength(0);
            await inner.WriteAsync(bytes, ct);
        }
    }

    /// <summary>"a.zip", "a.zip" -> "a.zip", "a (2).zip". Zip entries must have unique names.</summary>
    public static IReadOnlyList<string> UniqueNames(IEnumerable<string> names)
    {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var result = new List<string>();
        foreach (var name in names)
        {
            var candidate = name;
            var ext = Path.GetExtension(name);
            var stem = name[..^ext.Length];
            for (var i = 2; !seen.Add(candidate); i++) candidate = $"{stem} ({i}){ext}";
            result.Add(candidate);
        }
        return result;
    }
}
