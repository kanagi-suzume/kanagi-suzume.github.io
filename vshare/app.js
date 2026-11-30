import { encodeFastVideo } from './fast-export.js';
import { readRecordedAac } from './recorded-aac.js';
import { hasMp4AudioTrack } from './mp4.js';

const canvas = document.querySelector('#art');
const ctx = canvas.getContext('2d');
const photo = document.querySelector('#photo');
const fileInput = document.querySelector('#file');
const record = document.querySelector('#record');
const preview = document.querySelector('#preview');
const result = document.querySelector('#result');
const playbackTime = document.querySelector('#playback-time');
const share = document.querySelector('#share');
const status = document.querySelector('#status');
const hint = document.querySelector('#hint');
const iconKey = 'vshare.icon';
const themes = document.querySelector('#themes');
const themeOptions = document.querySelector('#theme-options');
const customOption = document.querySelector('#custom-theme');
const customColor = document.querySelector('#custom-color');
const waveformWidth = 720;
const barCount = 144;
const palettes = {
  white:  ['白系',     '#ffffff', '#e0e6ee', '#d3dce8', '#29384c'],
  black:  ['黒系',     '#30333b', '#0b0c10', '#424650', '#f4f5f8'],
  red:    ['赤系',     '#902e45', '#3a1423', '#ac4459', '#ffdde2'],
  pink:   ['ピンク系', '#ffc4d9', '#e794b7', '#ffdae7', '#552039'],
  blue:   ['青系',     '#305bb0', '#13254b', '#3e6ec6', '#e0edff'],
  yellow: ['黄色系',   '#fff3b1', '#e8c764', '#fff3c6', '#493710'],
  orange: ['オレンジ系', '#ffc480', '#ec9256', '#ffdfbe', '#542b17'],
  green:  ['緑系',     '#3d785d', '#183d30', '#46886a', '#deffeb'],
  purple: ['紫系',     '#47336a', '#1c192f', '#59477d', '#f2e5ff'],
};

let palette;
let background;

function customPalette(color) {
  const rgb = [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16));
  const luminance = rgb.map(value => {
    const component = value / 255;
    return component <= 0.04045 ? component / 12.92 : ((component + 0.055) / 1.055) ** 2.4;
  }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  const light = luminance >= 0.179;
  const shade = amount => "rgb(" + rgb.map(value =>
    Math.round(value + ((light ? 255 : 0) - value) * amount)).join(", ") + ")";
  return ['カスタム', color, shade(0.28), shade(0.17), light ? '#000000' : '#ffffff'];
}

function setTheme(name) {
  const isCustom = name === 'custom';
  palette = isCustom ? customPalette(customColor.value) : palettes[name];
  customOption.classList.toggle('selected', isCustom);
  background = ctx.createRadialGradient(540, 470, 75, 540, 470, 760);
  background.addColorStop(0, palette[1]);
  background.addColorStop(1, palette[2]);
  draw();
}

