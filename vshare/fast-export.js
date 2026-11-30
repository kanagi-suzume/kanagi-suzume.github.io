import { muxMP4 } from './mp4.js';

function storePacket(list, chunk) {
  const data = new Uint8Array(chunk.byteLength);
  chunk.copyTo(data);
  list.push({ timestamp: chunk.timestamp, key: chunk.type === 'key', data });
}

async function aacBuffer(buffer) {
  const channels = Math.min(2, buffer.numberOfChannels);
  if (buffer.sampleRate === 48000 && buffer.numberOfChannels === channels) return buffer;
  const offline = new OfflineAudioContext(channels, Math.max(1, Math.round(buffer.duration * 48000)), 48000);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start();
  return offline.startRendering();
}

export async function encodeFastVideo(canvas, buffer, drawFrame, updateProgress, recordedAac) {
  if (!globalThis.VideoEncoder || !globalThis.VideoFrame || (!recordedAac && (!globalThis.AudioEncoder || !globalThis.AudioData))) {
    return null;
  }

  const width = canvas.width;
  const height = canvas.height;
  const fps = 12;
  const channels = recordedAac?.channels ?? Math.min(2, buffer.numberOfChannels);
  const videoConfig = { codec: 'avc1.420028', width, height, bitrate: 1_250_000, framerate: fps,
    latencyMode: 'realtime', avc: { format: 'avc' } };
  const audioConfig = { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: channels, bitrate: 128000 };
  const [videoSupport, audioSupport] = await Promise.all([
    VideoEncoder.isConfigSupported(videoConfig), recordedAac ? { supported: true } : AudioEncoder.isConfigSupported(audioConfig),
  ]);
  if (!videoSupport.supported || !audioSupport.supported) return null;

  const pcm = recordedAac ? null : await aacBuffer(buffer);
  const duration = (pcm || buffer).duration;
  const video = [];
  const audio = recordedAac?.samples ?? [];
  let avcDescription;
  let aacDescription = recordedAac?.description;
  let failure;
  const onError = error => { failure = error; };
  function readDescription(metadata) {
    const data = metadata?.decoderConfig?.description;
    if (!data) return undefined;
    return ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice()
      : new Uint8Array(data).slice();
  }
  const videoEncoder = new VideoEncoder({
    output(chunk, metadata) {
      storePacket(video, chunk);
      avcDescription ||= readDescription(metadata);
    },
    error: onError,
  });
  const audioEncoder = recordedAac ? null : new AudioEncoder({
    output(chunk, metadata) {
      storePacket(audio, chunk);
      aacDescription ||= readDescription(metadata);
    },
    error: onError,
  });

  try {
    videoEncoder.configure(videoConfig);
    audioEncoder?.configure(audioConfig);
    const durationUs = Math.round(duration * 1e6);
    const frameCount = Math.max(1, Math.ceil(duration * fps));
    const samples = pcm && Array.from({ length: channels }, (_, channel) => pcm.getChannelData(channel));
    let audioOffset = 0;
    for (let index = 0; index < frameCount; index++) {
      if (failure) throw failure;
      const timestamp = Math.round(index * 1e6 / fps);
      const next = Math.min(durationUs, Math.round((index + 1) * 1e6 / fps));
      while (pcm && audioOffset < pcm.length && audioOffset * 1e6 / 48000 < next) {
        const count = Math.min(1024, pcm.length - audioOffset);
        const data = new Float32Array(count * channels);
        for (let channel = 0; channel < channels; channel++) {
          data.set(samples[channel].subarray(audioOffset, audioOffset + count), channel * count);
        }
        const packet = new AudioData({
          format: 'f32-planar', sampleRate: 48000, numberOfFrames: count, numberOfChannels: channels,
          timestamp: Math.round(audioOffset * 1e6 / 48000), data,
        });
        try { audioEncoder.encode(packet); } finally { packet.close(); }
        audioOffset += count;
      }

      drawFrame(index > 0 && index === frameCount - 1 ? duration * 1000 : timestamp / 1000);
      const frame = new VideoFrame(canvas, { timestamp, duration: Math.max(1, next - timestamp) });
      try { videoEncoder.encode(frame, { keyFrame: index % (fps * 2) === 0 }); } finally { frame.close(); }

      while (videoEncoder.encodeQueueSize >= 6 || (audioEncoder?.encodeQueueSize ?? 0) >= 40) {
        if (failure) throw failure;
        await new Promise(resolve => setTimeout(resolve, 4));
      }
      if (index % fps === 0) {
        updateProgress(index / frameCount);
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }

    await Promise.all([videoEncoder.flush(), audioEncoder?.flush()]);
    if (failure) throw failure;
    return muxMP4(video, audio, { width, height, channels, durationUs, avcDescription, aacDescription, sampleRate: recordedAac?.sampleRate });
  } finally {
    if (videoEncoder.state !== 'closed') videoEncoder.close();
    if (audioEncoder?.state !== 'closed') audioEncoder?.close();
  }
}

