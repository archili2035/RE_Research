using System.Numerics;
using System.Security.Cryptography;
using System.Text.Json;
using ReeLib;
using ReeLib.Clip;
using ReeLib.Mot;

if (args.Length != 3)
    throw new ArgumentException("Usage: LeonM2Readback <motlist> <parsed catalog JSON> <output JSON>");

var ids = new[] { 6040, 5500, 5505 };
using var catalog = JsonDocument.Parse(File.ReadAllBytes(args[1]));
var catalogRows = catalog.RootElement.GetProperty("Rows").EnumerateArray()
    .Where(row => ids.Contains(row.GetProperty("ID").GetInt32())).ToArray();
using var list = new MotlistFile(new FileHandler(args[0]));
if (!list.Read()) throw new InvalidDataException("Handgun00M MOTLIST did not read");

var clips = catalogRows.Select(row =>
{
    var id = row.GetProperty("ID").GetInt32();
    var slot = row.GetProperty("Slot").GetInt32();
    var entry = list.Motions[slot];
    if (entry.motNumber != id || entry.Switch != row.GetProperty("Switch").GetInt32() || entry.MotFile is not MotFile motion)
        throw new InvalidDataException($"Catalog disagrees with MOTLIST slot {slot}");
    var summary = row.GetProperty("Payload");
    if (motion.Header.motName != summary.GetProperty("Name").GetString() ||
        motion.Header.frameCount != summary.GetProperty("Frames").GetSingle() ||
        motion.BoneClips.Count != summary.GetProperty("Tracks").GetArrayLength())
        throw new InvalidDataException($"Catalog disagrees with MOT metadata for {id}");
    var bones = motion.Bones;
    var tracks = motion.BoneClips.Select(track => new
    {
        hash = track.ClipHeader.boneHash,
        sourceIndex = track.ClipHeader.boneIndex,
        bone = bones.FindIndex(bone => bone.boneHash == track.ClipHeader.boneHash),
        position = Channel(track.Translation, false),
        rotation = Channel(track.Rotation, true),
        scale = Channel(track.Scale, false),
    }).ToArray();
    return new
    {
        id, slot, @switch = entry.Switch, name = motion.Header.motName,
        catalogOffset = row.GetProperty("Offset").GetInt64(),
        fps = motion.Header.FrameRate, frames = motion.Header.frameCount,
        declaredBones = motion.Header.boneCount,
        attributes = motion.Header.attributes.ToString(),
        motionListFlags = entry.flags.ToString(), entry.jointMaskId, entry.tagHash,
        bones = bones.Select(bone => new
        {
            name = bone.boneName, hash = bone.boneHash,
            parent = bone.Parent is null ? -1 : bones.IndexOf(bone.Parent),
            position = Vector(bone.translation), rotation = Rotation(bone.quaternion),
        }).ToArray(),
        tracks,
        embedded = ReadEmbedded(motion, summary.GetProperty("ClipOffset").GetInt64()),
    };
}).ToArray();
if (!clips.Select(clip => clip.id).Order().SequenceEqual(ids.Order()))
    throw new InvalidDataException("Incomplete target selection");
Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(args[2]))!);
File.WriteAllText(args[2], JsonSerializer.Serialize(new
{
    source = args[0],
    sha256 = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(args[0]))).ToLowerInvariant(),
    catalog = args[1], clips,
}));
Console.WriteLine($"Decoded {string.Join(", ", clips.Select(clip => $"{clip.id}: {clip.bones.Length} bones/{clip.tracks.Length} tracks"))}");

static float[] Vector(Vector3 value) => [value.X, value.Y, value.Z];
static float[] Rotation(Quaternion value) => [value.X, value.Y, value.Z, value.W];

static object? Channel(Track? track, bool rotation)
{
    if (track is null) return null;
    var values = rotation ? track.rotations?.Select(Rotation).ToArray() : track.translations?.Select(Vector).ToArray();
    if (values is not { Length: > 0 } || values.Any(value => value.Any(number => !float.IsFinite(number))))
        throw new InvalidDataException("Empty or non-finite MOT channel");
    // A decoder-implied sequence is explicitly distinguished from a stored frame index array.
    var hasIndex = track.frameIndexes is { Length: > 0 };
    var frames = hasIndex ? track.frameIndexes! : Enumerable.Range(0, values.Length).ToArray();
    if (frames.Length != values.Length || frames.Zip(frames.Skip(1), (a, b) => a > b).Any(invalid => invalid))
        throw new InvalidDataException("Invalid MOT key frames");
    return new { fps = track.frameRate, hasIndex, frames, values };
}

static object ReadEmbedded(MotFile motion, long clipTable)
{
    if (clipTable == 0 || motion.Header.clipCount == 0) return new { declared = motion.Header.clipCount };
    // The generic MOTLIST reader skips auxiliary CLIP on modern formats. Use the already
    // parsed table offset and try the embedded reader separately so bone data still survives a CLIP error.
    var file = motion.FileHandler;
    file.Seek(clipTable);
    var offsets = file.ReadArray<long>(motion.Header.clipCount);
    var decoded = offsets.Select(offset =>
    {
        file.Seek(offset);
        var clip = new MotClip();
        try
        {
            if (!clip.Read(file)) throw new InvalidDataException("Embedded CLIP did not read");
            return (object)new
            {
                offset, version = (int)clip.ClipEntry.Version, frames = clip.ClipEntry.FrameCount,
                tracks = clip.ClipEntry.Tracks.Select(track => new
                {
                    name = track.Name, properties = track.Properties.Select(PropertyData).ToArray(),
                }).ToArray(),
            };
        }
        catch (Exception error)
        {
            return new { offset, error = error.Message };
        }
    }).ToArray();
    return new { declared = motion.Header.clipCount, decoded };
}

static object PropertyData(Property property) => new
{
    name = property.Info.FunctionName, type = property.Info.DataType.ToString(),
    property.Info.startFrame, property.Info.endFrame,
    keys = property.Keys?.Select(key => new { key.frame, value = key.ToString() }).ToArray(),
    extraKeys = property.ExtraKeys?.Select(key => new { key.frame, value = key.ToString() }).ToArray(),
    children = property.ChildProperties?.Select(PropertyData).ToArray(),
};