function setupThemes() {
  let selected = 'purple';
  try {
    const saved = localStorage.getItem('vshare.theme');
    if (saved === 'custom' || Object.hasOwn(palettes, saved)) selected = saved;
    const color = localStorage.getItem('vshare.customColor');
    if (/^#[0-9a-f]{6}$/i.test(color ?? "")) customColor.value = color;
  } catch { /* The selector still works without storage. */ }

  for (const [name, [label, color, shadow]] of Object.entries(palettes)) {
    const option = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'color-theme';
    input.value = name;
    input.checked = selected === name;
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.setProperty('--swatch', 'linear-gradient(135deg, ' + color + ', ' + shadow + ')');
    option.append(input, swatch, label);
    themeOptions.insertBefore(option, customOption);
  }
  function select(name) {
    setTheme(name);
    try {
      localStorage.setItem('vshare.theme', name);
    } catch { /* The current selection is still applied. */ }
  }
  themeOptions.addEventListener('change', event => {
    if (event.target.name === 'color-theme') select(event.target.value);
  });
  function selectCustom() {
    const previous = themeOptions.querySelector('input[type=radio]:checked');
    if (previous) previous.checked = false;
    select('custom');
  }
  customColor.addEventListener('click', selectCustom);
  function updateCustomColor() {
    selectCustom();
    try {
      localStorage.setItem('vshare.customColor', customColor.value);
    } catch { /* The current color is still applied. */ }
  }
  customColor.addEventListener('input', updateCustomColor);
  customColor.addEventListener('change', updateCustomColor);
  setTheme(selected);
}

let icon;
let session;
let busy = false;
let videoUrl;
let shareFile;
let videoFilename;
const playbackSession = {};
let recordedDurationMs = 0;

function formatTime(ms) {
  const seconds = Math.floor(ms / 1000);
  const minutes = String(Math.floor(seconds / 60)).padStart(2, '0');
  return minutes + ':' + String(seconds % 60).padStart(2, '0');
}

function updatePlaybackTime() {
  const durationMs = Number.isFinite(preview.duration) && preview.duration > 0
    ? preview.duration * 1000 : recordedDurationMs;
  const positionMs = preview.ended ? durationMs : Math.min(preview.currentTime * 1000, durationMs);
  playbackTime.textContent = formatTime(positionMs) + ' / ' + formatTime(durationMs);
}

for (const event of ['loadedmetadata', 'durationchange', 'timeupdate', 'seeking', 'ended']) {
  preview.addEventListener(event, updatePlaybackTime);
}

function draw(elapsed = 0, levels, total) {
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, 1080, 1080);

  ctx.save();
  ctx.translate(0, -106);

  ctx.save();
  ctx.beginPath();
  ctx.arc(540, 540, 154, 0, Math.PI * 2);
  ctx.clip();
  if (icon) {
    ctx.drawImage(icon, 386, 386, 308, 308);
  } else {
    ctx.fillStyle = palette[3];
    ctx.fillRect(386, 386, 308, 308);
    ctx.fillStyle = palette[4];
    ctx.beginPath();
    ctx.roundRect(516, 481, 48, 83, 24);
    ctx.fill();
    ctx.strokeStyle = palette[4];
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(540, 545, 40, 0, Math.PI);
    ctx.moveTo(540, 585);
    ctx.lineTo(540, 608);
    ctx.moveTo(518, 608);
    ctx.lineTo(562, 608);
    ctx.stroke();
  }
  ctx.restore();

  ctx.beginPath();
  ctx.arc(540, 540, 158, 0, Math.PI * 2);
  ctx.lineWidth = 4;
  ctx.strokeStyle = palette[4];
  ctx.stroke();

  ctx.fillStyle = palette[4];
  const step = waveformWidth / barCount;
  ctx.globalAlpha = 0.24;
  ctx.fillRect(180, 783, waveformWidth, 2);
  if (levels) {
    const played = total === undefined ? barCount : elapsed / total * barCount;
    for (let i = 0; i < barCount; i++) {
      const height = 3 + Math.sqrt(levels[i]) * 113;
      ctx.globalAlpha = i < played ? 1 : 0.42;
      ctx.fillRect(180 + i * step, 784 - height / 2, step - 1, height);
    }
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = palette[4];
  ctx.font = '500 42px monospace';
  ctx.textAlign = 'center';
  const time = total === undefined ? formatTime(elapsed)
    : formatTime(elapsed) + ' / ' + formatTime(total);
  ctx.fillText(time, 540, 912);
  ctx.restore();

  ctx.save();
  ctx.font = '600 28px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#14121e';
  ctx.fillStyle = '#ffffff';
  ctx.strokeText('vshare', 1044, 1038);
  ctx.fillText('vshare', 1044, 1038);
  ctx.restore();
}

async function loadImage(src) {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

async function restoreIcon() {
  try {
    const saved = localStorage.getItem(iconKey);
    if (saved) icon = await loadImage(saved);
  } catch {
    // Keep the default icon if storage or the saved image is unavailable.
  } finally {
    draw();
    photo.disabled = false;
    record.disabled = false;
  }
}

fileInput.addEventListener('change', async () => {
  const file = fileInput.files[0];
  fileInput.value = '';
  if (!file || busy) return;

  photo.disabled = true;
  record.disabled = true;
  status.textContent = '';
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const resized = document.createElement('canvas');
    resized.width = resized.height = 512;
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    resized.getContext('2d').drawImage(image, (image.naturalWidth - side) / 2,
      (image.naturalHeight - side) / 2, side, side, 0, 0, 512, 512);
    const data = resized.toDataURL('image/webp', 0.86);
    icon = await loadImage(data);
    draw();
    try {
      localStorage.setItem(iconKey, data);
    } catch {
      status.textContent = '今回の動画には使えますが、写真の設定を保存できませんでした。';
    }
  } catch {
    status.textContent = '写真を開けませんでした。JPEGやPNGの画像を選んでください。';
  } finally {
    URL.revokeObjectURL(url);
    photo.disabled = false;
    record.disabled = false;
  }
});

photo.addEventListener('click', () => fileInput.click());

function readPeaks(samples, levels) {
  for (let bin = 0; bin < levels.length; bin++) {
    const first = Math.floor(bin * samples.length / levels.length);
    const end = Math.max(first + 1, Math.floor((bin + 1) * samples.length / levels.length));
    let peak = levels[bin];
    for (let i = first; i < end; i++) peak = Math.max(peak, Math.abs(samples[i]));
    levels[bin] = Math.min(1, peak);
  }
}

function animate(current) {
  current.analyser.getFloatTimeDomainData(current.samples);
  current.liveLevels.fill(0);
  readPeaks(current.samples, current.liveLevels);
  draw(performance.now() - current.started, current.liveLevels);
  current.frame = requestAnimationFrame(() => animate(current));
}

function setAudioSession(current, type) {
  const audioSession = navigator.audioSession;
  if (!audioSession) return;
  try {
    current.initialAudioSession ??= audioSession.type;
    audioSession.type = type;
  } catch (error) {
    console.debug('Audio session mode unavailable', error);
  }
}

async function containsAudio(context, blob) {
  let decoded;
  try {
    const buffer = await blob.arrayBuffer();
    if (!hasMp4AudioTrack(buffer)) return false;
    decoded = await context.decodeAudioData(buffer);
  } catch {
    // Some browsers cannot decode an MP4 video through Web Audio.
    return undefined;
  }
  const peaks = new Float32Array(barCount);
  for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
    readPeaks(decoded.getChannelData(channel), peaks);
  }
  return peaks.some(peak => peak > 0.001);
}

