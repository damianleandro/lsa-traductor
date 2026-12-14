/**
 * Estudio «Entrenar con YouTube» — Entrena al Humanoide 3D a partir de videos
 * oficiales embebidos de YouTube mediante 3 modos 100 % locales (sin descargar
 * ni almacenar video, solo poses 3D anónimas `lsa-pose-v1`):
 *  1) Captura de pestaña (`getDisplayMedia` + MediaPipe Pose/Hands/Face + recorte PiP)
 *  2) Espejo lento (YouTube en bucle 0.5x/0.75x + cámara local + Humanoide 3D)
 *  3) Importar `.pose.json` (generado con scripts/extract_poses.py o datasets LSA64/LSA-T)
 */
import { YouTubeSegmentPlayer } from './ytPlayer.js';
import { HumanoidAvatar } from './avatar.js';
import { CameraPoseTracker, CROP_PRESETS, buildDemoSignFrames } from './cameraTracker.js';
import { describePose, summarizeCaptureQuality } from '../lib/poseRetarget.js';
import { parseYouTubeId, saveCustomSign } from '../data/lexiconStore.js';
import { buildGitHubContributionUrl } from './curator.js';
import { escapeHtml } from './views.js';

/**
 * Parsea cualquier archivo `.pose.json` válido (pipeline offline `extract_poses.py`,
 * array directo de frames o entrada de diccionario con `avatar.poseFrames`).
 */
export function parsePoseJsonPayload(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!data || typeof data !== 'object') {
    throw new Error('El archivo JSON no contiene una secuencia de poses válida.');
  }

  let frames = null;
  let duration = null;
  let gloss = '';
  let phrases = [];
  let youtube = null;

  if (Array.isArray(data)) {
    frames = data;
  } else if (Array.isArray(data.frames)) {
    frames = data.frames;
    duration = Number(data.duration) || null;
    gloss = String(data.gloss ?? '').trim();
    if (Array.isArray(data.phrases)) phrases = data.phrases;
    if (data.youtube) youtube = data.youtube;
  } else if (Array.isArray(data.poseFrames)) {
    frames = data.poseFrames;
    duration = Number(data.duration) || null;
    gloss = String(data.gloss ?? '').trim();
  } else if (Array.isArray(data.avatar?.poseFrames)) {
    frames = data.avatar.poseFrames;
    duration = Number(data.avatar.duration) || null;
    gloss = String(data.gloss ?? '').trim();
    if (Array.isArray(data.phrases)) phrases = data.phrases;
    if (data.youtube) youtube = data.youtube;
  } else if (Array.isArray(data.signs) && data.signs[0]?.avatar?.poseFrames) {
    const first = data.signs[0];
    frames = first.avatar.poseFrames;
    duration = Number(first.avatar.duration) || null;
    gloss = String(first.gloss ?? '').trim();
    if (Array.isArray(first.phrases)) phrases = first.phrases;
    if (first.youtube) youtube = first.youtube;
  }

  const validFrames = Array.isArray(frames)
    ? frames.filter((f) => f && typeof f === 'object' && (f.rw || f.lw || f.rs || f.ls || f.rFingers || f.lFingers))
    : [];

  if (!validFrames.length) {
    throw new Error('No se encontraron cuadros de pose válidos (se esperan landmarks rw/lw/rs/ls o rFingers/lFingers).');
  }

  return {
    frames: validFrames,
    duration: duration ?? Math.max(0.8, Math.round((validFrames.length / 15) * 10) / 10),
    gloss,
    phrases,
    youtube,
  };
}

