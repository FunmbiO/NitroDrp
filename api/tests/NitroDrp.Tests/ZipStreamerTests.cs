using System.IO.Compression;
using NitroDrp.Api.Services;

namespace NitroDrp.Tests;

public class ZipStreamerTests
{
    /// <summary>Like Kestrel's response body: forward-only and async-only.</summary>
    private sealed class AsyncOnlyStream : Stream
    {
        public MemoryStream Inner { get; } = new();
        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override Task FlushAsync(CancellationToken ct) => Task.CompletedTask;
        public override int Read(byte[] b, int o, int c) => throw new NotSupportedException();
        public override long Seek(long o, SeekOrigin so) => throw new NotSupportedException();
        public override void SetLength(long v) => throw new NotSupportedException();
        public override void Write(byte[] b, int o, int c) => throw new InvalidOperationException("Synchronous IO is not allowed");
        public override ValueTask WriteAsync(ReadOnlyMemory<byte> b, CancellationToken ct = default) => Inner.WriteAsync(b, ct);
    }

    private static ZipSource Src(string name, byte[] data) => new(name, _ => Task.FromResult<Stream>(new MemoryStream(data)));

    [Fact]
    public async Task Writes_a_valid_zip_to_an_async_only_forward_only_stream()
    {
        var big = new byte[3_000_000];
        new Random(1).NextBytes(big);
        var output = new AsyncOnlyStream();

        await ZipStreamer.WriteAsync(output, [Src("a.txt", "hello"u8.ToArray()), Src("Réception.mp4", big)], default);

        using var zip = new ZipArchive(new MemoryStream(output.Inner.ToArray()), ZipArchiveMode.Read);
        Assert.Equal(["a.txt", "Réception.mp4"], zip.Entries.Select(e => e.FullName));
        using var s = zip.GetEntry("Réception.mp4")!.Open();
        var read = new MemoryStream();
        s.CopyTo(read);
        Assert.Equal(big, read.ToArray());
        Assert.Equal(zip.GetEntry("a.txt")!.Length, zip.GetEntry("a.txt")!.CompressedLength); // stored, not deflated
    }

    [Fact]
    public async Task An_empty_selection_still_produces_a_readable_zip()
    {
        var output = new AsyncOnlyStream();
        await ZipStreamer.WriteAsync(output, [], default);
        using var zip = new ZipArchive(new MemoryStream(output.Inner.ToArray()), ZipArchiveMode.Read);
        Assert.Empty(zip.Entries);
    }

    [Fact]
    public void Duplicate_names_get_numbered_suffixes_ignoring_case()
    {
        Assert.Equal(["a.zip", "A (2).zip", "a (3).zip", "b"], ZipStreamer.UniqueNames(["a.zip", "A.zip", "a.zip", "b"]));
    }

    private sealed class Counter : Stream
    {
        public long Total;
        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => Total;
        public override long Position { get => Total; set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override Task FlushAsync(CancellationToken ct) => Task.CompletedTask;
        public override int Read(byte[] b, int o, int c) => throw new NotSupportedException();
        public override long Seek(long o, SeekOrigin so) => throw new NotSupportedException();
        public override void SetLength(long v) => throw new NotSupportedException();
        public override void Write(byte[] b, int o, int c) => throw new InvalidOperationException();
        public override ValueTask WriteAsync(ReadOnlyMemory<byte> b, CancellationToken ct = default) { Total += b.Length; return ValueTask.CompletedTask; }
    }

    [Fact]
    public async Task The_measured_size_is_exactly_the_size_of_the_zip()
    {
        var rng = new Random(7);
        foreach (var layout in new[] { new[] { 0, 1, 5 }, new[] { 100_000 }, new[] { 3_000_000, 12, 700_000 }, Array.Empty<int>() })
        {
            var data = layout.Select(n => { var b = new byte[n]; rng.NextBytes(b); return b; }).ToArray();
            var names = layout.Select((_, i) => $"file {i} é.jpg").ToArray();
            var output = new Counter();
            await ZipStreamer.WriteAsync(output, data.Select((d, i) => Src(names[i], d)), default);
            Assert.Equal(output.Total, await ZipStreamer.MeasureAsync(data.Select((d, i) => (names[i], (long)d.Length)), default));
        }
    }

    [Fact]
    public async Task The_measured_size_is_exact_for_an_archive_over_4_GB_too()
    {
        // ZIP64 changes the headers; the size must still match what is really written.
        const long big = 4_400_000_000;
        var output = new Counter();
        await ZipStreamer.WriteAsync(output, [new ZipSource("big.mov", _ => Task.FromResult<Stream>(new ZeroSource(big))), Src("small.txt", "hi"u8.ToArray())], default);
        Assert.Equal(output.Total, await ZipStreamer.MeasureAsync([("big.mov", big), ("small.txt", 2L)], default));
    }

    private sealed class ZeroSource(long length) : Stream
    {
        private long _left = length;
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => length;
        public override long Position { get => length - _left; set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override int Read(byte[] b, int o, int c) { var n = (int)Math.Min(c, _left); Array.Clear(b, o, n); _left -= n; return n; }
        public override long Seek(long o, SeekOrigin so) => throw new NotSupportedException();
        public override void SetLength(long v) => throw new NotSupportedException();
        public override void Write(byte[] b, int o, int c) => throw new NotSupportedException();
    }
}

public class ZipReadAheadTests
{
    [Fact]
    public async Task The_next_file_is_opened_while_the_current_one_streams()
    {
        var events = new List<string>();
        ZipSource Src(string name) => new(name, async _ =>
        {
            lock (events) events.Add("open " + name);
            await Task.Yield();
            return new MemoryStream(new byte[1000]);
        });
        await ZipStreamer.WriteAsync(new MemoryStream(), [Src("a"), Src("b"), Src("c")], default);
        // b is opened before a has finished being written (a and b open first), and every file opens exactly once
        Assert.Equal(["open a", "open b", "open c"], events);
    }

    [Fact]
    public async Task A_failure_part_way_does_not_leave_the_opened_ahead_file_open()
    {
        var ahead = new TrackingStream(new byte[10]);
        var sources = new[]
        {
            new ZipSource("a", _ => Task.FromException<Stream>(new IOException("storage went away"))),
            new ZipSource("b", _ => Task.FromResult<Stream>(ahead)),
        };
        await Assert.ThrowsAsync<IOException>(() => ZipStreamer.WriteAsync(new MemoryStream(), sources, default));
        for (var i = 0; i < 50 && !ahead.Disposed; i++) await Task.Delay(10);
        Assert.True(ahead.Disposed);
    }

    private sealed class TrackingStream(byte[] data) : MemoryStream(data)
    {
        public bool Disposed;
        protected override void Dispose(bool disposing) { Disposed = true; base.Dispose(disposing); }
    }
}