function finish(current, message) {
  if (session !== current) return;
  session = undefined;
  cancelAnimationFrame(current.frame);
  clearTimeout(current.exportTimer);
  current.mic?.getTracks().forEach(track => track.stop());
  current.video?.getTracks().forEach(track => track.stop());
  current.exportAudio?.getTracks().forEach(track => track.stop());
  if (current.initialAudioSession !== undefined) setAudioSession(current, current.initialAudioSession);
  if (current.audio) void current.audio.close().catch(() => {});
  busy = false;
  delete record.dataset.active;
  record.textContent = '録音を開始';
  record.disabled = false;
  photo.disabled = false;
  status.textContent = message;
  themes.disabled = false;
  draw();
}

function startRecording(current, stream, audioOnly, onComplete) {
  const formats = audioOnly ? ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', ''] : [
    'video/mp4;codecs=avc1.420028,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
  ];
  for (const mimeType of formats) {
    if (mimeType && !MediaRecorder.isTypeSupported(mimeType)) continue;
    try {
      const recorder = new MediaRecorder(stream, {
        ...(mimeType && { mimeType }),
        ...(!audioOnly && { videoBitsPerSecond: 2_500_000 }),
        audioBitsPerSecond: 128_000,
      });
      attachRecordingHandlers(current, recorder, mimeType, onComplete);
      recorder.start(1000);
      current.recorder = recorder;
      return;
    } catch {
      // Try the next supported container.
    }
  }
  throw new Error('No recording format');
}

function attachRecordingHandlers(current, recorder, mimeType, onComplete) {
  const chunks = [];
  recorder.addEventListener('dataavailable', event => {
    if (event.data.size) chunks.push(event.data);
  });
  recorder.addEventListener('error', () => finish(current, '録音中にエラーが発生しました。'));
  recorder.addEventListener('stop', () => {
    if (session !== current) return;
    const type = chunks[0]?.type || recorder.mimeType || mimeType;
    const blob = new Blob(chunks, { type });
    if (!blob.size) {
      finish(current, '動画を生成できませんでした。もう一度録音してください。');
      return;
    }

    onComplete(current, blob);
  });
}

