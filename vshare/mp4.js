// ISO BMFF container for AVC and AAC-LC outputs from WebCodecs.
const ascii = value => new TextEncoder().encode(value);
const zero = length => new Uint8Array(length);

function words(width, values) {
  const bytes = new Uint8Array(width * values.length);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < values.length; i++) {
    if (width === 2) view.setUint16(i * width, values[i]);
    else view.setUint32(i * width, values[i]);
  }
  return bytes;
}
const u16 = (...values) => words(2, values);
const u32 = (...values) => words(4, values);

function join(parts) {
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

function box(type, ...parts) {
  return join([u32(8 + parts.reduce((sum, part) => sum + part.length, 0)), ascii(type), ...parts]);
}
const full = (type, flags, ...parts) => box(type, u32(flags), ...parts);
const matrix = () => u32(65536, 0, 0, 0, 65536, 0, 0, 0, 1073741824);

function descriptor(tag, ...parts) {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  if (length >= 128) throw new Error('Unexpected AAC configuration length');
  return join([Uint8Array.of(tag, length), ...parts]);
}

function sampleEntry(track) {
  const header = [zero(6), u16(1)];
  if (track.video) {
    return box('avc1', ...header, zero(16), u16(track.width, track.height),
      u32(72 << 16, 72 << 16, 0), u16(1), zero(32), u16(24, 65535),
      box('avcC', track.description));
  }
  const config = descriptor(0x04, Uint8Array.of(0x40, 0x15), zero(3), u32(128000, 128000),
    descriptor(0x05, track.description));
  const esds = full('esds', 0, descriptor(0x03, u16(2), zero(1), config, descriptor(0x06, Uint8Array.of(2))));
  return box('mp4a', ...header, zero(8), u16(track.channels, 16, 0, 0), u32(track.timescale * 65536), esds);
}

function sampleTable(track) {
  const runs = [];
  let remaining = track.duration;
  track.samples.forEach((sample, index) => {
    const next = track.samples[index + 1];
    const duration = next
      ? Math.max(1, Math.min(remaining - (track.samples.length - index - 1),
        track.video ? next.timestamp - sample.timestamp : (sample.duration || 1024)))
      : Math.max(1, remaining);
    remaining -= duration;
    const previous = runs.at(-1);
    if (previous?.duration === duration) previous.count++;
    else runs.push({ count: 1, duration });
  });
  const keys = track.video ? track.samples.flatMap((sample, i) => sample.key ? [i + 1] : []) : [];
  return box('stbl',
    full('stsd', 0, u32(1), sampleEntry(track)),
    full('stts', 0, words(4, [runs.length, ...runs.flatMap(run => [run.count, run.duration])])),
    full('stsc', 0, u32(1, 1, track.samples.length, 1)),
    full('stsz', 0, words(4, [0, track.samples.length, ...track.samples.map(sample => sample.data.length)])),
    full('stco', 0, u32(1, track.offset)),
    ...(keys.length ? [full('stss', 0, words(4, [keys.length, ...keys]))] : []));
}

function makeTrack(track, movieDuration) {
  const tkhd = full('tkhd', 7, u32(0, 0, track.id, 0, movieDuration), zero(8),
    u16(0, 0, track.video ? 0 : 256, 0), matrix(), u32((track.width || 0) * 65536, (track.height || 0) * 65536));
  const mdhd = full('mdhd', 0, u32(0, 0, track.timescale, track.duration), u16(0x55c4, 0));
  const hdlr = full('hdlr', 0, u32(0), ascii(track.video ? 'vide' : 'soun'),
    zero(12), ascii(track.video ? 'VideoHandler\0' : 'SoundHandler\0'));
  const mediaHeader = track.video ? full('vmhd', 1, zero(8)) : full('smhd', 0, zero(4));
  const dinf = box('dinf', full('dref', 0, u32(1), full('url ', 1)));
  return box('trak', tkhd, box('mdia', mdhd, hdlr, box('minf', mediaHeader, dinf, sampleTable(track))));
}

export function muxMP4(video, audio, { width, height, channels, durationUs, avcDescription, aacDescription, sampleRate = 48000 }) {
  if (!video[0]?.key || !audio.length || !avcDescription || !aacDescription) {
    throw new Error('Incomplete MP4 tracks');
  }
  const ftyp = box('ftyp', ascii('isom'), u32(512), ascii('isomiso2avc1mp41'));
  const videoParts = video.map(sample => sample.data);
  const audioParts = audio.map(sample => sample.data);
  const sum = parts => parts.reduce((total, part) => total + part.length, 0);
  const videoSize = sum(videoParts);
  const mdatSize = 8 + videoSize + sum(audioParts);
  const movieDuration = Math.max(1, Math.round(durationUs / 1000));
  if (ftyp.length + mdatSize > 0xffffffff || durationUs > 0xffffffff) {
    throw new Error('MP4 exceeds the fast exporter limits');
  }
  const videoTrack = { id: 1, video: true, width, height, samples: video, description: avcDescription,
    timescale: 1_000_000, duration: durationUs, offset: ftyp.length + 8 };
  const audioTrack = { id: 2, samples: audio, channels, description: aacDescription,
    timescale: sampleRate, duration: Math.round(durationUs * sampleRate / 1e6), offset: ftyp.length + 8 + videoSize };
  const mvhd = full('mvhd', 0, u32(0, 0, 1000, movieDuration, 65536), u16(256, 0),
    zero(8), matrix(), zero(24), u32(3));
  const moov = box('moov', mvhd, makeTrack(videoTrack, movieDuration), makeTrack(audioTrack, movieDuration));
  return new Blob([ftyp, u32(mdatSize), ascii('mdat'), ...videoParts, ...audioParts, moov], { type: 'video/mp4' });
}


export function hasMp4AudioTrack(buffer) {
  const data = new DataView(buffer);
  const readBoxes = (from, to, predicate) => {
    for (let pos = from; pos + 8 <= to;) {
      let size = data.getUint32(pos);
      const type = data.getUint32(pos + 4);
      let header = 8;
      if (size === 1) {
        if (pos + 16 > to) return false;
        size = Number(data.getBigUint64(pos + 8));
        header = 16;
      } else if (size === 0) {
        size = to - pos;
      }
      if (size < header || pos + size > to) return false;
      if (predicate(type, pos + header, pos + size)) return true;
      pos += size;
    }
    return false;
  };
  return readBoxes(0, data.byteLength, (type, start, end) => type === 0x6d6f6f76 && // moov
    readBoxes(start, end, (type, start, end) => type === 0x7472616b && // trak
      readBoxes(start, end, (type, start, end) => type === 0x6d646961 && // mdia
        readBoxes(start, end, (type, start, end) => type === 0x68646c72 && // hdlr
          end - start >= 12 && data.getUint32(start + 8) === 0x736f756e)))); // soun
}