export function initYouTubeTrainer({
  rootEl,
  catalogSelectEl,
  btnNextUntrained,
  urlInputEl,
  wordInputEl,
  startInputEl,
  endInputEl,
  channelInputEl,
  speedSelectEl,
  btnLoadYt,
  ytMountEl,
  modeRadios,
  modePanels,
  cropSelectEl,
  videoEl,
  canvasEl,
  captureStatusEl,
  btnStartCapture,
  btnRecord,
  btnStopCapture,
  fileInputEl,
  btnLoadSamplePose,
  btnCopyCmd,
  cmdPreviewEl,
  avatarMountEl,
  diagnosticsEl,
  btnReplay,
  btnSave,
  btnPropose,
  statsEl,
  getLexicon,
  onLexiconChanged,
  onToast,
}) {
  if (!rootEl) return { refresh: () => {} };

  let activeMode = 'screen'; // 'screen' | 'mirror' | 'import'
  let avatar = null;
  let avatarReady = false;
  let pendingFrames = null;
  let pendingDuration = 2;
  let autoStopTimer = null;
  let demoTimer = null;
  let currentEntryId = '';

  const ytPlayer = new YouTubeSegmentPlayer(ytMountEl, {
    onError: (msg) => onToast(msg),
  });
  ytPlayer.setLoop(true);

  async function ensureAvatar() {
    if (!avatar) avatar = new HumanoidAvatar(avatarMountEl);
    if (!avatarReady) avatarReady = await avatar.init();
    avatar.resize();
    return avatar;
  }

  function renderDiagnostics(frame) {
    if (!diagnosticsEl) return;
    if (!frame) {
      diagnosticsEl.innerHTML = '<span class="muted small">Diagnóstico del entrenamiento: capturá desde YouTube, grabá en espejo lento o importá un <code>.pose.json</code> para ver las 6 partes captadas.</span>';
      return;
    }
    const d = describePose(frame);
    const pill = (label, ok) => `<span class="diag-pill ${ok ? 'is-ok' : ''}">${ok ? '✓' : '·'} ${label}</span>`;
    const faceLabel = d.face?.label && d.face.label !== 'neutral' ? d.face.label : 'neutral';
    diagnosticsEl.innerHTML = `
      <div class="diag-pills">
        ${pill('Manos', d.parts.manos)}
        ${pill('Brazos', d.parts.brazos)}
        ${pill('Codos', d.parts.codos)}
        ${pill('Muñecas', d.parts.munecas)}
        ${pill('Cuerpo', d.parts.cuerpo)}
        ${pill('Rostro', d.parts.rostro)}
      </div>
      <div class="diag-metrics small">
        <span>Codo D/I: <strong>${d.right.elbowDeg}° / ${d.left.elbowDeg}°</strong></span>
        <span>Hombro D: <strong>${d.right.shoulderElevDeg}°</strong></span>
        <span>Torso: <strong>${d.torso.twistDeg}° / ${d.torso.tiltDeg}°</strong></span>
        <span>Rostro: <strong>${escapeHtml(faceLabel)}</strong></span>
      </div>
    `;
  }

  const tracker = new CameraPoseTracker(videoEl, canvasEl, {
    onFrame: (frame, recordedCount) => {
      if (avatarReady) avatar.previewLiveFrame(frame);
      renderDiagnostics(frame);
      if (tracker.recording) {
        captureStatusEl.textContent = `Extrayendo poses 3D en vivo… ${recordedCount} cuadros (solo esqueleto anónimo, sin guardar video).`;
      }
    },
    onStatus: (text, isError = false) => {
      captureStatusEl.textContent = text;
      captureStatusEl.classList.toggle('is-error', isError);
    },
  });

  function updateCommandPreview() {
    if (!cmdPreviewEl) return;
    const gloss = (wordInputEl.value.trim() || 'HOLA').toUpperCase().replace(/\s+/g, '-');
    const start = Number(startInputEl.value) || 0;
    const end = Number(endInputEl.value) || 2.5;
    cmdPreviewEl.textContent = `python3 scripts/extract_poses.py --video mi-video-lsa.mp4 --start ${start} --end ${end} --gloss ${gloss} --out ${gloss.toLowerCase()}.pose.json`;
  }

  function populateCatalog() {
    const lex = getLexicon().filter((e) => e.youtube?.videoId);
    const trainedCount = lex.filter((e) => Array.isArray(e.avatar?.poseFrames) && e.avatar.poseFrames.length > 0).length;
    statsEl.textContent = `${trainedCount} de ${lex.length} señas con YouTube ya entrenadas en 3D`;

    const prev = catalogSelectEl.value;
    catalogSelectEl.innerHTML = '<option value="">— Elegir seña del catálogo con YouTube —</option>';
    const sorted = [...lex].sort((a, b) => {
      const aHas = a.avatar?.poseFrames?.length ? 1 : 0;
      const bHas = b.avatar?.poseFrames?.length ? 1 : 0;
      return aHas - bHas || a.gloss.localeCompare(b.gloss, 'es');
    });
    for (const entry of sorted) {
      const has3d = entry.avatar?.poseFrames?.length > 0;
      const opt = document.createElement('option');
      opt.value = entry.id;
      opt.textContent = `${has3d ? '✓ 3D · ' : '○ '}${entry.gloss} — ${entry.phrases[0]} (${entry.youtube.channel || 'YouTube'})`;
      catalogSelectEl.append(opt);
    }
    if (prev) catalogSelectEl.value = prev;
  }

  function loadEntryIntoStudio(entry) {
    if (!entry) return;
    currentEntryId = entry.id || '';
    wordInputEl.value = entry.phrases?.join(', ') || entry.gloss || '';
    if (entry.youtube?.videoId) {
      urlInputEl.value = `https://www.youtube.com/watch?v=${entry.youtube.videoId}`;
      startInputEl.value = entry.youtube.start ?? 0;
      endInputEl.value = entry.youtube.end ?? 2.5;
      channelInputEl.value = entry.youtube.channel ?? '';
      playCurrentYouTubeSegment();
    }
    if (entry.avatar?.poseFrames?.length) {
      pendingFrames = entry.avatar.poseFrames;
      pendingDuration = entry.avatar.duration ?? 1.8;
      btnReplay.disabled = false;
      btnSave.disabled = false;
      ensureAvatar().then((av) => av.playPoseFrames(pendingFrames, pendingDuration));
      renderDiagnostics(pendingFrames[Math.floor(pendingFrames.length / 2)]);
    }
    updateCommandPreview();
  }

  function playCurrentYouTubeSegment() {
    const videoId = parseYouTubeId(urlInputEl.value);
    if (!videoId) {
      onToast('Pegá una URL o ID válido de YouTube');
      return;
    }
    const start = Math.max(0, Number(startInputEl.value) || 0);
    const end = Math.max(start + 0.5, Number(endInputEl.value) || start + 2.5);
    endInputEl.value = String(end);
    ytPlayer.setRate(Number(speedSelectEl.value) || 0.75);
    ytPlayer.setLoop(true);
    ytPlayer.playSegment({ videoId, start, end }, { autoplay: true });
    updateCommandPreview();
  }

  function setMode(mode) {
    activeMode = mode;
    if (tracker.active) stopActiveCapture();
    if (modePanels.cropRow) modePanels.cropRow.hidden = mode !== 'screen';
    if (modePanels.camBox) modePanels.camBox.hidden = mode === 'import';
    if (modePanels.liveControls) modePanels.liveControls.hidden = mode === 'import';
    if (modePanels.importPanel) modePanels.importPanel.hidden = mode !== 'import';
    if (modePanels.splitEl) modePanels.splitEl.classList.toggle('is-single', mode === 'import');

    // Espejo CSS solo para cámara frontal, no para captura de pantalla de YouTube
    const isMirrorCam = mode === 'mirror';
    videoEl.classList.toggle('is-mirrored', isMirrorCam);
    canvasEl.classList.toggle('is-mirrored', isMirrorCam);

    if (mode === 'screen') {
      btnStartCapture.textContent = 'Capturar pestaña de YouTube';
      captureStatusEl.textContent = '1) Reproducí el tramo de YouTube en bucle. 2) Tocá «Capturar pestaña de YouTube» y elegí esta pestaña para extraer poses 3D en vivo.';
    } else if (mode === 'mirror') {
      btnStartCapture.textContent = 'Activar cámara (espejo lento)';
      captureStatusEl.textContent = 'Poné el video de YouTube a 0,5× o 0,75× y activá tu cámara para imitar/validar la seña frente al Humanoide 3D.';
    } else {
      captureStatusEl.textContent = 'Cargá un archivo .pose.json o probá con la muestra de verificación para entrenar al Humanoide 3D.';
    }
    requestAnimationFrame(() => avatar?.resize());
  }

  async function startCapture() {
    await ensureAvatar();
    const ok = activeMode === 'screen'
      ? await tracker.startScreenCapture()
      : await tracker.start();
    if (ok) {
      btnRecord.disabled = false;
      btnStopCapture.disabled = false;
    }
  }

  function stopActiveCapture() {
    clearTimeout(autoStopTimer);
    tracker.stop();
    btnRecord.disabled = true;
    btnRecord.classList.remove('is-recording');
    btnRecord.textContent = 'Grabar tramo en 3D';
    btnStopCapture.disabled = true;
    avatar?.previewLiveFrame(null);
  }

  async function toggleRecord() {
    await ensureAvatar();
    if (tracker.recording) {
      finishRecord();
      return;
    }
    if (!tracker.active) {
      const ok = activeMode === 'screen' ? await tracker.startScreenCapture() : await tracker.start();
      if (!ok) return;
      btnStopCapture.disabled = false;
    }
    // Reiniciar el tramo de YouTube si hay video cargado para sincronizar la captura
    if (parseYouTubeId(urlInputEl.value)) playCurrentYouTubeSegment();

    const start = Number(startInputEl.value) || 0;
    const end = Number(endInputEl.value) || start + 2.5;
    const rate = Number(speedSelectEl.value) || 1;
    const recordMs = Math.max(1500, Math.min(6000, Math.round(((end - start) / rate) * 1000) + 400));

    tracker.startRecording();
    btnRecord.classList.add('is-recording');
    btnRecord.textContent = 'Detener grabación';
    clearTimeout(autoStopTimer);
    autoStopTimer = setTimeout(() => {
      if (tracker.recording) finishRecord();
    }, recordMs);
  }

  function finishRecord() {
    clearTimeout(autoStopTimer);
    const { frames, duration } = tracker.stopRecording();
    btnRecord.classList.remove('is-recording');
    btnRecord.textContent = 'Grabar tramo en 3D';

    const quality = summarizeCaptureQuality(frames);
    pendingFrames = frames;
    pendingDuration = duration;
    btnReplay.disabled = !frames.length;
    btnSave.disabled = !frames.length;

    if (frames.length) {
      avatar?.playPoseFrames(frames, duration);
      renderDiagnostics(frames[Math.floor(frames.length / 2)]);
      captureStatusEl.textContent = `${quality.feedback} Mirá al Humanoide 3D y tocá «Guardar en base de señas».`;
    } else {
      captureStatusEl.textContent = quality.feedback;
    }
  }

  async function loadParsedPose(parsed, sourceLabel) {
    await ensureAvatar();
    clearInterval(demoTimer);
    pendingFrames = parsed.frames;
    pendingDuration = parsed.duration;
    if (parsed.phrases?.length && !wordInputEl.value.trim()) {
      wordInputEl.value = parsed.phrases.join(', ');
    } else if (parsed.gloss && !wordInputEl.value.trim()) {
      wordInputEl.value = parsed.gloss.toLowerCase().replace(/-/g, ' ');
    }
    if (parsed.youtube?.videoId && !urlInputEl.value.trim()) {
      urlInputEl.value = `https://www.youtube.com/watch?v=${parsed.youtube.videoId}`;
      if (parsed.youtube.start != null) startInputEl.value = parsed.youtube.start;
      if (parsed.youtube.end != null) endInputEl.value = parsed.youtube.end;
    }
    btnReplay.disabled = false;
    btnSave.disabled = false;
    avatar.playPoseFrames(pendingFrames, pendingDuration);

    let idx = 0;
    renderDiagnostics(pendingFrames[0]);
    demoTimer = setInterval(() => {
      idx += 1;
      if (idx >= pendingFrames.length) {
        clearInterval(demoTimer);
        return;
      }
      renderDiagnostics(pendingFrames[idx]);
    }, Math.max(40, Math.round((pendingDuration * 1000) / pendingFrames.length)));

    const quality = summarizeCaptureQuality(pendingFrames);
    captureStatusEl.textContent = `${sourceLabel}: ${quality.feedback}`;
    onToast(`Secuencia cargada (${pendingFrames.length} cuadros 3D)`);
  }

  async function saveTrainedSign() {
    if (!pendingFrames?.length) return;
    const rawPhrases = wordInputEl.value.trim();
    if (!rawPhrases) {
      onToast('Escribí la palabra o expresión asociada a este video');
      wordInputEl.focus();
      return;
    }
    const videoId = parseYouTubeId(urlInputEl.value);
    const start = Math.max(0, Number(startInputEl.value) || 0);
    const end = Math.max(start + 0.5, Number(endInputEl.value) || start + 2.5);
    const firstWord = rawPhrases.split(',')[0].trim();

    try {
      const entry = await saveCustomSign({
        id: currentEntryId || undefined,
        phrases: rawPhrases,
        gloss: firstWord.toUpperCase().replace(/\s+/g, '-'),
        category: 'comunidad',
        videoId: videoId || '',
        start,
        end,
        channel: channelInputEl.value.trim() || (videoId ? 'YouTube LSA' : 'Entrenamiento 3D'),
        duration: pendingDuration,
        poseFrames: pendingFrames,
        notes: `Entrenada en el Humanoide 3D desde YouTube (${pendingFrames.length} cuadros anónimos, modo ${activeMode}).`,
        verified: true,
      });
      await onLexiconChanged();
      populateCatalog();
      onToast(`Seña «${entry.gloss}» entrenada y guardada en el Humanoide 3D`);
    } catch (err) {
      onToast(String(err?.message ?? err));
    }
  }

  async function proposeTrainedToGitHub() {
    const trained = getLexicon().filter((e) => Array.isArray(e.avatar?.poseFrames) && e.avatar.poseFrames.length > 0);
    if (!trained.length) {
      onToast('Primero entrená y guardá al menos una seña');
      return;
    }
    try { await navigator.clipboard.writeText(JSON.stringify(trained, null, 2)); } catch {}
    window.open(buildGitHubContributionUrl(trained), '_blank', 'noopener');
    onToast(`Se abrió GitHub con ${trained.length} señas entrenadas`);
  }

  // Poblar presets de recorte
  if (cropSelectEl) {
    cropSelectEl.innerHTML = '';
    for (const [key, cfg] of Object.entries(CROP_PRESETS)) {
      const opt = document.createElement('option');
      opt.value = key;
      opt.textContent = cfg.label;
      cropSelectEl.append(opt);
    }
    cropSelectEl.addEventListener('change', () => tracker.setCrop(cropSelectEl.value));
  }

  // Eventos
  catalogSelectEl.addEventListener('change', () => {
    const entry = getLexicon().find((e) => e.id === catalogSelectEl.value);
    if (entry) loadEntryIntoStudio(entry);
  });

  btnNextUntrained.addEventListener('click', () => {
    const pool = getLexicon().filter((e) => e.youtube?.videoId && !(e.avatar?.poseFrames?.length));
    const list = pool.length ? pool : getLexicon().filter((e) => e.youtube?.videoId);
    if (!list.length) return;
    const pick = list[Math.floor(Math.random() * Math.min(20, list.length))];
    catalogSelectEl.value = pick.id;
    loadEntryIntoStudio(pick);
    onToast(`Cargada seña «${pick.gloss}» para entrenar`);
  });

  btnLoadYt.addEventListener('click', playCurrentYouTubeSegment);
  speedSelectEl.addEventListener('change', () => {
    ytPlayer.setRate(Number(speedSelectEl.value) || 0.75);
  });
  [wordInputEl, startInputEl, endInputEl].forEach((inp) => inp.addEventListener('input', updateCommandPreview));

  modeRadios.forEach((r) => r.addEventListener('change', () => setMode(r.value)));
  btnStartCapture.addEventListener('click', startCapture);
  btnStopCapture.addEventListener('click', stopActiveCapture);
  btnRecord.addEventListener('click', toggleRecord);

  fileInputEl.addEventListener('change', async () => {
    const file = fileInputEl.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parsePoseJsonPayload(text);
      await loadParsedPose(parsed, `Archivo ${file.name}`);
    } catch (err) {
      onToast(String(err?.message ?? err));
    }
    fileInputEl.value = '';
  });

  btnLoadSamplePose.addEventListener('click', async () => {
    const frames = buildDemoSignFrames(26);
    await loadParsedPose({
      frames,
      duration: 2.0,
      gloss: (wordInputEl.value.trim() || 'HOLA').toUpperCase().replace(/\s+/g, '-'),
      phrases: wordInputEl.value.trim() ? wordInputEl.value.split(',').map((s) => s.trim()) : ['hola'],
    }, 'Muestra .pose.json');
  });

  btnCopyCmd?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(cmdPreviewEl.textContent);
      onToast('Comando copiado al portapapeles');
    } catch {
      onToast('No se pudo copiar el comando');
    }
  });

  btnReplay.addEventListener('click', async () => {
    if (!pendingFrames?.length) return;
    await ensureAvatar();
    avatar.playPoseFrames(pendingFrames, pendingDuration);
    renderDiagnostics(pendingFrames[Math.floor(pendingFrames.length / 2)]);
  });

  btnSave.addEventListener('click', saveTrainedSign);
  btnPropose?.addEventListener('click', proposeTrainedToGitHub);

  // Inicialización
  populateCatalog();
  setMode('screen');
  updateCommandPreview();
  renderDiagnostics(null);

  if (typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        ensureAvatar();
        io.disconnect();
      }
    }, { rootMargin: '200px' });
    io.observe(avatarMountEl);
  }

  return { refresh: populateCatalog };
}