function prepareShare(blob, filename) {
  shareFile = undefined;
  if (!navigator.share || !navigator.canShare) return;
  const file = new File([blob], filename, { type: "video/mp4" });
  if (navigator.canShare({ files: [file] })) shareFile = file;
}

share.addEventListener('click', async () => {
  if (!videoUrl) return;
  if (shareFile) {
    try {
      await navigator.share({ files: [shareFile] });
      return;
    } catch (error) {
      if (error.name === 'AbortError') return;
    }
  }
  const link = document.createElement('a');
  link.href = videoUrl;
  link.download = videoFilename;
  document.body.append(link);
  link.click();
  link.remove();
});

function resetPlaybackSession() {
  if (playbackSession.initialAudioSession !== undefined) {
    setAudioSession(playbackSession, playbackSession.initialAudioSession);
    delete playbackSession.initialAudioSession;
  }
}

preview.addEventListener('play', () => {
  setAudioSession(playbackSession, 'playback');
});

function showVideo(current, blob) {
  finish(current, current.interrupted
    ? '録音が中断されました。録音できた分を保存できます。'
    : '');
  recordedDurationMs = current.total;
  videoUrl = URL.createObjectURL(blob);
  preview.muted = false;
  preview.src = videoUrl;
  videoFilename = 'vshare-' + new Date().toISOString().replace(/[:.]/g, '-') + '.mp4';
  prepareShare(blob, videoFilename);
  updatePlaybackTime();
  preview.hidden = result.hidden = false;
  photo.hidden = record.hidden = hint.hidden = themes.hidden = true;
}

async function exportVideo(current, audioBlob) {
  current.exporting = true;
  record.disabled = true;
  delete record.dataset.active;
  record.textContent = '動画を作成中…';
  status.textContent = '動画の作成中は、この画面を開いたままにしてください。';
  cancelAnimationFrame(current.frame);
  current.mic.getTracks().forEach(track => track.stop());
  setAudioSession(current, 'playback');
  try {
    const buffer = await current.audio.decodeAudioData(await audioBlob.arrayBuffer());
    if (!buffer.length) throw new Error("Empty audio");
    const levels = new Float32Array(barCount);
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      readPeaks(buffer.getChannelData(channel), levels);
    }
    if (!levels.some(peak => peak > 0.001)) {
      finish(current, 'マイクの音声を検出できませんでした。録音中に波形が動くか確認してください。');
      return;
    }
    current.total = buffer.duration * 1000;
    try {
      const recordedAac = await readRecordedAac(audioBlob).catch(error => {
        console.debug("Recorded AAC could not be reused", error);
        return null;
      });
      const audioOptions = recordedAac ? [recordedAac, null] : [null];
      for (const audio of audioOptions) {
        try {
          const fastVideo = await encodeFastVideo(canvas, buffer,
            elapsed => draw(elapsed, levels, current.total), progress => {
              record.textContent = '動画を作成中… ' + Math.floor(progress * 100) + '%';
            }, audio);
          if (fastVideo && await containsAudio(current.audio, fastVideo) !== false) {
            showVideo(current, fastVideo);
            return;
          }
        } catch (error) {
          console.warn('Fast video export failed', error);
        }
      }
    } catch (error) {
      console.warn('Fast video export failed', error);
    }
    record.textContent = '動画を作成中…';
    status.textContent = 'この環境では、動画の作成に録音と同じくらいの時間がかかります。';
    await current.audio.resume();
    const source = current.audio.createBufferSource();
    source.buffer = buffer;
    const destination = current.audio.createMediaStreamDestination();
    source.connect(destination);
    // Keep the graph active on WebKit without playing the recording through the speaker.
    const mutedOutput = current.audio.createGain();
    mutedOutput.gain.value = 0;
    source.connect(mutedOutput).connect(current.audio.destination);
    current.exportAudio = destination.stream;
    draw(0, levels, current.total);
    current.video = canvas.captureStream(30);
    const stream = new MediaStream([...current.video.getVideoTracks(), ...destination.stream.getAudioTracks()]);
    startRecording(current, stream, false, async (active, blob) => {
      status.textContent = '動画の音声を確認しています…';
      if (await containsAudio(active.audio, blob) === false) {
        finish(active, '動画に音声を入れられませんでした。Safariでページを開き直してお試しください。');
        return;
      }
      if (session === active) showVideo(active, blob);
    });

    let started;
    function render() {
      const elapsed = Math.max(0, Math.min(current.total, (current.audio.currentTime - started) * 1000));
      draw(elapsed, levels, current.total);
      current.frame = requestAnimationFrame(render);
    }
    source.onended = () => {
      if (session !== current || current.recorder.state !== 'recording') return;
      cancelAnimationFrame(current.frame);
      draw(current.total, levels, current.total);
      current.video.getVideoTracks()[0]?.requestFrame?.();
      current.exportTimer = setTimeout(() => {
        if (session === current && current.recorder.state === 'recording') current.recorder.stop();
      }, 40);
    };
    current.recorder.addEventListener('start', () => {
      if (session !== current) return;
      started = current.audio.currentTime + 0.04;
      source.start(started);
      render();
    }, { once: true });
  } catch {
    if (current.recorder?.state === 'recording') current.recorder.stop();
    finish(current, 'このブラウザではMP4動画を作成できませんでした。');
  }
}

