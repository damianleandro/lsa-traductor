/**
 * Bot Entrenador LSA — Interacción guiada entre un profesor humano (persona sorda)
 * y el avatar humanoide 3D para construir un traductor propio y personalizado
 * capturando señas reales mediante la cámara del dispositivo.
 */
import { CameraPoseTracker, buildDemoSignFrames } from './cameraTracker.js';
import { HumanoidAvatar } from './avatar.js';
import { describePose, summarizeCaptureQuality } from '../lib/poseRetarget.js';
import { saveCustomSign } from '../data/lexiconStore.js';
import { buildGitHubContributionUrl } from './curator.js';
import { escapeHtml } from './views.js';

const PROFILE_KEY = 'lsa-teacher-profile-v1';

function loadProfile() {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    return raw ? JSON.parse(raw) : { name: '', region: 'AR-AMBA', translatorTitle: 'Mi Traductor LSA' };
  } catch {
    return { name: '', region: 'AR-AMBA', translatorTitle: 'Mi Traductor LSA' };
  }
}

function saveProfile(profile) {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch {}
}

export function initTeacherBot({
  chatEl,
  chatFormEl,
  chatInputEl,
  quickRepliesEl,
  profileFormEl,
  wordInputEl,
  synonymsInputEl,
  faceSelectEl,
  notesInputEl,
  videoEl,
  canvasEl,
  camStatusEl,
  avatarMountEl,
  btnCamToggle,
  btnRecord,
  btnReplay,
  btnApprove,
  btnExportMy,
  btnProposeMy,
  mirrorToggleEl,
  countdownEl,
  diagnosticsEl,
  btnTestDemo,
  statsEl,
  getLexicon,
  onLexiconChanged,
  onToast,
}) {
  let profile = loadProfile();
  let avatar = null;
  let avatarReady = false;
  let pendingFrames = null;
  let pendingDuration = 1.8;
  let isCountingDown = false;
  let countdownTimer = null;
  let demoTimer = null;

  // Restaurar perfil del profesor en el formulario
  if (profileFormEl) {
    profileFormEl.querySelector('[name="teacherName"]').value = profile.name || '';
    profileFormEl.querySelector('[name="region"]').value = profile.region || 'AR-AMBA';
    profileFormEl.querySelector('[name="translatorTitle"]').value = profile.translatorTitle || 'Mi Traductor LSA';
  }

  async function ensureAvatar() {
    if (!avatar) avatar = new HumanoidAvatar(avatarMountEl);
    if (!avatarReady) avatarReady = await avatar.init();
    avatar.resize();
    return avatar;
  }

  function renderDiagnostics(frame) {
    if (!diagnosticsEl) return;
    if (!frame) {
      diagnosticsEl.innerHTML = '<span class="muted small">Diagnóstico del humanoide: activá la cámara o tocá <strong>Probar humanoide</strong> para ver brazos, codos, muñecas, 5 dedos, cuerpo y rostro en vivo.</span>';
      return;
    }
    const d = describePose(frame);
    const pill = (label, ok) => `<span class="diag-pill ${ok ? 'is-ok' : ''}">${ok ? '✓' : '·'} ${label}</span>`;
    const faceLabel = d.face?.label && d.face.label !== 'neutral' ? d.face.label : 'neutral';
    const rF = d.right.fingers
      ? d.right.fingers.filter((f) => f.state === 'extendido').length
      : null;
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
        <span>Torso giro/incl: <strong>${d.torso.twistDeg}° / ${d.torso.tiltDeg}°</strong></span>
        <span>Cabeza: <strong>${d.head.nodDeg}°/${d.head.turnDeg}°</strong></span>
        <span>Rostro: <strong>${escapeHtml(faceLabel)}</strong></span>
        ${rF != null ? `<span>Dedos ext. (D): <strong>${rF}/5</strong></span>` : ''}
      </div>
    `;
  }

  function appendMsg(role, html) {
    const msg = document.createElement('div');
    msg.className = `bot-msg is-${role}`;
    msg.innerHTML = `<span class="bot-role">${role === 'bot' ? 'Bot Entrenador' : (escapeHtml(profile.name) || 'Profesor/a')}</span><div class="bot-bubble">${html}</div>`;
    chatEl.append(msg);
    chatEl.scrollTop = chatEl.scrollHeight;
  }

  function updateStats() {
    const lex = getLexicon();
    const taught = lex.filter((e) => Array.isArray(e.avatar?.poseFrames) && e.avatar.poseFrames.length > 0);
    statsEl.textContent = `${profile.translatorTitle || 'Mi Traductor LSA'} · ${taught.length} ${taught.length === 1 ? 'seña enseñada con cámara' : 'señas enseñadas con cámara'}`;
  }

  const tracker = new CameraPoseTracker(videoEl, canvasEl, {
    onFrame: (frame, recordedCount) => {
      if (mirrorToggleEl.checked && avatarReady) {
        avatar.previewLiveFrame(frame);
      }
      renderDiagnostics(frame);
      if (tracker.recording) {
        camStatusEl.textContent = `Grabando seña… ${recordedCount} cuadros capturados (solo esqueleto 3D, sin guardar video).`;
      }
    },
    onStatus: (text, isError = false) => {
      camStatusEl.textContent = text;
      camStatusEl.classList.toggle('is-error', isError);
    },
  });

  function pickSuggestedWord() {
    const lex = getLexicon();
    const withoutPose = lex.filter((e) => !(e.avatar?.poseFrames?.length));
    const pool = withoutPose.filter((e) => !e.verified);
    const list = pool.length ? pool : withoutPose;
    if (!list.length) return null;
    return list[Math.floor(Math.random() * Math.min(25, list.length))];
  }

  function prepareSignForTeaching(word, { synonyms = '', notes = '' } = {}) {
    wordInputEl.value = word;
    if (synonyms) synonymsInputEl.value = synonyms;
    if (notes) notesInputEl.value = notes;
    pendingFrames = null;
    btnReplay.disabled = true;
    btnApprove.disabled = true;
    appendMsg(
      'bot',
      `¡Genial! Vamos a enseñarle al humanoide la seña <strong>«${escapeHtml(word)}»</strong>.<br>
      1. Activá la cámara si todavía no está encendida.<br>
      2. Ubicá tu torso y manos en el cuadro y tocá <strong>Grabar seña</strong> (tenés 3 segundos para prepararte).`,
    );
  }

  function handleTeacherText(raw) {
    const text = String(raw ?? '').trim();
    if (!text) return;
    appendMsg('teacher', escapeHtml(text));

    const lower = text.toLowerCase();
    if (lower.includes('suger') || lower.includes('siguiente') || lower.includes('otra')) {
      const sug = pickSuggestedWord();
      if (sug) {
        prepareSignForTeaching(sug.phrases[0], {
          synonyms: sug.phrases.slice(1).join(', '),
          notes: sug.notes || '',
        });
      } else {
        appendMsg('bot', '¡Increíble! Todas las señas del catálogo ya tienen poses reales. Escribí cualquier palabra o frase nueva para enseñarme.');
      }
      return;
    }

    if (lower.includes('exportar')) {
      exportPersonalizedTranslator();
      return;
    }

    if (lower.includes('github') || lower.includes('proponer')) {
      proposeTaughtToGitHub();
      return;
    }

    if (lower.includes('ayuda') || lower.includes('como funciona') || lower.includes('cómo funciona')) {
      appendMsg(
        'bot',
        'Es muy simple:<br>1) Escribime la palabra o frase que querés enseñarme (ej. <em>«enseñar buen día»</em>).<br>2) Activá la cámara y grabá la seña frente al cuadro.<br>3) Yo la repito en el <strong>humanoide 3D</strong> para que me digas si la hice bien.<br>4) Al aprobarla, queda guardada en tu traductor personalizado sin guardar tu video ni tu rostro.',
      );
      return;
    }

    // Extraer palabra después de "enseñar", "definir", "grabar", o usar toda la frase
    const cleaned = text
      .replace(/^(quiero\s+)?(enseñar|ensenar|definir|grabar|agregar|crear)\s+/i, '')
      .replace(/^["«“]|["»”]$/g, '')
      .trim();
    prepareSignForTeaching(cleaned || text);
  }

  async function toggleCamera() {
    if (tracker.active) {
      tracker.stop();
      btnCamToggle.textContent = 'Activar cámara';
      btnRecord.disabled = true;
      avatar?.previewLiveFrame(null);
      return;
    }
    await ensureAvatar();
    const ok = await tracker.start();
    if (ok) {
      btnCamToggle.textContent = 'Detener cámara';
      btnRecord.disabled = false;
      appendMsg('bot', 'Cámara lista. Si activás <strong>Espejo en vivo</strong>, el humanoide imita tus movimientos en tiempo real mientras te acomodás.');
    }
  }

  async function startOrStopRecording() {
    if (isCountingDown) return;
    if (!wordInputEl.value.trim()) {
      onToast('Primero indicá qué palabra o expresión vas a enseñar');
      wordInputEl.focus();
      return;
    }
    await ensureAvatar();

    if (tracker.recording) {
      finishRecording();
      return;
    }

    if (!tracker.active) {
      const ok = await tracker.start();
      if (!ok) return;
      btnCamToggle.textContent = 'Detener cámara';
    }

    // Cuenta regresiva 3..2..1
    isCountingDown = true;
    btnRecord.disabled = true;
    let sec = 3;
    countdownEl.hidden = false;
    countdownEl.textContent = String(sec);

    countdownTimer = setInterval(() => {
      sec -= 1;
      if (sec > 0) {
        countdownEl.textContent = String(sec);
      } else {
        clearInterval(countdownTimer);
        countdownEl.hidden = true;
        isCountingDown = false;
        tracker.startRecording();
        btnRecord.disabled = false;
        btnRecord.textContent = 'Detener grabación';
        btnRecord.classList.add('is-recording');

        // Corte automático seguro a los 3,5 s si el docente no apretó detener
        setTimeout(() => {
          if (tracker.recording) finishRecording();
        }, 3500);
      }
    }, 800);
  }

  function finishRecording() {
    const { frames, duration } = tracker.stopRecording();
    btnRecord.textContent = 'Grabar seña (3 s)';
    btnRecord.classList.remove('is-recording');

    const quality = summarizeCaptureQuality(frames);
    pendingFrames = frames;
    pendingDuration = duration;

    btnReplay.disabled = !frames.length;
    btnApprove.disabled = !frames.length;

    if (frames.length) {
      avatar?.playPoseFrames(frames, duration);
      appendMsg(
        'bot',
        `${escapeHtml(quality.feedback)}<br>Mirá al <strong>humanoide 3D</strong> repitiendo <strong>«${escapeHtml(wordInputEl.value.trim())}»</strong>. ¿Lo hice bien? Tocá <strong>Aprobar y guardar</strong> o volvé a grabar.`,
      );
    } else {
      appendMsg('bot', escapeHtml(quality.feedback));
    }
  }

  async function approveAndSave() {
    if (!pendingFrames?.length) return;
    const word = wordInputEl.value.trim();
    if (!word) {
      onToast('Escribí la palabra o expresión');
      return;
    }
    const extra = synonymsInputEl.value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const phrases = [word, ...extra];

    try {
      const entry = await saveCustomSign({
        phrases,
        gloss: word.toUpperCase().replace(/\s+/g, '-'),
        category: 'comunidad',
        region: profile.region || 'AR',
        teacherName: profile.name || 'Profesor/a LSA',
        face: faceSelectEl.value || 'neutral',
        duration: pendingDuration,
        poseFrames: pendingFrames,
        notes: notesInputEl.value.trim() || `Enseñada en vivo por ${profile.name || 'profesor/a LSA'} (${pendingFrames.length} cuadros 3D).`,
        verified: true,
      });
      await onLexiconChanged();
      updateStats();
      pendingFrames = null;
      btnApprove.disabled = true;
      appendMsg(
        'bot',
        `¡Aprendida! Guardé <strong>${escapeHtml(entry.gloss)}</strong> con tus movimientos reales en <strong>${escapeHtml(profile.translatorTitle)}</strong>. Ya podés probarla en el Traductor principal (modo Avatar 3D) o enseñarme la siguiente palabra.`,
      );
      onToast(`Seña «${entry.gloss}» aprendida por el humanoide`);
    } catch (err) {
      onToast(String(err?.message ?? err));
    }
  }

  function exportPersonalizedTranslator() {
    const lex = getLexicon();
    const taught = lex.filter((e) => Array.isArray(e.avatar?.poseFrames) && e.avatar.poseFrames.length > 0);
    const pkg = {
      schema: 'lsa-personalized-translator-v1',
      profile,
      exportedAt: new Date().toISOString(),
      signsCount: taught.length,
      signs: taught,
    };
    const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(profile.translatorTitle || 'mi-traductor-lsa').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    appendMsg('bot', `Exporté tu traductor personalizado con <strong>${taught.length}</strong> señas capturadas en 3D (solo poses anónimas, sin video).`);
  }

  async function proposeTaughtToGitHub() {
    const taught = getLexicon().filter((e) => Array.isArray(e.avatar?.poseFrames) && e.avatar.poseFrames.length > 0);
    if (!taught.length) {
      onToast('Primero enseñale al menos una seña con la cámara al humanoide');
      return;
    }
    try { await navigator.clipboard.writeText(JSON.stringify(taught, null, 2)); } catch {}
    window.open(buildGitHubContributionUrl(taught), '_blank', 'noopener');
    onToast(`Se abrió GitHub con ${taught.length} señas enseñadas`);
  }

  // Eventos
  profileFormEl?.addEventListener('change', () => {
    const fd = new FormData(profileFormEl);
    profile = {
      name: String(fd.get('teacherName') ?? '').trim(),
      region: String(fd.get('region') ?? 'AR-AMBA').trim(),
      translatorTitle: String(fd.get('translatorTitle') ?? 'Mi Traductor LSA').trim() || 'Mi Traductor LSA',
    };
    saveProfile(profile);
    updateStats();
  });

  chatFormEl.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = chatInputEl.value;
    chatInputEl.value = '';
    handleTeacherText(val);
  });

  quickRepliesEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-bot-cmd]');
    if (!btn) return;
    handleTeacherText(btn.dataset.botCmd);
  });

  async function runDemoVerification() {
    clearInterval(demoTimer);
    await ensureAvatar();
    const frames = buildDemoSignFrames(28);
    pendingFrames = frames;
    pendingDuration = 2.2;
    btnReplay.disabled = false;
    btnApprove.disabled = !wordInputEl.value.trim();
    avatar.playPoseFrames(frames, pendingDuration);

    let idx = 0;
    renderDiagnostics(frames[0]);
    demoTimer = setInterval(() => {
      idx += 1;
      if (idx >= frames.length) {
        clearInterval(demoTimer);
        return;
      }
      renderDiagnostics(frames[idx]);
    }, Math.round((pendingDuration * 1000) / frames.length));
    camStatusEl.textContent = 'Prueba de captura en vivo: verificando brazos, codos, muñecas, 5 dedos, torso y expresión facial.';
    onToast('Probando el humanoide con captura de verificación');
  }

  btnCamToggle.addEventListener('click', toggleCamera);
  btnRecord.addEventListener('click', startOrStopRecording);
  btnReplay.addEventListener('click', async () => {
    if (!pendingFrames?.length) return;
    await ensureAvatar();
    avatar.playPoseFrames(pendingFrames, pendingDuration);
    renderDiagnostics(pendingFrames[Math.floor(pendingFrames.length / 2)]);
  });
  btnApprove.addEventListener('click', approveAndSave);
  btnExportMy.addEventListener('click', exportPersonalizedTranslator);
  btnProposeMy.addEventListener('click', proposeTaughtToGitHub);
  btnTestDemo?.addEventListener('click', runDemoVerification);

  // Mensaje inicial del bot
  appendMsg(
    'bot',
    '¡Hola! Soy el <strong>Bot Entrenador LSA</strong>. Mi trabajo es aprender de vos para construir tu propio traductor personalizado.<br>Decime qué palabra o expresión querés enseñarme hoy, o tocá <strong>Sugerir palabra</strong> para empezar.',
  );
  updateStats();
  renderDiagnostics(null);

  // Inicializar el avatar del estudio cuando la sección sea visible
  if (typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        ensureAvatar();
        io.disconnect();
      }
    }, { rootMargin: '200px' });
    io.observe(avatarMountEl);
  }

  return { refresh: updateStats };
}
