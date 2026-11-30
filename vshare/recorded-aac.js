// Read AAC samples directly from a fragmented, audio-only MediaRecorder MP4.
export async function readRecordedAac(blob) {
  if (!blob.type.includes('mp4')) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const word = (offset) => view.getUint32(offset);
  const typeAt = offset => String.fromCharCode(...bytes.subarray(offset, offset + 4));

  function boxes(start, end) {
    const children = [];
    for (let offset = start; offset + 8 <= end;) {
      let size = word(offset);
      let header = 8;
      if (size === 1) {
        size = Number(view.getBigUint64(offset + 8));
        header = 16;
      }
      if (!size) size = end - offset;
      if (size < header || offset + size > end) throw new Error('Invalid MP4 box');
      children.push({type: typeAt(offset + 4), start: offset, data: offset + header, end: offset + size});
      offset += size;
    }
    return children;
  }

  function child(parent, type, skip = 0) {
    const match = parent && boxes(parent.data + skip, parent.end).find(box => box.type === type);
    if (!match) throw new Error('Missing MP4 box ' + type);
    return match;
  }

  function specificConfig(start, end) {
    while (start < end) {
      const tag = bytes[start++];
      let length = 0;
      let continuation;
      do {
        if (start >= end) throw new Error('Invalid AAC descriptor');
        continuation = bytes[start++];
        length = length * 128 + (continuation & 127);
      } while (continuation & 128);
      const next = start + length;
      if (next > end) throw new Error('Invalid AAC descriptor length');
      if (tag === 5) return bytes.subarray(start, next);
      if (tag === 3) {
        const flags = bytes[start + 2];
        let nested = start + 3;
        if (flags & 128) nested += 2;
        if (flags & 64) nested += 1 + bytes[nested];
        if (flags & 32) nested += 2;
        const found = specificConfig(nested, next);
        if (found) return found;
      }
      if (tag === 4) {
        const found = specificConfig(start + 13, next);
        if (found) return found;
      }
      start = next;
    }
    return null;
  }

  const top = boxes(0, bytes.length);
  const movie = top.find(box => box.type === 'moov');
  const track = child(movie, 'trak');
  const media = child(track, 'mdia');
  const timing = child(media, 'mdhd').data;
  const timescale = word(timing + (bytes[timing] === 1 ? 20 : 12));
  const table = child(child(media, 'minf'), 'stbl');
  const entry = child(child(table, 'stsd'), 'mp4a', 8);
  const version = view.getUint16(entry.data + 8);
  const esds = child(entry, 'esds', version === 1 ? 44 : 28);
  const description = specificConfig(esds.data + 4, esds.end);
  if (!description || description.length < 2 || description[0] >> 3 !== 2) return null;
  const frequencyIndex = ((description[0] & 7) << 1) | (description[1] >> 7);
  const sampleRate = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350][frequencyIndex];
  const channels = (description[1] >> 3) & 15;
  if (!sampleRate || sampleRate > 65535 || ![1, 2].includes(channels) || !timescale) return null;

  const mvex = child(movie, 'mvex');
  const defaults = child(mvex, 'trex').data;
  const trackId = word(defaults + 4);
  const samples = [];
  for (const fragment of top.filter(box => box.type === 'moof')) {
    const traf = child(fragment, 'traf');
    const header = child(traf, 'tfhd').data;
    if (word(header + 4) !== trackId) return null;
    const flags = word(header) & 0xffffff;
    let offset = header + 8;
    let base = fragment.start;
    if (flags & 1) {
      base = Number(view.getBigUint64(offset));
      offset += 8;
    }
    if (flags & 2) offset += 4;
    const defaultDuration = flags & 8 ? word(offset) : word(defaults + 12);
    if (flags & 8) offset += 4;
    const defaultSize = flags & 16 ? word(offset) : word(defaults + 16);
    const dataBox = top.find(box => box.type === 'mdat' && box.start >= fragment.end);
    let position = dataBox?.data;
    for (const run of boxes(traf.data, traf.end).filter(box => box.type === 'trun')) {
      const runFlags = word(run.data) & 0xffffff;
      const count = word(run.data + 4);
      let item = run.data + 8;
      if (runFlags & 1) {
        position = base + view.getInt32(item);
        item += 4;
      }
      if (runFlags & 4) item += 4;
      for (let i = 0; i < count; i++) {
        const duration = runFlags & 0x100 ? word(item) : defaultDuration;
        if (runFlags & 0x100) item += 4;
        const size = runFlags & 0x200 ? word(item) : defaultSize;
        if (runFlags & 0x200) item += 4;
        if (runFlags & 0x400) item += 4;
        if (runFlags & 0x800) item += 4;
        if (!size || !duration || !dataBox || position < dataBox.data
          || position + size > dataBox.end || item > run.end) return null;
        samples.push({ data: bytes.subarray(position, position + size), duration: Math.round(duration * sampleRate / timescale) });
        position += size;
      }
    }
  }
  return samples.length ? { samples, description, sampleRate, channels } : null;
}