function stopRecording(interrupted = false) {
  const current = session;
  if (current?.exporting || current?.recorder?.state !== 'recording') return;
  current.interrupted = interrupted;
  record.disabled = true;
  status.textContent = '動画を準備しています…';
  cancelAnimationFrame(current.frame);
  current.recorder.stop();
}

async function begin() {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !canvas.captureStream) {
    status.textContent = '録音には対応ブラウザとHTTPS接続が必要です。';
    return;
  }

  resetPlaybackSession();
  busy = true;
  themes.disabled = true;
  photo.disabled = record.disabled = true;
  status.textContent = 'マイクに接続しています…';
  const current = {};
  session = current;
  try {
    setAudioSession(current, 'play-and-record');
    const Audio = window.AudioContext || window.webkitAudioContext;
    current.audio = new Audio();
    const audioReady = current.audio.resume();
    // Handle a rejected resume even while the microphone permission dialog is open.
    void audioReady.catch(() => {});
    current.mic = await navigator.mediaDevices.getUserMedia({ audio: true });
    await audioReady;
    if (document.hidden) throw new Error('Page is hidden');
    current.analyser = current.audio.createAnalyser();
    current.samples = new Float32Array(current.analyser.fftSize);
    current.liveLevels = new Float32Array(barCount);
    current.audio.createMediaStreamSource(current.mic).connect(current.analyser);
    startRecording(current, current.mic, true, exportVideo);
    current.started = performance.now();
    animate(current);
    current.mic.getAudioTracks().forEach(track =>
      track.addEventListener('ended', () => stopRecording(true), { once: true }));
    record.disabled = false;
    record.textContent = '録音を停止';
    record.dataset.active = '';
    status.textContent = '録音中はこの画面を開いたままにしてください。';
  } catch (error) {
    finish(current, error.name === 'NotAllowedError'
      ? 'ブラウザの設定でマイクへのアクセスを許可してください。'
      : 'マイクまたは動画エンコーダーを開始できませんでした。');
  }
}

record.addEventListener('click', () => {
  if (busy) stopRecording();
  else void begin();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopRecording(true);
});

document.querySelector('#reset').addEventListener('click', () => {
  preview.pause();
  preview.removeAttribute('src');
  preview.load();
  URL.revokeObjectURL(videoUrl);
  videoUrl = undefined;
  shareFile = undefined;
  videoFilename = undefined;
  resetPlaybackSession();
  recordedDurationMs = 0;
  updatePlaybackTime();
  preview.hidden = result.hidden = true;
  photo.hidden = record.hidden = hint.hidden = themes.hidden = false;
  status.textContent = '';
  record.focus();
});

photo.disabled = record.disabled = true;
setupThemes();
void restoreIcon();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(console.error);
}

